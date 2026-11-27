/**
 * Fork: a generic Server-Sent Events reader for the admin stream tools
 * (`bulk_refresh_metadata`, `write_metadata_to_files`). Shaped like upstream's
 * `metadata-stream.ts` but kept separate so that file stays untouched.
 */

/** One dispatched SSE event. `data` is the parsed JSON, or the raw text when it is not JSON. */
export interface SseEvent {
  /** The `event:` field; `message` when absent. */
  event: string;
  data: unknown;
  /** The raw `data:` lines joined with `\n`. */
  raw: string;
  /** The last `id:` field seen, if any. */
  id?: string;
}

export interface SseReadOptions {
  /** Stop after yielding the first event for which this returns true. */
  until?: (event: SseEvent) => boolean;
  /** Stop after yielding this many events. */
  maxEvents?: number;
  /** Abort reading; the generator then throws the signal's reason. */
  signal?: AbortSignal;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The SSE read was aborted.", "AbortError");
}

/**
 * Yield the `data:` events of an SSE response in order. Handles events split
 * across chunks (including multi-byte UTF-8), multi-line `data:`, LF, CR and
 * CRLF line ends, and `:` comments; events with no data are skipped. Ends when
 * the stream ends, `until` matches, `maxEvents` is reached, or the consumer
 * breaks out of the loop. An abort throws the signal's reason (check
 * `signal.aborted`). The body is always cancelled and released at the end.
 */
export async function* readSseEvents(
  response: Response,
  opts: SseReadOptions = {},
): AsyncGenerator<SseEvent, void, undefined> {
  const { until, maxEvents, signal } = opts;
  if (!response.body) return;
  if (signal?.aborted) {
    await response.body.cancel().catch(() => undefined);
    throw abortReason(signal);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventName = "message";
  let dataLines: string[] = [];
  let lastId: string | undefined;
  let yielded = 0;
  const ready: SseEvent[] = [];

  const dispatch = () => {
    if (dataLines.length) {
      const raw = dataLines.join("\n");
      let data: unknown = raw;
      try {
        data = JSON.parse(raw);
      } catch {
        /* Non-JSON data is passed through as text. */
      }
      ready.push({
        event: eventName,
        data,
        raw,
        ...(lastId !== undefined && { id: lastId }),
      });
    }
    dataLines = [];
    eventName = "message";
  };
  const line = (value: string) => {
    if (!value) return dispatch();
    if (value.startsWith(":")) return;
    const colon = value.indexOf(":");
    const field = colon < 0 ? value : value.slice(0, colon);
    let content = colon < 0 ? "" : value.slice(colon + 1);
    if (content.startsWith(" ")) content = content.slice(1);
    if (field === "data") dataLines.push(content);
    else if (field === "event") eventName = content || "message";
    else if (field === "id") lastId = content;
  };
  const drain = (final: boolean) => {
    for (;;) {
      const match = /[\r\n]/.exec(buffer);
      if (!match) break;
      const index = match.index;
      // A trailing CR may be the first half of a CRLF split across chunks.
      if (buffer[index] === "\r" && index === buffer.length - 1 && !final) break;
      const length = buffer[index] === "\r" && buffer[index + 1] === "\n" ? 2 : 1;
      const value = buffer.slice(0, index);
      buffer = buffer.slice(index + length);
      line(value);
    }
    if (final) {
      if (buffer) line(buffer);
      buffer = "";
      dispatch();
    }
  };

  let onAbort: (() => void) | undefined;
  const aborted = signal
    ? new Promise<never>((_, reject) => {
        onAbort = () => reject(abortReason(signal));
        signal.addEventListener("abort", onAbort, { once: true });
      })
    : undefined;
  aborted?.catch(() => undefined);

  try {
    let done = false;
    while (!done) {
      const chunk = await (aborted
        ? Promise.race([reader.read(), aborted])
        : reader.read());
      if (chunk.done) {
        buffer += decoder.decode();
        drain(true);
        done = true;
      } else {
        buffer += decoder.decode(chunk.value, { stream: true });
        drain(false);
      }
      while (ready.length) {
        const event = ready.shift()!;
        yield event;
        yielded += 1;
        if (until?.(event) || (maxEvents !== undefined && yielded >= maxEvents)) return;
        if (signal?.aborted) throw abortReason(signal);
      }
    }
  } finally {
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/**
 * Read events into an array (bounded by `maxEvents` / `until`) and report why
 * reading stopped. An abort is reported as `aborted` with the events so far,
 * not thrown.
 */
export async function collectSseEvents(
  response: Response,
  opts: SseReadOptions = {},
): Promise<{ events: SseEvent[]; endedBy: "until" | "maxEvents" | "end" | "aborted" }> {
  const events: SseEvent[] = [];
  let matched = false;
  try {
    for await (const event of readSseEvents(response, opts)) {
      events.push(event);
      if (opts.until?.(event)) matched = true;
    }
  } catch (error) {
    if (opts.signal?.aborted) return { events, endedBy: "aborted" };
    throw error;
  }
  if (matched) return { events, endedBy: "until" };
  if (opts.maxEvents !== undefined && events.length >= opts.maxEvents)
    return { events, endedBy: "maxEvents" };
  return { events, endedBy: "end" };
}

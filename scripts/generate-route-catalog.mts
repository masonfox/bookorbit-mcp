/**
 * Generates `src/admin-routes.json`, the BookOrbit route catalog used by the admin escape-hatch
 * tools, from a BookOrbit v3.10.0 source checkout.
 *
 * Usage: node --import tsx scripts/generate-route-catalog.mts <bookorbit-checkout> [out-file]
 *
 * It walks `server/src/**\/*.controller.ts` with the TypeScript compiler API and, for every route
 * handler, records the method, the path without the `/api/v1` prefix (`:param` segments), the
 * handler name, the required permissions, `readKeySafe` (`@KeyReadSafe`) and `apiKeyForbidden`
 * (`@InteractiveOnly` without `@AllowApiKey`, or `@RequireAppAttest`). Output is sorted, two-space
 * JSON so that re-running against the same checkout is byte-identical.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

interface RouteEntry {
  method: string;
  path: string;
  handler: string;
  permissions: string[];
  readKeySafe: boolean;
  apiKeyForbidden: boolean;
}

const HTTP_DECORATORS: Record<string, string> = {
  Get: "GET",
  Post: "POST",
  Put: "PUT",
  Patch: "PATCH",
  Delete: "DELETE",
  All: "ALL",
  // Nest registers an @Sse handler as a GET route.
  Sse: "GET",
};

/**
 * `main.ts` excludes these patterns from the `api/v1` global prefix. They belong to the
 * Kobo-compatible controllers mounted at `kobo/:deviceToken` (one of them also at `''` for
 * `api/v3/*` and `api/UserStorage/*`), which are device-token endpoints, not the REST API.
 */
const EXPECTED_PREFIX_EXCLUDES = [
  "api/kobo/:deviceToken/(.*)",
  "api/v3/(.*)",
  "api/UserStorage/(.*)",
];
const EXCLUDED_CONTROLLER_PATH = "kobo/:deviceToken";

class GeneratorError extends Error {}

function fail(message: string): never {
  throw new GeneratorError(message);
}

const sourceCache = new Map<string, ts.SourceFile>();

function parse(file: string): ts.SourceFile {
  let source = sourceCache.get(file);
  if (!source) {
    source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    sourceCache.set(file, source);
  }
  return source;
}

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== "node_modules") walk(full, out);
    } else if (name.endsWith(".controller.ts")) {
      out.push(full);
    }
  }
  return out;
}

function decoratorsOf(node: ts.Node): ts.Decorator[] {
  return ts.canHaveDecorators(node) ? [...(ts.getDecorators(node) ?? [])] : [];
}

function decoratorCall(
  decorator: ts.Decorator,
): { name: string; args: readonly ts.Expression[] } | undefined {
  const expr = decorator.expression;
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) {
    return { name: expr.expression.text, args: expr.arguments };
  }
  if (ts.isIdentifier(expr)) return { name: expr.text, args: [] };
  return undefined;
}

function findCalls(node: ts.Node, name: string) {
  return decoratorsOf(node)
    .map(decoratorCall)
    .filter((call): call is NonNullable<typeof call> => call?.name === name);
}

function hasDecorator(node: ts.Node, name: string): boolean {
  return findCalls(node, name).length > 0;
}

function resolveModule(fromFile: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const base = resolve(dirname(fromFile), specifier);
  for (const candidate of [`${base}.ts`, join(base, "index.ts"), base]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // try next candidate
    }
  }
  return undefined;
}

function findConstString(source: ts.SourceFile, name: string): string | undefined {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === name && decl.initializer) {
        const init = decl.initializer;
        if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
          return init.text;
        }
      }
    }
  }
  return undefined;
}

/** Resolves a string constant declared in the file itself or in a relatively imported module. */
function resolveIdentifier(source: ts.SourceFile, name: string): string {
  const local = findConstString(source, name);
  if (local !== undefined) return local;
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      if (element.name.text !== name) continue;
      const target = resolveModule(source.fileName, statement.moduleSpecifier.text);
      if (!target) fail(`${source.fileName}: cannot resolve module for ${name}`);
      const imported = (element.propertyName ?? element.name).text;
      const value = findConstString(parse(target), imported);
      if (value === undefined) fail(`${target}: no string const ${imported}`);
      return value;
    }
  }
  fail(`${source.fileName}: cannot resolve identifier ${name}`);
}

/** Returns every path a `@Controller(...)` or route decorator argument declares. */
function pathsOf(source: ts.SourceFile, args: readonly ts.Expression[]): string[] {
  if (args.length === 0) return [""];
  const arg = args[0];
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))
    return [arg.text];
  if (ts.isIdentifier(arg)) return [resolveIdentifier(source, arg.text)];
  if (ts.isArrayLiteralExpression(arg)) {
    return arg.elements.flatMap((element) => pathsOf(source, [element]));
  }
  if (ts.isObjectLiteralExpression(arg)) {
    for (const prop of arg.properties) {
      if (
        ts.isPropertyAssignment(prop) &&
        ts.isIdentifier(prop.name) &&
        prop.name.text === "path"
      ) {
        return pathsOf(source, [prop.initializer]);
      }
    }
    return [""];
  }
  fail(`${source.fileName}: unsupported path argument ${arg.getText(source)}`);
}

function joinPath(controllerPath: string, routePath: string): string {
  const segments = [controllerPath, routePath]
    .flatMap((part) => part.split("/"))
    .filter((segment) => segment.length > 0);
  return `/${segments.join("/")}`;
}

function loadPermissions(root: string): Map<string, string> {
  const file = join(root, "packages", "types", "src", "permissions.ts");
  const source = parse(file);
  const map = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isEnumDeclaration(statement) || statement.name.text !== "Permission")
      continue;
    for (const member of statement.members) {
      const name = member.name.getText(source);
      const init = member.initializer;
      if (!init || !ts.isStringLiteral(init)) fail(`Permission.${name} is not a string`);
      map.set(name, init.text);
    }
  }
  if (map.size === 0) fail(`${file}: Permission enum not found`);
  return map;
}

function permissionsOf(
  source: ts.SourceFile,
  node: ts.Node,
  enumValues: Map<string, string>,
): string[] | undefined {
  const calls = findCalls(node, "RequirePermission");
  if (calls.length === 0) return undefined;
  return calls.flatMap((call) =>
    call.args.map((arg) => {
      if (
        ts.isPropertyAccessExpression(arg) &&
        ts.isIdentifier(arg.expression) &&
        arg.expression.text === "Permission"
      ) {
        const value = enumValues.get(arg.name.text);
        if (value === undefined)
          fail(`${source.fileName}: unknown Permission.${arg.name.text}`);
        return value;
      }
      fail(`${source.fileName}: unsupported permission ${arg.getText(source)}`);
    }),
  );
}

function checkPrefixExcludes(root: string): void {
  const main = parse(join(root, "server", "src", "main.ts"));
  let found: string[] | undefined;
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "setGlobalPrefix"
    ) {
      const [prefix, options] = node.arguments;
      if (!prefix || !ts.isStringLiteral(prefix) || prefix.text !== "api/v1") {
        fail("main.ts: expected setGlobalPrefix('api/v1', ...)");
      }
      if (options && ts.isObjectLiteralExpression(options)) {
        for (const prop of options.properties) {
          if (
            ts.isPropertyAssignment(prop) &&
            ts.isIdentifier(prop.name) &&
            prop.name.text === "exclude" &&
            ts.isArrayLiteralExpression(prop.initializer)
          ) {
            found = prop.initializer.elements.map((e) =>
              ts.isStringLiteral(e) ? e.text : e.getText(main),
            );
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(main);
  if (JSON.stringify(found) !== JSON.stringify(EXPECTED_PREFIX_EXCLUDES)) {
    fail(
      `main.ts: global prefix excludes changed (${JSON.stringify(found)}); update the generator`,
    );
  }
}

interface ClassLink {
  source: ts.SourceFile;
  decl: ts.ClassDeclaration;
}

function findClass(source: ts.SourceFile, name: string): ClassLink {
  for (const statement of source.statements) {
    if (ts.isClassDeclaration(statement) && statement.name?.text === name) {
      return { source, decl: statement };
    }
  }
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      if (element.name.text !== name) continue;
      const target = resolveModule(source.fileName, statement.moduleSpecifier.text);
      if (!target) fail(`${source.fileName}: cannot resolve module for class ${name}`);
      return findClass(parse(target), (element.propertyName ?? element.name).text);
    }
  }
  fail(`${source.fileName}: cannot resolve base class ${name}`);
}

/**
 * The class followed by its base classes. Nest registers inherited route handlers, and
 * `Reflect.getMetadata` on the controller class also sees decorators on its bases.
 */
function classChain(source: ts.SourceFile, decl: ts.ClassDeclaration): ClassLink[] {
  const chain: ClassLink[] = [{ source, decl }];
  for (;;) {
    const last = chain[chain.length - 1];
    const extendsClause = last.decl.heritageClauses?.find(
      (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
    );
    const base = extendsClause?.types[0]?.expression;
    if (!base) return chain;
    if (!ts.isIdentifier(base)) {
      fail(
        `${last.source.fileName}: unsupported base class ${base.getText(last.source)}`,
      );
    }
    chain.push(findClass(last.source, base.text));
  }
}

function generateCatalog(root: string): RouteEntry[] {
  checkPrefixExcludes(root);
  const enumValues = loadPermissions(root);
  const entries: RouteEntry[] = [];
  for (const file of walk(join(root, "server", "src"), [])) {
    const source = parse(file);
    for (const statement of source.statements) {
      if (!ts.isClassDeclaration(statement) || !statement.name) continue;
      const controllerCalls = findCalls(statement, "Controller");
      if (controllerCalls.length === 0) continue;
      const controllerPaths = pathsOf(source, controllerCalls[0].args);
      if (controllerPaths.includes(EXCLUDED_CONTROLLER_PATH)) continue;

      const className = statement.name.text;
      const chain = classChain(source, statement);
      const classPermissions = chain
        .map((link) => permissionsOf(link.source, link.decl, enumValues))
        .find((value) => value !== undefined);
      const classHas = (name: string) =>
        chain.some((link) => hasDecorator(link.decl, name));
      const classInteractive = classHas("InteractiveOnly");
      const classReadSafe = classHas("KeyReadSafe");
      const classAppAttest = classHas("RequireAppAttest");

      const seen = new Set<string>();
      const members = chain.flatMap((link) =>
        link.decl.members.map((member) => ({ memberSource: link.source, member })),
      );
      for (const { memberSource, member } of members) {
        if (!ts.isMethodDeclaration(member)) continue;
        const methodName = member.name.getText(memberSource);
        // A subclass method shadows an inherited one with the same name.
        if (seen.has(methodName)) continue;
        seen.add(methodName);
        const routes = decoratorsOf(member)
          .map(decoratorCall)
          .filter((call): call is NonNullable<typeof call> =>
            Boolean(call && call.name in HTTP_DECORATORS),
          );
        if (routes.length === 0) continue;
        // Nest's guards use getAllAndOverride([handler, class]): the handler wins when present.
        const permissions =
          permissionsOf(memberSource, member, enumValues) ?? classPermissions ?? [];
        const interactive = classInteractive || hasDecorator(member, "InteractiveOnly");
        const allow = hasDecorator(member, "AllowApiKey");
        const appAttest = classAppAttest || hasDecorator(member, "RequireAppAttest");
        const readKeySafe = classReadSafe || hasDecorator(member, "KeyReadSafe");
        for (const route of routes) {
          for (const controllerPath of controllerPaths) {
            for (const routePath of pathsOf(memberSource, route.args)) {
              entries.push({
                method: HTTP_DECORATORS[route.name],
                path: joinPath(controllerPath, routePath),
                handler: `${className}.${methodName}`,
                permissions: [...permissions],
                readKeySafe,
                apiKeyForbidden: (interactive && !allow) || appAttest,
              });
            }
          }
        }
      }
    }
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return entries.sort(
    (a, b) => cmp(a.path, b.path) || cmp(a.method, b.method) || cmp(a.handler, b.handler),
  );
}

function main(): void {
  const [checkout, outArg] = process.argv.slice(2);
  if (!checkout) {
    console.error(
      "Usage: node --import tsx scripts/generate-route-catalog.mts <bookorbit-checkout> [out-file]",
    );
    process.exit(2);
  }
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const out = resolve(outArg ?? join(repoRoot, "src", "admin-routes.json"));
  const entries = generateCatalog(resolve(checkout));
  writeFileSync(out, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
  const forbidden = entries.filter((entry) => entry.apiKeyForbidden).length;
  const readSafe = entries.filter((entry) => entry.readKeySafe).length;
  console.log(
    `Wrote ${entries.length} routes (${forbidden} apiKeyForbidden, ${readSafe} readKeySafe) to ${relative(process.cwd(), out)}`,
  );
}

try {
  main();
} catch (error) {
  if (error instanceof GeneratorError) {
    console.error(`generate-route-catalog: ${error.message}`);
    process.exit(1);
  }
  throw error;
}

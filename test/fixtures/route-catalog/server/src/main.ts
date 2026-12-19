// Synthetic fixture for test/generate-route-catalog.test.ts (not BookOrbit source).
async function bootstrap() {
  const app = { setGlobalPrefix: (_prefix: string, _options: unknown) => undefined };
  app.setGlobalPrefix("api/v1", {
    exclude: ["api/kobo/:deviceToken/(.*)", "api/v3/(.*)", "api/UserStorage/(.*)"],
  });
}
void bootstrap();

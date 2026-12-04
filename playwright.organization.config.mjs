import { defineConfig } from "playwright/test";

const externalBaseURL = process.env.SCHOLARLOOM_BROWSER_BASE_URL;

export default defineConfig({
  testDir: "./test/browser",
  testMatch: "organization-http.pw.mjs",
  globalTeardown: externalBaseURL ? undefined : "./test/fixtures/pdf-browser-teardown.mjs",
  outputDir: "output/playwright/organization/test-results",
  reporter: "list",
  timeout: 30_000,
  workers: 1,
  use: {
    baseURL: externalBaseURL ?? "http://127.0.0.1:3014",
    channel: "chrome",
    headless: true,
    viewport: { width: 1440, height: 1000 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: externalBaseURL ? undefined : {
    command: "SCHOLARLOOM_PORT=3014 node --import tsx test/fixtures/pdf-browser-server.ts",
    url: "http://127.0.0.1:3014/",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

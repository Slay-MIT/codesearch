import { defineConfig, devices } from "@playwright/test";

// Ports away from the dev defaults (api 3001, web 3000), so running the test never collides
// with a dev server, and never reuses one by accident.
const API_PORT = 3101;
const WEB_PORT = 3100;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  // In CI also write an HTML report; the workflow uploads it when the test fails.
  reporter: process.env.CI ? [["github"], ["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node e2e/fake-api.mjs",
      url: `http://127.0.0.1:${API_PORT}/health`,
      env: { PORT: String(API_PORT) },
      reuseExistingServer: false,
    },
    {
      // The production build, not `next dev`: it is what ships, and it starts predictably.
      command: `pnpm build && pnpm exec next start -p ${WEB_PORT}`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { API_URL: `http://127.0.0.1:${API_PORT}` },
      timeout: 240_000,
      reuseExistingServer: false,
    },
  ],
});

import { defineConfig, devices } from "@playwright/test";

// Dedicated opt-in test: missing configuration fails rather than reporting a skip.
export default defineConfig({
  testDir: "./tests",
  testMatch: "finance-rematricula.authenticated.e2e.ts",
  workers: 1,
  retries: 0,
  timeout: 180_000,
  use: { ...devices["Desktop Chrome"], headless: true, trace: "retain-on-failure" },
});

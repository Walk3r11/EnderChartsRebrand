import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:3120";

export default defineConfig({
  testDir: "./tests",
  forbidOnly: Boolean(process.env["CI"]),
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "pnpm run dev --port 3120",
    url: baseURL + "/health/live",
    timeout: 60_000,
    reuseExistingServer: false,
  },
});

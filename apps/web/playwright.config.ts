import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const port = process.env.FOUNDATION_WEB_PORT ?? "3120";
if (!/^\d{4,5}$/.test(port) || Number(port) > 65535)
  throw new Error("Provide a valid local foundation browser port.");
const baseURL = `http://127.0.0.1:${port}`;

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
    command: `pnpm run dev --port ${port}`,
    url: baseURL + "/health/live",
    timeout: 60_000,
    reuseExistingServer: false,
  },
});

import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const origin = process.env.ADMIN_TEST_ORIGIN;
if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))
  throw new Error("Start the isolated Phase 5 browser fixture first.");

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/admin-workflow.e2e.ts",
  outputDir: "./.endercharts/playwright-admin",
  timeout: 60_000,
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  reporter: "list",
  use: {
    baseURL: origin,
    actionTimeout: 10_000,
    video: "off",
    screenshot: "off",
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

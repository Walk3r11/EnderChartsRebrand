import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const origin = process.env.COLLECTION_TEST_ORIGIN;
if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))
  throw new Error("Start an isolated Phase 7 collection preview first.");

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/collection-workflow.e2e.ts",
  outputDir: "./.endercharts/playwright-collection",
  timeout: 30_000,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: origin,
    video: "off",
    screenshot: "off",
    trace: "off",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});

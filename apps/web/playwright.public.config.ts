import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const origin = process.env.PUBLIC_TEST_ORIGIN;
if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))
  throw new Error("Start an isolated loopback public fixture first.");

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/public-workflow.e2e.ts",
  outputDir: "./.endercharts/playwright-public",
  forbidOnly: Boolean(process.env.CI),
  timeout: 30_000,
  use: { baseURL: origin, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});

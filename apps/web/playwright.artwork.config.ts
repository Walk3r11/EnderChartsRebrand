import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const origin = process.env.ARTWORK_TEST_ORIGIN;
if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))
  throw new Error("Start the isolated loopback artwork preview first.");

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/artwork-workflow.e2e.ts",
  outputDir: "./.endercharts/playwright-artwork",
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  expect: { timeout: 12_000 },
  workers: 1,
  use: { baseURL: origin, trace: "off", video: "off", screenshot: "off" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});

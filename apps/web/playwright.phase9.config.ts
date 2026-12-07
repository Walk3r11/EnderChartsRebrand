import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const origin = process.env.PHASE9_BROWSER_ORIGIN;
if (!origin || !/^https?:\/\/127\.0\.0\.1:\d+$/.test(origin))
  throw new Error(
    "Set PHASE9_BROWSER_ORIGIN to the isolated loopback fixture.",
  );

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/phase9-browser.e2e.ts",
  outputDir: "./.endercharts/playwright-phase9",
  forbidOnly: Boolean(process.env.CI),
  timeout: 55_000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: origin,
    ignoreHTTPSErrors: origin.startsWith("https:"),
    screenshot: "off",
    trace: "off",
    video: "off",
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 1000 },
      },
    },
    {
      name: "tablet",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 820, height: 1180 },
        hasTouch: true,
      },
    },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});

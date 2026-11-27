import { expect, test } from "@playwright/test";

test("introduces both charts and their publication state", async ({ page }) => {
  await page.goto("/");

  const main = page.getByRole("main");
  await expect(page).toHaveTitle("EnderCharts");
  await expect(
    main.getByRole("heading", { name: "EnderCharts", level: 1 }),
  ).toBeVisible();
  await expect(
    main.getByRole("heading", { name: "Ender Hot 100", level: 2 }),
  ).toBeVisible();
  await expect(
    main.getByRole("heading", { name: "Ender 200", level: 2 }),
  ).toBeVisible();
  await expect(
    main.getByRole("link", { name: "View Ender Hot 100" }),
  ).toBeVisible();
  const fitsViewport = await page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth,
  );
  expect(fitsViewport).toBe(true);
});

test("serves a no-store liveness response", async ({ request }) => {
  const response = await request.get("/health/live");

  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.json()).toEqual({ status: "ok" });
});

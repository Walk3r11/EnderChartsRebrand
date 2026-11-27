import process from "node:process";
import { expect, test } from "@playwright/test";

const hot = "/charts/ender-hot-100";
const latest = "2026-01-15";
const exact = "9,007,199,254,741,124";

test("homepage, chart pagination and correction metadata use the public edition", async ({
  page,
}) => {
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "EnderCharts", level: 1 }),
  ).toBeVisible();
  await expect(
    main.getByText("Northbound · Lunar Harbour", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    main.getByText("Lunar Harbour", { exact: true }).first(),
  ).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Ender Hot 100", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Ender Hot 100", level: 1 }),
  ).toBeVisible();
  await expect(
    main.getByText("Correction issued", { exact: true }),
  ).toBeVisible();
  await expect(
    main.getByText("Verified daily streams " + exact, { exact: true }),
  ).toBeVisible();
  await main.getByRole("link", { name: "Next ranks" }).click();
  await expect(page).toHaveURL(/edition=/);
  await expect(
    main.getByRole("link", { name: "Previous ranks" }),
  ).toBeVisible();

  await nav.getByRole("link", { name: "Ender 200", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Ender 200", level: 1 }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("archive jumps across missing dates and protects draft and private data", async ({
  page,
  request,
}) => {
  await page.goto(hot + "/2026-01-09");
  await page.getByRole("link", { name: "Previous edition" }).click();
  await expect(page).toHaveURL(/2026-01-06$/);
  await page.getByRole("link", { name: "Next edition" }).click();
  await expect(page).toHaveURL(/2026-01-09$/);
  await page.getByLabel("Jump to a chart date").fill("2026-01-07");
  await page.getByRole("button", { name: "View date" }).click();
  await expect(
    page.getByRole("heading", { name: "No published edition for this date" }),
  ).toBeVisible();

  await page.goto("/archive?chart=ender-hot-100");
  await expect(
    page.getByRole("heading", { name: "Chart archive" }),
  ).toBeVisible();
  await expect(
    page.locator(`main a[href="${hot}/${latest}"]`).first(),
  ).toBeVisible();
  await expect(page.locator(`main a[href="${hot}/2026-01-07"]`)).toHaveCount(0);

  expect((await request.get("/api/v1" + hot + "/2026-01-07")).status()).toBe(
    404,
  );
  const admin = await request.get("/api/v1/admin/overview");
  expect(admin.status()).toBe(401);
  expect(admin.headers()["cache-control"]).toMatch(/private.*no-store/);
  const publicEdition = await request.get("/api/v1" + hot + "/latest");
  expect(publicEdition.status()).toBe(200);
  expect(await publicEdition.text()).not.toMatch(
    /evidenceRef|snapshotId|fictional-demo-counter-export/,
  );
  const etag = publicEdition.headers().etag;
  expect(etag).toBeTruthy();
  expect(
    (
      await request.get("/api/v1" + hot + "/latest", {
        headers: { "If-None-Match": etag! },
      })
    ).status(),
  ).toBe(304);
});

test("public search leads to song, release, artist and exact history", async ({
  page,
}) => {
  const pageHeading = page.getByRole("main").getByRole("heading", { level: 1 });
  await page.goto("/search");
  await expect(pageHeading).toContainText("Search");
  await page
    .getByRole("searchbox", { name: "Artist, song, album or EP" })
    .fill("Northbound · Lunar Harbour");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("link", { name: "Songs", exact: true }).click();
  await page
    .getByRole("link", { name: "Northbound · Lunar Harbour", exact: true })
    .first()
    .click();
  await expect(pageHeading).toHaveText("Northbound · Lunar Harbour");
  await page.getByText("View exact streaming counts", { exact: true }).click();
  await expect(
    page.getByText("No published streaming total", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByText(exact, { exact: true }).first(),
  ).toBeVisible();

  await page
    .getByRole("region", { name: "Appears on" })
    .getByRole("link", { name: /^Lunar Harbour EP/ })
    .first()
    .click();
  await expect(pageHeading).toHaveText("Lunar Harbour");
  await expect(page.getByRole("heading", { name: "Tracklist" })).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("link", { name: "Desk Lanterns", exact: true })
    .first()
    .click();
  await expect(pageHeading).toHaveText("Desk Lanterns");
  await expect(
    page.getByText(/^On the dates shown, best credited position/),
  ).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByRole("link", { name: "Afterlight · Lunar Harbour", exact: true })
      .first(),
  ).toBeVisible();

  await page.goto("/search?q=Private+Draft+Fixture");
  await expect(
    page
      .getByRole("main")
      .getByRole("link", { name: "Private Draft Fixture", exact: true }),
  ).toHaveCount(0);
  await page.goto("/methodology");
  await expect(pageHeading).toContainText("Methodology");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await skip.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
});

test("empty fixture has no public leaders", async ({ page }) => {
  const empty = process.env.PUBLIC_EMPTY_ORIGIN;
  test.skip(
    !empty,
    "Start the separate empty public fixture to verify this state.",
  );
  expect(empty).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  await page.goto(empty!);
  await expect(
    page.getByRole("main").getByText("No charts published yet.").first(),
  ).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByRole("link", { name: "Northbound · Lunar Harbour", exact: true }),
  ).toHaveCount(0);
});

import process from "node:process";
import { expect, test, type Page } from "@playwright/test";

const api = "/api/v1/admin/collection";
const route = "/admin/collection";

async function signIn(page: Page) {
  const email = process.env.COLLECTION_TEST_EMAIL;
  const password = process.env.COLLECTION_TEST_PASSWORD;
  if (!email || !password)
    throw new Error("Set COLLECTION_TEST_EMAIL and COLLECTION_TEST_PASSWORD.");
  await page.goto("/admin/login");
  await page.getByLabel("Email address").fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .evaluate((input, secret) => {
      (input as HTMLInputElement).value = secret;
    }, password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

test("guests cannot open collection administration or its private API", async ({
  page,
}) => {
  const response = await page.request.get(api + "/jobs");
  expect(response.status()).toBe(401);
  expect(response.headers()["cache-control"]).toContain("no-store");
  await page.goto(route);
  await expect(page).toHaveURL(/\/admin\/login(?:\?|$)/);
});

test("operators use keyboard navigation, filters and job investigation", async ({
  page,
  isMobile,
}) => {
  const browserErrors: string[] = [];
  page.on("pageerror", (issue) => browserErrors.push(issue.message));
  await signIn(page);
  if (isMobile)
    await page.getByRole("button", { name: "Menu", exact: true }).click();
  const admin = page.getByRole("navigation", {
    name: "Administration",
    exact: true,
  });
  if (isMobile) {
    await admin
      .getByRole("link", { name: "Collection & jobs", exact: true })
      .click();
  } else {
    await page.getByRole("link", { name: /Monitor collection jobs/ }).click();
  }
  await expect(page).toHaveURL(/\/admin\/collection$/);
  await expect(
    page.getByRole("heading", { name: "Collection & jobs", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText("Fictional collection fixture", { exact: true }),
  ).toBeVisible();
  const skip = page.getByRole("link", {
    name: "Skip to main content",
    exact: true,
  });
  await skip.focus();
  await skip.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(
    page.getByRole("heading", { name: "Next collection" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Providers", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Operational metrics" }),
  ).toBeVisible();

  const response = await page.request.get(api + "/jobs?limit=20");
  expect(response.ok()).toBe(true);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const jobs = (await response.json()) as {
    items: {
      id: string;
      status: string;
      observationSlotId: string | null;
    }[];
  };
  const sample =
    jobs.items.find((job) => job.observationSlotId) ?? jobs.items[0];
  expect(
    sample,
    "The browser fixture must contain at least one durable job",
  ).toBeTruthy();
  if (!sample) return;

  const filter = page.getByRole("form", { name: "Filter jobs" });
  await filter.getByLabel("Status").selectOption(sample.status);
  const filtered = page.waitForResponse((result) => {
    const url = new URL(result.url());
    return (
      url.pathname === api + "/jobs" &&
      url.searchParams.get("status") === sample.status
    );
  });
  await filter.getByRole("button", { name: "Apply filters" }).press("Enter");
  expect((await filtered).status()).toBe(200);
  const job = page
    .getByRole("list", { name: "Collection jobs" })
    .getByRole("listitem")
    .filter({ hasText: sample.id });
  await job.getByRole("button", { name: "View job" }).press("Enter");
  await expect(job.getByRole("heading", { name: "Job details" })).toBeFocused();
  await expect(
    job.getByRole("heading", { name: "Recent attempts" }),
  ).toBeVisible();
  if (sample.observationSlotId) {
    await job
      .getByText("Observation history for this recording and boundary")
      .press("Enter");
    await expect(
      job.getByRole("region", { name: "Observation history" }),
    ).toBeVisible();
  }
  await job.getByRole("button", { name: "Close details" }).press("Enter");
  await expect(job.getByRole("button", { name: "View job" })).toBeFocused();

  const providerEdit = page.getByRole("button", {
    name: /^(Pause|Resume|Enable) provider$/,
  });
  if (await providerEdit.count()) {
    await providerEdit.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(providerEdit).toBeFocused();
  }

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(browserErrors).toEqual([]);
});

test("the operator can register both artist URLs and see automatic monitoring", async ({
  page,
}) => {
  test.skip(
    process.env.PHASE71_ENROLLMENT_BROWSER !== "1",
    "Use the dedicated Phase 7.1 preview.",
  );
  await signIn(page);
  await page.goto(route);
  const enroll = page.locator("#collection-enrollments");
  await enroll
    .getByLabel("Spotify artist URL")
    .fill(
      "https://open.spotify.com/artist/EnderPhase71Fixture000?si=fixture-test",
    );
  await enroll
    .getByLabel("SoundCloud artist URL")
    .fill("https://soundcloud.com/endercharts-fixture-nova");
  await enroll.getByRole("button", { name: "Enroll artist" }).click();
  await expect(enroll.getByText("Artist links saved.")).toBeVisible();
  await expect(
    enroll.getByRole("row").filter({ hasText: "EnderPhase71Fixture000" }),
  ).toHaveCount(1);
  await expect(
    enroll.getByRole("row").filter({ hasText: "endercharts-fixture-nova" }),
  ).toHaveCount(1);
  await expect(enroll.getByText("Monitoring", { exact: true })).toHaveCount(2);
});

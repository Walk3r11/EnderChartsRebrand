import process from "node:process";
import { expect, test, type Locator, type Page } from "@playwright/test";

const baselineDate = "2026-02-01";
const finalDate = "2026-02-02";
const previousRelease = "2026-01-20";
const chartBase = "/api/v1/admin/charts";
const catalogBase = "/api/v1/admin/catalog";
const artistName = "Fictional Browser Artist";
const albumName = "Fictional Browser Album";
const tracks = [
  { title: "Fictional Browser First", slug: "fixture-browser-first" },
  { title: "Fictional Browser Second", slug: "fixture-browser-second" },
];
const recordings = [
  {
    platform: "SPOTIFY",
    id: "fixture-browser-spotify-first",
    count: 9007199254740993n,
    gain: 17n,
    song: 0,
  },
  {
    platform: "SOUNDCLOUD",
    id: "fixture-browser-soundcloud-first",
    count: 52n,
    gain: 28n,
    song: 0,
  },
  {
    platform: "SPOTIFY",
    id: "fixture-browser-spotify-second",
    count: 101n,
    gain: 23n,
    song: 1,
  },
] as const;
const charts = ["ender-hot-100", "ender-200"] as const;

async function signIn(page: Page, variant = "operator") {
  const prefix = variant === "operator" ? "ADMIN_TEST" : "ADMIN_TEST_ORDINARY";
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!email || !password)
    throw new Error("Browser fixture credentials unavailable.");
  await page.getByLabel("Email address").fill(email);
  // Use the native input value setter so credentials are omitted from locator action logs.
  await page
    .getByLabel("Password", { exact: true })
    .evaluate((input, secret) => {
      (input as HTMLInputElement).value = secret;
    }, password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

async function mutation(
  page: Page,
  pathname: string,
  button: Locator,
  status = 201,
) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === pathname &&
        response.request().method() === "POST",
    ),
    button.click(),
  ]);
  expect(response.status(), pathname).toBe(status);
  return response;
}

async function chartDate(page: Page, chart: string, date: string) {
  await page.goto(`/admin/charts/${chart}`);
  await page.getByLabel("Chart date", { exact: true }).fill(date);
}

async function registerDate(page: Page, date: string) {
  await chartDate(page, "ender-hot-100", date);
  await page.getByText("Register a tracking day", { exact: true }).click();
  await mutation(
    page,
    chartBase + "/ender-hot-100/periods",
    page.getByRole("button", { name: "Register tracking day" }),
  );
  await expect(page.getByText("Tracking day is available.")).toBeVisible();
}

async function enterObservation(
  page: Page,
  recording: (typeof recordings)[number],
  date: string,
  observedAt: string,
  count: bigint,
  replacement = false,
) {
  await page.goto("/admin/intake");
  await page.getByLabel("Chart date", { exact: true }).fill(date);
  await page
    .getByRole("combobox", { name: "Recording", exact: true })
    .selectOption({
      label: `${tracks[recording.song]?.title} · ${recording.platform} · ${recording.id}`,
    });
  await page.getByLabel("Cumulative lifetime streams").fill(String(count));
  await page
    .getByLabel("Observed time (UTC)", { exact: true })
    .fill(observedAt);
  await page
    .getByLabel("Private evidence reference")
    .fill("fictional-browser-evidence");
  if (replacement)
    await page
      .getByRole("checkbox", {
        name: "Replace the selected observation after review",
      })
      .check();
  await mutation(
    page,
    "/api/v1/admin/intake/preview",
    page.getByRole("button", { name: "Preview observation" }),
    200,
  );
  await expect(
    page.getByRole("heading", { name: "Observation preview" }),
  ).toBeVisible();
  if (!replacement)
    await expect(page.getByText("No prior count")).toBeVisible();
  await page
    .getByLabel("Reason for the ledger")
    .fill("Reviewed fictional browser evidence.");
  await mutation(
    page,
    "/api/v1/admin/intake/confirm",
    page.getByRole("button", { name: "Confirm observation" }),
  );
  await expect(
    page.getByText("Observation recorded in the ledger."),
  ).toBeVisible();
}

test("signed-out and non-operator accounts cannot enter administration", async ({
  page,
}) => {
  const unauthorized = await page.request.get("/api/v1/admin/overview");
  expect(unauthorized.status()).toBe(401);
  expect(unauthorized.headers()["cache-control"]).toContain("no-store");
  await page.goto("/admin/releases");
  await expect(page).toHaveURL(/\/admin\/login$/);
  await signIn(page, "ordinary");
  await expect(
    page.getByRole("heading", { name: "Access denied" }),
  ).toBeVisible();
  expect((await page.request.get("/api/v1/admin/overview")).status()).toBe(403);
});

test("operator registers, imports, publishes both charts and corrects their exact editions", async ({
  page,
}) => {
  await page.goto("/admin/login");
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Administration", exact: true })
    .getByRole("link", { name: "Catalogue", exact: true })
    .click();
  await expect(
    page
      .getByRole("navigation", { name: "Catalogue", exact: true })
      .getByRole("link", { name: "Artists", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Add artist" }).click();
  await page.getByLabel("Display name").fill(artistName);
  await page
    .getByRole("textbox", { name: /^Identifier\b/ })
    .fill("fixture-browser-artist");
  await page
    .getByRole("checkbox", { name: "Make artist publicly visible" })
    .check();
  await mutation(
    page,
    catalogBase + "/artists",
    page.getByRole("button", { name: "Register artist" }),
  );

  await page.getByRole("link", { name: "Releases", exact: true }).click();
  await page.getByRole("button", { name: "Add release" }).click();
  await page.getByLabel("Release title").fill(albumName);
  await page
    .getByRole("textbox", { name: /^Identifier\b/ })
    .fill("fixture-browser-album");
  await page.getByLabel("Family title").fill(albumName);
  await page.getByLabel("Family identifier").fill("fixture-browser-family");
  await page
    .getByRole("combobox", { name: "Primary artist", exact: true })
    .selectOption({ label: `${artistName} (fixture-browser-artist)` });
  await page.getByLabel("Release date", { exact: true }).fill(previousRelease);
  await page.getByRole("button", { name: "Add track" }).click();
  for (const [index, song] of tracks.entries()) {
    await page.getByLabel(`Track ${index + 1} title`).fill(song.title);
    await page.getByLabel(`Track ${index + 1} identifier`).fill(song.slug);
  }
  for (const checkbox of await page
    .getByRole("checkbox", { name: "Make this the primary release family" })
    .all()) {
    await checkbox.check();
  }
  await page.getByLabel("Attribution effective date (UTC)").fill(baselineDate);
  await page
    .getByRole("checkbox", { name: "Make release publicly visible" })
    .check();
  await mutation(
    page,
    catalogBase + "/releases/register",
    page.getByRole("button", { name: "Register release", exact: true }),
  );

  for (const song of tracks) {
    await page.getByRole("link", { name: "Songs", exact: true }).click();
    await page.getByRole("button", { name: song.title }).click();
    for (const recording of recordings.filter(
      ({ song: index }) => tracks[index] === song,
    )) {
      const detail = page
        .locator("details")
        .filter({ has: page.getByText("Map a recording", { exact: true }) });
      if ((await detail.getAttribute("open")) === null)
        await detail.getByText("Map a recording", { exact: true }).click();
      await detail
        .getByRole("combobox", { name: "Platform", exact: true })
        .selectOption(recording.platform);
      await detail
        .getByLabel("Platform recording identifier")
        .fill(recording.id);
      await detail
        .getByLabel("Effective date (UTC)", { exact: true })
        .fill(baselineDate);
      await mutation(
        page,
        catalogBase + "/track-recordings",
        detail.getByRole("button", { name: "Save recording mapping" }),
      );
      await expect(page.getByText(recording.id, { exact: true })).toBeVisible();
    }
  }

  await registerDate(page, baselineDate);
  await registerDate(page, finalDate);
  for (const recording of recordings) {
    await enterObservation(
      page,
      recording,
      baselineDate,
      `${finalDate}T00:05`,
      recording.count,
    );
  }

  await page.goto("/admin/imports");
  const template = await page.request.get(
    "/api/v1/admin/intake/imports/template",
  );
  expect(template.status()).toBe(200);
  const csv = [
    (await template.text()).trimEnd(),
    ...recordings.map((recording) =>
      [
        recording.platform,
        recording.id,
        finalDate,
        "2026-02-03T00:05:00Z",
        "",
        String(recording.count + recording.gain),
        "fictional-v1",
        "",
        "fictional-browser-csv",
      ].join(","),
    ),
  ].join("\r\n");
  await page.getByLabel("CSV contents").fill(csv);
  await mutation(
    page,
    "/api/v1/admin/intake/imports/dry-run",
    page.getByRole("button", { name: "Run dry-run" }),
  );
  await expect(
    page.getByText("Ready to commit", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "9007199254741010", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Commit import" }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", {
      name: "Commit the reviewed observations in this batch",
    })
    .check();
  await page.getByRole("button", { name: "Commit import" }).click();
  await expect(page.getByText(/Import committed/)).toBeVisible();

  const published = new Map<string, string>();
  for (const chart of charts) {
    await chartDate(page, chart, finalDate);
    await mutation(
      page,
      `${chartBase}/${chart}/generate`,
      page.getByRole("button", { name: "Generate candidate" }),
    );
    await expect(
      page.getByRole("heading", { name: "Edition review" }),
    ).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Candidate daily gains" }),
    ).toBeVisible();
    await page
      .getByLabel("Publication reason")
      .fill("Complete and reviewed fictional edition.");
    await page
      .getByRole("checkbox", {
        name: "I reviewed this specific candidate for publication",
      })
      .check();
    await mutation(
      page,
      `${chartBase}/${chart}/publish`,
      page.getByRole("button", { name: "Publish reviewed edition" }),
      200,
    );
    await expect(
      page.getByText("The reviewed edition is published."),
    ).toBeVisible();
    const visible = await page.request.get(
      `/api/v1/charts/${chart}/${finalDate}`,
    );
    expect(visible.status()).toBe(200);
    const edition = await visible.json();
    expect(edition.status).toBe("finalized");
    expect(edition.items[0].streams.combined).toBe(
      chart === "ender-hot-100" ? "45" : "68",
    );
    published.set(chart, edition.editionId);
  }

  const recording = recordings[0];
  await enterObservation(
    page,
    recording,
    finalDate,
    "2026-02-03T00:05",
    recording.count + recording.gain + 3n,
    true,
  );
  for (const chart of charts) {
    await chartDate(page, chart, finalDate);
    await mutation(
      page,
      `${chartBase}/${chart}/correction-preview`,
      page.getByRole("button", { name: "Preview historical correction" }),
      200,
    );
    await expect(
      page.getByRole("heading", { name: "Correction review" }),
    ).toBeVisible();
    await page
      .getByLabel("Correction reason")
      .fill("Reconciled fictional evidence.");
    await page
      .getByRole("checkbox", {
        name: "Publish these exact reviewed corrections",
      })
      .check();
    await mutation(
      page,
      `${chartBase}/${chart}/reviewed-correction`,
      page.getByRole("button", { name: "Publish correction" }),
      200,
    );
    await expect(
      page.getByText("The reviewed chart revisions are published."),
    ).toBeVisible();
    const visible = await page.request.get(
      `/api/v1/charts/${chart}/${finalDate}`,
    );
    expect(visible.status()).toBe(200);
    const edition = await visible.json();
    expect(edition.status).toBe("corrected");
    expect(edition.editionId).not.toBe(published.get(chart));
    expect(edition.items[0].streams.combined).toBe(
      chart === "ender-hot-100" ? "48" : "71",
    );
  }
});

test("mobile administration exposes semantic navigation, keyboard skip and sign-out", async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/admin/login");
  await signIn(page);
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await skip.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#admin-main")).toBeFocused();
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.press("Enter");
  await expect(
    page.getByRole("navigation", { name: "Administration" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Anomalies", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Anomaly review" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await menu.press("Enter");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  expect((await page.request.get("/api/v1/admin/overview")).status()).toBe(401);
});

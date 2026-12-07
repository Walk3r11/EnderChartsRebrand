import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { expect, test, type Page } from "@playwright/test";

async function audit(page: Page) {
  const path = process.env.PHASE9_AXE_PATH;
  if (!path) return;
  await page.evaluate(await readFile(path, "utf8"));
  const issues = await page.evaluate(async () => {
    const { axe } = window as unknown as {
      axe: {
        run(options: { runOnly: { type: string; values: string[] } }): Promise<{
          violations: { id: string; nodes: { target: string[] }[] }[];
        }>;
      };
    };
    const result = await axe.run({
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
      },
    });
    return result.violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.slice(0, 8).map(({ target }) => target),
    }));
  });
  expect(issues).toEqual([]);
}

async function screenshot(page: Page, file: string) {
  const dir = process.env.PHASE9_ARTIFACT_DIR;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({
    path: join(dir, file + ".png"),
    fullPage: false,
    animations: "disabled",
  });
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

test("public navigation, search, archive and narrow layouts", async ({
  page,
}, info) => {
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: "EnderCharts", level: 1 }),
  ).toBeVisible();
  await expectNoOverflow(page);
  const skip = page.getByRole("link", { name: "Skip to content" });
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  await audit(page);
  await screenshot(page, "public-home-" + info.project.name);

  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Ender Hot 100" }).click();
  await expect(
    main.getByRole("heading", { name: "Ender Hot 100", level: 1 }),
  ).toBeVisible();
  await expectNoOverflow(page);
  await audit(page);
  await screenshot(page, "hot-100-" + info.project.name);

  await nav.getByRole("link", { name: "Archive", exact: true }).click();
  await expect(
    main.getByRole("heading", { name: "Chart archive", level: 1 }),
  ).toBeVisible();
  await expectNoOverflow(page);
  await audit(page);

  await nav.getByRole("link", { name: "Search", exact: true }).click();
  await expect(
    main.getByRole("searchbox", { name: "Artist, song, album or EP" }),
  ).toBeVisible();
  await expectNoOverflow(page);
  await audit(page);
});

test("recovery forms omit secrets from navigation and identify validation errors", async ({
  page,
}, info) => {
  const token = "phase9-ui-only-recovery-fixture";
  const chosenPassword = "A long browser fixture password";
  let forwardedToken = false;
  const email = "phase9-recovery@example.test";
  await page.route("**/api/auth/request-password-reset", async (route) => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    expect(new URL(request.url()).search).toBe("");
    expect(request.postDataJSON()).toEqual({ email });
    await route.fulfill({ json: { status: true } });
  });
  await page.route("**/api/auth/reset-password", async (route) => {
    const request = route.request();
    const form = request.postDataJSON() as {
      token?: string;
      newPassword?: string;
    };
    forwardedToken =
      request.method() === "POST" &&
      new URL(request.url()).search === "" &&
      form.token === token &&
      form.newPassword === chosenPassword;
    await route.fulfill({ json: { status: true } });
  });

  await page.goto("/admin/login");
  await expect(
    page.getByRole("heading", { name: "Operator sign in" }),
  ).toBeVisible();
  await expect(page.locator("main form")).toHaveAttribute("method", "post");
  await audit(page);
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(
    page.getByRole("heading", { name: "Request a password reset" }),
  ).toBeVisible();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toContainText(
    "If the address can receive reset mail",
  );
  await audit(page);

  const response = await page.goto("/admin/reset-password#token=" + token);
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response?.headers()["cache-control"]).toContain("no-store");
  await expect(page).toHaveURL(/\/admin\/reset-password$/);
  await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
  await expect(page.locator("main form")).toHaveAttribute("method", "post");
  await audit(page);
  await expectNoOverflow(page);
  await screenshot(page, "recovery-reset-" + info.project.name);

  await page.getByLabel("New password", { exact: true }).fill(chosenPassword);
  const repeat = page.getByLabel("Repeat password");
  await repeat.fill("A different fixture password");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(repeat).toBeFocused();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "Enter the same password",
  );
  await repeat.fill(chosenPassword);
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByRole("status")).toContainText("Password updated");
  expect(forwardedToken).toBe(true);
});

test("public navigation remains usable over a throttled connection", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "mobile",
    "Slow-network coverage runs on the mobile profile.",
  );
  const connection = await page.context().newCDPSession(page);
  await connection.send("Network.enable");
  await connection.send("Network.emulateNetworkConditions", {
    offline: false,
    connectionType: "cellular3g",
    latency: 400,
    downloadThroughput: 160_000,
    uploadThroughput: 70_000,
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page
      .getByRole("main")
      .getByRole("heading", { level: 1, name: "EnderCharts", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Methodology", exact: true })
    .click();
  await expect(
    page.getByRole("main").getByRole("heading", { level: 1 }),
  ).toContainText("Methodology");
  await expectNoOverflow(page);
});

test("staff challenge prevents premature access and sessions can be revoked", async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.skip(
    info.project.name !== "desktop",
    "The staff fixture is reserved for the desktop stateful flow.",
  );
  const email = process.env.PHASE9_STAFF_EMAIL;
  const passwordFile = process.env.PHASE9_STAFF_PASSWORD_FILE;
  const verificationFile = process.env.PHASE9_STAFF_CODE_FILE;
  test.skip(
    !email || !passwordFile || !verificationFile,
    "Configure an isolated staff account, password file and a fresh verification code file.",
  );
  const password = (await readFile(passwordFile!, "utf8")).trim();
  const code = (await readFile(verificationFile!, "utf8")).trim();

  async function signIn(target: Page) {
    await target.goto("/admin/login");
    await target.getByLabel("Email address").fill(email!);
    await target.getByLabel("Password", { exact: true }).fill(password);
    await target.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(target).toHaveURL(/\/admin\/verify$/);
  }

  await signIn(page);
  await page.goto("/admin/security");
  await expect(page).toHaveURL(/\/admin\/verify$/);
  expect([401, 403, 428]).toContain(
    (await page.request.get("/api/v1/admin/overview")).status(),
  );
  await expect(
    page.getByRole("heading", { name: "Verify operator sign in" }),
  ).toBeVisible();
  await audit(page);
  await screenshot(page, "staff-challenge");

  const input = page.getByLabel("Verification code");
  await input.fill("fixture-invalid");
  await page.getByRole("button", { name: "Verify identity" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "That code could not be verified",
  );
  await input.fill(code);
  await page.getByRole("button", { name: "Verify identity" }).click();
  await expect(page).toHaveURL(/\/admin$/);

  const secondary = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    ignoreHTTPSErrors: baseURL?.startsWith("https:") ?? false,
  });
  try {
    const second = await secondary.newPage();
    await signIn(second);

    await page.goto("/admin/security");
    await expect(
      page.getByRole("heading", { name: "Account security" }),
    ).toBeVisible();
    await expect(page.getByText("This browser")).toBeVisible();
    await audit(page);
    await screenshot(page, "staff-security");
    await page
      .getByRole("button", { name: /^Revoke session from / })
      .first()
      .click();
    await page.getByRole("button", { name: "Confirm revocation" }).click();
    await expect(
      page.getByText("Session revoked.", { exact: true }),
    ).toBeVisible();
    expect(
      (await secondary.request.get("/api/auth/staff/status")).status(),
    ).toBe(401);

    await page.route(
      "**/api/v1/me/sessions",
      async (route) => {
        await route.fulfill({ status: 428, json: { statusCode: 428 } });
      },
      { times: 1 },
    );
    await page.reload();
    const stepUp = page.getByRole("dialog", { name: "Verify your identity" });
    await expect(stepUp).toBeVisible();
    await expect(stepUp.getByLabel("Verification code")).toBeFocused();
    await audit(page);
    await page.keyboard.press("Escape");
    await expect(stepUp).toBeHidden();
    await page.reload();

    await page.getByRole("button", { name: "Sign out everywhere" }).click();
    await page
      .getByRole("button", { name: "Confirm sign out everywhere" })
      .click();
    await expect(page).toHaveURL(/\/admin\/login$/);
    expect((await page.request.get("/api/v1/me/sessions")).status()).toBe(401);
  } finally {
    await secondary.close();
  }
});

test("public song details, artist and release retain an accessible history alternative", async ({
  page,
}, info) => {
  await page.goto("/charts/ender-hot-100");
  const main = page.getByRole("main");
  const song = main.locator('.ec-ranking-list a[href^="/songs/"]').first();
  await song.click();
  await expect(page).toHaveURL(/\/songs\/[0-9a-f-]+$/);
  const summary = main.getByText("View exact streaming counts", {
    exact: true,
  });
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(main.locator(".pub-history-exact")).toHaveAttribute("open", "");
  await expect(main.locator(".pub-history-exact table")).toBeVisible();
  await expectNoOverflow(page);
  await audit(page);
  await screenshot(page, "song-history-" + info.project.name);

  await main.locator('a[href^="/artists/"]').first().click();
  await expect(page).toHaveURL(/\/artists\/[0-9a-f-]+$/);
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  await expectNoOverflow(page);
  await audit(page);

  await page.goto("/charts/ender-200");
  await main
    .locator(
      '.ec-ranking-list a[href^="/releases/"], .ec-ranking-list a[href^="/release-families/"]',
    )
    .first()
    .click();
  await expect(page).toHaveURL(/\/(?:releases|release-families)\/[0-9a-f-]+$/);
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  await expectNoOverflow(page);
  await audit(page);
});

test("real operator pages preserve keyboard access and reflow", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop",
    "One real login is reused across responsive widths.",
  );
  const email = process.env.PHASE9_PREVIEW_EMAIL;
  const password = process.env.PHASE9_PREVIEW_PASSWORD;
  test.skip(
    !email || !password,
    "Set the isolated preview operator credentials.",
  );
  await page.goto("/admin/login");
  await page.getByLabel("Email address").fill(email!);
  await page.getByLabel("Password", { exact: true }).fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  const main = page.getByRole("main");
  const routes = [
    "/admin",
    "/admin/artists",
    "/admin/tracks",
    "/admin/releases",
    "/admin/intake",
    "/admin/imports",
    "/admin/collection",
    "/admin/charts",
    "/admin/anomalies",
    "/admin/users",
  ];
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 820, height: 1180 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const path of routes) {
      await page.goto(path);
      await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(
        main.getByRole("status").filter({ hasText: /^Loading/ }),
      ).toHaveCount(0);
      await expectNoOverflow(page);
      await audit(page);
      if (path === "/admin" || path === "/admin/collection")
        await screenshot(
          page,
          (path === "/admin" ? "operator-overview-" : "operator-collection-") +
            viewport.width,
        );
    }
  }

  const skip = page.getByRole("link", { name: "Skip to main content" });
  await skip.focus();
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Close menu" }),
  ).toHaveAttribute("aria-expanded", "true");
  await audit(page);
});

test("HTML security headers allow framework hydration and retain private reset policy", async ({
  page,
  request,
}, info) => {
  test.skip(
    info.project.name !== "desktop",
    "The headers apply to every browser profile.",
  );
  await page.addInitScript(() => {
    const output: string[] = [];
    Object.defineProperty(window, "phase9PolicyViolations", { value: output });
    document.addEventListener("securitypolicyviolation", (event) => {
      output.push(event.violatedDirective);
    });
  });
  const response = await page.goto("/admin/login");
  const headers = response?.headers();
  const policy = headers?.["content-security-policy"] ?? "";
  for (const rule of [
    "default-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "script-src-attr 'none'",
  ])
    expect(policy).toContain(rule);
  if (process.env.PHASE9_EXPECT_PRODUCTION === "1")
    expect(policy).not.toContain("'unsafe-eval'");
  expect(headers?.["x-content-type-options"]).toBe("nosniff");
  expect(headers?.["x-frame-options"]).toBe("DENY");
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeEnabled();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { phase9PolicyViolations: string[] })
          .phase9PolicyViolations,
    ),
  ).toEqual([]);

  const reset = await request.get("/admin/reset-password");
  expect(reset.headers()["referrer-policy"]).toBe("no-referrer");
  expect(reset.headers()["cache-control"]).toContain("no-store");
  const invite = await request.get("/admin/accept-invitation");
  expect(invite.headers()["referrer-policy"]).toBe("no-referrer");
  expect(invite.headers()["cache-control"]).toContain("no-store");
});

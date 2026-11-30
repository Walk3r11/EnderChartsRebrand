import { randomUUID } from "node:crypto";
import process from "node:process";
import { expect, test, type Page } from "@playwright/test";

const adminApi = "/api/v1/admin/artwork";

async function signIn(page: Page, origin: string) {
  const email = process.env.ARTWORK_TEST_EMAIL;
  const password = process.env.ARTWORK_TEST_PASSWORD;
  if (!email || !password)
    throw new Error("Set ARTWORK_TEST_EMAIL and ARTWORK_TEST_PASSWORD.");
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin },
    data: { email, password },
  });
  expect(response.status(), "Fixture operator sign-in must succeed").toBe(200);
}

async function localJpeg(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1450;
    canvas.height = 940;
    const brush = canvas.getContext("2d");
    if (!brush) throw new Error("Browser canvas is unavailable");
    const paint = brush.createLinearGradient(0, 0, 960, 940);
    paint.addColorStop(0, "#382c67");
    paint.addColorStop(1, "#e49a59");
    brush.fillStyle = paint;
    brush.fillRect(0, 0, 1450, 940);
    return canvas.toDataURL("image/jpeg", 0.88).split(",")[1] ?? "";
  });
  return {
    name: "fictional-browser.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(data, "base64"),
  };
}

test("operator crops and approves artwork and a guest receives responsive variants", async ({
  page,
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Artwork base URL is unavailable.");
  const suffix = randomUUID().slice(0, 8);
  const slug = `artwork-browser-${suffix}`;
  const artistName = `Artwork Browser Fixture ${suffix}`;
  await signIn(page, baseURL);
  const create = await page.request.post("/api/v1/admin/catalog/artists", {
    headers: { origin: baseURL },
    data: { slug, displayName: artistName, publish: true },
  });
  expect(create.status(), await create.text()).toBe(201);
  const { id: artistId } = (await create.json()) as { id: string };
  const viewport = page.viewportSize();
  const guest = await browser.newContext({
    baseURL,
    ...(viewport ? { viewport } : {}),
  });
  let artworkId: string | undefined;
  try {
    await page.goto("/admin/artists");
    await page
      .getByRole("searchbox", { name: "Search artists" })
      .fill(artistName);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("button", { name: new RegExp(artistName) }).click();
    await page.getByText("Profile photograph", { exact: true }).click();
    await page.getByText("Add artwork", { exact: true }).click();
    const upload = page.getByLabel("Choose profile photograph");
    await upload.setInputFiles(await localJpeg(page));
    await expect(
      page.getByRole("img", { name: "Profile photograph crop preview" }),
    ).toBeVisible();
    await page.getByRole("slider", { name: "Crop zoom" }).press("ArrowRight");
    const uploadResult = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `${adminApi}/uploads`,
      { timeout: 20_000 },
    );
    await page.getByRole("button", { name: "Upload for approval" }).click();
    const uploaded = await uploadResult;
    expect(uploaded.status(), await uploaded.text()).toBe(201);
    const receipt = (await uploaded.json()) as { id: string; width: number };
    artworkId = receipt.id;
    expect(receipt.width).toBeGreaterThan(640);
    expect(receipt.width).toBeLessThan(940);
    const pending = page
      .getByRole("listitem")
      .filter({ hasText: "Awaiting approval" });
    await expect(pending).toBeVisible();
    const preview = pending.getByRole("img", {
      name: "Awaiting approval profile photograph preview",
    });
    await expect(preview).toBeVisible();
    const staged = await preview.getAttribute("src");
    expect(staged).toBe(`${adminApi}/${artworkId}/preview/320/webp`);
    const image = `/api/v1/artwork/${artworkId}`;
    expect((await guest.request.get(`${image}/320/webp`)).status()).toBe(404);
    expect(
      (
        await guest.request.get(`${adminApi}/${artworkId}/preview/320/webp`)
      ).status(),
    ).toBe(401);

    await pending
      .getByLabel("Display rights reference")
      .fill("Fictional browser fixture rights");
    await pending
      .getByLabel("Confirm permission for public display and resizing")
      .check();
    await pending.getByRole("button", { name: "Approve artwork" }).click();
    await expect(
      page.getByText("Profile photograph approved.", { exact: true }),
    ).toBeVisible();
    const publicPage = await guest.newPage();
    await publicPage.goto(`/artists/${artistId}`);
    const publicPhoto = publicPage.getByRole("img", {
      name: `Artwork for ${artistName}`,
      exact: true,
    });
    await expect(publicPhoto).toBeVisible();
    const rendition = publicPhoto.locator("img");
    await expect
      .poll(() =>
        rendition.evaluate(
          (element) => (element as HTMLImageElement).naturalWidth,
        ),
      )
      .toBeGreaterThan(0);
    await expect(
      publicPhoto.locator('source[type="image/avif"]'),
    ).toHaveAttribute(
      "srcset",
      `${image}/320/avif 320w, ${image}/640/avif 640w, ${image}/1280/avif ${receipt.width}w`,
    );
    await expect(rendition).toHaveAttribute("src", `${image}/320/webp`);
    expect(
      (await guest.request.get(`${image}/640/avif`)).headers()["content-type"],
    ).toBe("image/avif");

    await page
      .getByRole("button", { name: "Remove artwork", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirm removal", exact: true })
      .click();
    await expect(
      page.getByText("Profile photograph removed.", { exact: true }),
    ).toBeVisible();
    expect((await guest.request.get(`${image}/320/webp`)).status()).toBe(404);
    await publicPage.reload();
    await expect(
      publicPage.getByRole("img", {
        name: `Artwork unavailable for ${artistName}`,
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    await guest.close();
    try {
      if (artworkId)
        await page.request.delete(`${adminApi}/${artworkId}`, {
          headers: { origin: baseURL },
          data: { confirmed: true },
        });
    } finally {
      await page.request.patch(`/api/v1/admin/catalog/artists/${artistId}`, {
        headers: { origin: baseURL },
        data: { archive: true },
      });
    }
  }
});

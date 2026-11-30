import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import process from "node:process";
import { URLSearchParams } from "node:url";

const requireApi = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
);
const sharp = requireApi("sharp");

const origin =
  process.env.ARTWORK_PREVIEW_ORIGIN ?? process.env.AUTH_PUBLIC_ORIGIN;
const email = process.env.ARTWORK_PREVIEW_EMAIL;
const password = process.env.ARTWORK_PREVIEW_PASSWORD;
const artwork = "/api/v1/admin/artwork";
const catalog = "/api/v1/admin/catalog";

const themes = {
  harbour: ["#190e26", "#743957", "#d56c74", "#f9d3a0", "#243144"],
  relay: ["#17121a", "#563842", "#bd663f", "#ffd692", "#774e2e"],
  ferry: ["#0e1a24", "#244653", "#5e7779", "#f2b88b", "#11252b"],
  station: ["#1c142b", "#523056", "#8b545d", "#f3bd8c", "#241829"],
  signal: ["#102026", "#203944", "#4d8682", "#eed8a1", "#152823"],
  aerodrome: ["#1c1229", "#5b3355", "#b66c86", "#ffce99", "#4e3952"],
};

function sky(theme) {
  const [night, dusk, haze, light, water] = theme;
  return `
    <defs>
      <linearGradient id="sky" x2="0" y2="1">
        <stop stop-color="${night}"/><stop offset=".49" stop-color="${dusk}"/>
        <stop offset=".76" stop-color="${haze}"/><stop offset="1" stop-color="${water}"/>
      </linearGradient>
      <linearGradient id="water" x2="0" y2="1">
        <stop stop-color="${water}"/><stop offset="1" stop-color="${night}"/>
      </linearGradient>
      <linearGradient id="light" x2=".68" y2="1">
        <stop stop-color="#fff3d0"/><stop offset="1" stop-color="${light}"/>
      </linearGradient>
      <radialGradient id="halo">
        <stop stop-color="${light}" stop-opacity=".72"/>
        <stop offset="1" stop-color="${light}" stop-opacity="0"/>
      </radialGradient>
      <filter id="grain">
        <feTurbulence type="fractalNoise" baseFrequency=".64" numOctaves="2" seed="17" stitchTiles="stitch"/>
        <feColorMatrix type="saturate" values="0"/>
      </filter>
    </defs>`;
}

function coast(theme, tower) {
  const [night, , haze, light, water] = theme;
  const glow = `M0 690C210 505 340 550 489 614S810 747 1024 588 L1024 1024H0Z`;
  let waterLines = "";
  let lights = "";
  for (let index = 0; index < 33; index += 1) {
    const y = 699 + index * 9;
    const x = 226 + ((index * 113) % 430);
    const length = 31 + ((index * 19) % 75);
    waterLines += `<path d="M${x} ${y}q${length / 2} -3 ${length} 0" stroke="${light}" opacity="${(20 - index / 2) / 100}"/>`;
  }
  for (let index = 0; index < 13; index += 1) {
    const x = 47 + ((index * 127) % 890);
    const y = 94 + ((index * 61) % 230);
    lights += `<circle cx="${x}" cy="${y}" r="${index % 3 ? 1 : 2}" fill="${light}" opacity=".75"/>`;
  }
  return `
    <rect width="1024" height="1024" fill="url(#sky)"/>
    ${lights}
    <circle cx="602" cy="412" r="291" fill="url(#halo)"/>
    <circle cx="602" cy="411" r="137" fill="url(#light)"/>
    <path d="M0 710 124 583 243 551 294 592 382 572 476 644 553 669 634 646 719 679 810 599 896 620 1024 558V1024H0Z" fill="${haze}" opacity=".91"/>
    <path d="${glow}" fill="${water}" opacity=".72"/>
    <path d="M0 668Q239 684 512 680T1024 665V1024H0Z" fill="url(#water)"/>
    ${waterLines}
    ${
      tower
        ? `
      <path d="M0 804 90 782 159 704 255 718 307 685 381 749 462 755 514 827 0 887Z" fill="${night}"/>
      <path d="M185 734 203 552H227L250 734Z" fill="${night}"/>
      <path d="M202 558v-18h27v18zM193 540l23-16 20 16z" fill="${night}"/>
      <path d="M206 541h18v11h-18z" fill="${light}"/>
      <path d="M217 546 633 470 619 502Z" fill="${light}" opacity=".26"/>`
        : `
      <path d="M0 825 195 790 418 795 717 840 1024 914V1024H0Z" fill="${night}"/>
      <path d="M276 735h186l-25 25H301Z" fill="${night}"/>
      <path d="M303 735v-27h81l20 27m-65-27v-19h28v19" fill="${night}"/>
      <path d="M315 718h7m13 0h7m13 0h7" stroke="${light}" stroke-width="5"/>
      <path d="M510 733c62 4 171 7 285 2" stroke="${light}" opacity=".44"/>`
    }
  `;
}

function orbit(theme) {
  const [night, dusk, haze, light] = theme;
  return `
    <rect width="1024" height="1024" fill="url(#sky)"/>
    <circle cx="506" cy="518" r="377" fill="url(#halo)"/>
    <g transform="rotate(-23 512 512)">
      <ellipse cx="512" cy="518" rx="441" ry="171" fill="none" stroke="${light}" stroke-width="4" opacity=".53"/>
      <ellipse cx="512" cy="518" rx="441" ry="219" fill="none" stroke="${haze}" stroke-width="16"/>
      <ellipse cx="512" cy="518" rx="468" ry="261" fill="none" stroke="${light}" stroke-width="2" opacity=".54"/>
      <circle cx="510" cy="515" r="177" fill="url(#light)"/>
      <path d="M333 514a177 177 0 0 0 354 0c-44 79-277 86-354 0Z" fill="${dusk}" opacity=".65"/>
      <path d="M73 512c-3 92 172 167 439 170 252 3 438-76 442-159" fill="none" stroke="${night}" stroke-width="35"/>
      <path d="M73 512c-3 92 172 167 439 170 252 3 438-76 442-159" fill="none" stroke="${light}" stroke-width="3" opacity=".65"/>
      <circle cx="769" cy="326" r="21" fill="${light}"/>
      <circle cx="188" cy="752" r="8" fill="${light}"/>
    </g>
  `;
}

function portrait(theme) {
  const [night, dusk, haze, light] = theme;
  return `
    <rect width="1024" height="1024" fill="${night}"/>
    <circle cx="526" cy="433" r="453" fill="url(#halo)"/>
    <path d="M41 1024C99 815 213 738 360 703l77-55 156-8 79 52c168 49 234 153 317 332Z" fill="${night}"/>
    <path d="M440 625c7 65-10 97-71 126 78 83 194 84 282-18-44-10-75-77-72-123Z" fill="${haze}"/>
    <path d="M323 479c-62-51-47-179 14-220 19-109 179-144 269-94 118 23 147 121 122 236-6 89-54 142-120 213-63 70-215 11-285-135Z" fill="${night}"/>
    <path d="M396 328c71 3 123-38 158-97 18 58 76 72 112 162l-18 53 16 66-24 22-30 60c-35 51-95 84-144 50-38-28-68-85-87-144-48-1-54-80-32-105 17-10 31 9 49 30Z" fill="url(#light)"/>
    <path d="M555 234c18 59 72 80 108 158l-17 25-43-30-41 15-34 103 43 28-20 107c-29 18-61 19-85 4-42-31-70-89-87-144l17-75v-97c67-3 123-38 159-94Z" fill="${haze}" opacity=".54"/>
    <path d="M405 443q57-31 103-11m42-12q39-31 87-11" stroke="${dusk}" stroke-width="9" stroke-linecap="round" fill="none"/>
    <path d="M428 458q28-14 55-3m89-11q21-14 47-10m-122 142q38 9 76-16" stroke="${night}" stroke-width="6" stroke-linecap="round" fill="none"/>
    <path d="M377 478c-10 53-38 92-44 172-34-63-52-180 18-247m310 30c16 101 5 157-29 224 81-34 84-129 67-223" fill="${night}"/>
    <circle cx="391" cy="541" r="14" fill="none" stroke="${light}" stroke-width="7"/>
    <path d="M258 844c83-39 123-66 153-104m264 8c37 85 82 296 71 275" stroke="${dusk}" stroke-width="4" fill="none"/>
  `;
}

async function fixtureImage(themeName, scene) {
  const theme = themes[themeName];
  const isBanner = scene === "banner";
  const fragment =
    scene === "portrait"
      ? portrait(theme)
      : scene === "orbit"
        ? orbit(theme)
        : coast(theme, scene !== "ferry");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${isBanner ? 1536 : 1440}" height="${isBanner ? 512 : 1440}" viewBox="${isBanner ? "0 344 1024 341.33" : "0 0 1024 1024"}">
    ${sky(theme)}${fragment}<rect width="1024" height="1024" filter="url(#grain)" opacity=".11"/>
  </svg>`;
  return sharp(Buffer.from(svg))
    .withExif({
      IFD0: { ImageDescription: "Fictional artwork fixture source" },
    })
    .jpeg({ quality: 88 })
    .toBuffer();
}

async function request(path, init, expected = 200) {
  const response = await fetch(origin + path, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(25_000),
  });
  assert.equal(response.status, expected, `${init?.method ?? "GET"} ${path}`);
  return response;
}

let cookies;

async function signIn() {
  const response = await request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  cookies = response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0]);
  assert.ok(cookies.length, "Fixture login must return a session cookie");
}

function authHeaders(contentType) {
  return {
    cookie: cookies.join("; "),
    origin,
    ...(contentType ? { "content-type": contentType } : {}),
  };
}

async function exactly(endpoint, field, name, slug, optional = false) {
  const { items } = await (
    await request(`${catalog}/${endpoint}?q=${encodeURIComponent(name)}`, {
      headers: authHeaders(),
    })
  ).json();
  const matches = items.filter(
    (row) => row[field] === name && row.slug === slug,
  );
  assert.ok(
    matches.length === 1 || (optional && matches.length === 0),
    `Expected one fictional catalogue record for ${name}`,
  );
  return matches[0];
}

async function ensureSingle(artist) {
  const title = "Night Ferry";
  const existing = await exactly(
    "releases",
    "title",
    title,
    "fictional-night-ferry-single",
    true,
  );
  if (existing) return existing;
  return (
    await request(
      catalog + "/releases/register",
      {
        method: "POST",
        headers: authHeaders("application/json"),
        body: JSON.stringify({
          title,
          slug: "fictional-night-ferry-single",
          kind: "SINGLE",
          releaseDate: "2026-01-17",
          artistIds: [artist.id],
          publish: true,
          newFamily: {
            title,
            slug: "fictional-night-ferry-family",
            publish: true,
          },
          tracks: [
            {
              disc: 1,
              position: 1,
              newTrack: {
                title,
                slug: "fictional-night-ferry-song",
                publish: true,
              },
            },
          ],
        }),
      },
      201,
    )
  ).json();
}

async function checkVariant(id, width, format, aspect) {
  const response = await request(`/api/v1/artwork/${id}/${width}/${format}`);
  assert.equal(response.headers.get("content-type"), `image/${format}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (format === "avif") assert.equal(bytes.toString("ascii", 8, 12), "avif");
  const {
    width: measured,
    height,
    exif,
    iptc,
    xmp,
  } = await sharp(bytes).metadata();
  assert.equal(measured, width);
  assert.ok(
    Math.abs(height - width / aspect) <= 1,
    "Use the expected crop ratio",
  );
  assert.equal(
    exif ?? iptc ?? xmp,
    undefined,
    "Upload metadata must be absent",
  );
  return response.headers.get("etag");
}

async function seed(target, theme, scene) {
  const search = new URLSearchParams(target).toString();
  const listing = await (
    await request(artwork + "?" + search, { headers: authHeaders() })
  ).json();
  let active = listing.items.find(({ status }) => status === "active");
  if (!active) {
    const bytes = await fixtureImage(theme, scene);
    assert.ok(
      (await sharp(bytes).metadata()).exif,
      "Source fixture includes metadata",
    );
    const crop =
      scene === "banner"
        ? "&x=0.03125&y=0.03125&w=0.9375&h=0.9375"
        : "&x=0.025&y=0.025&w=0.95&h=0.95";
    const staged = await (
      await request(
        artwork + "/uploads?" + search + crop,
        {
          method: "POST",
          headers: authHeaders("application/octet-stream"),
          body: bytes,
        },
        201,
      )
    ).json();
    assert.equal(staged.status, "staged");
    await request(`/api/v1/artwork/${staged.id}/320/webp`, {}, 404);
    const previewPath = artwork + `/${staged.id}/preview/320/webp`;
    await request(previewPath, {}, 401);
    const preview = await request(previewPath, {
      headers: authHeaders(),
    });
    assert.match(
      preview.headers.get("cache-control") ?? "",
      /private.*no-store/,
    );
    active = await (
      await request(artwork + `/${staged.id}/approve`, {
        method: "POST",
        headers: authHeaders("application/json"),
        body: JSON.stringify({
          confirmed: true,
          rightsRef:
            "Original fictional illustration created for the isolated EnderCharts artwork demo. Approved for preview display.",
        }),
      })
    ).json();
    assert.equal(active.status, "active");
  }
  const aspect = scene === "banner" ? 3 : 1;
  const tag = await checkVariant(active.id, 320, "webp", aspect);
  for (const width of [320, 640, 1280]) {
    await checkVariant(active.id, width, "avif", aspect);
    if (width !== 320) await checkVariant(active.id, width, "webp", aspect);
  }
  assert.ok(tag, "Public artwork must include a validator");
  await request(
    `/api/v1/artwork/${active.id}/320/webp`,
    { headers: { "if-none-match": tag } },
    304,
  );
  console.log(`Verified ${target.kind} ${target.slot} variants.`);
  return active.id;
}

async function screenshot(output, artist, ep) {
  const requireWeb = createRequire(
    new URL("../apps/web/package.json", import.meta.url),
  );
  const { chromium } = requireWeb("@playwright/test");
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch();
  try {
    const desktop = await browser.newPage({
      viewport: { width: 1440, height: 1110 },
      deviceScaleFactor: 1,
    });
    await desktop.goto(origin + `/artists/${artist.id}`);
    await desktop
      .getByRole("heading", { name: artist.displayName, exact: true })
      .waitFor();
    await desktop
      .locator(".pub-detail picture img")
      .first()
      .evaluate((element) => element.decode());
    await desktop.screenshot({
      path: resolve(output, "phase8-public-artist.png"),
      animations: "disabled",
    });

    const mobile = await browser.newPage({
      viewport: { width: 430, height: 932 },
      deviceScaleFactor: 1,
      isMobile: true,
      hasTouch: true,
    });
    await mobile.goto(origin + `/releases/${ep.id}`);
    await mobile
      .getByRole("heading", { name: ep.title, exact: true })
      .waitFor();
    const cover = mobile.locator(".pub-detail picture img").first();
    await cover.evaluate((element) => element.decode());
    assert.match(
      await cover.evaluate((element) => element.currentSrc),
      /\/api\/v1\/artwork\/[\da-f-]+\/\d+\/avif$/,
    );
    await mobile.screenshot({
      path: resolve(output, "phase8-public-release-mobile.png"),
      animations: "disabled",
    });

    await desktop.context().addCookies(
      cookies.map((entry) => {
        const separator = entry.indexOf("=");
        return {
          name: entry.slice(0, separator),
          value: entry.slice(separator + 1),
          url: origin,
          httpOnly: true,
        };
      }),
    );
    await desktop.goto(origin + "/admin/artists");
    await desktop
      .getByRole("button", { name: artist.displayName, exact: true })
      .click();
    const panel = desktop.locator("#artist-artwork");
    await panel
      .locator("summary")
      .filter({ hasText: /^Profile photograph$/ })
      .click();
    await panel
      .locator("summary")
      .filter({ hasText: /^Profile banner$/ })
      .click();
    await panel.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    await panel
      .getByAltText("Approved profile photograph preview")
      .evaluate((element) => element.decode());
    await panel
      .getByAltText("Approved profile banner preview")
      .evaluate((element) => element.decode());
    await desktop.screenshot({
      path: resolve(output, "phase8-admin-artwork.png"),
      animations: "disabled",
    });

    const photograph = panel.locator(".media-slot").first();
    await photograph.getByText("Upload replacement", { exact: true }).click();
    await photograph.getByLabel("Choose profile photograph").setInputFiles({
      name: "fictional-profile-replacement.jpg",
      mimeType: "image/jpeg",
      buffer: await fixtureImage("aerodrome", "portrait"),
    });
    const zoom = photograph.getByLabel("Crop zoom");
    await zoom.press("ArrowRight");
    assert.equal(await zoom.inputValue(), "101");
    await photograph
      .locator(".media-crop")
      .evaluate((element) => element.scrollIntoView({ block: "center" }));
    await desktop.screenshot({
      path: resolve(output, "phase8-admin-crop.png"),
      animations: "disabled",
    });
  } finally {
    await browser.close();
  }
}

assert.ok(
  /^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(origin ?? ""),
  "Use an isolated loopback artwork preview",
);
assert.ok(
  /^[a-z\d._+-]+@example\.test$/i.test(email ?? "") && password?.length >= 12,
  "Configure a fictional preview operator account",
);
const arguments_ = process.argv.slice(2);
assert.ok(
  arguments_.length === 0 ||
    (arguments_.length === 2 && arguments_[0] === "--screenshots"),
  "Usage: artwork-preview-seed.mjs [--screenshots directory]",
);

await signIn();
const artist = await exactly(
  "artists",
  "displayName",
  "Desk Lanterns",
  "fictional-artist-1",
);
const secondArtist = await exactly(
  "artists",
  "displayName",
  "Paper Aerodrome",
  "fictional-artist-2",
);
const ep = await exactly(
  "releases",
  "title",
  "Lunar Harbour",
  "fictional-release-1",
);
const album = await exactly(
  "releases",
  "title",
  "Lunar Relay",
  "fictional-release-2",
);
const secondAlbum = await exactly(
  "releases",
  "title",
  "Midnight Harbour",
  "fictional-release-21",
);
const family = await exactly(
  "release-families",
  "title",
  "Lunar Harbour",
  "fictional-family-1",
);
const song = await exactly(
  "tracks",
  "title",
  "Northbound · Lunar Harbour",
  "fictional-song-1",
);
const inheritedSong = await exactly(
  "tracks",
  "title",
  "Afterlight · Lunar Harbour",
  "fictional-song-2",
);
const single = await ensureSingle(artist);
assert.deepEqual([ep.kind, album.kind, single.kind], ["EP", "ALBUM", "SINGLE"]);

const photoId = await seed(
  { kind: "artist", id: artist.id, slot: "photo" },
  "harbour",
  "portrait",
);
const bannerId = await seed(
  { kind: "artist", id: artist.id, slot: "banner" },
  "harbour",
  "banner",
);
await seed(
  { kind: "artist", id: secondArtist.id, slot: "photo" },
  "aerodrome",
  "portrait",
);
await seed({ kind: "release", id: ep.id, slot: "cover" }, "harbour", "coast");
await seed({ kind: "release", id: album.id, slot: "cover" }, "relay", "orbit");
await seed(
  { kind: "release", id: secondAlbum.id, slot: "cover" },
  "station",
  "coast",
);
await seed({ kind: "release", id: single.id, slot: "cover" }, "ferry", "ferry");
const familyCover = await seed(
  { kind: "release-family", id: family.id, slot: "cover" },
  "station",
  "orbit",
);
await seed({ kind: "track", id: song.id, slot: "cover" }, "signal", "coast");

const published = await (await request(`/api/v1/artists/${artist.id}`)).json();
assert.equal(published.artworkRef, photoId);
assert.equal(published.artworkBannerRef, bannerId);
const inherited = await (
  await request(`/api/v1/tracks/${inheritedSong.id}`)
).json();
assert.equal(inherited.artworkRef, familyCover);
console.log(`Fictional artist: ${origin}/artists/${artist.id}`);
console.log(`EP: ${origin}/releases/${ep.id}`);
console.log(`Album: ${origin}/releases/${album.id}`);
console.log(`Single: ${origin}/releases/${single.id}`);

if (arguments_[0] === "--screenshots") {
  await screenshot(resolve(arguments_[1]), artist, ep);
  console.log(
    "Captured public artist, mobile release, administration and crop screenshots.",
  );
}

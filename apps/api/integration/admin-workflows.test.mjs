import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { URLSearchParams } from "node:url";
import { seedFictionalCatalog } from "../../../packages/chart-service/fixtures/scenario.mjs";
import { openApiFixture, openDatabase } from "./fixture.mjs";

const adminRoot = "/api/v1/admin";
let fixture;
let operator;
let ordinary;
let owner;
const mail = [];
const inputUrl = process.env.DATABASE_PHASE5_APP_TEST_URL;
const ownerUrl = process.env.DATABASE_PHASE5_TEST_URL;

before(async () => {
  fixture = await openApiFixture(inputUrl, "phase5-workflows", {
    fixtureOwnerUrl: ownerUrl,
    operatorMail: async (message) => {
      mail.push(message);
    },
  });
  owner = openDatabase(ownerUrl);
  operator = await fixture.provision({ role: "super_administrator" });
  ordinary = await fixture.provision();
});
after(async () => {
  await owner?.$disconnect();
  await fixture?.close();
});

function request(method, path, cookie = operator.cookie, body) {
  return fixture.request(method, path, { cookie, body });
}
async function ok(method, path, body, status = 200) {
  const response = await request(method, path, operator.cookie, body);
  assert.equal(response.statusCode, status, response.body);
  return response.json();
}

test("operator invitations are restricted, single-use and confer no publication grants", async () => {
  const path = adminRoot + "/users/invitations";
  assert.equal((await request("GET", path, ordinary.cookie)).statusCode, 403);
  const input = {
    email: `invited-${randomUUID()}@example.test`,
    name: "Invited Fixture",
    role: "administrator",
  };
  assert.equal(
    (await request("POST", path, ordinary.cookie, input)).statusCode,
    403,
  );
  assert.equal(
    (
      await request("POST", path, operator.cookie, {
        ...input,
        role: "super_administrator",
      })
    ).statusCode,
    400,
  );
  const receipt = await ok("POST", path, input, 201);
  assert.deepEqual(Object.keys(receipt).sort(), ["expiresAt", "id"]);
  const message = mail.find((item) => item.email === input.email);
  assert.ok(message);
  const link = new URL(message.url);
  assert.equal(link.pathname, "/admin/accept-invitation");
  const token = new URLSearchParams(link.hash.slice(1)).get("token");
  assert.ok(token);
  const password = randomBytes(24).toString("hex");
  const accept = () =>
    fixture.request("POST", "/api/v1/invitations/accept", {
      body: { token, password },
    });
  const acceptance = await Promise.all([accept(), accept()]);
  assert.deepEqual(
    acceptance.map((response) => response.statusCode).sort(),
    [201, 404],
  );
  const signIn = await fixture.signIn(input.email, password);
  assert.equal(signIn.statusCode, 200);
  const self = await request("GET", "/api/v1/me", fixture.cookieFrom(signIn));
  assert.ok(self.json().roles.includes("administrator"));
  assert.equal(self.json().permissions.includes("charts.publish"), false);
  const list = await ok("GET", path);
  assert.ok(list.items.find((row) => row.id === receipt.id)?.acceptedAt);
  assert.equal(JSON.stringify(list).includes(token), false);
});

test("chart workbench reviews exact correction revisions and rejects stale input", async () => {
  const seed = await seedFictionalCatalog(owner);
  const base = adminRoot + "/charts/ender-hot-100";
  await owner.$transaction([
    owner.track.updateMany({
      data: { publishedAt: new Date("2025-12-31T00:00:00.000Z") },
    }),
    owner.releaseFamily.updateMany({
      data: { publishedAt: new Date("2025-12-31T00:00:00.000Z") },
    }),
  ]);
  for (const [index, date] of seed.dates.slice(0, 3).entries()) {
    for (const [name, recording] of Object.entries(seed.recordings)) {
      await seed.put(
        recording,
        date,
        BigInt(100 + index * 100),
        `phase-five:${name}:${date}`,
      );
    }
  }
  const noRecordsDate = seed.dates[3];
  const incomplete = await ok(
    "POST",
    base + "/generate",
    { date: noRecordsDate },
    201,
  );
  assert.equal(incomplete.status, "incomplete");
  assert.equal(
    (
      await request("POST", base + "/publish", operator.cookie, {
        date: noRecordsDate,
        editionId: incomplete.editionId,
        reason: "Review attempt.",
        requestKey: randomUUID(),
      })
    ).statusCode,
    422,
  );

  const date = seed.dates[1];
  const draft = await ok("POST", base + "/generate", { date }, 201);
  const noGrant = await fixture.provision({ role: "administrator" });
  const publish = {
    date,
    editionId: draft.editionId,
    reason: "Reviewed complete fixture.",
    requestKey: randomUUID(),
  };
  assert.equal(
    (await request("POST", base + "/publish", noGrant.cookie, publish))
      .statusCode,
    403,
  );
  await ok("POST", base + "/publish", publish);
  const workbench = await ok("GET", base + "/workbench?date=" + date);
  assert.equal(
    workbench.revisions.find(({ isCurrent }) => isCurrent).id,
    draft.editionId,
  );

  const recording = seed.recordings.amberSpotify;
  const day = seed.days.find((item) => item.date === date);
  const slot = await owner.snapshotSlot.findUnique({
    where: {
      recordingId_boundaryId: {
        recordingId: recording,
        boundaryId: day.closingBoundaryId,
      },
    },
    include: { decisions: { orderBy: { sequence: "desc" }, take: 1 } },
  });
  const first = await seed.put(
    recording,
    date,
    225n,
    "phase-five-correction-one",
    { expectedDecisionId: slot.decisions[0].id },
  );
  const anchor = { fromDate: date, expectedEditionId: draft.editionId };
  const review = await ok("POST", base + "/correction-preview", anchor);
  assert.equal(review.changes.length, 1);
  assert.ok(review.previewDigest);
  await seed.put(recording, date, 240n, "phase-five-correction-two", {
    expectedDecisionId: first.decisionId,
  });
  const command = {
    ...anchor,
    expectedPreviewDigest: review.previewDigest,
    reason: "Reviewed replacement.",
    requestKey: randomUUID(),
  };
  assert.equal(
    (
      await request(
        "POST",
        base + "/reviewed-correction",
        operator.cookie,
        command,
      )
    ).statusCode,
    409,
  );
  const reviewed = await ok("POST", base + "/correction-preview", anchor);
  assert.notEqual(reviewed.previewDigest, review.previewDigest);
  command.expectedPreviewDigest = reviewed.previewDigest;
  const published = await ok("POST", base + "/reviewed-correction", command);
  assert.equal(
    published.editions[0].editionId,
    reviewed.changes[0].candidate.editionId,
  );
  assert.deepEqual(
    await ok("POST", base + "/reviewed-correction", command),
    published,
  );
  const publicChart = await fixture.request(
    "GET",
    "/api/v1/charts/ender-hot-100/" + date,
  );
  assert.equal(publicChart.json().editionId, published.editions[0].editionId);
  const overview = await ok("GET", adminRoot + "/overview");
  assert.equal(overview.catalog.trackedSongs, 3);
  assert.equal(overview.latest.date, date);
  assert.equal(typeof overview.latest.streams, "string");
  assert.equal(overview.recentPublications[0].status, "corrected");
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { publicCombinedHistory } from "../dist/charts/public.js";
import { openApiFixture, openDatabase } from "./fixture.mjs";

const ownerUrl = process.env.DATABASE_PHASE4_CHART_TEST_URL;
const runtimeUrl = process.env.DATABASE_PHASE4_CHART_APP_TEST_URL;

test(
  "Phase 4 charts, catalog, manual observations, and corrected publication through the API",
  { skip: !ownerUrl || !runtimeUrl, timeout: 60_000 },
  async (t) => {
    const { close, request, provision } = await openApiFixture(
      runtimeUrl,
      "charts",
    );
    t.after(close);
    const database = openDatabase(ownerUrl);
    t.after(() => database.$disconnect());

    const suffix = randomUUID().slice(0, 8);
    const today = "2025-02-02";
    const baseline = "2025-02-01";
    const incompleteDate = "2025-02-03";
    const hot = "ender-hot-100";
    const albums = "ender-200";
    const catalog = "/api/v1/admin/catalog";
    const observations = "/api/v1/admin/observations";
    const adminChart = (key, action) => `/api/v1/admin/charts/${key}/${action}`;
    const publicChart = (key, action) => `/api/v1/charts/${key}/${action}`;

    async function send(method, path, status, options = {}) {
      const response = await request(method, path, options);
      assert.equal(
        response.statusCode,
        status,
        `${method} ${path}: ${response.body}`,
      );
      return response;
    }

    async function json(method, path, status, options = {}) {
      return (await send(method, path, status, options)).json();
    }

    const { paths } = await json("GET", "/api/v1/openapi.json", 200);
    for (const subject of ["tracks", "releases"]) {
      const endpoint = paths[`/api/v1/${subject}/{id}/history`].get;
      const queries = endpoint.parameters.filter(
        ({ in: location }) => location === "query",
      );
      assert.deepEqual(queries.map(({ name }) => name).sort(), [
        "limit",
        "ranksBefore",
        "streamsBefore",
      ]);
      assert.ok(queries.every(({ required }) => required === false));
      const success = endpoint.responses["200"];
      assert.ok(success.headers.ETag);
      assert.deepEqual(
        Object.keys(
          success.content["application/json"].schema.properties,
        ).sort(),
        ["ranks", "streams"],
      );
      assert.ok(endpoint.responses["304"]);
    }

    await send("GET", publicChart(hot, today), 404);
    await send("POST", adminChart(hot, "generate"), 401, {
      body: { date: today },
    });
    const operator = await provision({
      role: "super_administrator",
      grants: ["charts.publish", "charts.correct"],
    });
    const user = await provision({ role: "user" });
    const administrator = await provision({ role: "administrator" });
    const operatorWrite = (
      path,
      body,
      method = "POST",
      status = method === "PATCH" ? 200 : 201,
    ) => json(method, path, status, { cookie: operator.cookie, body });
    await send("POST", adminChart(hot, "generate"), 403, {
      cookie: user.cookie,
      body: { date: today },
    });

    const artist = await operatorWrite(`${catalog}/artists`, {
      slug: `fictional-artist-${suffix}`,
      displayName: `Fictional River ${suffix}`,
      publish: true,
    });
    const privateArtist = await operatorWrite(`${catalog}/artists`, {
      slug: `fictional-unpublished-${suffix}`,
      displayName: "Fictional Unpublished Name",
    });
    const featured = await operatorWrite(`${catalog}/artists`, {
      slug: `fictional-featured-${suffix}`,
      displayName: "Fictional Featured Artist",
      publish: true,
    });
    const first = await operatorWrite(`${catalog}/tracks`, {
      slug: `fictional-first-${suffix}`,
      title: "Fictional Riverside",
      artistIds: [artist.id, privateArtist.id, featured.id],
      publish: true,
    });
    const second = await operatorWrite(`${catalog}/tracks`, {
      slug: `fictional-second-${suffix}`,
      title: "Fictional Tributary",
      artistIds: [artist.id],
    });
    await send("GET", `/api/v1/tracks/${second.id}`, 404);
    await send("GET", `/api/v1/tracks/${second.id}/history`, 404);
    await send("POST", `${catalog}/tracks`, 400, {
      cookie: operator.cookie,
      body: {
        slug: "fictional-invalid-track",
        title: "Invalid",
        publishedAt: new Date().toISOString(),
      },
    });
    const family = await operatorWrite(`${catalog}/release-families`, {
      slug: `fictional-family-${suffix}`,
      title: "Fictional River EP",
      publish: true,
    });
    const release = await operatorWrite(`${catalog}/releases`, {
      slug: `fictional-release-${suffix}`,
      title: "Fictional River EP",
      familyId: family.id,
      kind: "EP",
      releaseDate: baseline,
      artistIds: [artist.id, privateArtist.id],
      tracks: [
        { trackId: first.id, disc: 1, position: 1 },
        { trackId: second.id, disc: 1, position: 2 },
      ],
      publish: true,
    });

    const deluxe = await operatorWrite(`${catalog}/releases`, {
      slug: `fictional-deluxe-${suffix}`,
      title: "Fictional River EP (Deluxe)",
      familyId: family.id,
      kind: "EP",
      edition: "DELUXE",
      releaseDate: "2025-01-31",
      artistIds: [featured.id],
      publish: true,
    });
    const privateRelease = await operatorWrite(`${catalog}/releases`, {
      slug: `fictional-unlisted-${suffix}`,
      title: "Fictional Unpublished EP",
      familyId: family.id,
      kind: "EP",
      releaseDate: "2025-01-31",
      artistIds: [privateArtist.id],
    });

    const chart = await database.chartDefinition.findUniqueOrThrow({
      where: { key: hot },
    });
    const methodology = await database.methodologyVersion.create({
      data: {
        calendarId: chart.calendarId,
        version: 1,
        timeZone: "UTC",
        cutoffLocalTime: new Date("1970-01-01T00:00:00Z"),
        observationToleranceMinutes: 30,
        createdAt: new Date("2025-01-01T00:00:00Z"),
        approvedAt: new Date("2025-01-01T00:00:00Z"),
      },
    });

    async function enroll(track, label) {
      const recording = await operatorWrite(`${catalog}/track-recordings`, {
        trackId: track.id,
        platform: "SPOTIFY",
        externalId: `fictional-${label}-${suffix}`,
        effectiveFrom: baseline,
      });
      await operatorWrite(`${catalog}/release-attributions`, {
        trackId: track.id,
        familyId: family.id,
        effectiveFrom: baseline,
      });
      const authorization = await operatorWrite(
        `${observations}/authorizations`,
        {
          recordingId: recording.recordingId,
          seriesKey: `fictional-${suffix}`,
          validFrom: "2025-01-01T00:00:00Z",
          evidenceRef: "fictional-source-approval",
          mayPublish: true,
        },
      );
      return {
        recordingId: recording.recordingId,
        authorizationId: authorization.id,
      };
    }

    const firstRecording = await enroll(first, "first");
    const secondRecording = await enroll(second, "second");
    const days = new Map();
    for (const date of [baseline, today, incompleteDate]) {
      days.set(
        date,
        await operatorWrite(adminChart(hot, "periods"), {
          date,
          methodologyId: methodology.id,
        }),
      );
    }

    async function observe(
      recording,
      date,
      count,
      key,
      expectedDecisionId = null,
    ) {
      const day = days.get(date);
      const observedAt = new Date(
        Date.parse(day.closingAt) + 60_000,
      ).toISOString();
      const body = {
        ...recording,
        boundaryId: day.closingBoundaryId,
        source: "manual",
        sourceKey: `fictional-${suffix}-${key}`,
        seriesKey: `fictional-${suffix}`,
        observedAt,
        count,
        evidenceRef: "fictional-count-evidence",
      };
      const observation = await operatorWrite(observations, body);
      assert.equal(observation.replayed, false);
      const selection = await operatorWrite(
        `${observations}/${observation.slotId}/selection`,
        {
          observationId: observation.id,
          expectedDecisionId,
          reason: "Fictional reviewed count",
        },
        "POST",
        200,
      );
      return { ...observation, decisionId: selection.id, body };
    }

    await observe(
      firstRecording,
      baseline,
      "9007199254740993",
      "first-baseline",
    );
    await observe(secondRecording, baseline, "100", "second-baseline");
    const countedFirst = await observe(
      firstRecording,
      today,
      "9007199254741100",
      "first-today",
    );
    await observe(secondRecording, today, "176", "second-today");
    const repeatedObservation = await operatorWrite(
      observations,
      countedFirst.body,
    );
    assert.equal(repeatedObservation.id, countedFirst.id);
    assert.equal(repeatedObservation.replayed, true);
    await send("POST", observations, 400, {
      cookie: operator.cookie,
      body: { ...countedFirst.body, count: 42 },
    });
    await send("POST", observations, 400, {
      cookie: operator.cookie,
      body: { ...countedFirst.body, actor: operator.id },
    });
    await send("POST", observations, 400, {
      cookie: operator.cookie,
      body: { ...countedFirst.body, source: "spotify" },
    });
    const inspection = await json(
      "GET",
      `${observations}?slotId=${countedFirst.slotId}`,
      200,
      { cookie: operator.cookie },
    );
    assert.equal(inspection.items[0].count, "9007199254741100");
    await send("GET", `${observations}?slotId=${countedFirst.slotId}`, 401);
    const collection = await json(
      "GET",
      `${observations}/collection?boundaryId=${days.get(today).closingBoundaryId}`,
      200,
      { cookie: operator.cookie },
    );
    assert.deepEqual(collection.items, [
      { status: "valid", observations: "2" },
    ]);

    const baselineDraft = await operatorWrite(adminChart(hot, "generate"), {
      date: baseline,
    });
    assert.deepEqual(baselineDraft.items, []);
    await operatorWrite(
      adminChart(hot, "publish"),
      {
        date: baseline,
        editionId: baselineDraft.editionId,
        requestKey: `fictional-publish-baseline-${suffix}`,
        reason: "Fictional baseline edition",
      },
      "POST",
      200,
    );

    const draft = await operatorWrite(adminChart(hot, "generate"), {
      date: today,
    });
    assert.equal(draft.status, "draft");
    assert.deepEqual(
      draft.items.map(({ subjectId }) => subjectId),
      [first.id, second.id],
    );
    const preview = await json(
      "GET",
      adminChart(hot, `preview/${draft.editionId}`),
      200,
      {
        cookie: operator.cookie,
      },
    );
    assert.equal(preview.editionId, draft.editionId);
    await send("GET", adminChart(hot, `preview/${draft.editionId}`), 401);
    await send("GET", publicChart(hot, today), 404);

    const publish = {
      date: today,
      editionId: draft.editionId,
      requestKey: `fictional-publish-${suffix}`,
      reason: "Fictional approved edition",
    };
    await send("POST", adminChart(hot, "publish"), 403, {
      cookie: administrator.cookie,
      body: publish,
    });
    await send("POST", adminChart(hot, "publish"), 422, {
      cookie: operator.cookie,
      body: publish,
    });
    await operatorWrite(
      `${catalog}/tracks/${second.id}`,
      { publish: true },
      "PATCH",
    );
    const published = await operatorWrite(
      adminChart(hot, "publish"),
      publish,
      "POST",
      200,
    );
    assert.equal(published.editions[0].status, "finalized");
    assert.deepEqual(
      await operatorWrite(adminChart(hot, "publish"), publish, "POST", 200),
      published,
    );

    const latest = publicChart(hot, "latest");
    const guest = await send("GET", `${latest}?limit=1`, 200);
    assert.match(guest.headers["cache-control"], /public/);
    assert.equal(guest.json().methodologyVersion, methodology.version);
    assert.equal(guest.json().revision, 1);
    assert.equal(guest.json().previousDate, baseline);
    assert.equal(guest.json().nextDate, null);
    assert.equal(guest.json().correctionReason, null);
    assert.deepEqual(guest.json().items[0].subject.artists, [
      { ...artist, role: "primary" },
      { ...featured, role: "featured" },
    ]);
    assert.equal(guest.json().items[0].subject.release, null);
    const firstDay = await json("GET", publicChart(hot, baseline), 200);
    assert.equal(firstDay.previousDate, null);
    assert.equal(firstDay.nextDate, today);
    assert.equal(guest.json().items[0].streams.combined, "107");
    assert.equal(guest.json().items[0].lifetime.combined, "9007199254741100");
    assert.equal(guest.json().nextAfterRank, 1);
    assert.doesNotMatch(
      guest.body,
      /fictional-count-evidence|observationId|requestKey|inputDigest/,
    );
    const next = await json("GET", `${latest}?limit=1&afterRank=1`, 200);
    assert.equal(next.items[0].subject.id, second.id);
    assert.equal(next.nextAfterRank, null);
    await send("GET", `${latest}?limit=101`, 400);
    await send("GET", publicChart(hot, "2025-02-29"), 400);
    await send("GET", `${latest}?limit=1`, 304, {
      headers: { "if-none-match": guest.headers.etag },
    });
    const historyPath = `/api/v1/tracks/${first.id}/streaming-history`;
    const history = await json("GET", historyPath, 200);
    assert.equal(history.items[0].streams.combined, "107");
    const rankings = await json(
      "GET",
      `/api/v1/tracks/${first.id}/chart-performance`,
      200,
    );
    assert.equal(rankings.items[0].rank, 1);
    const combinedTrackPath = `/api/v1/tracks/${first.id}/history`;
    const combinedTrack = await send("GET", combinedTrackPath, 200);
    assert.match(combinedTrack.headers["cache-control"], /public/);
    assert.equal(typeof combinedTrack.headers.etag, "string");
    assert.deepEqual(combinedTrack.json(), {
      streams: history,
      ranks: rankings,
    });
    assert.equal(
      combinedTrack.json().streams.items[0].lifetime.combined,
      "9007199254741100",
    );
    const unchangedHistory = await send("GET", combinedTrackPath, 304, {
      headers: { "if-none-match": combinedTrack.headers.etag },
    });
    assert.equal(unchangedHistory.body, "");
    const firstHistoryPage = await json(
      "GET",
      `${combinedTrackPath}?limit=1`,
      200,
    );
    assert.equal(firstHistoryPage.streams.nextBefore, today);
    assert.equal(firstHistoryPage.ranks.nextBefore, null);
    const olderStreams = await json(
      "GET",
      `${combinedTrackPath}?limit=1&streamsBefore=${firstHistoryPage.streams.nextBefore}`,
      200,
    );
    assert.equal(olderStreams.streams.items[0].date, baseline);
    assert.equal(olderStreams.streams.items[0].status, "baseline");
    assert.equal(olderStreams.streams.nextBefore, null);
    assert.deepEqual(olderStreams.ranks, firstHistoryPage.ranks);
    const olderRanks = await json(
      "GET",
      `${combinedTrackPath}?limit=1&ranksBefore=${today}`,
      200,
    );
    assert.deepEqual(olderRanks.streams, firstHistoryPage.streams);
    assert.deepEqual(olderRanks.ranks.items, []);
    await send("GET", `${combinedTrackPath}?streamsBefore=2025-02-29`, 400);
    await send(
      "GET",
      `${combinedTrackPath}?ranksBefore=2025-02-02T00:00:00Z`,
      400,
    );
    await send("GET", `${combinedTrackPath}?limit=101`, 400);
    const archive = await json("GET", publicChart(hot, "archive"), 200);
    assert.equal(archive.items[0].editionId, draft.editionId);

    const albumDraft = await operatorWrite(adminChart(albums, "generate"), {
      date: today,
    });
    await operatorWrite(
      adminChart(albums, "publish"),
      {
        ...publish,
        editionId: albumDraft.editionId,
        requestKey: `fictional-publish-album-${suffix}`,
      },
      "POST",
      200,
    );
    const album = await json("GET", publicChart(albums, "latest"), 200);
    assert.equal(album.items[0].subject.id, family.id);
    assert.deepEqual(album.items[0].subject.release, {
      id: release.id,
      slug: release.slug,
    });
    assert.deepEqual(album.items[0].subject.artists, [
      { ...artist, role: "primary" },
    ]);
    const albumRank = await json(
      "GET",
      `/api/v1/releases/${release.id}/chart-performance?limit=1`,
      200,
    );
    assert.equal(albumRank.chart, albums);
    assert.equal(albumRank.items[0].editionId, album.editionId);
    assert.equal(albumRank.items[0].revision, album.revision);
    assert.equal(albumRank.items[0].rank, 1);
    assert.equal(albumRank.items[0].streams.combined, "183");
    assert.equal(albumRank.nextBefore, null);
    const appearances = (id, chart) =>
      `/api/v1/artists/${id}/chart-appearances?chart=${chart}`;
    const trackAppearances = await json(
      "GET",
      appearances(artist.id, hot),
      200,
    );
    assert.equal(trackAppearances.items[0].date, today);
    assert.deepEqual(
      trackAppearances.items[0].entries.map(({ subject }) => subject.id),
      [first.id, second.id],
    );
    const albumAppearances = await json(
      "GET",
      appearances(artist.id, albums),
      200,
    );
    assert.deepEqual(albumAppearances.items[0].entries[0].subject.release, {
      id: release.id,
      slug: release.slug,
    });
    await send("GET", appearances(privateArtist.id, hot), 404);
    await send("GET", appearances(artist.id, "private-chart"), 400);
    await send("GET", appearances(artist.id, hot) + "&limit=21", 400);
    await send(
      "GET",
      `/api/v1/releases/${privateRelease.id}/chart-performance`,
      404,
    );
    const releaseHistory = await json(
      "GET",
      `/api/v1/releases/${release.id}/streaming-history`,
      200,
    );
    assert.equal(releaseHistory.items[0].streams.combined, "183");
    const combinedReleasePath = `/api/v1/releases/${release.id}/history`;
    const combinedRelease = await send(
      "GET",
      `${combinedReleasePath}?limit=1`,
      200,
    );
    assert.deepEqual(combinedRelease.json(), {
      streams: releaseHistory,
      ranks: albumRank,
    });
    assert.equal(
      combinedRelease.json().streams.items[0].streams.combined,
      "183",
    );
    await send("GET", `${combinedReleasePath}?limit=1`, 304, {
      headers: { "if-none-match": combinedRelease.headers.etag },
    });
    const olderAlbum = await json(
      "GET",
      `${combinedReleasePath}?streamsBefore=${today}`,
      200,
    );
    assert.deepEqual(olderAlbum.streams.items, []);
    assert.deepEqual(olderAlbum.ranks, albumRank);
    await send("GET", `/api/v1/releases/${privateRelease.id}/history`, 404);
    const releaseView = await json(
      "GET",
      `/api/v1/releases/${release.id}`,
      200,
    );
    assert.equal(releaseView.tracks.length, 2);
    const search = await json("GET", `/api/v1/search?q=${suffix}&limit=1`, 200);
    assert.equal(search.artists.items[0].id, artist.id);

    const incomplete = await operatorWrite(adminChart(hot, "generate"), {
      date: incompleteDate,
    });
    assert.equal(incomplete.status, "incomplete");
    await send("POST", adminChart(hot, "publish"), 422, {
      cookie: operator.cookie,
      body: {
        ...publish,
        date: incompleteDate,
        editionId: incomplete.editionId,
        requestKey: `fictional-blocked-${suffix}`,
      },
    });
    await send("POST", adminChart(hot, "publish"), 400, {
      cookie: operator.cookie,
      body: { ...publish, status: "provisional" },
    });
    await send("GET", publicChart(hot, incompleteDate), 404);
    const anomalies = await json("GET", adminChart(hot, "anomalies"), 200, {
      cookie: operator.cookie,
    });
    assert.equal(anomalies.items[0].status, "incomplete");

    const revised = await observe(
      firstRecording,
      today,
      "9007199254741150",
      "first-corrected",
      countedFirst.decisionId,
    );
    assert.equal(revised.slotId, countedFirst.slotId);
    const decisions = await json(
      "GET",
      `${observations}/${revised.slotId}/decisions`,
      200,
      {
        cookie: operator.cookie,
      },
    );
    assert.equal(
      decisions.items[1].previousDecisionId,
      countedFirst.decisionId,
    );
    assert.equal(decisions.items[1].actor, operator.id);

    const correctionReview = await operatorWrite(
      adminChart(hot, "correction-preview"),
      { fromDate: today, expectedEditionId: draft.editionId },
      "POST",
      200,
    );
    const correction = {
      fromDate: today,
      expectedEditionId: draft.editionId,
      expectedPreviewDigest: correctionReview.previewDigest,
      requestKey: `fictional-correct-${suffix}`,
      reason: "Fictional reviewed correction",
    };
    await send("POST", adminChart(hot, "correct"), 403, {
      cookie: administrator.cookie,
      body: correction,
    });
    const reader = openDatabase(runtimeUrl);
    t.after(() => reader.$disconnect());
    let corrected;
    const readerWithConcurrentCorrection = reader.$extends({
      query: {
        async $queryRaw({ args, query }) {
          const result = await query(args);
          corrected ??= await operatorWrite(
            adminChart(hot, "correct"),
            correction,
            "POST",
            200,
          );
          return result;
        },
      },
    });
    const duringCorrection = await publicCombinedHistory(
      readerWithConcurrentCorrection,
      "authorized",
      "track",
      first.id,
      null,
      null,
      30,
    );
    assert.deepEqual(duringCorrection, combinedTrack.json());
    assert.equal(corrected.editions[0].status, "corrected");
    assert.notEqual(corrected.editions[0].editionId, draft.editionId);
    const refreshed = await send("GET", `${latest}?limit=1`, 200, {
      headers: { "if-none-match": guest.headers.etag },
    });
    assert.notEqual(refreshed.headers.etag, guest.headers.etag);
    assert.equal(refreshed.json().items[0].streams.combined, "157");
    assert.equal(refreshed.json().status, "corrected");
    assert.ok(refreshed.json().revision > guest.json().revision);
    const publicCorrectionReason =
      "The edition was recalculated after a change to its chart inputs.";
    assert.equal(refreshed.json().methodologyVersion, methodology.version);
    assert.equal(refreshed.json().correctionReason, publicCorrectionReason);
    assert.ok(!refreshed.body.includes(correction.reason));
    const correctedHistory = await json("GET", historyPath, 200);
    assert.equal(
      correctedHistory.items[0].editionId,
      corrected.editions[0].editionId,
    );
    assert.equal(correctedHistory.items[0].streams.combined, "157");
    assert.equal(
      correctedHistory.items[0].methodologyVersion,
      methodology.version,
    );
    assert.equal(
      correctedHistory.items[0].correctionReason,
      publicCorrectionReason,
    );
    const refreshedHistory = await send("GET", combinedTrackPath, 200, {
      headers: { "if-none-match": combinedTrack.headers.etag },
    });
    assert.notEqual(refreshedHistory.headers.etag, combinedTrack.headers.etag);
    assert.deepEqual(refreshedHistory.json().streams, correctedHistory);
    assert.equal(
      refreshedHistory.json().ranks.items[0].editionId,
      correctedHistory.items[0].editionId,
    );
    assert.equal(
      refreshedHistory.json().ranks.items[0].streams.combined,
      "157",
    );
    const correctedArchive = await json(
      "GET",
      publicChart(hot, "archive"),
      200,
    );
    assert.equal(
      correctedArchive.items[0].methodologyVersion,
      methodology.version,
    );
    assert.equal(
      correctedArchive.items[0].correctionReason,
      publicCorrectionReason,
    );

    const audit = await database.adminAuditEvent.findFirst({
      where: {
        actorId: operator.id,
        entityId: first.id,
        action: "catalog.track.create",
      },
    });
    assert.ok(audit);
    const publication = await database.chartPublication.findFirst({
      where: { editionId: corrected.editions[0].editionId },
    });
    assert.equal(publication.actor, operator.id);
    assert.equal(publication.reason, correction.reason);

    await observe(
      firstRecording,
      incompleteDate,
      "9007199254741200",
      "first-later",
    );
    await observe(secondRecording, incompleteDate, "176", "second-later");
    const laterDraft = await operatorWrite(adminChart(hot, "generate"), {
      date: incompleteDate,
    });
    assert.deepEqual(
      laterDraft.items.map(({ subjectId }) => subjectId),
      [first.id],
    );
    await operatorWrite(
      adminChart(hot, "publish"),
      {
        ...publish,
        date: incompleteDate,
        editionId: laterDraft.editionId,
        requestKey: `fictional-publish-later-${suffix}`,
      },
      "POST",
      200,
    );
    assert.equal(
      (await json("GET", publicChart(hot, baseline), 200)).nextDate,
      today,
    );
    assert.equal(
      (await json("GET", publicChart(hot, "latest"), 200)).previousDate,
      today,
    );

    const appearancePage = await json(
      "GET",
      appearances(artist.id, hot) + "&limit=1",
      200,
    );
    assert.equal(appearancePage.items[0].date, incompleteDate);
    assert.equal(appearancePage.nextBefore, incompleteDate);
    const appearanceNext = await json(
      "GET",
      appearances(artist.id, hot) +
        "&limit=1&before=" +
        appearancePage.nextBefore,
      200,
    );
    assert.equal(appearanceNext.items[0].date, today);
    assert.equal(appearanceNext.nextBefore, null);

    await operatorWrite(
      `${catalog}/tracks/${second.id}`,
      { archive: true },
      "PATCH",
    );
    const later = await json("GET", `${latest}?limit=1`, 200, {
      headers: { "if-none-match": refreshed.headers.etag },
    });
    assert.equal(later.date, incompleteDate);
    assert.equal(later.previousDate, baseline);
    assert.equal(later.nextDate, null);
    const survivingAppearances = await json(
      "GET",
      appearances(artist.id, hot),
      200,
    );
    assert.deepEqual(
      survivingAppearances.items.map(({ date }) => date),
      [incompleteDate],
    );
    assert.equal(
      (await json("GET", publicChart(hot, baseline), 200)).nextDate,
      incompleteDate,
    );
    await send("GET", publicChart(hot, today), 404);
    await send("GET", `/api/v1/tracks/${second.id}/streaming-history`, 404);
    const hiddenArchive = await json("GET", publicChart(hot, "archive"), 200);
    assert.equal(
      hiddenArchive.items.some(({ date }) => date === today),
      false,
    );
    assert.deepEqual(
      await operatorWrite(adminChart(hot, "correct"), correction, "POST", 200),
      corrected,
    );

    await operatorWrite(
      `${catalog}/releases/${release.id}`,
      { archive: true },
      "PATCH",
    );
    const fallback = await json("GET", publicChart(albums, "latest"), 200);
    assert.deepEqual(fallback.items[0].subject.release, {
      id: deluxe.id,
      slug: deluxe.slug,
    });
    assert.deepEqual(fallback.items[0].subject.artists, [
      { ...featured, role: "primary" },
    ]);
    assert.deepEqual(
      (await json("GET", appearances(artist.id, albums), 200)).items,
      [],
    );
    const featuredAlbums = await json(
      "GET",
      appearances(featured.id, albums),
      200,
    );
    assert.equal(
      featuredAlbums.items[0].entries[0].subject.release.id,
      deluxe.id,
    );
    await send("GET", `/api/v1/releases/${release.id}/chart-performance`, 404);
    await send("GET", combinedReleasePath, 404, {
      headers: { "if-none-match": combinedRelease.headers.etag },
    });
    await operatorWrite(
      `${catalog}/releases/${deluxe.id}`,
      { archive: true },
      "PATCH",
    );
    const familyOnly = await json("GET", publicChart(albums, "latest"), 200);
    assert.equal(familyOnly.items[0].subject.release, null);
    assert.deepEqual(familyOnly.items[0].subject.artists, []);

    const authoritative = await send("GET", publicChart(hot, "latest"), 200);
    const sealedId = authoritative.json().editionId;
    const authoritativeAppearances = await send(
      "GET",
      appearances(artist.id, hot),
      200,
    );
    assert.ok(authoritativeAppearances.json().items.length);
    await operatorWrite(
      `/api/v1/admin/collection/authorizations/${firstRecording.authorizationId}/revoke`,
      {
        confirmed: true,
        reason:
          "Withdrawal of fictional source authorization for new publication",
      },
      "POST",
      200,
    );
    const afterRevocation = await operatorWrite(adminChart(hot, "generate"), {
      date: incompleteDate,
    });
    assert.equal(afterRevocation.status, "incomplete");
    assert.equal(
      afterRevocation.items.some(({ subjectId }) => subjectId === first.id),
      false,
    );
    await send("GET", publicChart(hot, "latest"), 404, {
      headers: { "if-none-match": authoritative.headers.etag },
    });
    for (const chart of [hot, albums]) {
      const archive = await json("GET", publicChart(chart, "archive"), 200);
      assert.deepEqual(archive.items, []);
      await send("GET", publicChart(chart, today), 404);
    }
    const hiddenHistory = await json("GET", combinedTrackPath, 200);
    assert.deepEqual(hiddenHistory.streams.items, []);
    assert.deepEqual(hiddenHistory.ranks.items, []);
    const hiddenAppearances = await json(
      "GET",
      appearances(artist.id, hot),
      200,
      { headers: { "if-none-match": authoritativeAppearances.headers.etag } },
    );
    assert.deepEqual(hiddenAppearances.items, []);
    const retained = await database.chartPublicationHead.findFirst({
      where: { editionId: sealedId },
      select: { editionId: true },
    });
    assert.equal(retained?.editionId, sealedId);
  },
);

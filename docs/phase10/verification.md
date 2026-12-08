# Phase 10 verification

The verification uses fictional artists, recordings, stream counts, accounts and artwork. The Phase 9 readiness report describes the previously approved baseline. [Baseline](../phase9/readiness.md) · [Independent Phase 10 review](assurance.md)

## Historical load and contention

The fixture uses 20 artists, 150 songs, 30 releases and 200 recordings. It runs the existing chart service across 90 recording days, yielding 18,001 immutable stream observations and 174 authoritative chart editions. It preserves introduced gaps and an explicit historical correction. A concurrent collection replay uses the same local PostgreSQL and Redis on a different database and queue namespace, so fixture writes cannot affect the measured history.

On the local ARM64 macOS lab with eight CPU cores and 8 GiB of RAM, the first two-minute workload exposed repeated stream observation scans during publication rights checks. In a single paired execution plan sample, the Hot 100 latest query fell from 2,828 ms to 499 ms and the archive query from 374 ms to 11 ms. The initial result had up to 87 observation scans for each supported navigation direction. The revised query computes the earliest selected withdrawal boundary for each calendar once per statement.

At four scheduled mixed reads a second after the query change, 480 of 480 requests returned HTTP 200 in the reproduction with simultaneous chart generation. Median latency was 157 ms, p95 was 476 ms, and p99 was 690 ms. Five of eight concurrent generation requests failed while sharing the chart input lock and the lab was running other work. The response and throughput figures cover only the mixed public and authenticated reads. All 18,001 observations and 174 authoritative publication pointers were preserved. The real queue replay passed all five results, including the parent, during the read workload.

The normal operations check runs one generation at a time, alternating definitions while requests and fixture collection continue. It samples the real PostgreSQL advisory lock queue before releasing the held lock. It verifies both the exact observation count and a digest over the sealed publication pointers. The chart service serializes writes against the input ledger. Establish operating headroom on the selected Linux host before increasing roster or concurrent manual work. The local mixed-read measurement is a capacity sample and exceeds the proposed 250 ms investigation threshold at p95.

### Reproduce

Use the existing dedicated loopback preview procedure. Create a fresh database named `endercharts_fixture_collection_phase10_history_<label>` with separate migration, API and worker credentials. Run all committed migrations and apply the existing restricted runtime grants. Set `APP_ENV=local` and `ENDERCHARTS_FIXTURES=1` in a private environment file. Assign separate loopback web, API and worker ports, a dedicated Redis namespace, and a synthetic verified administrator account. Use the existing fixture account and artwork controls. [Setup and permissions](../DEPLOYMENT.md) · [Preview runbook](../../README.md#public-publication-and-native-macos-preview)

```sh
node --env-file="$history_env" packages/chart-service/fixtures/admin-demo.mjs --public --history-days=90
node --env-file="$history_env" scripts/admin-preview.mjs
node --env-file="$history_env" scripts/phase10-load.mjs 120
```

The runner accepts 60–180 seconds, validates the loopback origin and fixture database, and caps the number of in-flight requests. In a second terminal, run the existing Phase 7 worker integration with a fresh empty fixture database and separate queue prefix during the workload. Preserve the output as aggregate evidence. No external provider is contacted. [Collection verification](../TESTING.md#phase-7-collection-acceptance)

## Browser and product checks

The six Chromium foundation tests cover desktop and mobile layouts, web liveness, local and staging metadata, deny-all robots and an empty sitemap. The independent SEO unit check also rejects an IP, test hostname, trailing dot, nondefault HTTPS port, or fixture environment. Public indexing requires operator approval of the ordinary production HTTPS origin. Search, administrative and API URLs are excluded from indexing by policy.

The operation dashboard was verified in Chromium desktop and on a Pixel 7 profile. Both profiles passed keyboard skip navigation, reflow and all 21 applicable automated WCAG A/AA axe rules. The two captures display a synthetic worker outage. Physical Safari and Firefox and assistive-technology checks are launch gates.

The optional monitoring overlay passed Linux ARM64 configuration checks with Docker Engine 29.10.1 and Compose 5.8.1. A separate disposable project used the candidate monitor scripts and synthetic service endpoints to verify isolated name resolution, loopback access, Host rejection, and one worker outage alert and resolution. Full application ingress is exercised separately.

## Linux, integration and recovery

The candidate scripts are tested with the existing unit, build, database, API, worker, artwork and browser gates. The hosted AMD64 workflow also rehearses private HTTPS staging on `main`. Separate ARM64 rehearsal and restore evidence supplements the hosted run. [Staging](deployment.md) · [Rollback and restore](release.md) · [Launch checklist](release-checklist.md)

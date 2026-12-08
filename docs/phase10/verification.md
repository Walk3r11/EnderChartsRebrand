# Phase 10 verification

The verification uses fictional artists, recordings, stream counts, accounts and artwork. The Phase 9 readiness report describes the previously approved baseline. [Baseline](../phase9/readiness.md) · [Independent Phase 10 review](assurance.md)

## Historical load and contention

The fixture uses 20 artists, 150 songs, 30 releases and 200 recordings. It runs the existing chart service across 90 recording days, yielding 18,001 immutable stream observations and 174 authoritative chart editions. It preserves introduced gaps and an explicit historical correction. A concurrent collection replay uses the same local PostgreSQL and Redis on a different database and queue namespace, so fixture writes cannot affect the measured history.

On the local ARM64 macOS lab with eight CPU cores and 8 GiB of RAM, the first two-minute workload exposed repeated stream observation scans during publication rights checks. In a single paired execution plan sample, the Hot 100 latest query fell from 2,828 ms to 499 ms and the archive query from 374 ms to 11 ms. The initial result had up to 87 observation scans for each supported navigation direction. The revised query computes the earliest selected withdrawal boundary for each calendar once per statement.

At four scheduled mixed reads a second after the query change, 480 of 480 requests returned HTTP 200 in the reproduction with simultaneous chart generation. Median latency was 157 ms, p95 was 476 ms, and p99 was 690 ms. Five of eight concurrent generation requests failed while sharing the chart input lock and the lab was running other work. The response and throughput figures cover only the mixed public and authenticated reads. All 18,001 observations and 174 authoritative publication pointers were preserved. The real queue replay passed all five results, including the parent, during the read workload.

The contention run alternated chart definitions and saw one waiting session on the PostgreSQL advisory lock. In this repeat the host also ran the ARM64 verifier. The runner attempted 448 reads, 447 returned 200, 1 returned 500, and 32 scheduled reads exceeded the harness in-flight cap. The run returned one successful generation, two 500 responses and one request timeout. The fictional BullMQ replay again passed all five results. The exact observation count and sealed publication pointer digest remained unchanged.

The chart service serializes writes against the input ledger. This measurement is a capacity sample and exceeds the proposed 250 ms investigation threshold at p95. Measure owner-approved traffic and chart preparation on the intended Linux host with adequate memory and CPU headroom. Keep the candidate private until the owner reviews those results.

### Reproduce

Use the existing dedicated loopback preview procedure. Create a fresh database named `endercharts_fixture_collection_phase10_history_<label>` with separate migration, API and worker credentials. Run all committed migrations and apply the existing restricted runtime grants. Set `APP_ENV=local` and `ENDERCHARTS_FIXTURES=1` in a private environment file. Assign separate loopback web, API and worker ports, a dedicated Redis namespace, and a synthetic verified administrator account. Use the existing fixture account and artwork controls. [Setup and permissions](../DEPLOYMENT.md) · [Preview runbook](../../README.md#public-publication-and-native-macos-preview)

```sh
node --env-file="$history_env" packages/chart-service/fixtures/admin-demo.mjs --public --history-days=90
node --env-file="$history_env" scripts/admin-preview.mjs
node --env-file="$history_env" scripts/phase10-load.mjs 120
```

The runner accepts 60–180 seconds, validates the loopback origin and fixture database, and caps the number of in-flight requests. In a second terminal, run the existing Phase 7 worker integration with a fresh empty fixture database and separate queue prefix during the workload. Preserve the output as aggregate evidence. No external provider is contacted. [Collection verification](../TESTING.md#phase-7-collection-acceptance)

## Browser and product checks

The six Chromium foundation tests cover desktop and mobile layouts, web liveness, local and staging metadata, deny-all robots and an empty sitemap. The independent SEO unit check also rejects an IP, test hostname, trailing dot, nondefault HTTPS port, or fixture environment. A loopback-only production-mode rehearsal used the reserved example origin and the fictional API to verify the canonical homepage, sitemap of 105 unique permitted URLs, and noindex on search and administrator documents. The launch switch remains disabled.

The operation dashboard was verified in Chromium desktop and on a Pixel 7 profile. Both profiles passed keyboard skip navigation, reflow and all 21 applicable automated WCAG A/AA axe rules. The two captures display a synthetic worker outage. Physical Safari and Firefox and assistive-technology checks are launch gates.

The historical preview passed 12 applicable browser cases across desktop, tablet and mobile, including a throttled mobile connection and the authorized operations sweep. Tablet song history passed in isolation after its fixture API timed out under concurrent lab work. Six browser-profile combinations were inapplicable by the test design.

The optional monitoring overlay passed Linux ARM64 configuration checks with Docker Engine 29.10.1 and Compose 5.8.1. A separate disposable project used the candidate monitor scripts and synthetic service endpoints to verify isolated name resolution, loopback access, Host rejection, and one worker outage alert and resolution. Full application ingress is exercised separately.

## Linux, integration and recovery

| Local verification  | Result                                                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workspace gates     | Frozen dependencies, formatting, lint, 22 typecheck tasks, Prisma schema, production dependency audit and native server and standalone web builds passed.                                                                      |
| Automated tests     | 103 workspace unit cases passed, with three database-dependent cases exercised separately. The offline pilot, monitoring and SEO gate passed all 14 cases including the SEO case also counted in the workspace total.          |
| Data and services   | 29 API and 5 database-backed authentication cases passed. The PostgreSQL regression reported 4 results, chart integration 11, collection storage 4, BullMQ replay 5, catalogue migration 1 and artwork lifecycle 6.            |
| End-to-end browsers | All eight existing desktop and mobile public cases passed across the populated and empty fixtures. The three admin cases passed, including authorization, catalogue entry, both publications, correction, and mobile sign-out. |

The ARM64 verifier built the exact application source at `8f417e9115f324a84b5c88d14f1680f501f10f77`. Its cold workspace build passed all 13 tasks after bounding Turbo concurrency and Next.js build workers. On the same Linux VM the verified prior-release bundle passed private staging with all 12 migrations, isolated bindings, a trusted TLS connection with HSTS, verified client attribution and a real BullMQ job. The prior bundle was repackaged from six cached images after comparing their original ARM64 manifest digests to the Phase 9 build record.

The hosted AMD64 workflow also rehearses private HTTPS staging on `main`. Use the source SHA and run result when signing off a candidate. Record the architecture-specific manifest, verified forward and rollback evidence, and restore outcomes before accepting the target host. [Hosted CI](https://github.com/Walk3r11/EnderChartsRebrand/actions/workflows/ci.yml) · [Staging](deployment.md) · [Rollback and restore](release.md) · [Launch checklist](release-checklist.md)

# Phase 9 performance and query analysis

## Reproduction

Run the frozen workspace build. Apply migrations to a new empty local database named `endercharts_fixture_public_phase9_<stage>_<suffix>` for each stage. Use a migration login only for seeding and plans. Start the preview with a separate API login and an authenticated Redis testing namespace. The scripts validate the local environment and fixture name. They never use external streaming sources.

```sh
node --env-file=.endercharts/phase9-small/preview.env scripts/phase9-catalogue.mjs small
node --env-file=.endercharts/phase9-small/preview.env scripts/admin-preview.mjs
node --env-file=.endercharts/phase9-small/preview.env scripts/phase9-bench.mjs api 3 25
node --env-file=.endercharts/phase9-small/preview.env scripts/phase9-bench.mjs web 2 25
node --env-file=.endercharts/phase9-small/preview.env scripts/phase9-bench.mjs conditional 2 15
node --env-file=.endercharts/phase9-small/preview.env scripts/phase9-bench.mjs artwork 5 20
node --env-file=.endercharts/phase9-small/preview.env scripts/phase9-bench.mjs admin 4 20
node --env-file=.endercharts/phase9-small/preview.env scripts/phase9-bench-sample.mjs
node --env-file=.endercharts/phase9-small/preview.env scripts/phase9-query-plans.mjs
```

Set `PHASE9_BENCH_ORIGIN` to the preview’s exact loopback web origin and use non-overlapping ports for each database. Set `ARTWORK_PREVIEW_EMAIL` and `ARTWORK_PREVIEW_PASSWORD` in the owner-only environment file for authenticated measurement on a dedicated local fixture. The artwork workload uses an approved asset seeded by `scripts/artwork-preview-seed.mjs`. The fixed-rate Node runner caps in-flight requests and records refused or skipped work. The API history workload uses an actual published song and reads its frozen history. The conditional workload requires a 304 for a known chart validator. It measures origin revalidation, which remains database-backed.

| Stage | Artists | Songs | Releases |
| --- | ---: | ---: | ---: |
| Small | 100 | 1,000 | 250 |
| Medium | 1,000 | 10,000 | 2,500 |
| Large | 10,000 | 100,000 | 25,000 |

All three sizes were seeded. Each uses the real Phase 6 chart fixture for 150 songs, 200 recordings, 15 days of observations, two charts with 12 authoritative editions each and a corrected edition. The rest of the rows exercise catalogue size, credit associations, pagination, release membership and recording mappings. Those extra songs do not have a full history or queued jobs. This measures catalogue growth and a bounded publication cohort. It cannot establish capacity for chart generation with 100,000 actively tracked songs or sustained high traffic.

## Measured search optimization

Measurements used loopback on an 8-core, 8 GiB ARM64 Mac with local PostgreSQL/Redis and the same standalone Phase 8 web/API build before and after the search-index migration. The comparison kept the dataset, paths and schedule fixed. At 5 requests/s for 30 seconds, the runner alternated a selective title query and a broad paginated query.

| 100,000-song search | Requests | p50 | p95 | p99 | Throughput | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Before | 150 | 26.14 ms | 48.57 ms | 51.66 ms | 5.03/s | 0 |
| After | 150 | 17.37 ms | 24.89 ms | 36.51 ms | 5.03/s | 0 |

Selective search p95 fell from 50.66 ms to 23.47 ms. The paginated query remained similar at 28.20 ms before and 27.51 ms after. Both queries returned the same status and byte totals.

The parameterized read-only plans below isolate the PostgreSQL access path. These are individual samples. Loopback HTTP percentiles above measure end-to-end behavior at the stated rate.

| Plan | Scale | Before | After |
| --- | --- | ---: | ---: |
| Selective song title | Small | 0.211 ms | 0.193 ms |
| Selective song title | Medium | 4.565 ms | 0.107 ms |
| Selective song title | Large | 19.280 ms | 0.207 ms |
| Selective artist name | Large | 1.775 ms | 0.088 ms |
| Selective release title | Large | 4.816 ms | 0.070 ms |
| Broad paginated song search | Large | 0.044 ms | 0.078 ms |

The large selective song plan moved from a sequential scan to a bitmap index scan with 54 shared block hits after indexing, compared with 1,629 before. The broad path kept the primary-key scan and pagination. Partial PostgreSQL trigram indexes preserve the existing public `ILIKE` matching, visibility and sort semantics. The archive path remained under 1 ms in the sampled plans with 12 editions per chart. [PostgreSQL trigram index support](https://www.postgresql.org/docs/17/pgtrgm.html).

## Limits of the benchmark

The fixed-rate runs establish an observed working load. They do not establish saturation, wide-area latency or a production SLO. Connection and lock samples are point-in-time measurements. Background queue and concurrent write scenarios also need the isolated integration and recovery drills in the testing guide.

## Public, administrative and artwork workloads

| Workload | Requests | p50 | p95 | p99 | Throughput | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Small, mixed API reads | 75 | 18.61 ms | 39.39 ms | 48.10 ms | 3.04/s | 0 |
| Small, baseline rendered web pages | 50 | 36.21 ms | 70.58 ms | 94.69 ms | 2.04/s | 0 |
| Small, baseline chart revalidation | 30 | 36.24 ms | 40.52 ms | 42.66 ms | 2.06/s | 0 |
| Small, WebP and AVIF | 100 | 13.87 ms | 19.05 ms | 21.82 ms | 5.05/s | 0 |
| Small, concurrent authenticated reads | 80 | 20.24 ms | 31.11 ms | 42.08 ms | 4.05/s | 0 |
| Medium, mixed API reads | 120 | 18.73 ms | 43.37 ms | 50.10 ms | 4.03/s | 0 |

The small media fixture contains 660,999 registered artwork bytes. Sampled database sizes were 24.4 MB, 40.9 MB and 204.7 MB from small to large. The catalogue trigram indexes used 0.23 MB, 1.06 MB and 5.86 MB. The medium sample ended with six of 100 PostgreSQL connections, no lock waiters or deadlocks, and 129 MB API resident memory. The API consumed 1.06 CPU-seconds over the timed 30-second interval and both metric snapshots. Shared fixture Redis used about 1.56 MB across the sampled workloads. The measured public media workload includes real variant delivery, which is distinct from upload and encoding throughput. The large sample contains limited history and no seeded media on most rows, so the database size is not a long-term storage forecast.

## Initial single-host sizing

Use an estimated starting budget of 2 vCPU, 4 GiB RAM and 20 GiB persistent SSD for the small catalogue and modest initial traffic if image builds run elsewhere on the same operator-owned hardware. Prefer 4 vCPU and 8 GiB RAM for builds, maintenance and backups on the same host. Keep protected backups on independent storage. Medium and large archive size and query headroom depend on the active roster and retained history. A 100,000-song catalogue with 150 active songs differs materially from a 100,000-song daily tracking workload. Derive bandwidth from measured response bytes and real page and media mixes, including validator hits. Any hosting or bandwidth charge and domain renewal remain separate from the €0 additional recurring subscription target.

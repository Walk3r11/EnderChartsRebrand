# EnderCharts contributor and agent instructions

Read [SPEC.md](SPEC.md), [PLANS.md](PLANS.md) and the relevant documents in [docs](docs/) before working on a phase. The owner approves the start of application implementation, chart methodology and visual identity. Deployment, service purchases and external infrastructure changes require explicit authorization.

## Coordinate work

The controller owns scope decisions, shared contracts, phase gates and integration. Before spawning work, agree on interfaces, affected paths, completion evidence and dependencies. Assign one writer per path, including shared schemas, generated contracts, configuration, lockfiles and migrations. Schedule migrations and integration sequentially when they share state. Use isolated checkouts when necessary and authorized. Parallelize independent work through native Codex subagents. Keep write scopes disjoint and ask the controller to coordinate any expansion.

| Native role | Typical ownership |
| --- | --- |
| `infrastructure` | Database, Prisma migrations, Redis, container and deployment definitions, backup and recovery |
| `backend` | NestJS API, account/session integration, RBAC, catalog and admin services, storage interfaces |
| `streaming` | Chart engine, streaming providers, worker jobs, snapshot validation and ranking |
| `frontend` | Next.js public/admin UI, UI package, accessibility, editorial design and charts |
| `assurance` | Independent defensive review, test strategy, integrity and performance verification |

The project configuration declares five discoverable role files and a cap of five concurrently open spawned agents in clients that apply project settings. Use fewer workers whenever tasks share files, need sequential decisions, or fit a single owner. Work within the host's live concurrency and model availability. Select lower reasoning effort on routine bounded tasks when supported and use the available parent model by default. Open or trust the project only through the client's normal project controls. [Codex subagents and supported settings](https://learn.chatgpt.com/docs/agent-configuration/subagents).

Each worker reports changed paths, verification commands and results, decisions and open dependencies. The controller merges contracts, checks the normal entry points, resolves conflicts, requests an independent assurance pass on critical changes, and updates `PLANS.md` after each completed phase. Findings should reference files, expected behavior and actual evidence.

## Protect product invariants

- Keep the chart engine pure. Providers, storage, queues and HTTP live behind application boundaries.
- Parse counts as checked integers. Use PostgreSQL `bigint` for stream counts, TypeScript `bigint` for calculation, and decimal strings on JSON boundaries.
- Append historical observations and corrections. Use adjacent policy calendar dates, explicit provenance, reviewed exceptions and transactional chart publication.
- Keep credentials, presigned URLs, tokens and private evidence out of logs and source control. Enforce authorization on the API and guard all publication and correction commands.
- Describe fixture data explicitly and isolate it from real observations. Use only authorized data sources and respect permitted retention and display scope.
- Lock supported dependency versions during implementation. Run lint, type checks, relevant tests and a build before declaring implementation phases complete. Record checks that require real services as separate gates.

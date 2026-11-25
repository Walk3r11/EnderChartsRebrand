# Database package

`createDatabase(options)` returns one lazy Prisma client backed by a bounded `pg` pool. Create one client per service process, reuse it across requests or jobs, and disconnect it during shutdown. The connection timeout bounds pool acquisition and connection establishment. The statement option bounds how long the client waits for a query result. Configure PostgreSQL `statement_timeout` on the service database role to enforce server-side cancellation, including through a transaction pooler.

Generate and compile the client from the workspace root. Client generation has no database requirement.

```sh
pnpm --filter @endercharts/database generate
pnpm --filter @endercharts/database build
```

Apply committed migrations with an explicitly supplied direct PostgreSQL connection in `DIRECT_DATABASE_URL`. The Prisma CLI configuration reads only that variable. The migration needs `btree_gist` in `public`. The bootstrap superuser can preinstall the extension, or a database owner can install the trusted extension during migration. Runtime services use their separately configured connection URL and roles.

```sh
pnpm --filter @endercharts/database db:deploy
```

For database verification, set `DATABASE_TEST_URL` to a disposable PostgreSQL 17 database after applying migrations. The integration test verifies connectivity through the generated client, chart definition seeds, foreign key and range constraints, and protection of approved methodology versions. Set `DATABASE_UNMIGRATED_TEST_URL` to an additional empty database to test negative readiness. Readiness checks relation presence without selecting from application tables. Catalog test writes are rolled back.

```sh
pnpm --filter @endercharts/database test:integration
```

This migration registers the two chart definitions without approving a methodology version. Effective track mappings use inclusive start and exclusive end dates. An open end is represented by `NULL`.

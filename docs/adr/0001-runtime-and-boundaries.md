# ADR 0001 — Runtime and boundaries

Architecture approved, 25 November 2026. Implementation remains scoped to the authorized phases.

## Context

Publishing traffic, authenticated requests and collection runs have different scaling and reliability needs. The team needs a testable chart core and straightforward deployment.

## Decision

Use Next.js, NestJS with Fastify and a BullMQ worker as independently deployable processes in a pnpm/Turborepo monorepo. Treat the API as a modular monolith and put shared contracts into workspace packages. Keep calculations pure and run them in the worker using explicit, versioned inputs. Keep Postgres as source of truth and preserve replay through an outbox. Use the compatibility matrix and integration gates in [Architecture](../ARCHITECTURE.md).

## Alternatives and consequences

A single process would simplify first deployment but couples chart workloads to page/API availability. Microservices would add interfaces, operations and consistency work before the need is measured. Three processes provide independent scaling and make job recovery explicit. Cross-boundary requests, jobs and package exports need compatibility tests.

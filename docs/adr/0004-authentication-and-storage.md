# ADR 0004 — Authentication and storage

Architecture approved, 25 November 2026. Implementation remains scoped to the authorized phases.

## Context

The project needs operator-only mutation workflows and future consumer accounts. Artwork and import evidence add distinct access and lifecycle requirements.

## Decision

Evaluate Better Auth via its Fastify handler and Prisma adapter behind the canonical web origin. Keep app permission assignments outside the identity adapter and require runtime verification of origin, cookies, revocation, admin MFA and proxy behavior. Use managed Auth0 if the local auth approach cannot pass the integration or operational gate. Keep uploads in private quarantine, approve validated Sharp variants and serve them via CDN. Store object metadata and ownership in PostgreSQL, with S3-compatible access to R2 behind an adapter. See [Security](../SECURITY.md).

## Alternatives and consequences

A managed identity service can reduce identity maintenance at the cost of vendor operations and pricing dependencies. Local filesystem uploads complicate scale and recovery. Quarantine and immutable public publication introduce worker steps and require cleanup, monitoring and restore verification.


## Phase 8 storage decision

The owner approved a single self-hosted Compose deployment and a zero recurring subscription budget. Persistent local filesystem storage is the default. The prior S3-compatible option is superseded as a deployment requirement. The application keeps an adapter boundary for optional object storage and approves all public artwork through the catalogue and rights lifecycle.

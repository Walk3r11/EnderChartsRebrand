# Offline release and rollback

Build from the approved committed revision in a Git clone on an isolated Linux Docker host with Node.js 24. Use one output directory and approved digest per platform. The build downloads pinned bases and dependencies. Loading a finished bundle requires a local Docker Engine on the matching architecture. Record the version, commit, platform and manifest digest in release approval evidence obtained separately from the bundle.

```sh
node scripts/release/bundle.mjs build 0.10.0 linux/arm64 /private/releases/v0.10.0-arm64 <approved-commit>
node scripts/release/bundle.mjs verify "$bundle_dir" "$approved_manifest_sha256"
node scripts/release/bundle.mjs load "$bundle_dir" "$approved_manifest_sha256"
node scripts/release/bundle.mjs images-env "$bundle_dir" "$approved_manifest_sha256"
```

`git archive` selects exactly the committed tree. Unstaged files, local operator configuration and fixture databases are outside the archive. The bundle contains `source.tar`, `images.tar` and `manifest.json`. The manifest identifies the commit and source archive SHA-256, image IDs and platform, the pinned upstream ingress image, and each ordered Prisma migration and its SHA-256. `verify` checks both archive digests. `load` rejects platform mismatch, loads the saved images, and checks their exact IDs and source/version labels. Preserve the previous approved bundle and verify it before any release change. The recorded manifest digest is the trust anchor and must come from the release approval record over a separate trusted channel.

Apply `compose.release.yaml` after `compose.yaml` and `compose.self-hosted.yaml` to select the approved image tags. It disables builds and pulls. With production approval, extract the verified `source.tar` into a fresh operator-controlled directory and run Compose and its versioned mounts from that directory. Keep secrets and TLS configuration in a separate protected directory. Map the nonsecret output of `images-env` to the release overlay, keep pinned image IDs available, and inspect the resolved topology before starting services. The staging launcher automates this source and image binding for private rehearsals. Never expose a staging project as public ingress.

## Migration decision

Compare the previous and candidate manifest files after verifying both complete bundles.

```sh
node scripts/release/migrations.mjs compare \
  "$previous_bundle/manifest.json" "$candidate_bundle/manifest.json"
```

The previous ordered migration names and checksums must be an exact prefix of the candidate. A removed, rewritten or reordered migration fails preflight. Compare on a matched architecture. An empty pending list selects a previous-image rollback only when the operator confirms the application changes and intervening writes remain compatible. Additive migrations require a verified restore path whenever old images might be incompatible. Migration-history comparison cannot establish data or application compatibility.

Before a release, pause writes using the operator maintenance window and take a verified PostgreSQL and artwork backup with the [Phase 9 recovery procedure](../phase9/recovery.md). Capture the release digest and pre-release schema status in the private operator record. Confirm the pre-release image, backups and any required signed post-snapshot ledger inputs remain readable. Apply approved schema changes with the one-shot migrator in private staging first. Require successful migration, readiness, queue health and public read-only smoke routes before releasing ingress after an approved cutover.

## Same-schema rehearsal

Initialize a distinct staging environment and start the approved current bundle. A verified switch reuses that staging project's volumes, credentials, queue identity and loopback origin. It checks matching migration history, validates both configurations, takes services down without volume removal, starts the selected images without building or pulling and reruns the HTTPS and queue smoke checks. Keep a second approved bundle for the rollback direction.

```sh
node scripts/release/staging.mjs start "$stage_dir" "$previous_bundle" "$previous_manifest_sha256"
node scripts/release/staging.mjs check "$stage_dir"
node scripts/release/staging.mjs switch "$stage_dir" "$candidate_bundle" "$candidate_manifest_sha256"
node scripts/release/staging.mjs switch "$stage_dir" "$previous_bundle" "$previous_manifest_sha256"
```

## Restore decision

On migration failure, uncertain writes, integrity loss or incompatibility with old images, keep ingress closed. Use fresh isolated restore volumes with the [guarded backup procedure](../phase9/recovery.md). Verify backup checksum and the expected source, migration status and roles. Reconcile post-snapshot access revocations, account erasures and withdrawal or rights decisions against approved canonical records. Keep the restore hold in place until replay and rights review succeed. Only release the recovered project after its checks and explicit operator approval. Preserve failed volumes for investigation.

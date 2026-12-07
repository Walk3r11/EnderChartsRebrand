# Phase 9 staff authentication and account lifecycle

## Staff MFA and step-up

Staging and production require an authenticator or single-use recovery code for moderators, administrators and super administrators. Local isolated fixtures opt in with `ENDERCHARTS_FIXTURES=1` and `AUTH_STAFF_MFA=1`. Existing local previews continue to use their existing fixture profiles. Public registration stays closed.

A password sign-in creates a Better Auth session that can display its challenge status and sign itself out. Privileged and account endpoints require a second, session-bound proof. The first challenge expires after five minutes. A valid authenticator code or recovery code establishes the proof in a separate first-party `HttpOnly`, host-only cookie. Production adds `Secure`. PostgreSQL stores the digest and verification time. An intercepted or reused password-only cookie remains insufficient after the operator completes MFA in their browser. The proof cannot be used with another session. Older sessions without a proof require a fresh password sign-in before gaining staff access.

The verifier uses the pinned Better Auth OTP primitives and accepts a six-digit, 30-second TOTP within one step of server time. A PostgreSQL access lock serializes validation, records the last accepted counter and consumes recovery codes once. Recovery codes contain 144 bits of randomness and are persisted as keyed digests. Account assignment changes, disable, password reset and factor reissue invalidate sessions. Keep the host time synchronized.

Role management, user management, publishing, chart and observation corrections, source management and the protected privacy workflows require a proof issued in the preceding 15 minutes. A verified staff session with an older proof receives HTTP 428 and the UI opens the step-up dialog. The renewed proof replaces the previous proof for that session. Permission and proof freshness are checked from PostgreSQL again in the mutation transaction. The original password freshness behavior applies to ordinary accounts and local fixtures with MFA disabled.

## Provisioning and recovery

1. Provision the first super administrator through the existing one-time bootstrap. For production, verify the mailbox through the approved identity SMTP relay. Use the existing invitation workflow for subsequent moderators and administrators. An invitation goes to a single mailbox and expires after 24 hours. Claiming it creates a staff identity with no publication or correction grant.
2. Verify the operator through the agreed out-of-band channel. From a built workspace, run the factor CLI as the restricted migration custodian. Supply `APP_ENV`, `DIRECT_DATABASE_URL` and `BETTER_AUTH_SECRET` from the protected deployment environment. Use the specified database TLS identity in staging or production. The destination directory should be private and independent of repository and web roots.

   ```sh
   AUTH_STAFF_FACTOR_EMAIL=operator@example.test \
   AUTH_STAFF_FACTOR_OUTPUT=/private/operator-handoff/factor.json \
   pnpm --filter @endercharts/api auth:staff-factor
   ```

3. Give the owner the new private file through the approved channel. It contains an authenticator setup URI and eight recovery codes. The CLI writes a new 0600 file and records an audit event. It never echoes the bundle. Supervisors should remove temporary transfer copies after handoff. Store recovery codes separately from the password and authenticator.
4. For a lost authenticator, use one recovery code for sign-in and arrange a new factor through the same supervised command. Reissue revokes sessions, unused old recovery codes and unaccepted invitations issued by the affected account. A password reset sends a 15-minute link, replaces the password and invalidates prior sessions atomically. It leaves the enrolled second factor in place. If both authenticator and recovery codes are lost, the designated migration custodian verifies the person out of band and reissues the factor. Use a separate secured channel for account compromise and incident notification.

`BETTER_AUTH_SECRET` protects session authenticity and derives domain-separated keys for encrypted authenticator secrets, recovery and throttle digests. Rotation requires planned staff factor reissue. Preserve the secret only through the approved secret backup procedure. Production readiness still requires confirming operator verification and recovery ownership.

## Throttling and mail

The production and opt-in fixture paths share PostgreSQL limits across API instances. Before checking credentials they enforce eight sign-in attempts per IP per minute and 12 per normalized account per 15 minutes. Verification and password-reset requests use five attempts per IP per minute and five per address per 15 minutes, with independent route buckets. Staff factor verification uses 18 per IP per minute and five per user per five minutes. Existing generic public responses apply to unknown and known accounts. Counters use a conditional atomic upsert. Expired buckets are cleaned in bounded batches while processing requests. Client attribution depends on the configured trusted ingress.

Configure `AUTH_SMTP_HOST`, `AUTH_SMTP_FROM`, optional `AUTH_SMTP_PORT` and optional paired `AUTH_SMTP_USER` and `AUTH_SMTP_PASSWORD`. `AUTH_SMTP_SECURITY` accepts `implicit` (default 465) or `starttls` (default 587). TLS certificate and hostname verification are required. The existing private `.test` mail sink stays available for local fixtures. The API bounds SMTP connection duration and simultaneous delivery. Detached recovery sends retain the generic HTTP response and report sanitized failure events with the message type. Keep reset links in the browser fragment so their tokens stay out of request URLs. Redact verification request query strings at ingress. Verify the relay, sender domain and delivery before granting live staff access.

## Account requests and session controls

- The signed-in account can list and revoke its own sessions and can revoke all sessions. The session list excludes tokens and device address data. Cross-account revocation does not disclose whether the target session exists.
- The signed-in account can file an export or erasure request. Verify the account through recent authentication before filing or accessing an export. One pending request of each kind per account is allowed. A separate super administrator approves or declines requests using the private queue and recent verification.
- An approved export is available to the requester for 24 hours. It is generated on demand from an allowlist of account and role fields and returns private, uncached JSON. Export bytes are not retained as separate assets.
- Approved erasure revokes sessions and removes credential accounts, verifications, MFA material, direct role grants, privacy requests and artist-account ownership. It replaces account contact fields with a pseudonymous internal record. The minimal deletion tombstone and historical audit remain so historical references stay valid and an older restore can apply the erasure before release. The erasure helper exposed to the API requires a pending deletion and a distinct active super administrator. The idempotent restoration helper is restricted to the migration owner.

The export provides current profile, available login-provider metadata, assigned capabilities and ownership links. A live data-inventory review must establish which other processing systems, historical records and restricted evidence belong in a legal export. The owner must also determine retention and disposal schedules for audit, requests, tombstones, artwork rights, backup media and third-party data. The API implements first-party review and erasure controls and the restore gate. It does not certify legal compliance.

## Reproduce the checks

- In a built workspace with a migrated disposable PostgreSQL database, set `DATABASE_TEST_URL` to the restricted API fixture login and `DATABASE_STAFF_MFA_OWNER_TEST_URL` to its migration login. Run `pnpm --filter @endercharts/auth test`. The assertions exercise proof binding, replay, invalidation, recovery and atomic shared quotas.
- Set `DATABASE_PHASE4_TEST_URL` and `DATABASE_PHASE4_APP_TEST_URL` to the owner and runtime fixture URLs. Run `node --test apps/api/integration/identity.test.mjs` to verify the API session, privacy and legacy identity paths.
- Run `node --test apps/api/integration/identity-mail.test.mjs` on a host with OpenSSL. The test only delivers to a temporary loopback SMTP relay. It accepts an explicitly trusted fixture certificate and rejects the same relay under the default trust store.
- Use the Phase 9 fictional browser preview to verify the password challenge, code prompt and step-up UI across the web proxy. See [accessibility and browser verification](accessibility.md).

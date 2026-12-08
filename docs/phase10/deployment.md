# Private HTTPS staging

Run the rehearsal on a trusted Linux host with Docker Engine 28 or newer, Compose v2 with `!reset` support, Node.js 24, OpenSSL and a local Unix Docker socket. Use a private VM or host with standard Docker bridge routing and an inbound firewall. The sole published endpoint is TCP on `127.0.0.1`. Do not add a public tunnel or vhost for this project. Docker Engine versions before 28 publish loopback with different reachability on the local network. See [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/).

Choose a new absolute directory outside the source checkout. Initialization creates an owner-only directory and random project name, generates new PostgreSQL, Redis and authentication credentials, and uses the project name as its queue prefix. The private HTTPS certificate is issued for `charts.staging.test` by a staging-specific CA. PostgreSQL and Redis have a different local CA. Signing keys are removed after issuance. Reinitialize a new directory when certificates expire.

```sh
stage_dir=/private/operator-controlled/endercharts-staging
node scripts/release/staging.mjs init "$stage_dir" 3443
node scripts/release/staging.mjs start "$stage_dir"
node scripts/release/staging.mjs check "$stage_dir"
```

Run `start` with the verified bundle directory and its separately recorded manifest SHA-256 to rehearse preloaded release images. Load the bundle on the same host first. When selecting a bundle, the launcher takes the base Compose topology, PostgreSQL initialization SQL, Redis launcher and Nginx routing from the approved committed archive. It verifies those files on each start and check and compares the running image IDs and read-only mounts during `check`. The explicit Phase 9 rollback baseline uses its archived service topology and runtime files with the Phase 10 staging adapter, which supplies the private listener and noindex policy.

```sh
node scripts/release/bundle.mjs load "$bundle_dir" "$manifest_sha256"
node scripts/release/staging.mjs start "$stage_dir" "$bundle_dir" "$manifest_sha256"
node scripts/release/staging.mjs check "$stage_dir"
```

Use a new private directory when changing an existing local-build rehearsal to an offline release. The deliberate rollback path uses `switch` as described in the [release runbook](release.md). `stop` stops only containers in the selected random Compose project and preserves fixture volumes.

```sh
curl --fail --cacert "$stage_dir/edge/ca.crt" \
  --resolve charts.staging.test:3443:127.0.0.1 \
  https://charts.staging.test:3443/
node scripts/release/staging.mjs stop "$stage_dir"
```

Keep the generated environment and TLS keys in the private directory. Use staging fixtures and reserved `*.test` addresses. The staging guard checks that PostgreSQL, Redis, API, worker and web have no host listener and that the application, datastore and queue networks are internal. No SMTP relay or live provider configuration is supplied. The HTTPS listener sets `X-Robots-Tag: noindex, nofollow` and staging keeps application indexing disabled.

The `check` command verifies HTTPS against the issued CA, certificate hostname, rejection of the internal CA, HSTS, guest session access and isolation of runtime bindings. It submits a fixture sign-in request through Nginx and checks that the API rate-limit record uses the connection address observed by Nginx. The caller-supplied alternate address must have no corresponding bucket. The worker must also complete a BullMQ smoke job using the staging Redis namespace. A real self-hosted ingress uses the [Phase 9 trusted proxy policy](../phase9/authentication.md) at the operator-approved HTTPS origin after production approval.

BEGIN;
SET LOCAL search_path TO public;

-- AlterTable
ALTER TABLE "artists" ADD COLUMN     "published_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "tracks" ADD COLUMN     "published_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "release_families" ADD COLUMN     "published_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "releases" ADD COLUMN     "published_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabled_at" TIMESTAMPTZ(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "token" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "user_id" TEXT NOT NULL,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "access_token" TEXT,
    "refresh_token" TEXT,
    "id_token" TEXT,
    "access_token_expires_at" TIMESTAMPTZ(3),
    "refresh_token_expires_at" TIMESTAMPTZ(3),
    "scope" TEXT,
    "password" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verifications" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_limits" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "last_request" BIGINT NOT NULL,

    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "user_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "granted_by" TEXT,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","role")
);

-- CreateTable
CREATE TABLE "user_permissions" (
    "user_id" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "granted_by" TEXT,

    CONSTRAINT "user_permissions_pkey" PRIMARY KEY ("user_id","permission")
);

-- CreateTable
CREATE TABLE "artist_ownerships" (
    "artist_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "granted_by" TEXT,

    CONSTRAINT "artist_ownerships_pkey" PRIMARY KEY ("artist_id","user_id")
);

-- CreateTable
CREATE TABLE "admin_audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "actor_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_created_at_id_idx" ON "users"("created_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions"("token");

-- CreateIndex
CREATE INDEX "sessions_user_id_expires_at_idx" ON "sessions"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE INDEX "accounts_user_id_idx" ON "accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_provider_id_account_id_key" ON "accounts"("provider_id", "account_id");

-- CreateIndex
CREATE INDEX "verifications_identifier_idx" ON "verifications"("identifier");

-- CreateIndex
CREATE INDEX "verifications_expires_at_idx" ON "verifications"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "rate_limits_key_key" ON "rate_limits"("key");

-- CreateIndex
CREATE INDEX "rate_limits_last_request_idx" ON "rate_limits"("last_request");

-- CreateIndex
CREATE INDEX "user_roles_role_user_id_idx" ON "user_roles"("role", "user_id");

-- CreateIndex
CREATE INDEX "artist_ownerships_user_id_artist_id_idx" ON "artist_ownerships"("user_id", "artist_id");

-- CreateIndex
CREATE INDEX "admin_audit_events_actor_id_created_at_idx" ON "admin_audit_events"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "admin_audit_events_entity_type_entity_id_created_at_idx" ON "admin_audit_events"("entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "admin_audit_events_created_at_id_idx" ON "admin_audit_events"("created_at", "id");

-- CreateIndex
CREATE INDEX "artists_published_at_id_idx" ON "artists"("published_at", "id");

-- CreateIndex
CREATE INDEX "tracks_published_at_id_idx" ON "tracks"("published_at", "id");

-- CreateIndex
CREATE INDEX "release_families_published_at_id_idx" ON "release_families"("published_at", "id");

-- CreateIndex
CREATE INDEX "releases_published_at_id_idx" ON "releases"("published_at", "id");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_permissions" ADD CONSTRAINT "user_permissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "artist_ownerships" ADD CONSTRAINT "artist_ownerships_artist_id_fkey" FOREIGN KEY ("artist_id") REFERENCES "artists"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "artist_ownerships" ADD CONSTRAINT "artist_ownerships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- PostgreSQL invariants not expressible in Prisma.
ALTER TABLE public.users ADD CONSTRAINT users_email_normalized
  CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 1 AND 254);
ALTER TABLE public.rate_limits ADD CONSTRAINT rate_limits_nonnegative
  CHECK (count >= 0 AND last_request >= 0);
ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_key
  CHECK (role IN ('user', 'artist', 'moderator', 'administrator', 'super_administrator'));
ALTER TABLE public.user_permissions ADD CONSTRAINT user_permissions_key
  CHECK (permission IN ('charts.publish', 'charts.correct'));
ALTER TABLE public.admin_audit_events ADD CONSTRAINT admin_audit_events_shape
  CHECK (actor_id ~ '[^[:space:]]' AND action ~ '[^[:space:]]'
     AND entity_type ~ '[^[:space:]]' AND jsonb_typeof(details) = 'object');

CREATE TRIGGER admin_audit_event_immutable
BEFORE UPDATE OR DELETE ON public.admin_audit_events
FOR EACH ROW EXECUTE FUNCTION public.reject_phase3_mutation();

-- Fencing catalog changes and revocations prevents a protected chart operation
-- from carrying obsolete evidence or privileges past its transaction recheck.
CREATE FUNCTION public.lock_chart_and_access_inputs() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(524530003::bigint);
  RETURN NULL;
END;
$$;

CREATE TRIGGER lock_user_access_state
BEFORE UPDATE OF disabled_at, email_verified OR DELETE ON public.users
FOR EACH STATEMENT EXECUTE FUNCTION public.lock_chart_and_access_inputs();

CREATE TRIGGER lock_session_revocation
BEFORE DELETE ON public.sessions
FOR EACH STATEMENT EXECUTE FUNCTION public.lock_chart_and_access_inputs();

CREATE TRIGGER lock_session_identity_changes
BEFORE UPDATE OF token, user_id ON public.sessions
FOR EACH STATEMENT
EXECUTE FUNCTION public.lock_chart_and_access_inputs();

DO $$
DECLARE
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'user_roles', 'user_permissions', 'artist_ownerships',
    'artists', 'artist_social_profiles', 'tracks', 'track_artist_credits', 'release_families',
    'releases', 'release_artist_credits', 'release_tracks', 'platform_recordings',
    'track_recording_assignments', 'release_track_attributions',
    'chart_definitions', 'methodology_versions', 'source_authorization_versions'
  ]
  LOOP
    EXECUTE format(
      'CREATE TRIGGER lock_chart_or_access_input BEFORE INSERT OR UPDATE OR DELETE ON public.%I
       FOR EACH STATEMENT EXECUTE FUNCTION public.lock_chart_and_access_inputs()', relation
    );
  END LOOP;
END;
$$;

CREATE FUNCTION public.require_remaining_super_administrator() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME = 'user_roles' THEN
    IF OLD.role <> 'super_administrator' THEN RETURN NULL; END IF;
    IF TG_OP = 'UPDATE' AND NEW.role = OLD.role AND NEW.user_id = OLD.user_id THEN RETURN NULL; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = OLD.user_id AND disabled_at IS NULL AND email_verified)
    THEN RETURN NULL; END IF;
  ELSE
    IF OLD.disabled_at IS NOT NULL OR NOT OLD.email_verified THEN RETURN NULL; END IF;
    IF TG_OP = 'UPDATE' AND NEW.disabled_at IS NULL AND NEW.email_verified THEN RETURN NULL; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.user_roles WHERE user_id = OLD.id AND role = 'super_administrator'
    ) THEN RETURN NULL; END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles membership
    JOIN public.users account ON account.id = membership.user_id
    WHERE membership.role = 'super_administrator' AND account.disabled_at IS NULL AND account.email_verified
  ) THEN
    RAISE EXCEPTION 'An active super administrator must remain' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER keep_super_administrator_membership
AFTER DELETE OR UPDATE ON public.user_roles DEFERRABLE INITIALLY IMMEDIATE
FOR EACH ROW EXECUTE FUNCTION public.require_remaining_super_administrator();
CREATE CONSTRAINT TRIGGER keep_super_administrator_account_enabled
AFTER UPDATE ON public.users DEFERRABLE INITIALLY IMMEDIATE
FOR EACH ROW EXECUTE FUNCTION public.require_remaining_super_administrator();

CREATE FUNCTION public.require_elapsed_chart_cutoff() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.tracking_periods period
    JOIN public.tracking_boundaries boundary ON boundary.id = period.closing_boundary_id
    WHERE period.id = NEW.period_id AND boundary.cutoff_at <= clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'The chart cutoff has not elapsed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER elapsed_chart_cutoff_guard
BEFORE INSERT ON public.chart_publications
FOR EACH ROW EXECUTE FUNCTION public.require_elapsed_chart_cutoff();

CREATE FUNCTION public.require_public_chart_subjects() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT starts_with(current_database(), 'endercharts_fixture_') AND EXISTS (
    SELECT 1 FROM public.chart_entries entry
    LEFT JOIN public.tracks track ON track.id = entry.track_id
    LEFT JOIN public.release_families family ON family.id = entry.release_family_id
    WHERE entry.edition_id = NEW.edition_id AND (
      (entry.track_id IS NOT NULL AND
        (track.published_at IS NULL OR track.published_at > clock_timestamp() OR
         (track.archived_at IS NOT NULL AND track.archived_at <= clock_timestamp())))
      OR (entry.release_family_id IS NOT NULL AND
        (family.published_at IS NULL OR family.published_at > clock_timestamp() OR
         (family.archived_at IS NOT NULL AND family.archived_at <= clock_timestamp())))
    )
  ) THEN
    RAISE EXCEPTION 'Chart subjects must be approved and public' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER public_chart_subject_guard
BEFORE INSERT ON public.chart_publications
FOR EACH ROW EXECUTE FUNCTION public.require_public_chart_subjects();

-- The existing fixed-search-path trigger bodies only read locked rows or append
-- an outbox event. Elevate their execution so immutable tables need no UPDATE
-- grant merely for SELECT FOR UPDATE. The API cannot call the functions directly.
ALTER FUNCTION public.guard_snapshot_decision() SECURITY DEFINER;
ALTER FUNCTION public.guard_chart_entry() SECURITY DEFINER;
ALTER FUNCTION public.guard_chart_publication() SECURITY DEFINER;
ALTER FUNCTION public.finish_chart_publication() SECURITY DEFINER;
REVOKE ALL ON FUNCTION public.guard_snapshot_decision(),
  public.guard_chart_entry(), public.guard_chart_publication(), public.finish_chart_publication()
FROM PUBLIC;

-- Call as the migration/schema owner with a provisioned login. The role name is
-- taken from PostgreSQL and is quoted as an identifier for each GRANT.
CREATE FUNCTION public.grant_endercharts_api_runtime(target_role regrole) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  SELECT rolname INTO role_name FROM pg_roles
  WHERE oid = target_role AND rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls);
  IF role_name IS NULL OR target_role = current_user::regrole THEN
    RAISE EXCEPTION 'Use a separate unprivileged runtime login' USING ERRCODE = '22023';
  END IF;

  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.users, public.accounts TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions, public.verifications, public.rate_limits,
    public.user_roles, public.user_permissions, public.artist_ownerships TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT ON public.admin_audit_events TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON
    public.artists, public.tracks, public.release_families, public.releases, public.platform_recordings,
    public.track_recording_assignments, public.release_track_attributions TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.artist_social_profiles, public.track_artist_credits, public.release_artist_credits, public.release_tracks
    TO %I', role_name);
  EXECUTE format('GRANT SELECT ON public.chart_calendars, public.chart_definitions,
    public.methodology_versions, public.chart_outbox TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT ON public.tracking_boundaries, public.tracking_periods,
    public.source_authorization_versions, public.snapshot_slots, public.stream_snapshots, public.snapshot_decisions,
    public.chart_editions, public.chart_entries, public.chart_publications, public.chart_publication_requests TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE (edition_id) ON public.chart_publication_heads TO %I', role_name);
END;
$$;
REVOKE ALL ON FUNCTION public.grant_endercharts_api_runtime(regrole) FROM PUBLIC;

-- Existing and newly initialized Compose volumes use this pair of local login
-- roles. Custom environments call the helper for their configured API role.
DO $$
BEGIN
  IF current_database() = 'endercharts' AND current_user = 'endercharts_migrator'
     AND to_regrole('endercharts_app') IS NOT NULL THEN
    PERFORM public.grant_endercharts_api_runtime('endercharts_app'::regrole);
  END IF;
END;
$$;

COMMIT;

BEGIN;
SET LOCAL search_path TO public;

-- AlterTable
ALTER TABLE "chart_outbox" ADD COLUMN     "failed_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_failure_code" TEXT;

-- CreateTable
CREATE TABLE "collection_schedules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "calendar_id" UUID NOT NULL,
    "methodology_version_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_providers" (
    "key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'disabled',
    "requests_per_minute" INTEGER NOT NULL DEFAULT 60,
    "concurrency" INTEGER NOT NULL DEFAULT 2,
    "max_attempts" INTEGER NOT NULL DEFAULT 4,
    "backoff_until" TIMESTAMPTZ(3),
    "consecutive_auth_failures" INTEGER NOT NULL DEFAULT 0,
    "rate_window_at" TIMESTAMPTZ(3),
    "rate_window_count" INTEGER NOT NULL DEFAULT 0,
    "last_success_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_providers_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "collection_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "schedule_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "boundary_id" UUID NOT NULL,
    "chart_date" DATE NOT NULL,
    "window_opens_at" TIMESTAMPTZ(3) NOT NULL,
    "window_closes_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "roster_captured_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "collection_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "run_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "provider_key" TEXT,
    "recording_id" UUID,
    "authorization_id" UUID,
    "chart_key" TEXT,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "request_key" TEXT NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_token" UUID,
    "lease_expires_at" TIMESTAMPTZ(3),
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "failure_code" TEXT,
    "observation_id" UUID,
    "edition_id" UUID,
    "metric_version" TEXT,
    "source_version" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "job_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "outcome" TEXT,
    "retry_at" TIMESTAMPTZ(3),

    CONSTRAINT "collection_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_outbox" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "job_id" UUID,
    "run_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "dispatched_at" TIMESTAMPTZ(3),
    "failed_at" TIMESTAMPTZ(3),
    "last_failure_code" TEXT,

    CONSTRAINT "collection_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_source_revocations" (
    "authorization_id" UUID NOT NULL,
    "revoked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "collection_source_revocations_pkey" PRIMARY KEY ("authorization_id")
);

-- CreateTable
CREATE TABLE "publication_revalidations" (
    "publication_id" UUID NOT NULL,
    "chart_key" TEXT NOT NULL,
    "from_date" DATE NOT NULL,
    "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publication_revalidations_pkey" PRIMARY KEY ("publication_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "collection_schedules_calendar_id_methodology_version_id_key" ON "collection_schedules"("calendar_id", "methodology_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_runs_period_id_key" ON "collection_runs"("period_id");

-- CreateIndex
CREATE INDEX "collection_runs_schedule_id_chart_date_idx" ON "collection_runs"("schedule_id", "chart_date");

-- CreateIndex
CREATE INDEX "collection_runs_boundary_id_idx" ON "collection_runs"("boundary_id");

-- CreateIndex
CREATE INDEX "collection_runs_window_closes_at_completed_at_idx" ON "collection_runs"("window_closes_at", "completed_at");

-- CreateIndex
CREATE UNIQUE INDEX "collection_jobs_request_key_key" ON "collection_jobs"("request_key");

-- CreateIndex
CREATE INDEX "collection_jobs_status_available_at_id_idx" ON "collection_jobs"("status", "available_at", "id");

-- CreateIndex
CREATE INDEX "collection_jobs_run_id_kind_status_idx" ON "collection_jobs"("run_id", "kind", "status");

-- CreateIndex
CREATE INDEX "collection_jobs_provider_key_status_available_at_idx" ON "collection_jobs"("provider_key", "status", "available_at");

-- CreateIndex
CREATE INDEX "collection_jobs_scheduled_at_id_idx" ON "collection_jobs"("scheduled_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_jobs_run_id_recording_id_key" ON "collection_jobs"("run_id", "recording_id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_jobs_run_id_chart_key_key" ON "collection_jobs"("run_id", "chart_key");

-- CreateIndex
CREATE INDEX "collection_attempts_started_at_job_id_idx" ON "collection_attempts"("started_at", "job_id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_attempts_job_id_number_key" ON "collection_attempts"("job_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "collection_outbox_event_key_key" ON "collection_outbox"("event_key");

-- CreateIndex
CREATE INDEX "collection_outbox_job_id_idx" ON "collection_outbox"("job_id");

-- CreateIndex
CREATE INDEX "collection_outbox_run_id_idx" ON "collection_outbox"("run_id");

-- CreateIndex
CREATE INDEX "publication_revalidations_chart_key_from_date_idx" ON "publication_revalidations"("chart_key", "from_date");

-- AddForeignKey
ALTER TABLE "collection_schedules" ADD CONSTRAINT "collection_schedules_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "chart_calendars"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_schedules" ADD CONSTRAINT "collection_schedules_calendar_id_methodology_version_id_fkey" FOREIGN KEY ("calendar_id", "methodology_version_id") REFERENCES "methodology_versions"("calendar_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_runs" ADD CONSTRAINT "collection_runs_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "collection_schedules"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_runs" ADD CONSTRAINT "collection_runs_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "tracking_periods"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_runs" ADD CONSTRAINT "collection_runs_boundary_id_fkey" FOREIGN KEY ("boundary_id") REFERENCES "tracking_boundaries"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_jobs" ADD CONSTRAINT "collection_jobs_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "collection_runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_jobs" ADD CONSTRAINT "collection_jobs_provider_key_fkey" FOREIGN KEY ("provider_key") REFERENCES "collection_providers"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_jobs" ADD CONSTRAINT "collection_jobs_recording_id_fkey" FOREIGN KEY ("recording_id") REFERENCES "platform_recordings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_jobs" ADD CONSTRAINT "collection_jobs_authorization_id_fkey" FOREIGN KEY ("authorization_id") REFERENCES "source_authorization_versions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_jobs" ADD CONSTRAINT "collection_jobs_chart_key_fkey" FOREIGN KEY ("chart_key") REFERENCES "chart_definitions"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_jobs" ADD CONSTRAINT "collection_jobs_observation_id_fkey" FOREIGN KEY ("observation_id") REFERENCES "stream_snapshots"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_jobs" ADD CONSTRAINT "collection_jobs_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "chart_editions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_attempts" ADD CONSTRAINT "collection_attempts_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "collection_jobs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_outbox" ADD CONSTRAINT "collection_outbox_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "collection_jobs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_outbox" ADD CONSTRAINT "collection_outbox_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "collection_runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "collection_source_revocations" ADD CONSTRAINT "collection_source_revocations_authorization_id_fkey" FOREIGN KEY ("authorization_id") REFERENCES "source_authorization_versions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publication_revalidations" ADD CONSTRAINT "publication_revalidations_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "chart_publications"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publication_revalidations" ADD CONSTRAINT "publication_revalidations_chart_key_fkey" FOREIGN KEY ("chart_key") REFERENCES "chart_definitions"("key") ON DELETE RESTRICT ON UPDATE RESTRICT;


ALTER TABLE collection_providers
  ADD CONSTRAINT collection_provider_key CHECK (key IN ('spotify', 'soundcloud', 'fixture')),
  ADD CONSTRAINT collection_provider_status CHECK (status IN ('enabled', 'disabled', 'paused', 'unconfigured')),
  ADD CONSTRAINT collection_provider_budgets CHECK (
    requests_per_minute BETWEEN 1 AND 10000 AND concurrency BETWEEN 1 AND 50
    AND max_attempts BETWEEN 1 AND 20 AND consecutive_auth_failures >= 0 AND rate_window_count >= 0
  );

ALTER TABLE collection_runs
  ADD CONSTRAINT collection_run_window CHECK (window_opens_at < window_closes_at);

ALTER TABLE collection_jobs
  ADD CONSTRAINT collection_job_shape CHECK (
    (kind = 'collect' AND provider_key IS NOT NULL AND recording_id IS NOT NULL
      AND chart_key IS NULL AND edition_id IS NULL
      AND (authorization_id IS NOT NULL OR status IN ('failed', 'cancelled', 'expired', 'review')))
    OR (kind = 'prepare' AND provider_key IS NULL AND recording_id IS NULL
      AND authorization_id IS NULL AND chart_key IS NOT NULL AND observation_id IS NULL)
  ),
  ADD CONSTRAINT collection_job_status CHECK (
    status IN ('scheduled', 'queued', 'running', 'retrying', 'successful', 'failed', 'cancelled', 'expired', 'review')
  ),
  ADD CONSTRAINT collection_job_lease CHECK (
    (status = 'running' AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
    OR (status <> 'running' AND lease_token IS NULL AND lease_expires_at IS NULL)
  ),
  ADD CONSTRAINT collection_job_bounds CHECK (
    attempt_count >= 0 AND char_length(request_key) BETWEEN 1 AND 160
    AND (failure_code IS NULL OR failure_code ~ '^[a-z][a-z0-9_.:-]{0,95}$')
    AND (metric_version IS NULL OR metric_version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$')
    AND (source_version IS NULL OR source_version ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$')
  );
CREATE INDEX collection_job_expired_lease_idx ON collection_jobs (lease_expires_at, id)
  WHERE status = 'running';

ALTER TABLE collection_attempts
  ADD CONSTRAINT collection_attempt_bounds CHECK (
    number > 0 AND (finished_at IS NULL OR finished_at >= started_at)
    AND (retry_at IS NULL OR retry_at >= started_at)
    AND (outcome IS NULL OR outcome ~ '^[a-z][a-z0-9_.:-]{0,95}$')
  );

ALTER TABLE collection_outbox
  ADD CONSTRAINT collection_outbox_kind CHECK (kind IN ('job.ready', 'observation.accepted', 'run.completed')),
  ADD CONSTRAINT collection_outbox_target CHECK (
    (kind = 'run.completed' AND (job_id IS NOT NULL OR run_id IS NOT NULL))
    OR (kind IN ('job.ready', 'observation.accepted') AND job_id IS NOT NULL)
  ),
  ADD CONSTRAINT collection_outbox_bounds CHECK (
    attempt_count >= 0 AND char_length(event_key) BETWEEN 1 AND 200
    AND (dispatched_at IS NULL OR failed_at IS NULL)
    AND (last_failure_code IS NULL OR last_failure_code ~ '^[a-z][a-z0-9_.:-]{0,95}$')
  );
CREATE INDEX collection_outbox_pending_idx ON collection_outbox (next_attempt_at, id)
  WHERE dispatched_at IS NULL AND failed_at IS NULL;

ALTER TABLE chart_outbox
  ADD CONSTRAINT chart_outbox_dispatch_state CHECK (
    (dispatched_at IS NULL OR failed_at IS NULL)
    AND (last_failure_code IS NULL OR last_failure_code ~ '^[a-z][a-z0-9_.:-]{0,95}$')
  );
DROP INDEX chart_outbox_pending_idx;
CREATE INDEX chart_outbox_pending_idx ON chart_outbox (next_attempt_at)
  WHERE dispatched_at IS NULL AND failed_at IS NULL;

ALTER TABLE collection_source_revocations
  ADD CONSTRAINT collection_revocation_provenance CHECK (
    char_length(actor_id) BETWEEN 1 AND 160 AND char_length(reason) BETWEEN 1 AND 500
    AND actor_id ~ '[^[:space:]]' AND reason ~ '[^[:space:]]'
  );

INSERT INTO collection_providers (key, status) VALUES
  ('fixture', 'disabled'), ('soundcloud', 'unconfigured'), ('spotify', 'unconfigured');

CREATE FUNCTION guard_collection_schedule() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.enabled AND NOT EXISTS (
    SELECT 1 FROM public.methodology_versions
    WHERE id = NEW.methodology_version_id AND calendar_id = NEW.calendar_id
      AND approved_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Collection schedules require an approved methodology'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER collection_schedule_guard BEFORE INSERT OR UPDATE OF enabled, calendar_id, methodology_version_id
  ON collection_schedules FOR EACH ROW EXECUTE FUNCTION guard_collection_schedule();

CREATE FUNCTION guard_collection_run() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.tracking_periods period
    JOIN public.tracking_boundaries boundary ON boundary.id = period.closing_boundary_id
    JOIN public.collection_schedules schedule ON schedule.calendar_id = period.calendar_id
      AND schedule.methodology_version_id = period.methodology_version_id
    WHERE period.id = NEW.period_id AND schedule.id = NEW.schedule_id
      AND boundary.id = NEW.boundary_id AND period.chart_date = NEW.chart_date
      AND boundary.cutoff_at = NEW.window_opens_at AND boundary.window_end_at = NEW.window_closes_at
  ) THEN
    RAISE EXCEPTION 'Collection run does not match the registered tracking period and window'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER collection_run_guard BEFORE INSERT OR UPDATE OF
  schedule_id, period_id, boundary_id, chart_date, window_opens_at, window_closes_at
  ON collection_runs FOR EACH ROW EXECUTE FUNCTION guard_collection_run();

CREATE FUNCTION guard_collection_job() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.authorization_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.source_authorization_versions permission
    WHERE permission.id = NEW.authorization_id AND permission.recording_id = NEW.recording_id
      AND permission.source = CASE WHEN NEW.provider_key = 'fixture' THEN 'manual' ELSE NEW.provider_key END
      AND permission.may_publish
  ) THEN
    RAISE EXCEPTION 'Collection job requires authorization for its recording and source'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.observation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.stream_snapshots snapshot
    JOIN public.snapshot_slots slot ON slot.id = snapshot.slot_id
    JOIN public.collection_runs run ON run.boundary_id = slot.boundary_id
    WHERE snapshot.id = NEW.observation_id AND slot.recording_id = NEW.recording_id AND run.id = NEW.run_id
  ) THEN
    RAISE EXCEPTION 'Collection observation does not match the job recording and boundary'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.edition_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.chart_editions edition
    JOIN public.chart_definitions chart ON chart.id = edition.chart_definition_id
    JOIN public.collection_runs run ON run.period_id = edition.period_id
    WHERE edition.id = NEW.edition_id AND chart.key = NEW.chart_key AND run.id = NEW.run_id
  ) THEN
    RAISE EXCEPTION 'Prepared edition does not match the job chart and period'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER collection_job_guard BEFORE INSERT OR UPDATE OF
  run_id, provider_key, recording_id, authorization_id, chart_key, observation_id, edition_id
  ON collection_jobs FOR EACH ROW EXECUTE FUNCTION guard_collection_job();

-- Revocation is serialized with existing chart input writes. It leaves prior
-- observations and publication revisions intact and disallows future admission.
CREATE FUNCTION guard_collection_revocation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(524530003::bigint);
  NEW.revoked_at := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER collection_revocation_guard BEFORE INSERT ON collection_source_revocations
  FOR EACH ROW EXECUTE FUNCTION guard_collection_revocation();
CREATE TRIGGER collection_source_revocation_immutable BEFORE UPDATE OR DELETE ON collection_source_revocations
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();

CREATE FUNCTION guard_unrevoked_snapshot_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  permission_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'stream_snapshots' THEN
    permission_id := NEW.authorization_id;
  ELSIF NEW.observation_id IS NOT NULL THEN
    SELECT authorization_id INTO permission_id
    FROM public.stream_snapshots WHERE id = NEW.observation_id;
  END IF;
  IF permission_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(524530003::bigint);
    IF EXISTS (
      SELECT 1 FROM public.collection_source_revocations WHERE authorization_id = permission_id
    ) THEN
      RAISE EXCEPTION 'Observation source authorization has been revoked'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_unrevoked_snapshot_source() FROM PUBLIC;
CREATE TRIGGER stream_snapshot_active_source BEFORE INSERT ON stream_snapshots
  FOR EACH ROW EXECUTE FUNCTION guard_unrevoked_snapshot_source();
CREATE TRIGGER snapshot_decision_active_source BEFORE INSERT ON snapshot_decisions
  FOR EACH ROW EXECUTE FUNCTION guard_unrevoked_snapshot_source();

ALTER FUNCTION public.grant_endercharts_api_runtime(regrole) RENAME TO grant_endercharts_invitation_runtime;
CREATE FUNCTION public.grant_endercharts_api_runtime(target_role regrole) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  PERFORM public.grant_endercharts_invitation_runtime(target_role);
  SELECT rolname INTO STRICT role_name FROM pg_roles WHERE oid = target_role;
  EXECUTE format('GRANT SELECT ON public.collection_schedules, public.collection_providers,
    public.collection_runs, public.collection_jobs, public.collection_attempts, public.collection_outbox,
    public.collection_source_revocations, public.publication_revalidations TO %I', role_name);
  EXECUTE format('GRANT INSERT, UPDATE (enabled) ON public.collection_schedules TO %I', role_name);
  EXECUTE format('GRANT UPDATE (status, backoff_until, consecutive_auth_failures, updated_at)
    ON public.collection_providers TO %I', role_name);
  EXECUTE format('GRANT INSERT ON public.collection_runs TO %I', role_name);
  EXECUTE format('GRANT INSERT, UPDATE (status, available_at, lease_token, lease_expires_at,
    finished_at, failure_code, updated_at) ON public.collection_jobs TO %I', role_name);
  EXECUTE format('GRANT UPDATE (finished_at, outcome, retry_at) ON public.collection_attempts TO %I', role_name);
  EXECUTE format('GRANT INSERT, UPDATE (next_attempt_at, attempt_count, dispatched_at, failed_at, last_failure_code)
    ON public.collection_outbox TO %I', role_name);
  EXECUTE format('GRANT INSERT ON public.collection_source_revocations TO %I', role_name);
END;
$$;
REVOKE ALL ON FUNCTION public.grant_endercharts_api_runtime(regrole) FROM PUBLIC;

CREATE FUNCTION public.grant_endercharts_worker_runtime(target_role regrole) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  SELECT rolname INTO role_name FROM pg_roles
  WHERE oid = target_role AND rolcanlogin AND NOT (
    rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication
  );
  IF role_name IS NULL OR target_role = current_user::regrole OR EXISTS (
    SELECT 1 FROM pg_auth_members WHERE member = target_role
  ) OR has_schema_privilege(target_role, 'public', 'CREATE')
    OR has_table_privilege(target_role, 'public.chart_publications', 'INSERT')
    OR has_any_column_privilege(target_role, 'public.chart_publication_heads', 'UPDATE')
    OR has_table_privilege(target_role, 'public.users', 'SELECT')
  THEN
    RAISE EXCEPTION 'Use a separate least-privilege worker login'
      USING ERRCODE = '22023';
  END IF;

  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', role_name);
  EXECUTE format('GRANT SELECT ON public.chart_calendars, public.methodology_versions, public.chart_definitions,
    public.tracks, public.platform_recordings, public.track_recording_assignments,
    public.release_track_attributions, public.release_families, public.releases, public.release_tracks,
    public.source_authorization_versions, public.collection_source_revocations, public.chart_publication_heads,
    public.collection_schedules, public.collection_providers, public.collection_runs, public.collection_jobs,
    public.collection_attempts, public.collection_outbox, public.chart_outbox, public.publication_revalidations
    TO %I', role_name);
  EXECUTE format('GRANT SELECT (id, chart_definition_id, period_id, edition_id, status, published_at)
    ON public.chart_publications TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT ON public.tracking_boundaries, public.tracking_periods,
    public.snapshot_slots, public.stream_snapshots, public.snapshot_decisions, public.chart_editions,
    public.chart_entries TO %I', role_name);
  EXECUTE format('GRANT INSERT, UPDATE (roster_captured_at, completed_at)
    ON public.collection_runs TO %I', role_name);
  EXECUTE format('GRANT UPDATE (status, backoff_until, consecutive_auth_failures, rate_window_at,
    rate_window_count, last_success_at, updated_at) ON public.collection_providers TO %I', role_name);
  EXECUTE format('GRANT INSERT, UPDATE (status, attempt_count, available_at, lease_token, lease_expires_at,
    started_at, finished_at, failure_code, observation_id, edition_id, metric_version, source_version, updated_at)
    ON public.collection_jobs TO %I', role_name);
  EXECUTE format('GRANT INSERT, UPDATE (finished_at, outcome, retry_at)
    ON public.collection_attempts TO %I', role_name);
  EXECUTE format('GRANT INSERT, UPDATE (next_attempt_at, attempt_count, dispatched_at, failed_at, last_failure_code)
    ON public.collection_outbox TO %I', role_name);
  EXECUTE format('GRANT UPDATE (next_attempt_at, attempt_count, dispatched_at, failed_at, last_failure_code)
    ON public.chart_outbox TO %I', role_name);
  EXECUTE format('GRANT INSERT ON public.publication_revalidations TO %I', role_name);
END;
$$;
REVOKE ALL ON FUNCTION public.grant_endercharts_worker_runtime(regrole) FROM PUBLIC;

DO $$
BEGIN
  IF current_database() = 'endercharts' AND current_user = 'endercharts_migrator' THEN
    IF to_regrole('endercharts_app') IS NOT NULL THEN
      PERFORM public.grant_endercharts_api_runtime('endercharts_app'::regrole);
    END IF;
    IF to_regrole('endercharts_worker') IS NOT NULL THEN
      PERFORM public.grant_endercharts_worker_runtime('endercharts_worker'::regrole);
    END IF;
  END IF;
END;
$$;

COMMIT;

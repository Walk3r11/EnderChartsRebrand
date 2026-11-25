BEGIN;
SET LOCAL search_path TO public;

-- AlterTable
ALTER TABLE "methodology_versions" ADD COLUMN     "provisional_policy" JSONB;

-- CreateTable
CREATE TABLE "tracking_boundaries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "calendar_id" UUID NOT NULL,
    "boundary_date" DATE NOT NULL,
    "cutoff_at" TIMESTAMPTZ(3) NOT NULL,
    "window_end_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tracking_boundaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_periods" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "calendar_id" UUID NOT NULL,
    "methodology_version_id" UUID NOT NULL,
    "chart_date" DATE NOT NULL,
    "opening_boundary_id" UUID NOT NULL,
    "closing_boundary_id" UUID NOT NULL,

    CONSTRAINT "tracking_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "release_track_attributions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "track_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_until" DATE,

    CONSTRAINT "release_track_attributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_authorization_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recording_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "series_key" TEXT NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_until" TIMESTAMPTZ(3),
    "approved_by" TEXT NOT NULL,
    "evidence_ref" TEXT NOT NULL,
    "may_publish" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "source_authorization_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "snapshot_slots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recording_id" UUID NOT NULL,
    "boundary_id" UUID NOT NULL,

    CONSTRAINT "snapshot_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stream_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slot_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "source_key" TEXT NOT NULL,
    "count" BIGINT,
    "series_key" TEXT NOT NULL,
    "observed_at" TIMESTAMPTZ(3) NOT NULL,
    "effective_at" TIMESTAMPTZ(3) NOT NULL,
    "time_basis" TEXT NOT NULL,
    "ingested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validation_status" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "evidence_ref" TEXT NOT NULL,
    "authorization_id" UUID,

    CONSTRAINT "stream_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "snapshot_decisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slot_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "observation_id" UUID,
    "previous_decision_id" UUID,
    "actor" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "snapshot_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chart_editions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "chart_definition_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "input_digest" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "coverage" JSONB NOT NULL,
    "metric_basis" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chart_editions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chart_entries" (
    "edition_id" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "track_id" UUID,
    "release_family_id" UUID,
    "metrics" JSONB NOT NULL,

    CONSTRAINT "chart_entries_pkey" PRIMARY KEY ("edition_id","rank")
);

-- CreateTable
CREATE TABLE "chart_publications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "chart_definition_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "edition_id" UUID NOT NULL,
    "previous_edition_id" UUID,
    "status" TEXT NOT NULL,
    "request_key" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chart_publications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chart_publication_heads" (
    "chart_definition_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "edition_id" UUID NOT NULL,

    CONSTRAINT "chart_publication_heads_pkey" PRIMARY KEY ("chart_definition_id","period_id")
);

-- CreateTable
CREATE TABLE "chart_publication_requests" (
    "request_key" TEXT NOT NULL,
    "request_digest" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chart_publication_requests_pkey" PRIMARY KEY ("request_key")
);

-- CreateTable
CREATE TABLE "chart_outbox" (
    "publication_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispatched_at" TIMESTAMPTZ(3),

    CONSTRAINT "chart_outbox_pkey" PRIMARY KEY ("publication_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tracking_boundaries_calendar_id_id_key" ON "tracking_boundaries"("calendar_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tracking_boundaries_calendar_id_boundary_date_key" ON "tracking_boundaries"("calendar_id", "boundary_date");

-- CreateIndex
CREATE INDEX "tracking_periods_calendar_id_methodology_version_id_idx" ON "tracking_periods"("calendar_id", "methodology_version_id");

-- CreateIndex
CREATE INDEX "tracking_periods_calendar_id_opening_boundary_id_idx" ON "tracking_periods"("calendar_id", "opening_boundary_id");

-- CreateIndex
CREATE INDEX "tracking_periods_calendar_id_closing_boundary_id_idx" ON "tracking_periods"("calendar_id", "closing_boundary_id");

-- CreateIndex
CREATE UNIQUE INDEX "tracking_periods_calendar_id_chart_date_key" ON "tracking_periods"("calendar_id", "chart_date");

-- CreateIndex
CREATE INDEX "release_track_attributions_track_id_effective_from_idx" ON "release_track_attributions"("track_id", "effective_from");

-- CreateIndex
CREATE INDEX "release_track_attributions_family_id_effective_from_idx" ON "release_track_attributions"("family_id", "effective_from");

-- CreateIndex
CREATE INDEX "source_authorization_versions_recording_id_source_series_ke_idx" ON "source_authorization_versions"("recording_id", "source", "series_key", "valid_from");

-- CreateIndex
CREATE INDEX "snapshot_slots_boundary_id_idx" ON "snapshot_slots"("boundary_id");

-- CreateIndex
CREATE UNIQUE INDEX "snapshot_slots_recording_id_boundary_id_key" ON "snapshot_slots"("recording_id", "boundary_id");

-- CreateIndex
CREATE INDEX "stream_snapshots_slot_id_effective_at_idx" ON "stream_snapshots"("slot_id", "effective_at");

-- CreateIndex
CREATE INDEX "stream_snapshots_authorization_id_idx" ON "stream_snapshots"("authorization_id");

-- CreateIndex
CREATE UNIQUE INDEX "stream_snapshots_id_slot_id_key" ON "stream_snapshots"("id", "slot_id");

-- CreateIndex
CREATE UNIQUE INDEX "stream_snapshots_source_source_key_key" ON "stream_snapshots"("source", "source_key");

-- CreateIndex
CREATE INDEX "snapshot_decisions_observation_id_slot_id_idx" ON "snapshot_decisions"("observation_id", "slot_id");

-- CreateIndex
CREATE INDEX "snapshot_decisions_previous_decision_id_slot_id_idx" ON "snapshot_decisions"("previous_decision_id", "slot_id");

-- CreateIndex
CREATE UNIQUE INDEX "snapshot_decisions_id_slot_id_key" ON "snapshot_decisions"("id", "slot_id");

-- CreateIndex
CREATE UNIQUE INDEX "snapshot_decisions_slot_id_sequence_key" ON "snapshot_decisions"("slot_id", "sequence");

-- CreateIndex
CREATE INDEX "chart_editions_period_id_idx" ON "chart_editions"("period_id");

-- CreateIndex
CREATE UNIQUE INDEX "chart_editions_chart_definition_id_period_id_id_key" ON "chart_editions"("chart_definition_id", "period_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "chart_editions_chart_definition_id_period_id_revision_key" ON "chart_editions"("chart_definition_id", "period_id", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "chart_editions_chart_definition_id_period_id_input_digest_key" ON "chart_editions"("chart_definition_id", "period_id", "input_digest");

-- CreateIndex
CREATE INDEX "chart_entries_track_id_idx" ON "chart_entries"("track_id");

-- CreateIndex
CREATE INDEX "chart_entries_release_family_id_idx" ON "chart_entries"("release_family_id");

-- CreateIndex
CREATE UNIQUE INDEX "chart_entries_edition_id_track_id_key" ON "chart_entries"("edition_id", "track_id");

-- CreateIndex
CREATE UNIQUE INDEX "chart_entries_edition_id_release_family_id_key" ON "chart_entries"("edition_id", "release_family_id");

-- CreateIndex
CREATE UNIQUE INDEX "chart_publications_request_key_key" ON "chart_publications"("request_key");

-- CreateIndex
CREATE INDEX "chart_publications_chart_definition_id_period_id_previous_e_idx" ON "chart_publications"("chart_definition_id", "period_id", "previous_edition_id");

-- CreateIndex
CREATE UNIQUE INDEX "chart_publications_chart_definition_id_period_id_edition_id_key" ON "chart_publications"("chart_definition_id", "period_id", "edition_id");

-- CreateIndex
CREATE UNIQUE INDEX "methodology_versions_calendar_id_id_key" ON "methodology_versions"("calendar_id", "id");

-- AddForeignKey
ALTER TABLE "tracking_boundaries" ADD CONSTRAINT "tracking_boundaries_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "chart_calendars"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tracking_periods" ADD CONSTRAINT "tracking_periods_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "chart_calendars"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tracking_periods" ADD CONSTRAINT "tracking_periods_calendar_id_methodology_version_id_fkey" FOREIGN KEY ("calendar_id", "methodology_version_id") REFERENCES "methodology_versions"("calendar_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tracking_periods" ADD CONSTRAINT "tracking_periods_calendar_id_opening_boundary_id_fkey" FOREIGN KEY ("calendar_id", "opening_boundary_id") REFERENCES "tracking_boundaries"("calendar_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tracking_periods" ADD CONSTRAINT "tracking_periods_calendar_id_closing_boundary_id_fkey" FOREIGN KEY ("calendar_id", "closing_boundary_id") REFERENCES "tracking_boundaries"("calendar_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "release_track_attributions" ADD CONSTRAINT "release_track_attributions_track_id_fkey" FOREIGN KEY ("track_id") REFERENCES "tracks"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "release_track_attributions" ADD CONSTRAINT "release_track_attributions_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "release_families"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "source_authorization_versions" ADD CONSTRAINT "source_authorization_versions_recording_id_fkey" FOREIGN KEY ("recording_id") REFERENCES "platform_recordings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "snapshot_slots" ADD CONSTRAINT "snapshot_slots_recording_id_fkey" FOREIGN KEY ("recording_id") REFERENCES "platform_recordings"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "snapshot_slots" ADD CONSTRAINT "snapshot_slots_boundary_id_fkey" FOREIGN KEY ("boundary_id") REFERENCES "tracking_boundaries"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stream_snapshots" ADD CONSTRAINT "stream_snapshots_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "snapshot_slots"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stream_snapshots" ADD CONSTRAINT "stream_snapshots_authorization_id_fkey" FOREIGN KEY ("authorization_id") REFERENCES "source_authorization_versions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "snapshot_decisions" ADD CONSTRAINT "snapshot_decisions_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "snapshot_slots"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "snapshot_decisions" ADD CONSTRAINT "snapshot_decisions_observation_id_slot_id_fkey" FOREIGN KEY ("observation_id", "slot_id") REFERENCES "stream_snapshots"("id", "slot_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "snapshot_decisions" ADD CONSTRAINT "snapshot_decisions_previous_decision_id_slot_id_fkey" FOREIGN KEY ("previous_decision_id", "slot_id") REFERENCES "snapshot_decisions"("id", "slot_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chart_editions" ADD CONSTRAINT "chart_editions_chart_definition_id_fkey" FOREIGN KEY ("chart_definition_id") REFERENCES "chart_definitions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chart_editions" ADD CONSTRAINT "chart_editions_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "tracking_periods"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chart_entries" ADD CONSTRAINT "chart_entries_edition_id_fkey" FOREIGN KEY ("edition_id") REFERENCES "chart_editions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chart_entries" ADD CONSTRAINT "chart_entries_track_id_fkey" FOREIGN KEY ("track_id") REFERENCES "tracks"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chart_entries" ADD CONSTRAINT "chart_entries_release_family_id_fkey" FOREIGN KEY ("release_family_id") REFERENCES "release_families"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chart_publications" ADD CONSTRAINT "chart_publications_chart_definition_id_period_id_edition_i_fkey" FOREIGN KEY ("chart_definition_id", "period_id", "edition_id") REFERENCES "chart_editions"("chart_definition_id", "period_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chart_publications" ADD CONSTRAINT "chart_publications_chart_definition_id_period_id_previous__fkey" FOREIGN KEY ("chart_definition_id", "period_id", "previous_edition_id") REFERENCES "chart_publications"("chart_definition_id", "period_id", "edition_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chart_publication_heads" ADD CONSTRAINT "chart_publication_heads_chart_definition_id_period_id_edit_fkey" FOREIGN KEY ("chart_definition_id", "period_id", "edition_id") REFERENCES "chart_publications"("chart_definition_id", "period_id", "edition_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "chart_outbox" ADD CONSTRAINT "chart_outbox_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "chart_publications"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- These cross-row guarantees are managed in PostgreSQL.
ALTER TABLE methodology_versions
  ADD CONSTRAINT methodology_versions_provisional_policy_object
    CHECK (provisional_policy IS NULL OR jsonb_typeof(provisional_policy) = 'object');

ALTER TABLE tracking_boundaries
  ADD CONSTRAINT tracking_boundaries_positive_window CHECK (window_end_at > cutoff_at);

ALTER TABLE release_track_attributions
  ADD CONSTRAINT release_track_attributions_effective_window
    CHECK (effective_until IS NULL OR effective_until > effective_from),
  ADD CONSTRAINT release_track_attributions_no_overlap
    EXCLUDE USING gist (track_id WITH =, daterange(effective_from, effective_until, '[)') WITH &&);

ALTER TABLE source_authorization_versions
  ADD CONSTRAINT source_authorization_versions_source
    CHECK (source IN ('spotify', 'soundcloud', 'manual')),
  ADD CONSTRAINT source_authorization_versions_validity
    CHECK (valid_until IS NULL OR valid_until > valid_from),
  ADD CONSTRAINT source_authorization_versions_provenance CHECK (
    series_key ~ '[^[:space:]]' AND approved_by ~ '[^[:space:]]' AND evidence_ref ~ '[^[:space:]]'
  );

ALTER TABLE stream_snapshots
  ADD CONSTRAINT stream_snapshots_source CHECK (source IN ('spotify', 'soundcloud', 'manual', 'fixture')),
  ADD CONSTRAINT stream_snapshots_provenance CHECK (
    source_key ~ '[^[:space:]]' AND series_key ~ '[^[:space:]]' AND
    actor ~ '[^[:space:]]' AND evidence_ref ~ '[^[:space:]]'
  ),
  ADD CONSTRAINT stream_snapshots_source_auth CHECK ((source = 'fixture') = (authorization_id IS NULL)),
  ADD CONSTRAINT stream_snapshots_validation_status
    CHECK (validation_status IN ('valid', 'invalid', 'stale', 'unavailable')),
  ADD CONSTRAINT stream_snapshots_accepted_count CHECK (
    (count IS NULL OR count >= 0) AND (validation_status <> 'valid' OR count IS NOT NULL)
  ),
  ADD CONSTRAINT stream_snapshots_time_basis CHECK (
    (time_basis = 'observed' AND effective_at = observed_at) OR
    (time_basis = 'source_as_of' AND effective_at <= observed_at)
  );

ALTER TABLE snapshot_decisions
  ADD CONSTRAINT snapshot_decisions_sequence CHECK (
    (sequence = 1 AND previous_decision_id IS NULL) OR
    (sequence > 1 AND previous_decision_id IS NOT NULL)
  ),
  ADD CONSTRAINT snapshot_decisions_provenance CHECK (actor ~ '[^[:space:]]' AND reason ~ '[^[:space:]]');

ALTER TABLE chart_editions
  ADD CONSTRAINT chart_editions_revision_positive CHECK (revision > 0),
  ADD CONSTRAINT chart_editions_input_digest_format CHECK (input_digest ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT chart_editions_internal_state CHECK (state IN ('draft', 'incomplete', 'provisional')),
  ADD CONSTRAINT chart_editions_coverage_object CHECK (jsonb_typeof(coverage) = 'object'),
  ADD CONSTRAINT chart_editions_metric_basis_object CHECK (jsonb_typeof(metric_basis) = 'object');

ALTER TABLE chart_entries
  ADD CONSTRAINT chart_entries_one_subject CHECK ((track_id IS NULL) <> (release_family_id IS NULL)),
  ADD CONSTRAINT chart_entries_rank_positive CHECK (rank > 0),
  ADD CONSTRAINT chart_entries_metrics_object CHECK (jsonb_typeof(metrics) = 'object');

ALTER TABLE chart_publications
  ADD CONSTRAINT chart_publications_status CHECK (
    (status = 'finalized' AND previous_edition_id IS NULL) OR
    (status = 'corrected' AND previous_edition_id IS NOT NULL AND previous_edition_id <> edition_id)
  ),
  ADD CONSTRAINT chart_publications_provenance CHECK (
    request_key ~ '[^[:space:]]' AND actor ~ '[^[:space:]]' AND reason ~ '[^[:space:]]'
  );

ALTER TABLE chart_publication_requests
  ADD CONSTRAINT chart_publication_requests_key_present CHECK (request_key ~ '[^[:space:]]'),
  ADD CONSTRAINT chart_publication_requests_digest_format CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT chart_publication_requests_result_json CHECK (jsonb_typeof(result) IN ('object', 'array'));

ALTER TABLE chart_outbox
  ADD CONSTRAINT chart_outbox_attempt_count_nonnegative CHECK (attempt_count >= 0);
CREATE INDEX chart_outbox_pending_idx ON chart_outbox (next_attempt_at) WHERE dispatched_at IS NULL;

CREATE FUNCTION reject_phase3_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER tracking_boundary_immutable BEFORE UPDATE OR DELETE ON tracking_boundaries
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();
CREATE TRIGGER tracking_period_immutable BEFORE UPDATE OR DELETE ON tracking_periods
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();
CREATE TRIGGER source_authorization_version_immutable BEFORE UPDATE OR DELETE ON source_authorization_versions
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();
CREATE TRIGGER snapshot_slot_immutable BEFORE UPDATE OR DELETE ON snapshot_slots
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();
CREATE TRIGGER stream_snapshot_immutable BEFORE UPDATE OR DELETE ON stream_snapshots
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();
CREATE TRIGGER snapshot_decision_immutable BEFORE UPDATE OR DELETE ON snapshot_decisions
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();
CREATE TRIGGER chart_edition_immutable BEFORE UPDATE OR DELETE ON chart_editions
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();
CREATE TRIGGER chart_entry_immutable BEFORE UPDATE OR DELETE ON chart_entries
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();
CREATE TRIGGER chart_publication_immutable BEFORE UPDATE OR DELETE ON chart_publications
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();
CREATE TRIGGER chart_publication_request_immutable BEFORE UPDATE OR DELETE ON chart_publication_requests
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();

CREATE FUNCTION guard_tracking_period() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.tracking_boundaries opening
    JOIN public.tracking_boundaries closing ON closing.calendar_id = opening.calendar_id
    JOIN public.methodology_versions policy ON policy.calendar_id = opening.calendar_id
    WHERE opening.id = NEW.opening_boundary_id AND closing.id = NEW.closing_boundary_id
      AND policy.id = NEW.methodology_version_id AND policy.approved_at IS NOT NULL
      AND opening.calendar_id = NEW.calendar_id AND opening.boundary_date = NEW.chart_date
      AND closing.boundary_date = NEW.chart_date + 1 AND opening.cutoff_at < closing.cutoff_at
  ) THEN
    RAISE EXCEPTION 'Tracking period requires adjacent boundaries and an approved policy from the same calendar'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tracking_period_guard BEFORE INSERT ON tracking_periods
  FOR EACH ROW EXECUTE FUNCTION guard_tracking_period();

CREATE FUNCTION guard_release_track_attribution() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.releases release
    JOIN public.release_tracks listing ON listing.release_id = release.id
    WHERE release.family_id = NEW.family_id AND listing.track_id = NEW.track_id
      AND release.kind IN ('album', 'ep')
      AND release.release_date <= NEW.effective_from
  ) THEN
    RAISE EXCEPTION 'An attribution requires the track on an eligible family release'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER release_track_attribution_guard BEFORE INSERT OR UPDATE ON release_track_attributions
  FOR EACH ROW EXECUTE FUNCTION guard_release_track_attribution();

CREATE FUNCTION guard_stream_snapshot() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  recording uuid;
  platform text;
  cutoff timestamptz;
  window_end timestamptz;
BEGIN
  SELECT slot.recording_id, catalog.platform::text, boundary.cutoff_at, boundary.window_end_at
    INTO recording, platform, cutoff, window_end
  FROM public.snapshot_slots slot
  JOIN public.tracking_boundaries boundary ON boundary.id = slot.boundary_id
  JOIN public.platform_recordings catalog ON catalog.id = slot.recording_id
  WHERE slot.id = NEW.slot_id;

  IF NEW.source = 'fixture' THEN
    IF NOT starts_with(current_database(), 'endercharts_fixture_') THEN
      RAISE EXCEPTION 'Fixture observations require an isolated fixture database' USING ERRCODE = '23514';
    END IF;
  ELSIF (NEW.source <> 'manual' AND NEW.source <> platform) OR NOT EXISTS (
    SELECT 1 FROM public.source_authorization_versions grant_version
    WHERE grant_version.id = NEW.authorization_id AND grant_version.recording_id = recording
      AND grant_version.source = NEW.source AND grant_version.series_key = NEW.series_key
      AND NEW.effective_at >= grant_version.valid_from
      AND (grant_version.valid_until IS NULL OR
        (NEW.effective_at < grant_version.valid_until AND NEW.ingested_at < grant_version.valid_until))
  ) THEN
    RAISE EXCEPTION 'Snapshot has no matching authorization for its recording, source, series and time'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.validation_status = 'valid' AND NOT (NEW.effective_at >= cutoff AND NEW.effective_at < window_end) THEN
    RAISE EXCEPTION 'Valid snapshot effective time falls outside the boundary window' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stream_snapshot_guard BEFORE INSERT ON stream_snapshots
  FOR EACH ROW EXECUTE FUNCTION guard_stream_snapshot();

CREATE FUNCTION guard_snapshot_decision() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  prior_id uuid;
  prior_sequence int;
BEGIN
  PERFORM id FROM public.snapshot_slots WHERE id = NEW.slot_id FOR UPDATE;
  SELECT id, sequence INTO prior_id, prior_sequence
    FROM public.snapshot_decisions WHERE slot_id = NEW.slot_id ORDER BY sequence DESC LIMIT 1;
  IF NEW.previous_decision_id IS DISTINCT FROM prior_id OR NEW.sequence <> COALESCE(prior_sequence, 0) + 1 THEN
    RAISE EXCEPTION 'Snapshot decision must extend the current slot head' USING ERRCODE = '23514';
  END IF;
  IF NEW.observation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.stream_snapshots
    WHERE id = NEW.observation_id AND slot_id = NEW.slot_id AND validation_status = 'valid'
  ) THEN
    RAISE EXCEPTION 'Snapshot decision requires a valid observation from the same slot' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER snapshot_decision_guard BEFORE INSERT ON snapshot_decisions
  FOR EACH ROW EXECUTE FUNCTION guard_snapshot_decision();

CREATE FUNCTION guard_chart_edition() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.chart_definitions definition
    JOIN public.tracking_periods period ON period.calendar_id = definition.calendar_id
    WHERE definition.id = NEW.chart_definition_id AND period.id = NEW.period_id
  ) THEN
    RAISE EXCEPTION 'Chart edition and tracking period require the same calendar' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER chart_edition_guard BEFORE INSERT ON chart_editions
  FOR EACH ROW EXECUTE FUNCTION guard_chart_edition();

CREATE FUNCTION guard_chart_entry() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  chart_subject text;
  chart_rank_limit int;
BEGIN
  SELECT definition.subject::text, definition.rank_limit INTO chart_subject, chart_rank_limit
  FROM public.chart_editions edition
  JOIN public.chart_definitions definition ON definition.id = edition.chart_definition_id
  WHERE edition.id = NEW.edition_id
  FOR UPDATE OF edition;

  IF NEW.rank > chart_rank_limit OR (chart_subject = 'track') <> (NEW.track_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Chart entry does not match chart subject or rank limit' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.chart_publications WHERE edition_id = NEW.edition_id) THEN
    RAISE EXCEPTION 'Published chart edition entries are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER chart_entry_guard BEFORE INSERT ON chart_entries
  FOR EACH ROW EXECUTE FUNCTION guard_chart_entry();

CREATE FUNCTION guard_chart_publication() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  public_edition uuid;
  edition_state text;
  edition_coverage jsonb;
  chart_subject text;
BEGIN
  SELECT subject::text INTO chart_subject FROM public.chart_definitions
    WHERE id = NEW.chart_definition_id FOR UPDATE;
  SELECT state, coverage INTO edition_state, edition_coverage FROM public.chart_editions
    WHERE id = NEW.edition_id AND chart_definition_id = NEW.chart_definition_id AND period_id = NEW.period_id
    FOR UPDATE;
  SELECT edition_id INTO public_edition FROM public.chart_publication_heads
    WHERE chart_definition_id = NEW.chart_definition_id AND period_id = NEW.period_id;

  IF public_edition IS DISTINCT FROM NEW.previous_edition_id OR edition_state IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Publication must extend the current public head with a finalizable edition'
      USING ERRCODE = '23514';
  END IF;
  IF NOT COALESCE(
    edition_coverage #> '{recordings,expected}' = edition_coverage #> '{recordings,verified}'
    AND jsonb_typeof(edition_coverage #> '{recordings,expected}') = 'number'
    AND edition_coverage #> '{tracks,expected}' = edition_coverage #> '{tracks,verified}'
    AND jsonb_typeof(edition_coverage #> '{tracks,expected}') = 'number'
    AND (chart_subject = 'track' OR
      (edition_coverage #> '{releases,expected}' = edition_coverage #> '{releases,verified}'
       AND jsonb_typeof(edition_coverage #> '{releases,expected}') = 'number'))
    AND edition_coverage -> 'blockingAnomalies' = '[]'::jsonb, false
  ) THEN
    RAISE EXCEPTION 'Publication requires full launch coverage and no blocking anomalies'
      USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.chart_entries WHERE edition_id = NEW.edition_id
    HAVING count(*) <> COALESCE(max(rank), 0)
  ) THEN
    RAISE EXCEPTION 'Published chart ranks must be contiguous' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER chart_publication_guard BEFORE INSERT ON chart_publications
  FOR EACH ROW EXECUTE FUNCTION guard_chart_publication();

CREATE FUNCTION guard_chart_publication_head() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  prior_edition uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Public head removal requires a governed withdrawal' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.chart_definition_id, OLD.period_id) <> (NEW.chart_definition_id, NEW.period_id) THEN
      RAISE EXCEPTION 'A public head cannot change chart or period' USING ERRCODE = '23514';
    END IF;
    prior_edition := OLD.edition_id;
  ELSE
    -- INSERT ... ON CONFLICT runs BEFORE INSERT before its UPDATE branch.
    SELECT edition_id INTO prior_edition FROM public.chart_publication_heads
    WHERE chart_definition_id = NEW.chart_definition_id AND period_id = NEW.period_id;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.chart_publications
    WHERE chart_definition_id = NEW.chart_definition_id AND period_id = NEW.period_id
      AND edition_id = NEW.edition_id AND previous_edition_id IS NOT DISTINCT FROM prior_edition
  ) THEN
    RAISE EXCEPTION 'Public head must advance to the publication for its current predecessor'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER chart_publication_head_guard BEFORE INSERT OR UPDATE OR DELETE ON chart_publication_heads
  FOR EACH ROW EXECUTE FUNCTION guard_chart_publication_head();

CREATE FUNCTION finish_chart_publication() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.chart_publication_heads
    WHERE chart_definition_id = NEW.chart_definition_id AND period_id = NEW.period_id AND edition_id = NEW.edition_id
  ) THEN
    RAISE EXCEPTION 'Publication and public head must commit together' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.chart_outbox (publication_id) VALUES (NEW.id);
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER finish_chart_publication
AFTER INSERT ON chart_publications DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION finish_chart_publication();

COMMIT;

BEGIN;
SET LOCAL search_path TO public;

CREATE TABLE stream_import_batches (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  actor_id TEXT NOT NULL,
  content_digest TEXT NOT NULL,
  status TEXT NOT NULL,
  summary JSONB NOT NULL,
  result JSONB,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  committed_at TIMESTAMPTZ(3),
  CONSTRAINT stream_import_batches_pkey PRIMARY KEY (id),
  CONSTRAINT stream_import_batches_digest CHECK (content_digest ~ '^[a-f0-9]{64}$'),
  CONSTRAINT stream_import_batches_actor CHECK (actor_id ~ '[^[:space:]]'),
  CONSTRAINT stream_import_batches_state CHECK (
    (status IN ('invalid', 'ready') AND committed_at IS NULL AND result IS NULL) OR
    (status = 'committed' AND committed_at IS NOT NULL AND result IS NOT NULL AND jsonb_typeof(result) = 'object')
  ),
  CONSTRAINT stream_import_batches_summary CHECK (jsonb_typeof(summary) = 'object')
);

CREATE UNIQUE INDEX stream_import_batches_actor_id_content_digest_key ON stream_import_batches(actor_id, content_digest);
CREATE INDEX stream_import_batches_actor_id_created_at_idx ON stream_import_batches(actor_id, created_at);
CREATE INDEX stream_import_batches_status_created_at_idx ON stream_import_batches(status, created_at);

CREATE TABLE stream_import_rows (
  batch_id UUID NOT NULL,
  row_number INTEGER NOT NULL,
  report JSONB NOT NULL,
  normalized JSONB,
  CONSTRAINT stream_import_rows_pkey PRIMARY KEY (batch_id, row_number),
  CONSTRAINT stream_import_rows_batch_id_fkey FOREIGN KEY (batch_id)
    REFERENCES stream_import_batches(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT stream_import_rows_number CHECK (row_number > 0),
  CONSTRAINT stream_import_rows_report CHECK (jsonb_typeof(report) = 'object'),
  CONSTRAINT stream_import_rows_normalized CHECK (normalized IS NULL OR jsonb_typeof(normalized) = 'object')
);

CREATE FUNCTION guard_stream_import_batch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IN ('invalid', 'ready') THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'ready' AND NEW.status = 'committed'
      AND ROW(NEW.id, NEW.actor_id, NEW.content_digest, NEW.summary, NEW.created_at)
        IS NOT DISTINCT FROM ROW(OLD.id, OLD.actor_id, OLD.content_digest, OLD.summary, OLD.created_at)
      AND NEW.committed_at >= OLD.created_at THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Import batches can only transition from ready to committed' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER stream_import_batches_state_guard BEFORE INSERT OR UPDATE OR DELETE ON stream_import_batches
  FOR EACH ROW EXECUTE FUNCTION guard_stream_import_batch();
CREATE FUNCTION guard_stream_import_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.stream_import_batches WHERE id = NEW.batch_id AND status IN ('invalid', 'ready')
    FOR SHARE
  ) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'A committed import cannot receive new rows' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER stream_import_rows_state_guard BEFORE INSERT ON stream_import_rows
  FOR EACH ROW EXECUTE FUNCTION guard_stream_import_row();
REVOKE ALL ON FUNCTION guard_stream_import_row() FROM PUBLIC;

CREATE TRIGGER stream_import_rows_immutable BEFORE UPDATE OR DELETE ON stream_import_rows
  FOR EACH ROW EXECUTE FUNCTION reject_phase3_mutation();

-- Extend the original runtime provisioning for local and custom application logins.
ALTER FUNCTION public.grant_endercharts_api_runtime(regrole) RENAME TO grant_endercharts_phase4_runtime;
CREATE FUNCTION public.grant_endercharts_api_runtime(target_role regrole) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  PERFORM public.grant_endercharts_phase4_runtime(target_role);
  SELECT rolname INTO STRICT role_name FROM pg_roles WHERE oid = target_role;
  EXECUTE format('GRANT SELECT, INSERT, UPDATE (status, result, committed_at) ON public.stream_import_batches TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT ON public.stream_import_rows TO %I', role_name);
END;
$$;
REVOKE ALL ON FUNCTION public.grant_endercharts_api_runtime(regrole) FROM PUBLIC;

DO $$
BEGIN
  IF current_database() = 'endercharts' AND current_user = 'endercharts_migrator'
     AND to_regrole('endercharts_app') IS NOT NULL THEN
    PERFORM public.grant_endercharts_api_runtime('endercharts_app'::regrole);
  END IF;
END;
$$;

COMMIT;

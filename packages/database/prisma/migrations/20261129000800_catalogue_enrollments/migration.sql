CREATE TABLE catalogue_enrollments (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  platform streaming_platform NOT NULL,
  external_id text NOT NULL,
  canonical_url text NOT NULL,
  status text NOT NULL DEFAULT 'blocked',
  next_discovery_at timestamptz(3),
  last_discovered_at timestamptz(3),
  issue text,
  artist_id uuid,
  discovery_lease_token uuid,
  discovery_lease_expires_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT catalogue_enrollments_pkey PRIMARY KEY (id),
  CONSTRAINT catalogue_enrollments_artist_id_fkey FOREIGN KEY (artist_id)
    REFERENCES artists (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT catalogue_enrollments_status_check
    CHECK (status IN ('scheduled', 'active', 'blocked', 'review')),
  CONSTRAINT catalogue_enrollments_identity_check
    CHECK (char_length(external_id) BETWEEN 1 AND 160 AND char_length(canonical_url) BETWEEN 1 AND 512),
  CONSTRAINT catalogue_enrollments_issue_check
    CHECK (issue IS NULL OR issue ~ '^[a-z][a-z0-9_]{0,63}$'),
  CONSTRAINT catalogue_enrollments_due_check
    CHECK (next_discovery_at IS NULL OR status IN ('scheduled', 'active')),
  CONSTRAINT catalogue_enrollments_lease_check
    CHECK (
      (discovery_lease_token IS NULL AND discovery_lease_expires_at IS NULL)
      OR (
        discovery_lease_token IS NOT NULL
        AND discovery_lease_expires_at IS NOT NULL
        AND status IN ('scheduled', 'active')
      )
    )
);
CREATE UNIQUE INDEX catalogue_enrollments_platform_external_id_key
  ON catalogue_enrollments (platform, external_id);
CREATE INDEX catalogue_enrollments_next_discovery_at_id_idx
  ON catalogue_enrollments (next_discovery_at, id);
CREATE INDEX catalogue_enrollments_artist_id_idx ON catalogue_enrollments (artist_id);

ALTER FUNCTION public.grant_endercharts_api_runtime(regrole) RENAME TO grant_endercharts_collection_runtime;
CREATE FUNCTION public.grant_endercharts_api_runtime(target_role regrole) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  PERFORM public.grant_endercharts_collection_runtime(target_role);
  SELECT rolname INTO STRICT role_name FROM pg_roles WHERE oid = target_role;
  EXECUTE format('GRANT SELECT (id, platform, external_id, canonical_url, status,
    next_discovery_at, last_discovered_at, issue, artist_id, created_at)
    ON public.catalogue_enrollments TO %I', role_name);
  EXECUTE format('GRANT INSERT (platform, external_id, canonical_url, status,
    next_discovery_at, issue) ON public.catalogue_enrollments TO %I', role_name);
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

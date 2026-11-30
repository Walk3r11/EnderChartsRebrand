CREATE TABLE public.artwork_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  artist_id uuid REFERENCES public.artists(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  track_id uuid REFERENCES public.tracks(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  release_id uuid REFERENCES public.releases(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  release_family_id uuid REFERENCES public.release_families(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  slot text NOT NULL,
  status text NOT NULL DEFAULT 'staged',
  width integer NOT NULL,
  height integer NOT NULL,
  bytes bigint NOT NULL,
  source text NOT NULL DEFAULT 'upload',
  rights_ref text,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_at timestamptz(3),
  retired_at timestamptz(3),
  CONSTRAINT artwork_assets_target_check CHECK (
    num_nonnulls(artist_id, track_id, release_id, release_family_id) = 1
    AND ((artist_id IS NOT NULL AND slot IN ('photo', 'banner'))
      OR (artist_id IS NULL AND slot = 'cover'))
  ),
  CONSTRAINT artwork_assets_image_check CHECK (
    width BETWEEN 1 AND 16384 AND height BETWEEN 1 AND 16384 AND bytes > 0
  ),
  CONSTRAINT artwork_assets_source_check CHECK (source IN ('upload', 'catalogue')),
  CONSTRAINT artwork_assets_rights_check CHECK (
    (rights_ref IS NULL) = (approved_at IS NULL)
    AND (rights_ref IS NULL OR char_length(btrim(rights_ref)) BETWEEN 1 AND 512)
    AND (approved_at IS NULL OR approved_at >= created_at)
    AND (retired_at IS NULL OR retired_at >= COALESCE(approved_at, created_at))
  ),
  CONSTRAINT artwork_assets_status_check CHECK (
    (status = 'staged' AND approved_at IS NULL AND retired_at IS NULL)
    OR (status = 'active' AND approved_at IS NOT NULL AND retired_at IS NULL)
    OR (status = 'retired' AND retired_at IS NOT NULL)
  )
);

CREATE INDEX artwork_assets_artist_id_slot_created_at_idx ON public.artwork_assets (artist_id, slot, created_at);
CREATE INDEX artwork_assets_track_id_slot_created_at_idx ON public.artwork_assets (track_id, slot, created_at);
CREATE INDEX artwork_assets_release_id_slot_created_at_idx ON public.artwork_assets (release_id, slot, created_at);
CREATE INDEX artwork_assets_release_family_id_slot_created_at_idx ON public.artwork_assets (release_family_id, slot, created_at);
CREATE INDEX artwork_assets_status_created_at_idx ON public.artwork_assets (status, created_at);
CREATE INDEX artwork_assets_status_retired_at_idx ON public.artwork_assets (status, retired_at);
CREATE UNIQUE INDEX artwork_assets_active_artist_slot_key ON public.artwork_assets (artist_id, slot)
  WHERE status = 'active' AND artist_id IS NOT NULL;
CREATE UNIQUE INDEX artwork_assets_active_track_slot_key ON public.artwork_assets (track_id, slot)
  WHERE status = 'active' AND track_id IS NOT NULL;
CREATE UNIQUE INDEX artwork_assets_active_release_slot_key ON public.artwork_assets (release_id, slot)
  WHERE status = 'active' AND release_id IS NOT NULL;
CREATE UNIQUE INDEX artwork_assets_active_release_family_slot_key ON public.artwork_assets (release_family_id, slot)
  WHERE status = 'active' AND release_family_id IS NOT NULL;

CREATE FUNCTION public.enforce_artwork_asset_lifecycle()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'staged' THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.status = 'retired' THEN RETURN OLD; END IF;
  ELSIF OLD.status = 'staged' AND NEW.status IN ('active', 'retired') THEN
    RETURN NEW;
  ELSIF OLD.status = 'active' AND NEW.status = 'retired'
    AND OLD.approved_at = NEW.approved_at AND OLD.rights_ref = NEW.rights_ref THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid artwork asset transition' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER artwork_asset_lifecycle
  BEFORE INSERT OR UPDATE OR DELETE ON public.artwork_assets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_artwork_asset_lifecycle();
REVOKE ALL ON FUNCTION public.enforce_artwork_asset_lifecycle() FROM PUBLIC;

CREATE TABLE public.artwork_references (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  artist_id uuid REFERENCES public.artists(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  track_id uuid REFERENCES public.tracks(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  release_id uuid REFERENCES public.releases(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  release_family_id uuid REFERENCES public.release_families(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  slot text NOT NULL,
  platform streaming_platform NOT NULL,
  external_id text NOT NULL,
  url text NOT NULL,
  discovered_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT artwork_references_target_check CHECK (
    num_nonnulls(artist_id, track_id, release_id, release_family_id) = 1
    AND ((artist_id IS NOT NULL AND slot IN ('photo', 'banner'))
      OR (artist_id IS NULL AND slot = 'cover'))
  ),
  CONSTRAINT artwork_references_source_check CHECK (
    char_length(external_id) BETWEEN 1 AND 160
    AND char_length(url) BETWEEN 9 AND 1024 AND starts_with(url, 'https://')
  )
);
CREATE UNIQUE INDEX artwork_reference_source_key
  ON public.artwork_references (platform, external_id, slot, artist_id, track_id, release_id, release_family_id)
  NULLS NOT DISTINCT;
CREATE INDEX artwork_references_artist_id_slot_idx ON public.artwork_references (artist_id, slot);
CREATE INDEX artwork_references_track_id_slot_idx ON public.artwork_references (track_id, slot);
CREATE INDEX artwork_references_release_id_slot_idx ON public.artwork_references (release_id, slot);
CREATE INDEX artwork_references_release_family_id_slot_idx ON public.artwork_references (release_family_id, slot);

ALTER FUNCTION public.grant_endercharts_api_runtime(regrole) RENAME TO grant_endercharts_catalogue_runtime;
CREATE FUNCTION public.grant_endercharts_api_runtime(target_role regrole) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  PERFORM public.grant_endercharts_catalogue_runtime(target_role);
  SELECT rolname INTO STRICT role_name FROM pg_roles WHERE oid = target_role;
  EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.artwork_assets TO %I', role_name);
  EXECUTE format('GRANT UPDATE (status, rights_ref, approved_at, retired_at)
    ON public.artwork_assets TO %I', role_name);
  EXECUTE format('GRANT SELECT ON public.artwork_references TO %I', role_name);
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

-- Only the isolated fixture catalogue can persist its synthetic metadata.
CREATE FUNCTION public.record_fixture_artwork_reference(
  enrollment_id uuid, subject_kind text, subject_id uuid, source_id text, image_slot text, image_url text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  owner_id uuid;
  owner_platform public.streaming_platform;
  owner_external_id text;
  expected_url text;
  known_subject boolean := false;
BEGIN
  IF NOT starts_with(current_database(), 'endercharts_fixture_collection_phase71_') THEN
    RAISE EXCEPTION 'Fixture artwork discovery is disabled for this database' USING ERRCODE = '42501';
  END IF;
  SELECT a.id, e.platform, e.external_id
    INTO owner_id, owner_platform, owner_external_id
    FROM public.catalogue_enrollments e
    JOIN public.artists a ON a.id = e.artist_id
    WHERE e.id = enrollment_id AND e.status IN ('scheduled', 'active')
      AND e.discovery_lease_token IS NOT NULL AND a.archived_at IS NULL
      AND a.slug = 'fixture-71-nova-static'
      AND ((e.platform = 'spotify' AND e.external_id = 'EnderPhase71Fixture000')
        OR (e.platform = 'soundcloud' AND e.external_id = 'endercharts-fixture-nova'));
  IF owner_id IS NULL THEN
    RAISE EXCEPTION 'Artwork reference is outside the approved fixture catalogue' USING ERRCODE = '42501';
  END IF;
  CASE subject_kind
    WHEN 'artist' THEN
      known_subject := subject_id = owner_id AND source_id = owner_external_id AND image_slot IN ('photo', 'banner');
    WHEN 'track' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.platform_recordings r
        JOIN public.track_recording_assignments a ON a.recording_id = r.id AND a.is_primary
          AND a.effective_until IS NULL
        JOIN public.tracks t ON t.id = a.track_id
        JOIN public.track_artist_credits c ON c.track_id = t.id AND c.artist_id = owner_id AND c.position = 1
        WHERE r.platform = owner_platform AND r.external_id = source_id AND r.archived_at IS NULL
          AND t.id = subject_id AND t.archived_at IS NULL
          AND ((owner_platform = 'spotify' AND source_id ~ '^phase7-normal-7100[1-7]$')
            OR (owner_platform = 'soundcloud' AND source_id ~ '^phase7-normal-7110[1-7]$'))
      ) AND image_slot = 'cover' INTO known_subject;
    WHEN 'release' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.releases r
        JOIN public.release_artist_credits c ON c.release_id = r.id AND c.artist_id = owner_id AND c.position = 1
        WHERE r.id = subject_id AND r.archived_at IS NULL
          AND r.slug = 'fixture-71-release-' ||
            left(encode(sha256(convert_to(upper(owner_platform::text) || ':' || source_id, 'UTF8')), 'hex'), 32)
          AND source_id IN (
            'phase71-' || CASE WHEN owner_platform = 'spotify' THEN 'sp' ELSE 'sc' END || '-glass-weather',
            'phase71-' || CASE WHEN owner_platform = 'spotify' THEN 'sp' ELSE 'sc' END || '-signal-burn',
            'phase71-' || CASE WHEN owner_platform = 'spotify' THEN 'sp' ELSE 'sc' END || '-copper-sky',
            'phase71-' || CASE WHEN owner_platform = 'spotify' THEN 'sp' ELSE 'sc' END || '-after-the-relay'
          )
      ) AND image_slot = 'cover' INTO known_subject;
    ELSE
      known_subject := false;
  END CASE;
  expected_url := 'https://media.endercharts.invalid/phase71/' || owner_platform::text || '/' ||
    subject_kind || '/' || source_id || '-' || image_slot || '.webp';
  IF known_subject IS DISTINCT FROM TRUE OR image_url IS DISTINCT FROM expected_url THEN
    RAISE EXCEPTION 'Artwork reference is outside the approved fixture catalogue' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.artwork_references (artist_id, track_id, release_id, slot, platform, external_id, url)
    VALUES (
      CASE WHEN subject_kind = 'artist' THEN subject_id END,
      CASE WHEN subject_kind = 'track' THEN subject_id END,
      CASE WHEN subject_kind = 'release' THEN subject_id END,
      image_slot, owner_platform, source_id, image_url
    )
    ON CONFLICT (platform, external_id, slot, artist_id, track_id, release_id, release_family_id)
      DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.record_fixture_artwork_reference(uuid, text, uuid, text, text, text) FROM PUBLIC;

ALTER FUNCTION public.grant_endercharts_phase71_fixture_runtime(regrole)
  RENAME TO grant_endercharts_phase71_catalogue_runtime;
CREATE FUNCTION public.grant_endercharts_phase71_fixture_runtime(target_role regrole) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  PERFORM public.grant_endercharts_phase71_catalogue_runtime(target_role);
  SELECT rolname INTO STRICT role_name FROM pg_roles WHERE oid = target_role;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.record_fixture_artwork_reference(uuid, text, uuid, text, text, text)
    TO %I', role_name);
END;
$$;
REVOKE ALL ON FUNCTION public.grant_endercharts_phase71_fixture_runtime(regrole) FROM PUBLIC;

DO $$
DECLARE
  runtime_role regrole;
BEGIN
  IF starts_with(current_database(), 'endercharts_fixture_collection_phase71_') THEN
    FOR runtime_role IN
      SELECT acl.grantee::regrole FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(p.proacl) acl
      WHERE p.oid = 'public.approve_phase71_fixture_recording(uuid,uuid)'::regprocedure
        AND acl.privilege_type = 'EXECUTE' AND acl.grantee <> p.proowner AND acl.grantee <> 0
    LOOP
      PERFORM public.grant_endercharts_phase71_fixture_runtime(runtime_role);
    END LOOP;
  END IF;
END;
$$;

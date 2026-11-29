-- The discovery worker may admit only the approved synthetic Phase 7.1 recordings.
CREATE FUNCTION public.approve_phase71_fixture_recording(enrollment_id uuid, recording_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  effective_date date;
BEGIN
  IF NOT starts_with(current_database(), 'endercharts_fixture_collection_phase71_') THEN
    RAISE EXCEPTION 'Phase 7.1 fixture discovery is disabled for this database'
      USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(524530003::bigint);
  SELECT a.effective_from INTO effective_date
  FROM public.catalogue_enrollments e
  JOIN public.artists artist ON artist.id = e.artist_id
    AND artist.slug = 'fixture-71-nova-static' AND artist.archived_at IS NULL
  JOIN public.platform_recordings r ON r.id = $2 AND r.platform = e.platform
  JOIN public.track_recording_assignments a ON a.recording_id = r.id
    AND a.platform = r.platform AND a.is_primary AND a.effective_until IS NULL
  JOIN public.tracks t ON t.id = a.track_id AND t.archived_at IS NULL
  JOIN public.track_artist_credits c ON c.track_id = a.track_id AND c.artist_id = e.artist_id
    AND c.position = 1
  WHERE e.id = $1 AND e.discovery_lease_token IS NOT NULL
    AND e.status IN ('scheduled', 'active')
    AND r.archived_at IS NULL
    AND (
      (e.platform = 'spotify' AND e.external_id = 'EnderPhase71Fixture000'
        AND r.external_id ~ '^phase7-normal-7100[1-7]$')
      OR (e.platform = 'soundcloud' AND e.external_id = 'endercharts-fixture-nova'
        AND r.external_id ~ '^phase7-normal-7110[1-7]$')
    );
  IF effective_date IS NULL THEN
    RAISE EXCEPTION 'Recording is outside the approved Phase 7.1 fixture catalogue'
      USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.source_authorization_versions
    (recording_id, source, series_key, valid_from, approved_by, evidence_ref, may_publish)
  SELECT $2, 'manual', 'fixture.cumulative.v1',
    effective_date::timestamp AT TIME ZONE 'UTC', 'phase71-fixture-policy',
    'fixture:phase71:' || $2::text, true
  WHERE NOT EXISTS (
    SELECT 1 FROM public.source_authorization_versions v
    WHERE v.recording_id = $2
      AND v.source = 'manual' AND v.series_key = 'fixture.cumulative.v1'
  );
END;
$$;
REVOKE ALL ON FUNCTION public.approve_phase71_fixture_recording(uuid, uuid) FROM PUBLIC;

CREATE FUNCTION public.grant_endercharts_phase71_fixture_runtime(target_role regrole)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  IF NOT starts_with(current_database(), 'endercharts_fixture_collection_phase71_') THEN
    RAISE EXCEPTION 'Phase 7.1 fixture runtime requires a dedicated fixture database'
      USING ERRCODE = '42501';
  END IF;
  PERFORM public.grant_endercharts_worker_runtime(target_role);
  SELECT rolname INTO STRICT role_name FROM pg_roles WHERE oid = target_role;
  EXECUTE format('GRANT SELECT ON public.artists, public.track_artist_credits,
    public.release_artist_credits TO %I', role_name);
  EXECUTE format('GRANT INSERT (slug, display_name, created_at) ON public.artists TO %I', role_name);
  EXECUTE format('GRANT INSERT (slug, title, isrc, created_at) ON public.tracks TO %I', role_name);
  EXECUTE format('GRANT INSERT (slug, title, created_at) ON public.release_families TO %I', role_name);
  EXECUTE format('GRANT INSERT (family_id, slug, title, kind, edition, release_date, created_at)
    ON public.releases TO %I', role_name);
  EXECUTE format('GRANT INSERT (track_id, artist_id, position, role)
    ON public.track_artist_credits TO %I', role_name);
  EXECUTE format('GRANT INSERT (release_id, artist_id, position, role)
    ON public.release_artist_credits TO %I', role_name);
  EXECUTE format('GRANT INSERT (release_id, track_id, disc_number, track_number)
    ON public.release_tracks TO %I', role_name);
  EXECUTE format('GRANT INSERT (platform, external_id, created_at)
    ON public.platform_recordings TO %I', role_name);
  EXECUTE format('GRANT INSERT (track_id, recording_id, platform, effective_from, is_primary, created_at)
    ON public.track_recording_assignments TO %I', role_name);
  EXECUTE format('GRANT INSERT (track_id, family_id, effective_from)
    ON public.release_track_attributions TO %I', role_name);
  EXECUTE format('GRANT SELECT, UPDATE (status, next_discovery_at, last_discovered_at, issue,
    artist_id, discovery_lease_token, discovery_lease_expires_at, updated_at)
    ON public.catalogue_enrollments TO %I', role_name);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.approve_phase71_fixture_recording(uuid, uuid)
    TO %I', role_name);
END;
$$;
REVOKE ALL ON FUNCTION public.grant_endercharts_phase71_fixture_runtime(regrole) FROM PUBLIC;

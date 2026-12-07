-- Refuse to describe a live, writable source. The source owner must stop and fence it first.
DO $$
BEGIN
  IF to_regclass('endercharts_restore_hold.pending') IS NOT NULL OR
    EXISTS (
      SELECT FROM pg_roles WHERE rolcanlogin AND rolname IN ('endercharts_app', 'endercharts_worker')
    ) OR
    EXISTS (
      SELECT FROM pg_stat_activity WHERE datname = current_database() AND backend_type = 'client backend'
      AND pid <> pg_backend_pid()
    )
  THEN
    RAISE EXCEPTION 'Canonical source must be frozen before ledger capture';
  END IF;
END
$$;

WITH snapshot AS (
  SELECT convert_from(decode(encoded, 'base64'), 'UTF8')::jsonb AS value
  FROM recovery_input
)
SELECT jsonb_build_object(
  'systemId', (SELECT system_identifier::text FROM pg_control_system()),
  'capturedAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'records', jsonb_build_object(
    'users', COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'id', id, 'disabled', disabled_at IS NOT NULL, 'verified', email_verified
    ) ORDER BY id) FROM public.users), '[]'::jsonb),
    'accounts', COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'id', id, 'user_id', user_id, 'updated_at', updated_at
    ) ORDER BY id) FROM public.accounts), '[]'::jsonb),
    'roles', COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'user_id', user_id, 'role', role
    ) ORDER BY user_id, role) FROM public.user_roles), '[]'::jsonb),
    'permissions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'user_id', user_id, 'permission', permission
    ) ORDER BY user_id, permission) FROM public.user_permissions), '[]'::jsonb),
    'ownerships', COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'user_id', user_id, 'artist_id', artist_id
    ) ORDER BY user_id, artist_id) FROM public.artist_ownerships), '[]'::jsonb),
    'hiddenCatalog', COALESCE((SELECT jsonb_agg(hidden ORDER BY hidden.kind, hidden.id) FROM (
       SELECT 'artist' AS kind, id, archived_at FROM public.artists WHERE archived_at IS NOT NULL
       UNION ALL SELECT 'track', id, archived_at FROM public.tracks WHERE archived_at IS NOT NULL
       UNION ALL SELECT 'release', id, archived_at FROM public.releases WHERE archived_at IS NOT NULL
       UNION ALL SELECT 'family', id, archived_at FROM public.release_families WHERE archived_at IS NOT NULL
    ) hidden), '[]'::jsonb),
    'artwork', COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'id', id, 'status', status, 'retired_at', retired_at
    ) ORDER BY id) FROM public.artwork_assets), '[]'::jsonb),
    'sourceRevocations', COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'authorization_id', authorization_id, 'revoked_at', revoked_at, 'actor_id', actor_id
    ) ORDER BY authorization_id) FROM public.collection_source_revocations
      WHERE revoked_at >= (snapshot.value ->> 'takenAt')::timestamptz), '[]'::jsonb),
    'deletions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
       'user_id', user_id, 'erased_at', erased_at
    ) ORDER BY user_id) FROM public.account_deletion_tombstones), '[]'::jsonb)
  )
)::text
FROM snapshot;

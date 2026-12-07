SELECT pg_advisory_xact_lock(524530003::bigint);
CREATE TEMP TABLE recovery_document AS
  SELECT convert_from(decode(encoded, 'base64'), 'UTF8')::jsonb AS value FROM recovery_input;

DO $$
DECLARE
  proof jsonb;
BEGIN
  SELECT value INTO STRICT proof FROM recovery_document;
  IF NOT EXISTS (
      SELECT FROM endercharts_restore_hold.pending
      WHERE manifest_digest = proof ->> 'manifestDigest'
        AND source_system_id = proof ->> 'systemId'
        AND verified_at IS NOT NULL
        AND (ledger_mac IS NULL OR ledger_mac = proof ->> 'mac')
  ) THEN
    RAISE EXCEPTION 'Recovery ledger does not match the verified restore or its current proof';
  END IF;
END
$$;

-- Restore removals by intersection. Post-snapshot additions are outside this replay.
DELETE FROM public.user_roles target
WHERE NOT EXISTS (
  SELECT FROM recovery_document doc, jsonb_to_recordset(doc.value #> '{records,roles}') AS source(user_id text, role text)
  WHERE (target.user_id, target.role) = (source.user_id, source.role)
);
DELETE FROM public.user_permissions target
WHERE NOT EXISTS (
  SELECT FROM recovery_document doc, jsonb_to_recordset(doc.value #> '{records,permissions}') AS source(user_id text, permission text)
  WHERE (target.user_id, target.permission) = (source.user_id, source.permission)
);
DELETE FROM public.artist_ownerships target
WHERE NOT EXISTS (
  SELECT FROM recovery_document doc, jsonb_to_recordset(doc.value #> '{records,ownerships}') AS source(user_id text, artist_id uuid)
  WHERE (target.user_id, target.artist_id) = (source.user_id, source.artist_id)
);

UPDATE public.users target SET disabled_at = clock_timestamp()
WHERE disabled_at IS NULL AND NOT EXISTS (
  SELECT FROM recovery_document doc, jsonb_to_recordset(doc.value #> '{records,users}') AS source(id text, disabled boolean, verified boolean)
  WHERE source.id = target.id AND NOT source.disabled
);
UPDATE public.users target SET email_verified = false
WHERE email_verified AND NOT EXISTS (
  SELECT FROM recovery_document doc, jsonb_to_recordset(doc.value #> '{records,users}') AS source(id text, disabled boolean, verified boolean)
  WHERE source.id = target.id AND source.verified
);

-- Credential rows changed or removed on the source must be reissued in isolation.
DELETE FROM public.accounts target WHERE NOT EXISTS (
  SELECT FROM recovery_document doc, jsonb_to_recordset(doc.value #> '{records,accounts}') AS source(id text, user_id text, updated_at timestamptz)
  WHERE (source.id, source.user_id, source.updated_at) = (target.id, target.user_id, target.updated_at)
);
DELETE FROM public.sessions;
DELETE FROM public.verifications;
UPDATE public.operator_invitations SET revoked_at = clock_timestamp()
WHERE revoked_at IS NULL AND accepted_at IS NULL;
-- Every restored factor requires independent secure re-enrollment.
DELETE FROM public.staff_factors;

DO $$
DECLARE
  deletion record;
  catalog record;
BEGIN
  FOR deletion IN
    SELECT source.* FROM recovery_document doc,
      jsonb_to_recordset(doc.value #> '{records,deletions}') AS source(user_id text, erased_at timestamptz)
  LOOP
    PERFORM public.reapply_privacy_deletion(deletion.user_id, deletion.erased_at);
  END LOOP;
  FOR catalog IN
    SELECT * FROM (VALUES ('artist', 'artists'), ('track', 'tracks'), ('release', 'releases'),
      ('family', 'release_families')) AS items(kind, table_name)
  LOOP
    EXECUTE format(
      'UPDATE public.%I target SET archived_at = source.archived_at
       FROM recovery_document doc, jsonb_to_recordset(doc.value #> ''{records,hiddenCatalog}'')
          AS source(kind text, id uuid, archived_at timestamptz)
       WHERE source.kind = $1 AND target.id = source.id AND target.archived_at IS NULL',
       catalog.table_name
    ) USING catalog.kind;
  END LOOP;
END
$$;

-- Cleanup can delete retired source metadata, so a missing canonical asset is revoked too.
UPDATE public.artwork_assets target SET status = 'retired',
  retired_at = GREATEST((doc.value ->> 'capturedAt')::timestamptz, target.created_at, target.approved_at)
FROM recovery_document doc
WHERE target.status <> 'retired' AND NOT EXISTS (
  SELECT FROM jsonb_to_recordset(doc.value #> '{records,artwork}') AS source(id uuid, status text)
  WHERE source.id = target.id AND source.status IN ('active', 'staged')
    AND (target.status = 'staged' OR source.status = 'active')
);

INSERT INTO public.collection_source_revocations (authorization_id, actor_id, reason)
SELECT source.authorization_id, source.actor_id, 'Reapplied canonical source restriction during isolated restoration'
FROM recovery_document doc,
  jsonb_to_recordset(doc.value #> '{records,sourceRevocations}') AS source(authorization_id uuid, actor_id text)
JOIN public.source_authorization_versions rights ON rights.id = source.authorization_id
ON CONFLICT (authorization_id) DO NOTHING;

UPDATE endercharts_restore_hold.pending SET
  ledger_mac = doc.value ->> 'mac',
  ledger_captured_at = (doc.value ->> 'capturedAt')::timestamptz,
  rights_review_required = (jsonb_array_length(doc.value #> '{records,sourceRevocations}') > 0)
FROM recovery_document doc;

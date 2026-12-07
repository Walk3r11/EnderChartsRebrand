BEGIN;

ALTER TABLE public.sessions
  ADD COLUMN staff_verified_at timestamptz(3),
  ADD COLUMN staff_proof_digest text,
  ADD CONSTRAINT sessions_staff_proof_pair CHECK (
    (staff_proof_digest IS NULL AND staff_verified_at IS NULL)
    OR (staff_verified_at IS NOT NULL AND staff_proof_digest IS NOT NULL AND staff_proof_digest ~ '^[a-f0-9]{64}$')
  );

CREATE TABLE public.staff_factors (
  user_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  encrypted_secret text NOT NULL,
  last_counter bigint NOT NULL DEFAULT -1 CHECK (last_counter >= -1),
  recovery_digests text[] NOT NULL CHECK (cardinality(recovery_digests) <= 8),
  provisioned_at timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE public.auth_attempt_buckets (
  key text PRIMARY KEY CHECK (key ~ '^[a-f0-9]{64}$'),
  attempts integer NOT NULL CHECK (attempts BETWEEN 1 AND 100),
  expires_at timestamptz(3) NOT NULL
);
CREATE INDEX auth_attempt_buckets_expires_at_idx ON public.auth_attempt_buckets(expires_at);

CREATE TABLE public.account_data_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  kind text NOT NULL CHECK (kind IN ('export', 'deletion')),
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'declined', 'completed')),
  requested_at timestamptz(3) NOT NULL DEFAULT now(),
  decided_at timestamptz(3),
  decided_by text,
  CONSTRAINT account_data_requests_decision CHECK (
    (status = 'pending' AND decided_at IS NULL AND decided_by IS NULL)
    OR (status <> 'pending' AND decided_at >= requested_at AND decided_by IS NOT NULL)
  )
);
CREATE INDEX account_data_requests_user_id_requested_at_idx
  ON public.account_data_requests(user_id, requested_at);
CREATE INDEX account_data_requests_status_requested_at_idx
  ON public.account_data_requests(status, requested_at);
CREATE UNIQUE INDEX account_data_requests_pending_key
  ON public.account_data_requests(user_id, kind) WHERE status = 'pending';

CREATE TABLE public.account_deletion_tombstones (
  user_id text PRIMARY KEY,
  erased_at timestamptz(3) NOT NULL
);

CREATE FUNCTION public.reapply_privacy_deletion(target_user_id text, occurred_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  existing_email text;
BEGIN
  PERFORM pg_advisory_xact_lock(524530003::bigint);
  SELECT email INTO existing_email FROM public.users WHERE id = target_user_id FOR UPDATE;
  IF FOUND THEN
    DELETE FROM public.sessions WHERE user_id = target_user_id;
    DELETE FROM public.accounts WHERE user_id = target_user_id;
    DELETE FROM public.verifications WHERE value = target_user_id OR identifier = existing_email;
    DELETE FROM public.staff_factors WHERE user_id = target_user_id;
    DELETE FROM public.artist_ownerships WHERE user_id = target_user_id;
    DELETE FROM public.user_permissions WHERE user_id = target_user_id;
    DELETE FROM public.user_roles WHERE user_id = target_user_id;
    DELETE FROM public.operator_invitations WHERE email = existing_email;
    DELETE FROM public.account_data_requests WHERE user_id = target_user_id;
    UPDATE public.users SET
      email = 'erased-' || encode(sha256(convert_to(target_user_id, 'UTF8')), 'hex') || '@accounts.invalid',
      name = 'Deleted account',
      email_verified = false,
      image = NULL,
      disabled_at = coalesce(disabled_at, occurred_at),
      updated_at = greatest(updated_at, occurred_at)
    WHERE id = target_user_id;
  END IF;
  INSERT INTO public.account_deletion_tombstones(user_id, erased_at)
    VALUES (target_user_id, occurred_at)
  ON CONFLICT (user_id) DO UPDATE SET erased_at = least(
    public.account_deletion_tombstones.erased_at, excluded.erased_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.reapply_privacy_deletion(text, timestamptz) FROM PUBLIC;

CREATE FUNCTION public.complete_account_erasure(request_id uuid, reviewer_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  target_user_id text;
  erased_at timestamptz := clock_timestamp();
BEGIN
  PERFORM pg_advisory_xact_lock(524530003::bigint);
  SELECT request.user_id INTO target_user_id
    FROM public.account_data_requests request
    WHERE request.id = request_id AND request.kind = 'deletion' AND request.status = 'pending'
    FOR UPDATE;
  IF NOT FOUND OR target_user_id = reviewer_id OR NOT EXISTS (
    SELECT 1 FROM public.users u JOIN public.user_roles r ON r.user_id = u.id
    WHERE u.id = reviewer_id AND u.email_verified AND u.disabled_at IS NULL
      AND r.role = 'super_administrator'
  ) THEN
    RETURN false;
  END IF;
  PERFORM public.reapply_privacy_deletion(target_user_id, erased_at);
  INSERT INTO public.admin_audit_events(actor_id, action, entity_type, entity_id)
    VALUES (reviewer_id, 'privacy.deletion_completed', 'user', target_user_id);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_account_erasure(uuid, text) FROM PUBLIC;

ALTER FUNCTION public.grant_endercharts_api_runtime(regrole) RENAME TO grant_endercharts_artwork_runtime;
CREATE FUNCTION public.grant_endercharts_api_runtime(target_role regrole) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  PERFORM public.grant_endercharts_artwork_runtime(target_role);
  SELECT rolname INTO STRICT role_name FROM pg_roles WHERE oid = target_role;
  EXECUTE format('GRANT SELECT, UPDATE (last_counter, recovery_digests) ON public.staff_factors TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.auth_attempt_buckets TO %I', role_name);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE (status, decided_at, decided_by) ON public.account_data_requests TO %I', role_name);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.complete_account_erasure(uuid, text) TO %I', role_name);
END;
$$;
REVOKE ALL ON FUNCTION public.grant_endercharts_api_runtime(regrole) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'endercharts_app') THEN
    PERFORM public.grant_endercharts_api_runtime('endercharts_app'::regrole);
  END IF;
END;
$$;

COMMIT;

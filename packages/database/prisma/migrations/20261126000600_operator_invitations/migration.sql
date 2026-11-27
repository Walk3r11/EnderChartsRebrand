BEGIN;
SET LOCAL search_path TO public;

CREATE TABLE operator_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_digest text NOT NULL UNIQUE CHECK (token_digest ~ '^[a-f0-9]{64}$'),
  email text NOT NULL CHECK (length(email) <= 254),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  role text NOT NULL CHECK (role IN ('moderator', 'administrator')),
  issued_by text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz(3) NOT NULL CHECK (expires_at > created_at),
  accepted_at timestamptz(3),
  revoked_at timestamptz(3),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX operator_invitations_email_created_at_idx ON operator_invitations (email, created_at);

ALTER FUNCTION public.grant_endercharts_api_runtime(regrole) RENAME TO grant_endercharts_intake_runtime;
CREATE FUNCTION public.grant_endercharts_api_runtime(target_role regrole) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  role_name name;
BEGIN
  PERFORM public.grant_endercharts_intake_runtime(target_role);
  SELECT rolname INTO STRICT role_name FROM pg_roles WHERE oid = target_role;
  EXECUTE format('GRANT SELECT, INSERT, UPDATE (accepted_at, revoked_at) ON public.operator_invitations TO %I', role_name);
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

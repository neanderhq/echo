-- Adopt the existing migration once; retain verified legacy data and history.
DO $echo$
DECLARE applied text;
BEGIN
  SELECT sha256 INTO applied FROM echo_migrations WHERE name='002-onboarding.sql';
  IF applied IS NULL THEN
-- echo legacy source begin
ALTER TABLE accounts ADD COLUMN email_verified_at timestamptz;

CREATE TABLE onboarding_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('company','customer','staff','reset')),
  email text NOT NULL CHECK (email = lower(email)),
  workspace_id uuid REFERENCES workspaces(id),
  board_slug text,
  staff_role text CHECK (staff_role IN ('admin','manager','contributor')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz,
  CHECK ((kind <> 'company') = (workspace_id IS NOT NULL)),
  CHECK ((kind = 'staff') = (staff_role IS NOT NULL)),
  CHECK (kind = 'customer' OR board_slug IS NULL)
);
CREATE INDEX onboarding_expiry ON onboarding_links(expires_at);
CREATE INDEX onboarding_workspace_invites ON onboarding_links(workspace_id, email)
  WHERE kind = 'staff' AND used_at IS NULL AND revoked_at IS NULL;

CREATE TABLE onboarding_attempts (
  key text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX onboarding_attempts_expiry ON onboarding_attempts(expires_at);
-- echo legacy source end
    INSERT INTO echo_migrations(name,sha256) VALUES ('002-onboarding.sql','6a690d3ae46c5bff2c573096bcf3768f7b61417188fd1223d8e0129a10f7a6cd');
  ELSIF applied <> '6a690d3ae46c5bff2c573096bcf3768f7b61417188fd1223d8e0129a10f7a6cd' THEN
    RAISE EXCEPTION 'Applied Echo migration changed: 002-onboarding.sql';
  END IF;
END $echo$;

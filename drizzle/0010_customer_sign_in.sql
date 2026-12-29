-- The client's own product can sign its customers in on the public page. Only the public half of each key is kept here.
CREATE TABLE IF NOT EXISTS signin_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  public_key text NOT NULL,
  created_by uuid REFERENCES accounts(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS signin_keys_active ON signin_keys(workspace_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS customer_identities (
  workspace_id uuid NOT NULL,
  external_id text NOT NULL,
  account_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, external_id),
  UNIQUE (workspace_id, account_id),
  FOREIGN KEY (workspace_id, account_id) REFERENCES memberships(workspace_id, account_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS signin_token_uses (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, token_hash)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS signin_token_uses_expiry ON signin_token_uses(expires_at);
--> statement-breakpoint
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS signin_key_id uuid REFERENCES signin_keys(id) ON DELETE CASCADE;

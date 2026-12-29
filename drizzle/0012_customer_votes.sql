-- When a vote was cast is kept from now on. Earlier votes have no date.
ALTER TABLE votes ADD COLUMN IF NOT EXISTS created_at timestamptz;
--> statement-breakpoint
ALTER TABLE votes ALTER COLUMN created_at SET DEFAULT now();
--> statement-breakpoint
-- A vote a team member added for a customer. The vote itself is stored and counted like any other.
CREATE TABLE IF NOT EXISTS customer_votes (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  added_by uuid NOT NULL REFERENCES accounts(id),
  note text NOT NULL DEFAULT '',
  notify boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, account_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS customer_votes_account ON customer_votes(account_id);

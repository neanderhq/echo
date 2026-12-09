-- Adopt the existing migration once; retain verified legacy data and history.
DO $echo$
DECLARE applied text;
BEGIN
  SELECT sha256 INTO applied FROM echo_migrations WHERE name='003-feedback-email.sql';
  IF applied IS NULL THEN
-- echo legacy source begin
ALTER TABLE memberships
  ADD COLUMN feedback_email_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN feedback_email_revision integer NOT NULL DEFAULT 1;

ALTER TABLE comments ADD COLUMN request_key uuid, ADD COLUMN request_fingerprint text;
CREATE UNIQUE INDEX comments_request_key ON comments(post_id,author_id,request_key) WHERE request_key IS NOT NULL;

CREATE TABLE feedback_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES accounts(id),
  event text NOT NULL CHECK(event IN ('announcement','reply','status')),
  event_key text NOT NULL,
  comment_id uuid REFERENCES comments(id) ON DELETE CASCADE,
  status text CHECK(status IN ('open','review','planned','progress','complete','closed')),
  preference_revision integer NOT NULL,
  unsubscribe_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  state text NOT NULL DEFAULT 'queued'
    CHECK(state IN ('queued','sending','accepted','failed','uncertain','suppressed')),
  attempts integer NOT NULL DEFAULT 0,
  due_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  provider_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id,event,event_key,recipient_id),
  FOREIGN KEY (workspace_id,recipient_id) REFERENCES memberships(workspace_id,account_id),
  CHECK ((event='status' AND status IS NOT NULL AND comment_id IS NULL)
         OR (event<>'status' AND status IS NULL AND comment_id IS NOT NULL))
);

CREATE INDEX feedback_emails_due ON feedback_emails(due_at,id) WHERE state='queued';
CREATE INDEX feedback_emails_unfinished ON feedback_emails(claimed_at) WHERE state='sending';
CREATE INDEX feedback_emails_workspace ON feedback_emails(workspace_id,state);

CREATE TABLE feedback_email_dispatch (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  secret text NOT NULL DEFAULT (gen_random_uuid()::text || gen_random_uuid()::text)
);
INSERT INTO feedback_email_dispatch DEFAULT VALUES;
-- echo legacy source end
    INSERT INTO echo_migrations(name,sha256) VALUES ('003-feedback-email.sql','319676280cf6a5bdec517c0b63eacc5c73903ec5702192757cbd3548c1a0379f');
  ELSIF applied <> '319676280cf6a5bdec517c0b63eacc5c73903ec5702192757cbd3548c1a0379f' THEN
    RAISE EXCEPTION 'Applied Echo migration changed: 003-feedback-email.sql';
  END IF;
END $echo$;

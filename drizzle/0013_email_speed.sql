-- The sending speed counts what each workspace sent in the last minute.
CREATE INDEX IF NOT EXISTS feedback_emails_claimed ON feedback_emails(claimed_at) WHERE claimed_at IS NOT NULL;

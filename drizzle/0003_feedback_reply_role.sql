-- Older replies did not record the sender role. NULL counts for the remainder of the hourly limit.
ALTER TABLE feedback_emails ADD COLUMN IF NOT EXISTS customer_reply boolean;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS feedback_emails_customer_reply ON feedback_emails(workspace_id,created_at)
WHERE event='reply' AND customer_reply IS DISTINCT FROM false;

DO $echo$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
    WHERE attrelid='feedback_emails'::regclass AND attname='customer_reply' AND NOT attisdropped) THEN
    ALTER TABLE feedback_emails ADD COLUMN customer_reply boolean NOT NULL DEFAULT false;
    -- Only the current hour can affect admission. Use the best available role for legacy rows.
    UPDATE feedback_emails AS job SET customer_reply=true
    FROM memberships AS sender
    WHERE job.workspace_id=sender.workspace_id AND job.actor_id=sender.account_id
      AND job.event='reply' AND sender.role='customer' AND job.created_at>now()-interval '1 hour';
  END IF;
END $echo$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS feedback_emails_customer_reply ON feedback_emails(workspace_id,created_at) WHERE customer_reply;

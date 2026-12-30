-- The team hears about new customer posts and assignments, in the app and by email.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_event_check;
--> statement-breakpoint
ALTER TABLE notifications ADD CONSTRAINT notifications_event_check CHECK (event IN ('status','comment','assignment','post'));
--> statement-breakpoint
ALTER TABLE feedback_emails DROP CONSTRAINT IF EXISTS feedback_emails_event_check, DROP CONSTRAINT IF EXISTS feedback_emails_check;
--> statement-breakpoint
ALTER TABLE feedback_emails ADD CONSTRAINT feedback_emails_event_check CHECK (event IN ('announcement','reply','status','post','assignment'));
--> statement-breakpoint
ALTER TABLE feedback_emails ADD CONSTRAINT feedback_emails_check CHECK (
  (event='status') = (status IS NOT NULL) AND (event IN ('announcement','reply')) = (comment_id IS NOT NULL));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS notifications_unread ON notifications(workspace_id, account_id) WHERE read_at IS NULL;

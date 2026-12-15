-- Retain the most recent unread comment notice in each existing discussion.
WITH ranked AS (
  SELECT n.id, row_number() OVER (
    PARTITION BY n.workspace_id,n.account_id,coalesce(p.merged_into,p.id)
    ORDER BY n.created_at DESC,n.id
  ) AS position
  FROM notifications n JOIN posts p ON p.id=n.post_id
  WHERE n.event='comment' AND n.read_at IS NULL
)
DELETE FROM notifications n USING ranked r WHERE n.id=r.id AND r.position>1;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS notifications_unread_comments ON notifications(workspace_id,post_id,account_id)
  WHERE event='comment' AND read_at IS NULL;

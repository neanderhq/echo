-- Keep one unread comment notice per original post so unmerge can restore it.
WITH ranked AS (
  SELECT n.id, row_number() OVER (
    PARTITION BY n.workspace_id,n.account_id,n.post_id
    ORDER BY n.created_at DESC,n.id
  ) AS position
  FROM notifications n
  WHERE n.event='comment' AND n.read_at IS NULL
)
DELETE FROM notifications WHERE id IN (SELECT id FROM ranked WHERE position>1);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS notifications_unread_comments ON notifications(workspace_id,post_id,account_id)
  WHERE event='comment' AND read_at IS NULL;

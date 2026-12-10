ALTER TABLE memberships ADD COLUMN IF NOT EXISTS pending_signin boolean NOT NULL DEFAULT false;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'memberships'::regclass AND conname = 'memberships_pending_signin_requires_inactive'
  ) THEN
    ALTER TABLE memberships ADD CONSTRAINT memberships_pending_signin_requires_inactive
      CHECK (NOT pending_signin OR NOT active);
  END IF;
END;
$$;

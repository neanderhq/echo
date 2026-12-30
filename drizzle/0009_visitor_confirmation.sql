-- Visitors of the public page confirm their email once. The action they started waits with the link.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'onboarding_links'::regclass AND conname = 'onboarding_links_kind_with_sign_in'
      AND pg_get_constraintdef(oid) LIKE '%visitor%'
  ) THEN
    ALTER TABLE onboarding_links
      DROP CONSTRAINT onboarding_links_kind_with_sign_in,
      ADD CONSTRAINT onboarding_links_kind_with_sign_in
        CHECK (kind IN ('company','customer','staff','reset','sign-in','visitor'));
  END IF;
END;
$$;
--> statement-breakpoint
ALTER TABLE onboarding_links ADD COLUMN IF NOT EXISTS visitor_action jsonb;
--> statement-breakpoint
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS email_only boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN IF NOT EXISTS removed_at timestamptz;
--> statement-breakpoint
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS logo bytea, ADD COLUMN IF NOT EXISTS logo_type text;

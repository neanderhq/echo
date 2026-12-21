DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'onboarding_links'::regclass AND conname = 'onboarding_links_kind_with_sign_in'
  ) THEN
    ALTER TABLE onboarding_links
      DROP CONSTRAINT onboarding_links_kind_check,
      ADD CONSTRAINT onboarding_links_kind_with_sign_in
        CHECK (kind IN ('company','customer','staff','reset','sign-in'));
  END IF;
END;
$$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS onboarding_sign_in_key (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  secret text NOT NULL DEFAULT (gen_random_uuid()::text || gen_random_uuid()::text)
);
--> statement-breakpoint
INSERT INTO onboarding_sign_in_key DEFAULT VALUES ON CONFLICT DO NOTHING;

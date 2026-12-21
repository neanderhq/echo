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

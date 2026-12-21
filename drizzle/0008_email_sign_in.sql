ALTER TABLE onboarding_links
  DROP CONSTRAINT onboarding_links_kind_check,
  ADD CONSTRAINT onboarding_links_kind_with_sign_in
    CHECK (kind IN ('company','customer','staff','reset','sign-in'));

ALTER TABLE memberships ADD COLUMN pending_signin boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE memberships ADD CONSTRAINT memberships_pending_signin_requires_inactive
  CHECK (NOT pending_signin OR NOT active);

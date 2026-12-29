-- Boards keep the order the team gives them, and can be put away without losing their posts.
ALTER TABLE boards ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE boards ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;

-- The websites that may show the public page inside theirs. Nobody may until an admin adds one.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS embed_sites text[] NOT NULL DEFAULT '{}';

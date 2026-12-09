CREATE TABLE IF NOT EXISTS echo_migrations (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
--> statement-breakpoint
-- Adopt the existing migration once; retain verified legacy data and history.
DO $echo$
DECLARE applied text;
BEGIN
  SELECT sha256 INTO applied FROM echo_migrations WHERE name='001-product.sql';
  IF applied IS NULL THEN
-- echo legacy source begin
CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL
);
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text,
  CHECK (email = lower(email))
);
CREATE TABLE memberships (
  workspace_id uuid REFERENCES workspaces(id),
  account_id uuid REFERENCES accounts(id),
  role text NOT NULL CHECK (role IN ('admin','manager','contributor','customer')),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, account_id)
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  workspace_id uuid NOT NULL,
  account_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (workspace_id, account_id) REFERENCES memberships(workspace_id, account_id)
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE login_attempts (
  workspace_id uuid REFERENCES workspaces(id),
  key text,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, key)
);
CREATE TABLE boards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  slug text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  audience text NOT NULL CHECK (audience IN ('public','staff','custom')),
  version integer NOT NULL DEFAULT 1,
  UNIQUE (workspace_id, slug),
  UNIQUE (workspace_id, id)
);
CREATE TABLE board_grants (
  workspace_id uuid NOT NULL,
  board_id uuid NOT NULL,
  account_id uuid NOT NULL,
  PRIMARY KEY (board_id, account_id),
  FOREIGN KEY (workspace_id, board_id) REFERENCES boards(workspace_id, id),
  FOREIGN KEY (workspace_id, account_id) REFERENCES memberships(workspace_id, account_id)
);
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL REFERENCES boards(id),
  name text NOT NULL,
  UNIQUE (board_id, id)
);
CREATE UNIQUE INDEX category_name_per_board ON categories(board_id, lower(name));
CREATE TABLE posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  board_id uuid NOT NULL,
  author_id uuid NOT NULL,
  category_id uuid,
  title text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','review','planned','progress','complete','closed')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  owner_id uuid,
  tags text[] NOT NULL DEFAULT '{}',
  merged_into uuid,
  archived boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  status_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (board_id, id),
  FOREIGN KEY (workspace_id, board_id) REFERENCES boards(workspace_id, id),
  FOREIGN KEY (workspace_id, author_id) REFERENCES memberships(workspace_id, account_id),
  FOREIGN KEY (workspace_id, owner_id) REFERENCES memberships(workspace_id, account_id),
  FOREIGN KEY (board_id, category_id) REFERENCES categories(board_id, id),
  FOREIGN KEY (board_id, merged_into) REFERENCES posts(board_id, id),
  CHECK (merged_into IS NULL OR merged_into <> id)
);
CREATE INDEX posts_workspace_board ON posts(workspace_id, board_id, created_at DESC, id);
CREATE INDEX posts_merged_into ON posts(merged_into) WHERE merged_into IS NOT NULL;
CREATE TABLE post_requests (
  workspace_id uuid NOT NULL,
  account_id uuid NOT NULL,
  request_key uuid NOT NULL,
  fingerprint text NOT NULL,
  post_id uuid NOT NULL REFERENCES posts(id),
  PRIMARY KEY (workspace_id, account_id, request_key),
  FOREIGN KEY (workspace_id, account_id) REFERENCES memberships(workspace_id, account_id)
);
CREATE TABLE votes (
  post_id uuid REFERENCES posts(id),
  account_id uuid REFERENCES accounts(id),
  PRIMARY KEY (post_id, account_id)
);
CREATE TABLE follows (
  post_id uuid REFERENCES posts(id),
  account_id uuid REFERENCES accounts(id),
  PRIMARY KEY (post_id, account_id)
);
CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id),
  author_id uuid NOT NULL REFERENCES accounts(id),
  parent_id uuid REFERENCES comments(id),
  body text NOT NULL,
  internal boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz
);
CREATE INDEX comments_post_created ON comments(post_id, created_at);
CREATE TABLE attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id),
  author_id uuid NOT NULL REFERENCES accounts(id),
  name text NOT NULL,
  mime text NOT NULL,
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 2097152)
);
CREATE INDEX attachments_post ON attachments(post_id);
CREATE TABLE releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  title text NOT NULL,
  body text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('new','improved','fixed')),
  labels text[] NOT NULL DEFAULT '{}',
  post_ids uuid[] NOT NULL DEFAULT '{}',
  published_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX releases_workspace ON releases(workspace_id, published_at DESC);
CREATE TABLE activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  actor_id uuid NOT NULL REFERENCES accounts(id),
  action text NOT NULL,
  subject_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_workspace ON activity(workspace_id, at DESC, id);
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  account_id uuid NOT NULL,
  post_id uuid NOT NULL REFERENCES posts(id),
  event text NOT NULL CHECK (event IN ('status','comment','assignment')),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  FOREIGN KEY (workspace_id, account_id) REFERENCES memberships(workspace_id, account_id)
);
CREATE INDEX notifications_recipient ON notifications(workspace_id, account_id, created_at DESC);
CREATE TABLE demo_seeds (
  key text PRIMARY KEY
);
CREATE TABLE merge_ballots (
  post_id uuid REFERENCES posts(id),
  account_id uuid REFERENCES accounts(id),
  voted boolean NOT NULL,
  PRIMARY KEY (post_id, account_id)
);
-- echo legacy source end
    INSERT INTO echo_migrations(name,sha256) VALUES ('001-product.sql','aa64539f88d2c5bee57d8cbd9f14618dc2834bf63377008ddfff5ea3f301f7a7');
  ELSIF applied <> 'aa64539f88d2c5bee57d8cbd9f14618dc2834bf63377008ddfff5ea3f301f7a7' THEN
    RAISE EXCEPTION 'Applied Echo migration changed: 001-product.sql';
  END IF;
END $echo$;

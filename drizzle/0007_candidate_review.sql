CREATE TABLE IF NOT EXISTS prioritization_settings (
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  version integer NOT NULL CHECK (version > 0),
  period text NOT NULL,
  effort_unit text NOT NULL,
  impact_scale jsonb NOT NULL,
  PRIMARY KEY (workspace_id, version)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS candidate_scores (
  post_id uuid PRIMARY KEY REFERENCES posts(id),
  workspace_id uuid NOT NULL,
  settings_version integer NOT NULL,
  version integer NOT NULL DEFAULT 1,
  reach bigint NOT NULL CHECK (reach >= 0),
  impact integer NOT NULL CHECK (impact >= 0),
  confidence numeric NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  effort numeric NOT NULL CHECK (effort > 0 AND effort < 'Infinity'::numeric),
  FOREIGN KEY (workspace_id, settings_version) REFERENCES prioritization_settings(workspace_id, version)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS support_observations (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  board_id uuid NOT NULL,
  author_id uuid NOT NULL,
  channel text NOT NULL,
  summary text NOT NULL,
  source_reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, board_id) REFERENCES boards(workspace_id, id),
  FOREIGN KEY (workspace_id, author_id) REFERENCES memberships(workspace_id, account_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS candidate_evidence (
  workspace_id uuid NOT NULL,
  candidate_id uuid NOT NULL REFERENCES posts(id),
  submission_id uuid REFERENCES posts(id),
  observation_id uuid,
  UNIQUE (candidate_id, submission_id),
  UNIQUE (candidate_id, observation_id),
  FOREIGN KEY (workspace_id, observation_id) REFERENCES support_observations(workspace_id, id),
  CHECK (num_nonnulls(submission_id, observation_id) = 1 AND candidate_id IS DISTINCT FROM submission_id)
);

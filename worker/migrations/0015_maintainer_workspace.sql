-- Sprint Unit 5: Maintainer Workspace (plugin help requests, code review runs, and social graphic metadata)

CREATE TABLE plugin_help_requests (
  id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL,
  author_did TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'resolved', 'dismissed')),
  resolution TEXT,
  responder_did TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_plugin_help_requests_resource ON plugin_help_requests (resource_id, created_at DESC);
CREATE INDEX idx_plugin_help_requests_author ON plugin_help_requests (author_did, created_at DESC);

CREATE TABLE code_review_runs (
  id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL,
  trigger_kind TEXT NOT NULL
    CHECK (trigger_kind IN ('submit', 'release', 'branch', 'manual')),
  ref TEXT NOT NULL,
  commit_sha TEXT,
  checks_json TEXT NOT NULL,
  status TEXT NOT NULL
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  progress_text TEXT,
  overall_score INTEGER,
  summary_json TEXT,
  requested_by_did TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_code_review_runs_resource ON code_review_runs (resource_id, created_at DESC);

ALTER TABLE author_meta ADD COLUMN social_image_url TEXT;
ALTER TABLE author_meta ADD COLUMN social_graphic_color TEXT;
ALTER TABLE author_meta ADD COLUMN social_graphic_pattern TEXT;

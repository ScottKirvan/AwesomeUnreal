-- Sprint Unit 3: User activity streak days & self-serve API keys.

CREATE TABLE user_activity_days (
  author_did TEXT NOT NULL,
  activity_date TEXT NOT NULL,      -- YYYY-MM-DD (UTC)
  visit_count INTEGER NOT NULL DEFAULT 0,
  api_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (author_did, activity_date)
);
CREATE INDEX idx_user_activity_days_author_date ON user_activity_days(author_did, activity_date DESC);

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  author_did TEXT NOT NULL,
  label TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT UNIQUE NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX idx_api_keys_author ON api_keys(author_did, created_at DESC);

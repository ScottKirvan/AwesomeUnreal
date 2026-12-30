-- Migration 0012: Discovery feed engagement (upvotes/downvotes and impressions).

CREATE TABLE IF NOT EXISTS feed_votes (
  subject_key TEXT NOT NULL,
  author_did TEXT NOT NULL,
  vote INTEGER NOT NULL CHECK (vote IN (1, -1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (subject_key, author_did)
);

CREATE INDEX IF NOT EXISTS idx_feed_votes_subject_key
  ON feed_votes (subject_key);

CREATE TABLE IF NOT EXISTS feed_impressions (
  subject_key TEXT PRIMARY KEY,
  view_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

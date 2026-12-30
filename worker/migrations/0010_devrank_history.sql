-- Migration 0010: record DEVmeter rank snapshots only when a maintainer's rank changes.

CREATE TABLE IF NOT EXISTS devrank_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_slug TEXT NOT NULL,
  dev_rank INTEGER NOT NULL,
  score REAL NOT NULL,
  recorded_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_devrank_history_owner_recorded
  ON devrank_history (owner_slug, recorded_at ASC, id ASC);

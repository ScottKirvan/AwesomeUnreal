-- Migration 0011: record plugin popularity rank snapshots only when a plugin's rank changes.

CREATE TABLE IF NOT EXISTS plugin_rank_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id TEXT NOT NULL,
  popularity_rank INTEGER NOT NULL,
  score REAL NOT NULL,
  stars INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_rank_history_resource_recorded
  ON plugin_rank_history (resource_id, recorded_at ASC, id ASC);

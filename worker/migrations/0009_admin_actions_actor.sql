-- admin_actions names its actor by account DID, since site permissions decide who may use
-- the admin dashboard. A later migration holds only CREATE statements and table rebuilds
-- (cloudflare.md §4), so the table is rebuilt. Nothing before this migration wrote it, so a
-- row here has no account to name: copying one fails on actor_did and stops the migration.
ALTER TABLE admin_actions RENAME TO admin_actions_0001;

-- Who changed what in the admin dashboard.
CREATE TABLE admin_actions (
  id TEXT PRIMARY KEY,
  actor_did TEXT NOT NULL,          -- the signed-in account whose permission allowed the change
  actor_handle TEXT,                -- its handle at the time, if known
  action TEXT NOT NULL,             -- e.g. 'submission_accept' | 'submission_reject' | 'submission_edit'
  target_id TEXT,                   -- submission, resource or image id
  detail_json TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO admin_actions (id, actor_did, actor_handle, action, target_id, detail_json, created_at)
  SELECT id, NULL, NULL, action, target_id, detail_json, created_at FROM admin_actions_0001;
DROP TABLE admin_actions_0001;
CREATE INDEX idx_admin_actions_created ON admin_actions(created_at DESC);

ALTER TABLE accounts ADD COLUMN handle TEXT;

UPDATE accounts
SET handle = (
  SELECT s.handle
  FROM oauth_sessions s
  WHERE s.did = accounts.did AND s.handle IS NOT NULL
  ORDER BY s.updated_at DESC
  LIMIT 1
)
WHERE handle IS NULL;

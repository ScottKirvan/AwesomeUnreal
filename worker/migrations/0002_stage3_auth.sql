-- Stage 3 Auth: accounts, OAuth PKCE/DPoP state, and OAuth sessions.

CREATE TABLE accounts (
  did TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TEXT NOT NULL
);

CREATE TABLE oauth_state (
  state TEXT PRIMARY KEY,
  pkce_verifier TEXT NOT NULL,
  did TEXT,
  issuer TEXT NOT NULL,
  dpop_jwk_json TEXT NOT NULL,
  return_to TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_oauth_state_expires ON oauth_state(expires_at);

CREATE TABLE oauth_sessions (
  session_id TEXT PRIMARY KEY,
  did TEXT NOT NULL,
  handle TEXT,
  pds_url TEXT NOT NULL,
  issuer TEXT NOT NULL,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  dpop_jwk_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_oauth_sessions_did ON oauth_sessions(did);
CREATE INDEX idx_oauth_sessions_expires ON oauth_sessions(expires_at);

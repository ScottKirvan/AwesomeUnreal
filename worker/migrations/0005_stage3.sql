-- Stage 3 AppView, user/author data, RBAC, and moderation tables.

-- 2. atproto AppView: Reviews & UE Compatibility
CREATE TABLE reviews (
  at_uri TEXT PRIMARY KEY,
  author_did TEXT NOT NULL,
  subject_url TEXT NOT NULL,
  rating INTEGER,                   -- 1..5
  title TEXT,
  body TEXT,
  ue_version TEXT,
  compat_status TEXT,               -- 'works' | 'needs-patch' | 'broken'
  platform TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_reviews_subject ON reviews(subject_url, created_at DESC);
CREATE INDEX idx_reviews_author_subject ON reviews(author_did, subject_url, created_at DESC);

-- 4. atproto AppView: Project Stacks, Profiles, Watchlist
CREATE TABLE stacks (
  at_uri TEXT PRIMARY KEY,
  author_did TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  target_ue_version TEXT,
  items_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE profiles (
  author_did TEXT PRIMARY KEY,
  ue_version TEXT,
  platforms_json TEXT,
  allowed_licenses_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE watches (
  at_uri TEXT PRIMARY KEY,
  author_did TEXT NOT NULL,
  subject_url TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_watches_author ON watches(author_did);

CREATE TABLE feeds (
  at_uri TEXT PRIMARY KEY,
  author_did TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  query_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_feeds_author ON feeds(author_did);

-- 5. Private App Data (D1-only, never in atproto)
CREATE TABLE discord_webhooks (
  id TEXT PRIMARY KEY,
  author_did TEXT NOT NULL,
  feed_at_uri TEXT,                 -- optional link to saved feed; NULL = watchlist
  webhook_url TEXT NOT NULL,        -- bearer secret: never expose in public APIs
  created_at TEXT NOT NULL
);
CREATE INDEX idx_discord_webhooks_author ON discord_webhooks(author_did);

CREATE TABLE github_links (
  author_did TEXT PRIMARY KEY,
  github_user_id TEXT UNIQUE NOT NULL,
  github_login TEXT NOT NULL,
  verified_at TEXT NOT NULL
);

CREATE TABLE author_meta (
  subject_url TEXT PRIMARY KEY,
  author_did TEXT NOT NULL,
  tagline TEXT,
  docs_url TEXT,
  ue_versions_json TEXT,            -- images live in resource_images, not here
  updated_at TEXT NOT NULL
);

-- 6. Users, Roles, Permissions & Moderation (aligned with permissions.md)
CREATE TABLE role_grants (
  did TEXT NOT NULL,
  role TEXT NOT NULL
    CHECK (role IN ('maintainer', 'mod', 'editor', 'ops', 'admin', 'owner')),
  granted_by_did TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (did, role)
);

CREATE TABLE ops_scopes (
  did TEXT NOT NULL,
  scope TEXT NOT NULL
    CHECK (scope IN ('petitions', 'backend', 'reports', 'mod', 'edit', 'user_edit', 'data_mgmt')),
  granted_by_did TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (did, scope)
);

CREATE TABLE entitlements (
  did TEXT PRIMARY KEY,
  tier_id TEXT NOT NULL DEFAULT 'free'
    CHECK (tier_id IN ('free', 'tier_1', 'tier_2')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'past_due', 'canceled')),
  expires_at TEXT,
  source TEXT NOT NULL
);

CREATE TABLE cohorts (
  did TEXT NOT NULL,
  flag TEXT NOT NULL
    CHECK (flag IN ('alpha', 'beta', 'staff')),
  added_at TEXT NOT NULL,
  PRIMARY KEY (did, flag)
);

CREATE TABLE item_maintainers (
  item_id TEXT NOT NULL,
  did TEXT NOT NULL,
  role TEXT NOT NULL
    CHECK (role IN ('owner', 'co_maintainer')),
  invited_by_did TEXT,
  accepted_at TEXT,
  PRIMARY KEY (item_id, did)
);

CREATE TABLE petitions (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  type TEXT NOT NULL
    CHECK (type IN ('org_claim', 'replacement_repo', 'external_claim')),
  github_org_id TEXT,
  replacement_repo_url TEXT,
  requester_did TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'denied')),
  resolved_by_did TEXT
);

CREATE TABLE did_moderation (
  did TEXT PRIMARY KEY,
  role TEXT NOT NULL
    CHECK (role IN ('trusted_reviewer', 'blocked')),
  notes TEXT,
  updated_at TEXT NOT NULL
);

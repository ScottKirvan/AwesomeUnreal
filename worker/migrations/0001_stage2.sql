-- 1. Enriched Catalog (synced from Data Fork + GitHub; matches Stage 1 CatalogResource)
CREATE TABLE resources (
  id TEXT PRIMARY KEY,              -- slug + short hash of canonical subject_url
  subject_url TEXT UNIQUE NOT NULL, -- canonicalized URL
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  category_slug TEXT NOT NULL,
  description TEXT,
  source_type TEXT NOT NULL CHECK (source_type IN ('github', 'external')),
  github_owner TEXT,
  github_repo TEXT,
  github_stars INTEGER DEFAULT 0,
  github_forks INTEGER DEFAULT 0,
  last_pushed_at TEXT,
  repo_created_at TEXT,
  is_archived INTEGER DEFAULT 0,
  license TEXT,
  head_sha TEXT,                    -- for codeReview commit-drift detection
  topics_json TEXT,                 -- GitHub repo topics array
  funding_links_json TEXT,          -- [{ platform, url }] from FUNDING.yml / GraphQL
  ue_versions_json TEXT,            -- e.g. ["UE5", "5.7"]
  uplugin_meta_json TEXT,           -- parsed .uplugin metadata
  module_type TEXT NOT NULL DEFAULT 'unknown'
    CHECK (module_type IN ('runtime', 'editor', 'both', 'unknown')),
  has_build_cs INTEGER DEFAULT 0,
  ai_review_summary TEXT,           -- JSON stub or summary
  readme_html_path TEXT,            -- static asset path of the sanitized README ('readmes/<id>.html'); CatalogResource.readmeHtmlPath
  enrichment_status TEXT NOT NULL DEFAULT 'ok'
    CHECK (enrichment_status IN ('ok', 'rate_limited', 'not_found', 'error')), -- CatalogResource.enrichmentStatus; absent = 'ok'
  updated_at TEXT NOT NULL
);

-- Full-text search for GET /api/catalog?q= (external-content FTS5 over resources).
-- The catalog load rebuilds it after writing rows: INSERT INTO resources_fts(resources_fts) VALUES ('rebuild');
CREATE VIRTUAL TABLE resources_fts USING fts5(
  name, description, content='resources', content_rowid='rowid'
);

-- 5. Private App Data (D1-only, never in atproto)
CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  submitter_did TEXT,               -- Stage 3 (atproto login); NULL in Stage 2
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  submitted_url TEXT NOT NULL,      -- as entered
  subject_url TEXT NOT NULL,        -- canonicalized the same way as resources.subject_url
  category TEXT NOT NULL,
  fork_pr_number INTEGER,
  upstream_pr_number INTEGER,
  status TEXT NOT NULL
    CHECK (status IN ('opened', 'ci_passed', 'merged', 'upstream_pr', 'rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- At most one pending submission per URL.
CREATE UNIQUE INDEX idx_submissions_pending_subject ON submissions(subject_url)
  WHERE status IN ('opened', 'ci_passed');
-- Webhook events find their submission by fork PR number.
CREATE INDEX idx_submissions_fork_pr ON submissions(fork_pr_number);

-- Listing images, stored in R2. Admins and editors add them in Stage 2; verified authors in Stage 3.
CREATE TABLE resource_images (
  id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL UNIQUE,      -- e.g. 'images/<resource_id>/<id>.webp'
  alt_text TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL,        -- Stage 2: Cloudflare Access email; Stage 3: author DID
  created_at TEXT NOT NULL
);
CREATE INDEX idx_resource_images_resource ON resource_images(resource_id, sort_order);

-- Who changed what in the admin dashboard.
CREATE TABLE admin_actions (
  id TEXT PRIMARY KEY,
  actor_email TEXT NOT NULL,        -- from the verified Cloudflare Access JWT
  action TEXT NOT NULL,             -- e.g. 'image_add' | 'image_remove' | 'refresh'
  target_id TEXT,                   -- resource or image id
  detail_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_admin_actions_created ON admin_actions(created_at DESC);

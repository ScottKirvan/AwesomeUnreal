-- 1. Enriched Catalog (synced from Data Fork + GitHub)
-- One row per Stage 1 CatalogResource. record_json holds the record as the site shows it
-- (catalog.json after the app's curation and normalization), so a new catalog field needs
-- no migration. catalog_order is the record's position in the catalog (the README order),
-- and search_json the text the app's search matches. The catalog load writes these three.
-- Every other column is a VIRTUAL generated column derived from them (computed on read,
-- never stored) for the filters, sorts, search and integrity rules of the Stage 2 API. A new filter or sort adds one with
-- ALTER TABLE ADD COLUMN, which SQLite allows for VIRTUAL columns.
CREATE TABLE resources (
  id TEXT NOT NULL PRIMARY KEY      -- a PRIMARY KEY can't be generated, so the CHECK ties it to record_json
    CHECK (id IS record_json ->> '$.id'),
  record_json TEXT NOT NULL
    CHECK (json_valid(record_json) AND json_type(record_json) = 'object'),
  catalog_order REAL NOT NULL DEFAULT 0, -- only its order relative to other rows matters
  search_json TEXT NOT NULL DEFAULT '{}' -- catalogSearchFields(record) from app/src/lib/catalogSearch.ts
    CHECK (json_valid(search_json) AND json_type(search_json) = 'object'),
  subject_url TEXT AS (record_json ->> '$.subjectUrl') NOT NULL UNIQUE,
  name TEXT AS (record_json ->> '$.name') NOT NULL,
  description TEXT AS (record_json ->> '$.description'),
  topics_json TEXT AS (record_json -> '$.topics'),
  category TEXT AS (record_json ->> '$.category') NOT NULL,
  category_slug TEXT AS (record_json ->> '$.categorySlug') NOT NULL,
  category_group TEXT AS (record_json ->> '$.categoryGroup'),
  category_group_slug TEXT AS (record_json ->> '$.categoryGroupSlug'),
  source_type TEXT AS (record_json ->> '$.sourceType') NOT NULL
    CHECK (source_type IN ('github', 'external')),
  author TEXT AS (coalesce(nullif(record_json ->> '$.upluginMeta.createdBy', ''), record_json ->> '$.githubOwner')),
  ue_versions_json TEXT AS (record_json -> '$.ueVersions') NOT NULL, -- ?ue= matches with json_each
  license TEXT AS (record_json ->> '$.license'),
  module_type TEXT AS (record_json ->> '$.moduleType') NOT NULL
    CHECK (module_type IN ('runtime', 'editor', 'both', 'unknown')),
  is_staging INTEGER AS (coalesce(record_json ->> '$.isStaging', 0)) NOT NULL,
  is_fork INTEGER AS (coalesce(record_json ->> '$.isFork', 0)) NOT NULL,
  is_archived INTEGER AS (record_json ->> '$.isArchived') NOT NULL,
  github_stars INTEGER AS (record_json ->> '$.githubStars') NOT NULL,
  github_forks INTEGER AS (coalesce(record_json ->> '$.githubForks', 0)) NOT NULL,
  is_sponsorable INTEGER AS (coalesce(json_array_length(record_json, '$.fundingLinks'), 0) > 0) NOT NULL,
  stars_last_year INTEGER AS (record_json ->> '$.starsLastYear'), -- NULL = not fetched
  last_pushed_at TEXT AS (record_json ->> '$.lastPushedAt'),
  default_branch_committed_at TEXT AS (record_json ->> '$.defaultBranchCommittedAt'),
  repo_created_at TEXT AS (record_json ->> '$.repoCreatedAt'),
  enrichment_status TEXT AS (coalesce(record_json ->> '$.enrichmentStatus', 'ok')) NOT NULL
    CHECK (enrichment_status IN ('ok', 'rate_limited', 'not_found', 'error')),
  curation_status TEXT AS (record_json ->> '$.curation.status'), -- 'rejected' is hidden from the API
  updated_at TEXT AS (record_json ->> '$.updatedAt') NOT NULL,
  search_name TEXT AS (search_json ->> '$.name'),  -- this and each search_ column below: one resources_fts column
  search_desc TEXT AS (search_json ->> '$.desc'),
  search_owner TEXT AS (search_json ->> '$.owner'),
  search_author TEXT AS (search_json ->> '$.author'),
  search_contributors TEXT AS (search_json ->> '$.contributors'),
  search_topics TEXT AS (search_json ->> '$.topics'),
  search_category TEXT AS (search_json ->> '$.categoryName'),
  search_category_group TEXT AS (search_json ->> '$.categoryGroupName')
);

-- Search for GET /api/catalog?q= (external-content FTS5 over resources). Its columns hold the
-- app's own lowercased search text, and the case-sensitive trigram tokenizer matches any
-- substring of one column exactly, as the app's search matches a lowercased query.
-- The catalog load keeps it in step, writing entries only for the rows it changes ('rebuild' would rewrite them all).
CREATE VIRTUAL TABLE resources_fts USING fts5(
  search_name, search_desc, search_owner, search_author, search_contributors, search_topics,
  search_category, search_category_group,
  content='resources', content_rowid='rowid', tokenize='trigram case_sensitive 1'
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

-- R2 objects awaiting deletion. The catalog load queues a removed resource's image keys
-- here in the transaction that deletes it, deletes the objects once that commits, then
-- clears the keys; a run that stops in between is finished by the next. An image key must
-- never be reused, or a queued delete could remove the new object.
CREATE TABLE r2_pending_deletes (
  r2_key TEXT NOT NULL PRIMARY KEY,
  queued_at TEXT NOT NULL
) WITHOUT ROWID;                    -- one b-tree, so each queued key is one row written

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

-- The read API's cache generation: one row, bumped by every write to resources or
-- resource_images. The Worker puts it in each cache key, so changed data gets a new key.
-- The catalog load changes resources_fts only with its row, in one transaction, so it is covered.
CREATE TABLE cache_generation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL
);
CREATE TRIGGER resources_insert_bumps_cache AFTER INSERT ON resources BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resources_update_bumps_cache AFTER UPDATE ON resources BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resources_delete_bumps_cache AFTER DELETE ON resources BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resource_images_insert_bumps_cache AFTER INSERT ON resource_images BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resource_images_update_bumps_cache AFTER UPDATE ON resource_images BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resource_images_delete_bumps_cache AFTER DELETE ON resource_images BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;

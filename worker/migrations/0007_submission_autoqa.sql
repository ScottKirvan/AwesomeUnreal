-- submissions gains autoqa_json, autoQA's outcome. A later migration holds only CREATE
-- statements and table rebuilds (cloudflare.md §4), so the table is rebuilt. No table,
-- trigger or view refers to it.
ALTER TABLE submissions RENAME TO submissions_0004;

-- 5. Private App Data (D1-only, never in atproto)
-- One row per submission, from intake to the Data Fork PR's outcome (au_vetting.md).
CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  submitter_did TEXT,               -- Stage 3 (atproto login); NULL in Stage 2
  name TEXT NOT NULL,
  name_source TEXT NOT NULL         -- where name came from; the editor queue flags 'submitter' (typed, not from GitHub)
    CHECK (name_source IN ('github', 'url_path', 'submitter')),
  description TEXT NOT NULL,
  submitted_url TEXT NOT NULL,      -- as entered
  subject_url TEXT NOT NULL,        -- normalizeSubjectUrl from app/src/lib/subjectUrl.ts, as resources.subject_url
  subject_key TEXT AS (CASE WHEN subject_url LIKE 'https://github.com/%' THEN lower(subject_url) ELSE subject_url END) VIRTUAL, -- duplicates compare this: GitHub owner and repo names are case-insensitive
  category TEXT NOT NULL,           -- a catalog category name, as resources.category
  status TEXT NOT NULL
    CHECK (status IN ('received', 'autoqa', 'autoqa_failed', 'published', 'held', 'handed_off', 'pr_opened', 'merged', 'pr_rejected', 'upstream_pr', 'unpublished')),
  status_detail TEXT,               -- why it was held, failed or unpublished
  autoqa_run_id INTEGER,            -- the GitHub Actions run vetting it
  autoqa_json TEXT                  -- autoQA's outcome and code review (AutoqaRecord in app/src/lib/submittedListings.ts)
    CHECK (autoqa_json IS NULL OR (json_valid(autoqa_json) AND json_type(autoqa_json) = 'object')),
  resource_id TEXT,                 -- the listing it published as (not a foreign key, so the row outlives it)
  fork_pr_number INTEGER,
  upstream_pr_number INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO submissions (id, submitter_did, name, name_source, description, submitted_url, subject_url, category, status, status_detail, autoqa_run_id, resource_id, fork_pr_number, upstream_pr_number, created_at, updated_at)
  SELECT id, submitter_did, name, name_source, description, submitted_url, subject_url, category, status, status_detail, autoqa_run_id, resource_id, fork_pr_number, upstream_pr_number, created_at, updated_at
  FROM submissions_0004;

DROP TABLE submissions_0004;

-- At most one pending submission per URL: every status before the outcome is settled.
CREATE UNIQUE INDEX idx_submissions_pending_subject ON submissions(subject_key)
  WHERE status IN ('received', 'autoqa', 'published', 'held', 'handed_off', 'pr_opened');
-- Webhook events find their submission by fork PR number.
CREATE INDEX idx_submissions_fork_pr ON submissions(fork_pr_number);

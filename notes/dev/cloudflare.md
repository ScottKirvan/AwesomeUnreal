# Cloudflare Architecture & Backend Spec

> **Status:** Draft Spec (Ready for Review)  
> **Companion Docs (Locked):** `awesome_unreal_web_design_doc.md` · `atproto_lexicon_spec.md`

---

## 1. High-Level Architecture

Using **Cloudflare Workers with Static Assets** unifies the Astro PWA frontend, API routes, GitHub submission/sync workers, Cron Triggers, and the `atproto` Jetstream listener in a single `wrangler.jsonc` deployment.

```mermaid
flowchart TB
    User["User / UE 5.9 Companion Plugin / MCP Agent"] --> Worker["Cloudflare Worker (Astro PWA + API + MCP)"]
    Worker --> D1["Cloudflare D1 (Catalog + AppView Index + Submissions)"]
    Worker --> R2["Cloudflare R2 (Sanitized READMEs + catalog.json + llms.txt)"]
    Worker --> KV["Cloudflare KV (OAuth Sessions + Rate Limits + ETags)"]
    Worker --> Turnstile["Cloudflare Turnstile (Anti-Spam)"]

    GitHubFork["Data Fork (<you>/awesome-unreal)"] -- "Webhook / Cron Sync" --> Worker
    Worker -- "Opens Submission PRs" --> GitHubFork

    PDS["User's atproto PDS"] <-- "OAuth + Record Writes" --> Worker
    Jetstream["atproto Jetstream Firehose"] --> DO["Durable Object (Jetstream Consumer)"]
    DO --> D1
```

---

## 2. Cloudflare Primitives & Responsibilities

| Primitive | Binding | Purpose |
| :--- | :--- | :--- |
| **Workers + Static Assets** | `ASSETS` | Serves the Astro PWA (`dist/`), handles `/api/*`, `/oauth/*`, `/mcp`, and webhooks |
| **D1 (SQLite)** | `DB` | Structured catalog, GitHub/`uplugin` enrichment, `atproto` AppView index, and submission tracking |
| **R2 (Object Storage)** | `BUCKET` | Sanitized `README.md` HTML previews, `/catalog.json`, `/llms.txt`, and future auto-generated Python API docs |
| **KV** | `KV` | Short-TTL `atproto` OAuth state/sessions, IP rate-limiting, and `ETag` cache for upstream/fork sync |
| **Durable Object** | `JETSTREAM_DO` | Maintains a persistent WebSocket to `atproto` Jetstream (filtered to our Lexicon NSIDs) + Cron alarm to auto-reconnect |
| **Turnstile** | — | Bot/spam verification on the "Submit a Resource" form before calling GitHub's API |
| **Cron Triggers** | — | Daily fallback catalog sync + Jetstream Durable Object health-check |

---

## 3. Core API & Route Map

### Public Read & Ecosystem Endpoints
- `GET /catalog.json` — Served from R2 (edge-cached); full enriched catalog for the Companion Unreal Editor Plugin, CLI, and external tools.
- `GET /api/catalog` — Parameterized D1 search/filter endpoint (`?q=&category=&ue=&license=&moduleType=`) powering live filtering.
- `GET /feeds/rss.xml` — Uses the exact same query parameters as `/api/catalog` to generate an edge-cached custom RSS/Atom feed for any user-built search query.
- `GET /llms.txt` — Served from R2; concise, AI-agent-friendly index of vetted plugins and endpoints.
- `POST /mcp` — Read-only MCP (Model Context Protocol) endpoint querying D1 for UE 5.9 and IDE coding agents (search by category, UE version, license, runtime/editor, and compatibility matrix).
- `GET /api/ratings-summary` — Lightweight JSON (`{ [resourceId]: { avgRating, reviewCount, ueMatrix } }`) merged client-side onto static Astro cards.
- `GET /api/resources/:id` — Returns full D1 metadata, `atproto` reviews, compatibility matrix, code-review attestations, and R2 README preview URL.
- `GET /api/news` *(Planned)* — Returns ingested Unreal community newsfeed items from D1 (populated via scheduled Worker/bot from public RSS/approved Discord channels, optionally syndicated to an official `atproto` account).

### Submission & GitHub Sync Endpoints
- `POST /api/submissions` — Validates Turnstile token + URL reachability (`200 OK`) + duplicate check against D1 → creates a branch, commit, and PR on `<you>/awesome-unreal` via GitHub App/PAT → records submission in D1.
- `GET /api/submissions/mine` — *(Authenticated)* Lists the user's submitted resources and current pipeline status (`opened` → `ci_passed` → `merged` → `upstream_pr`).
- `POST /api/webhooks/github` — Verifies `X-Hub-Signature-256`; triggers catalog sync on `push` to the fork's live branch and updates submission statuses on `pull_request` events.

### `atproto` OAuth & Write Endpoints
- `GET /oauth/login` & `GET /oauth/callback` — ATProto OAuth flow; stores session in `KV` (HTTP-only cookie).
- `POST /api/reviews` — Writes `review` record to user's PDS and immediately upserts D1.
- `POST /api/code-reviews` — Writes `codeReview` record to user's PDS and immediately upserts D1.
- `POST /api/stacks` & `GET /api/stacks/:id` — Creates/fetches shareable Project Stacks.
- `POST /api/feeds` & `GET /api/feeds/:id` — Saves/fetches shareable custom search feeds (`org.awesomeunreal.feed`) for the user dashboard.
- `PUT /api/profile` — Updates user's `literal:self` Engine Profile in PDS + D1.
- `POST /api/watch` / `DELETE /api/watch` — Toggles resource watchlist subscription in PDS + D1.
- `POST /api/webhooks/discord` / `DELETE /api/webhooks/discord` — *(Authenticated, D1-only)* Binds a private Discord Webhook URL to a saved feed or watchlist for push notifications.
- `GET /oauth/github/login` & `GET /oauth/github/callback` — *(Authenticated)* `read:user read:org` GitHub OAuth flow linking `github_user_id` & `github_login` to the user's `did` in D1 (supporting personal repo ownership and GitHub Org admin verification).
- `POST /api/author/listings/:id` — *(Verified Author only)* Writes `org.awesomeunreal.authorMeta` to PDS + D1 (supports selecting existing repo/README images or optional compressed WebP uploads to R2 with max 5 images / 2 MB guardrails).

---

## 4. D1 Database Schema (SQLite)

```sql
-- 1. Enriched Catalog (synced from Data Fork + GitHub; matches Stage 1 CatalogResource)
CREATE TABLE resources (
  id TEXT PRIMARY KEY,              -- slug + short hash of canonical subject_url
  subject_url TEXT UNIQUE NOT NULL, -- canonicalized URL
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  category_slug TEXT NOT NULL,
  description TEXT,
  source_type TEXT NOT NULL,        -- 'github' | 'external'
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
  module_type TEXT DEFAULT 'unknown', -- 'runtime' | 'editor' | 'both' | 'unknown'
  has_build_cs INTEGER DEFAULT 0,
  ai_review_summary TEXT,           -- JSON stub or summary
  readme_r2_key TEXT,               -- pointer to sanitized HTML in R2 ('readmes/<id>.html')
  updated_at TEXT NOT NULL
);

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

-- 3. atproto AppView: Code Reviews
CREATE TABLE code_reviews (
  at_uri TEXT PRIMARY KEY,
  author_did TEXT NOT NULL,
  subject_url TEXT NOT NULL,
  commit_sha TEXT,
  release_tag TEXT,
  verdict TEXT NOT NULL,            -- 'clean' | 'caution' | 'flagged'
  flags_json TEXT,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_code_reviews_subject ON code_reviews(subject_url, created_at DESC);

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
CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  submitter_did TEXT,
  submitted_url TEXT NOT NULL,
  category TEXT NOT NULL,
  fork_pr_number INTEGER,
  upstream_pr_number INTEGER,
  status TEXT NOT NULL,             -- 'opened' | 'ci_passed' | 'merged' | 'upstream_pr' | 'rejected'
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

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
  ue_versions_json TEXT,
  media_json TEXT,
  updated_at TEXT NOT NULL
);

-- 6. Users, Roles, Permissions & Moderation (aligned with permissions.md)
CREATE TABLE accounts (
  did TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'suspended'
  created_at TEXT NOT NULL
);

CREATE TABLE role_grants (
  did TEXT NOT NULL,
  role TEXT NOT NULL,               -- 'producer' | 'mod' | 'editor' | 'ops' | 'admin' | 'owner'
  granted_by_did TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (did, role)
);

CREATE TABLE ops_scopes (
  did TEXT NOT NULL,
  scope TEXT NOT NULL,              -- 'petitions' | 'backend' | 'reports' | 'mod' | 'edit' | 'user_edit' | 'data_mgmt'
  granted_by_did TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (did, scope)
);

CREATE TABLE entitlements (
  did TEXT PRIMARY KEY,
  tier_id TEXT NOT NULL DEFAULT 'free', -- 'free' | 'tier_1' | 'tier_2'
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'past_due' | 'canceled'
  expires_at TEXT,
  source TEXT NOT NULL
);

CREATE TABLE cohorts (
  did TEXT NOT NULL,
  flag TEXT NOT NULL,               -- 'alpha' | 'beta' | 'staff'
  added_at TEXT NOT NULL,
  PRIMARY KEY (did, flag)
);

CREATE TABLE item_maintainers (
  item_id TEXT NOT NULL,
  did TEXT NOT NULL,
  role TEXT NOT NULL,               -- 'owner' | 'co_maintainer'
  invited_by_did TEXT,
  accepted_at TEXT,
  PRIMARY KEY (item_id, did)
);

CREATE TABLE petitions (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  type TEXT NOT NULL,               -- 'org_claim' | 'replacement_repo' | 'external_claim'
  github_org_id TEXT,
  replacement_repo_url TEXT,
  requester_did TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'denied'
  resolved_by_did TEXT
);

CREATE TABLE did_moderation (
  did TEXT PRIMARY KEY,
  role TEXT NOT NULL,               -- 'trusted_reviewer' | 'blocked'
  notes TEXT,
  updated_at TEXT NOT NULL
);
```

---

## 5. Secrets & Configuration (`wrangler.jsonc`)

- **Bindings:** `DB` (D1), `BUCKET` (R2), `KV` (KV Namespace), `JETSTREAM_DO` (Durable Object), `ASSETS` (Astro `dist/`).
- **Secrets (`wrangler secret put`):**
  - `GITHUB_APP_PRIVATE_KEY` / `GITHUB_TOKEN` (for opening fork PRs & reading repo metadata/webhooks)
  - `GITHUB_WEBHOOK_SECRET`
  - `TURNSTILE_SECRET_KEY`
  - `ATPROTO_OAUTH_JWK` (confidential client key for ATProto OAuth)
- **Cron Trigger:** `0 4 * * *` (daily catalog sync fallback + Jetstream DO keepalive).

---

## 6. Stage 2 Handoff Checklist (Implementation Scope)

For any agent implementing **Stage 2** before Stage 3 (`atproto` OAuth / Jetstream):

1. **Current Stage 1 Baseline:**
   - Frontend & enrichment live in `app/` (Astro 5 static PWA, `app/dist/`), currently configured with `base: '/AwesomeUnreal/app'` in `app/astro.config.mjs`.
   - Keep `astro.config.mjs` `base` aligned with the Cloudflare Worker's mounted path (update `base` if moving from `/AwesomeUnreal/app` to `/` on a dedicated domain/subdomain).
   - Data Fork is `ScottKirvan/awesome-unreal` (`main` branch), which already has `submit-resource.yml`, `issue-to-pr.yml`, `vet-submission.yml`, `sync-upstream.yml`, `push-upstream.yml`, and `notify-app.yml`.
2. **Stage 2-Only Scope (Defer Stage 3):**
   - **Include in Stage 2:** `wrangler.jsonc` (`ASSETS`, `DB`, `BUCKET`, `KV`), D1 migration `0001_stage2.sql` (`resources` + `submissions` tables only), R2 sync for `catalog.json`, `llms.txt`, and `readmes/<id>.html`, read endpoints (`GET /api/catalog`, `GET /api/resources/:id`, `GET /feeds/rss.xml`, `GET /catalog.json`, `GET /llms.txt`, `POST /mcp`), and submission/webhook endpoints (`POST /api/submissions` with Turnstile, `POST /api/webhooks/github`), plus the in-app submission form.
   - **Defer to Stage 3:** `atproto` OAuth (`/oauth/*`), `JETSTREAM_DO` Durable Object, `reviews` / `code_reviews` / `stacks` / `profiles` / `watches` / `feeds` / `permissions` tables, and `atproto` write endpoints.
   - **Temporary Stage 1 Admin PAT:** `app/src/pages/settings.astro` and the `Refresh Now (Admin)` button in `app/src/pages/resources/[id].astro` can remain until replaced by a Worker `/api/admin/refresh` endpoint in Stage 2/3.
3. **Verification Criteria for Stage 2:**
   - Local D1 migration applies cleanly (`wrangler d1 migrations apply --local`).
   - Worker routes have Vitest unit tests (including Turnstile validation, duplicate/reachability checks, GitHub webhook HMAC-SHA256 verification, dynamic RSS XML escaping, and `/mcp` queries).
   - `cd app && npm run typecheck && npm test && npm run build` passes with zero errors.
   - `wrangler dev` serves `app/dist/` and all Stage 2 endpoints locally.

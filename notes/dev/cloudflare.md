# Cloudflare Architecture & Backend Spec

> **Status:** Draft Spec (Stage 2 decisions recorded 2026-12-19; see §8)  
> **Companion Docs:** [`design.md`](design.md) · [`atproto.md`](atproto.md) · [`permissions.md`](permissions.md) · [`rollout.md`](rollout.md) · [`guardrails.md`](guardrails.md) · [`news_aggregator.md`](news_aggregator.md)

---

## 1. High-Level Architecture

Using **Cloudflare Workers with Static Assets** unifies the Astro PWA frontend, API routes, GitHub submission/sync workers, Cron Triggers, and the `atproto` Jetstream listener in a single `wrangler.jsonc` deployment.

```mermaid
flowchart TB
    User["User / UE 5.9 Companion Plugin / MCP Agent"] --> Worker["Cloudflare Worker (Astro PWA + API + MCP)"]
    Worker --> D1["Cloudflare D1 (Catalog + AppView Index + Submissions)"]
    Worker --> R2["Cloudflare R2 (Resource images)"]
    Access["Cloudflare Access (admin allow-list)"] --> Worker
    Worker --> RL["Rate Limiting binding (write routes)"]
    Worker -.-> KV["Cloudflare KV (Stage 3: OAuth Sessions)"]
    Worker --> Turnstile["Cloudflare Turnstile (Anti-Spam)"]

    GitHubFork["Data Fork (<you>/awesome-unreal)"] -- "Webhook / Cron Sync" --> Worker
    Worker -- "Opens Submission PRs" --> GitHubFork

    PDS["User's atproto PDS"] <-- "OAuth + Record Writes" --> Worker
    Jetstream["atproto Jetstream Firehose"] --> DO["Durable Object (Jetstream Consumer)"]
    DO --> D1
```

---

## 2. Cloudflare Primitives & Responsibilities

| Primitive | Binding | Stage | Purpose |
| :--- | :--- | :--- | :--- |
| **Workers + Static Assets** | `ASSETS` | 2 | Serves the Astro PWA at `/` and the VitePress docs at `/docs/`, plus the data files built with them (`/catalog.json`, `/llms.txt`, README previews). The Worker handles `/api/*`, `/feeds/rss.xml`, `/mcp`, `/admin/*`, webhooks, and (Stage 3) `/oauth/*` |
| **D1 (SQLite)** | `DB` | 2 | Structured catalog, GitHub/`uplugin` enrichment, submission tracking, resource images and the admin action log; (Stage 3) `atproto` AppView index and permissions |
| **R2 (Object Storage)** | `BUCKET` | 2 | Resource images: uploaded by admins and editors in Stage 2, and by verified authors in Stage 3. Later, large generated material such as Python API docs |
| **Cloudflare Access** | — | 2 | Restricts `/admin/*` and `/api/admin/*` to one allow-list of admin and editor email addresses (one-time email code; free up to 50 users, to be confirmed on Cloudflare's pricing page). Everyone on the list has the same powers in Stage 2 |
| **Rate Limiting** | `SUBMIT_LIMIT` (name TBD) | 2 | Per-IP limits on `POST /api/submissions` (and other write routes). A `ratelimits` binding in `wrangler.jsonc`, the same mechanism `report-relay` uses |
| **KV** | `KV` | 3 | Short-TTL `atproto` OAuth state/sessions. Not needed in Stage 2 (see §7) |
| **Durable Object** | `JETSTREAM_DO` | 3 | Holds an outbound WebSocket to `atproto` Jetstream (filtered to our Lexicon NSIDs) and reconnects itself with a Durable Object alarm |
| **Turnstile** | — | 2 | Bot/spam verification on the "Submit a Resource" form before calling GitHub's API |
| **Cron Triggers** | — | 2–3 | Optional in Stage 2 (see §5); in Stage 3, a health check that restarts the Jetstream Durable Object if it has gone quiet |

---

## 3. Core API & Route Map

Stage 2 ships everything under **Public Read**, **Submission & GitHub Sync** and **Admin** except `GET /api/submissions/mine`, `GET /api/ratings-summary` and `GET /api/news` (see §6). Everything under **`atproto` OAuth & Write** is Stage 3.

### Public Read & Ecosystem Endpoints
- `GET /catalog.json` — A static asset built with the site, so it always matches the pages; full enriched catalog for the Companion Unreal Editor Plugin, CLI, and external tools.
- `GET /api/catalog` — Parameterized D1 search/filter endpoint (`?q=&category=&ue=&license=&moduleType=`) powering live filtering.
- `GET /feeds/rss.xml` — Uses the exact same query parameters as `/api/catalog` to generate an edge-cached custom RSS/Atom feed for any user-built search query.
- `GET /llms.txt` — A static asset built with the site; concise, AI-agent-friendly index of vetted plugins and endpoints.
- `POST /mcp` — Read-only MCP (Model Context Protocol) endpoint querying D1 for UE 5.9 and IDE coding agents (search by category, UE version, license, runtime/editor, and compatibility matrix).
- `GET /api/ratings-summary` — Lightweight JSON (`{ [resourceId]: { avgRating, reviewCount, ueMatrix } }`) merged client-side onto static Astro cards.
- `GET /api/resources/:id` — Returns full D1 metadata, `atproto` reviews, compatibility matrix, code-review attestations, and the README preview path.
- `GET /api/resources/:id/images` — The listing's images (R2 URLs, alt text, order). Detail pages load this when viewed, so a newly added image appears right away without waiting for a rebuild.
- `GET /api/news` *(Planned for after Stage 2)* — Returns ingested Unreal community newsfeed items from D1 (populated via scheduled Worker/bot from public RSS/approved Discord channels, optionally syndicated to an official `atproto` account).

### Submission & GitHub Sync Endpoints
- `POST /api/submissions` — Validates Turnstile token + URL reachability (`200 OK`) + duplicate check against D1 → creates a branch, commit, and PR on `ScottKirvan/awesome-unreal` via the GitHub App (§5) → records submission in D1.
- `GET /api/submissions/mine` — *(Authenticated; Stage 3, needs `atproto` login)* Lists the user's submitted resources and current pipeline status (`opened` → `ci_passed` → `merged` → `upstream_pr`).
- `POST /api/webhooks/github` — Verifies `X-Hub-Signature-256`; triggers catalog sync on `push` to the fork's live branch and updates submission statuses on `pull_request` events.

### Admin Endpoints (Stage 2, behind Cloudflare Access)
Every admin request is checked twice: Access at the edge, and the Worker verifying the Access JWT (§7). Each change is recorded in `admin_actions`.
- `GET /admin/` — Dashboard: enrichment failures (`resources.enrichment_status`, reason, last good refresh), recent submissions and their status, and listing images.
- `POST /api/admin/images` / `DELETE /api/admin/images/:id` — Add or remove an image on any listing. It takes effect immediately; there's no approval step. The browser compresses the image to WebP before upload; the Worker only validates type and size, keeping within the 10 ms CPU limit.
- `POST /api/admin/refresh` — Re-enriches one listing by starting the enrichment workflow in `single` mode. Replaces the Stage 1 `localStorage` PAT and its Refresh button. Which credential starts the workflow is still open (§8).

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
- `POST /api/author/listings/:id` — *(Verified Author only)* Writes `org.awesomeunreal.authorMeta` to PDS + D1 (supports selecting existing repo/README images or optional compressed WebP uploads to R2 with max 5 images / 2 MB guardrails; uploads are stored in `resource_images`, the same table admins use).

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

- **Account and plan:** the Cloudflare account that already holds the `scottkirvan.com` zone and `report-relay`, on the **Workers Free plan** (§7 limits apply).
- **Address:** `https://awesomeunreal.scottkirvan.com`, as a Worker custom domain on the `scottkirvan.com` zone. The app is at `/` and the docs at `/docs/`. Keep the base URL a single config value feeding Astro `site`/`base`, the PWA manifest, the docs base, Turnstile hostnames, the webhook URL and absolute URLs in `llms.txt` and RSS, so a later move is one change.
- **Bindings (Stage 2):** `ASSETS` (the combined app and docs build), `DB` (D1), `BUCKET` (R2, images), a `ratelimits` binding for write routes, and Turnstile (secret only, no binding). Cloudflare Access needs no binding, but the Worker needs the Access team domain and application audience tag as plain vars to verify Access JWTs. Stage 3 adds `KV` and `JETSTREAM_DO`.
- **Plain vars:** `TURNSTILE_SITE_KEY` (public), the GitHub App's client ID (public), the Data Fork's `owner/repo`, the fork's live branch (`main`), and the Access team domain and audience tag.
- **Secrets (`wrangler secret put`; locally in `.dev.vars`, never committed):**
  - `GITHUB_APP_PRIVATE_KEY`: for a **new GitHub App just for AwesomeUnreal**, separate from `report-relay`'s. A GitHub App's permissions apply to every repo it's installed on, so sharing one would give `report-relay`'s App write access to code. It's installed only on `ScottKirvan/awesome-unreal`, with Contents and Pull requests read/write. Reuse `report-relay`'s GitHub App auth code (JWT signing, `pemToPkcs8`, installation-token exchange).
  - `GITHUB_WEBHOOK_SECRET`
  - `TURNSTILE_SECRET_KEY`
  - *(Stage 3)* `ATPROTO_OAUTH_JWK` (confidential client key for ATProto OAuth)
- **Deploy credentials (GitHub Actions secrets, not Worker secrets):** `CLOUDFLARE_API_TOKEN`, scoped to Workers, D1 and R2 edit on this account, and `CLOUDFLARE_ACCOUNT_ID`.
- **Cron Trigger:** none in Stage 2. Enrichment already runs in GitHub Actions: four sliced runs a day (`deploy-pages.yml`, `30 */6 * * *`, `enrich.ts --mode slice`), each refreshing the stalest quarter of the catalog, plus `repository_dispatch` from the fork. A Worker can't do the enrichment itself on the Free plan (see §7), so a Worker cron would only duplicate the Actions schedule. In Stage 3, add one cron for the Jetstream Durable Object health check.

---

## 6. Stage 2 Handoff Checklist (Implementation Scope)

For any agent implementing **Stage 2** before Stage 3 (`atproto` OAuth / Jetstream). The agent brief is [`stage2_brief.md`](stage2_brief.md).

1. **Current Stage 1 Baseline:**
   - Frontend & enrichment live in `app/` (Astro static PWA, output `app/dist/`), configured with `site: 'https://scottkirvan.github.io'` and `base: '/AwesomeUnreal/app'` in `app/astro.config.mjs`. The PWA manifest's `start_url`, `scope`, icon path and `navigateFallback` repeat that base.
   - The live address is actually `https://www.scottkirvan.com/AwesomeUnreal/app/`. The user site `ScottKirvan/ScottKirvan.github.io` has the custom domain `www.scottkirvan.com`, so `scottkirvan.github.io/AwesomeUnreal/...` 301-redirects there. Installed PWAs are bound to the `www.scottkirvan.com` origin and the `/AwesomeUnreal/app/` scope. `www` is a DNS-only CNAME on Cloudflare pointing to GitHub Pages, not proxied.
   - Enrichment (`app/scripts/enrich.ts`) runs in GitHub Actions and writes `app/public/catalog.json`, `llms.txt`, `feeds/*.xml` and `readmes/*.html`. These are build outputs, not committed.
   - Data Fork is `ScottKirvan/awesome-unreal` (`main` branch; `master` mirrors upstream `insthync/awesome-unreal`). Its live workflows are `issue-to-pr.yml`, `vet-submission.yml`, `sync-upstream.yml`, `push-upstream.yml` and `notify-app.yml`, plus the `submit-resource.yml` Issue Form. They live only on the fork; this repo keeps no copy.
2. **Stage 2-Only Scope (Defer Stage 3):**
   - **Include in Stage 2:**
     - `wrangler.jsonc` (`ASSETS`, `DB`, `BUCKET`, the rate-limit binding, the custom domain);
     - D1 migration `0001_stage2.sql`: `resources` (with `resources_fts`), `submissions`, `resource_images` and `admin_actions`, as in §4;
     - catalog rows loaded into D1 from the enrichment workflow. `catalog.json`, `llms.txt` and `readmes/<id>.html` ship as static assets with the site, so pages and data always come from the same run;
     - read endpoints: `GET /api/catalog`, `GET /api/resources/:id` (without the Stage 3 review and attestation fields), `GET /api/resources/:id/images`, `GET /feeds/rss.xml`, `GET /catalog.json`, `GET /llms.txt` and `POST /mcp`;
     - submission and webhook endpoints: `POST /api/submissions` with Turnstile and rate limits, and `POST /api/webhooks/github`;
     - the in-app submission form;
     - the admin dashboard and admin endpoints (§3) behind Cloudflare Access, with one allow-list and the same powers for everyone on it;
     - the VitePress docs served at `/docs/` from the same deploy;
     - a deploy workflow (see item 4).
   - **Defer to Stage 3:**
     - `atproto` OAuth (`/oauth/*`) and `KV`;
     - the `JETSTREAM_DO` Durable Object;
     - the `reviews`, `code_reviews`, `stacks`, `profiles`, `watches`, `feeds` and permissions tables;
     - the `atproto` write endpoints;
     - `GET /api/submissions/mine` and `GET /api/ratings-summary`.
   - **Not in Stage 2:** `GET /api/news` and the news feed. Stage 2 is core functionality on Cloudflare; the news feed comes after.
   - **Temporary Stage 1 Admin PAT:** `app/src/pages/settings.astro` and the `Refresh Now (Admin)` button in `app/src/pages/resources/[id].astro` are replaced by the Access-gated `POST /api/admin/refresh`, and then removed.
3. **Cutover from GitHub Pages:**
   - Move to `https://awesomeunreal.scottkirvan.com` (app at `/`, docs at `/docs/`). Update `site`, `base` and every manifest path together, from one config value.
   - Installed PWAs and their service workers are bound to `https://www.scottkirvan.com/AwesomeUnreal/app/` (item 1). GitHub Pages can't send HTTP redirects, so the old addresses serve a final build:
     - `/AwesomeUnreal/app/` gets a service worker that unregisters itself and clears its caches, plus pages that redirect to the matching new address;
     - `/AwesomeUnreal/` (the old docs) gets redirect pages to `/docs/`.
   - That final build must outlive this repo going private (`design.md` §"Repository Topology"). It moves into an `AwesomeUnreal/` folder in the public user-site repo `ScottKirvan/ScottKirvan.github.io`, which serves `www.scottkirvan.com`. That works as long as this repo's own Pages site is turned off. Verify GitHub's precedence rule between a project site and a user-site folder at the same path before relying on it.
   - Retire this repo's Pages deploys (`deploy-pages.yml`'s Pages job, and `docs.yml`, the docs-only Pages deploy behind [#30](https://github.com/ScottKirvan/AwesomeUnreal/issues/30)).
4. **Deploy pipeline:** a workflow replacing `deploy-pages.yml` that:
   - enriches (reusing `enrich.ts --mode slice --schedule` for scheduled runs; see `enrichment.md`);
   - builds the app and the docs into one static-assets directory (app at `/`, docs at `/docs/`);
   - applies D1 migrations (`wrangler d1 migrations apply <db> --remote`);
   - loads the catalog rows into D1 with batched upserts, deletes rows for entries no longer in the list, and rebuilds `resources_fts`. Never delete and re-insert every row: `resource_images` cascades from `resources`, so that would wipe the images;
   - runs `wrangler deploy`.

   It uses the deploy credentials from §5 and runs on the existing triggers: push to `main`, the sliced schedule (four runs a day; reuse `enrich.ts --mode slice --schedule`), and `repository_dispatch` from the fork.
5. **Verification Criteria for Stage 2:**
   - Local D1 migration applies cleanly (`wrangler d1 migrations apply <db> --local`).
   - Worker routes have Vitest unit tests covering:
     - Turnstile validation;
     - rate limiting;
     - duplicate and reachability checks;
     - GitHub webhook HMAC-SHA256 verification, with a constant-time comparison;
     - dynamic RSS XML escaping;
     - `/mcp` queries;
     - Access JWT verification on every admin route (missing, expired, wrong audience and forged tokens are all rejected);
     - image upload validation (type and size) and the `admin_actions` record of each change;
     - the catalog load keeping images when rows are updated.
   - `cd app && npm run typecheck && npm test && npm run build` passes with zero errors, and the Worker's own tests pass in CI.
   - `wrangler dev` serves `app/dist/` and all Stage 2 endpoints locally.
   - After deploy: the Stage 1 features (search, filters, detail pages, README previews, static feeds, offline browsing) work on the new address with no regressions.
   - After cutover: an installed PWA from the old address loses its old service worker and lands on the new address, and old docs links reach `/docs/`.

---

## 7. Cloudflare Constraints & Gotchas (Stage 2)

Figures are Cloudflare's published limits as last known. Check the current pages (Workers limits, D1 limits, R2 pricing) before relying on them.

- **Workers Free plan:**
  - 100,000 requests a day;
  - **10 ms of CPU time per request**;
  - 50 subrequests (outbound `fetch`es) per request.

  So enrichment (hundreds of GitHub API calls plus README sanitizing) has to stay in GitHub Actions, as Stage 1 does. Request handlers must stay light: D1 queries, R2 reads, one Turnstile check, one GitHub PR. Large-result RSS and `/mcp` responses should be cached (next item). Workers Paid raises CPU to 30 s by default if needed.
- **Worker responses aren't cached automatically.** Static assets and R2 objects are, but a Worker's own response isn't. Edge-cache `GET /feeds/rss.xml?...` and `GET /api/catalog?...` with the Cache API (`caches.default`, keyed on the normalized query string) or a Cache Rule, and purge or version on each catalog sync.
- **Static Assets routing:** by default a request that matches a static file is served without running the Worker. That's what `/catalog.json`, `/llms.txt` and the README previews want, since they ship with the site. Make sure no static file shadows a Worker route (`/api/*`, `/mcp`, `/feeds/rss.xml`, `/admin/*`), or set `assets.run_worker_first` for those paths. Astro builds a multi-page site, so use `not_found_handling: "404-page"`, not single-page-app mode.
- **Rate limiting:** don't build counters in KV. KV is eventually consistent and limited to about one write a second per key, so counts race. Use the Workers `ratelimits` binding, as `report-relay` does.
- **D1:** one database for Stage 2; Free plan storage is 500 MB per database. Bulk loads from Actions (`wrangler d1 execute <db> --remote --file=…`) should use batched upserts: there's a per-statement size limit, and the Free plan has daily row-write limits.
- **R2:** holds images only, written by the Worker on admin upload. There are no egress fees. Store each image's `content-type` with it, and delete the R2 object when its `resource_images` row goes, including rows removed by the cascade when a listing leaves the catalog.
- **Cloudflare Access:** Access blocks unauthenticated requests at the edge, but the Worker must still verify the `Cf-Access-Jwt-Assertion` JWT (signature against the team's public keys, audience and expiry) before acting, and must take the admin's email from the verified token, not from a plain header. Otherwise a misconfigured Access policy, or a route Access doesn't cover, becomes an open admin API.
- **GitHub App auth inside a Worker:**
  - The Worker signs an RS256 JWT with WebCrypto, then exchanges it for an installation token. GitHub hands out the private key as PKCS#1 PEM (`BEGIN RSA PRIVATE KEY`), but WebCrypto `importKey` needs PKCS#8. `report-relay` converts it in code (`pemToPkcs8`); reuse that rather than converting by hand.
  - Cache the installation token (valid for an hour) for its lifetime.
- **Webhooks:** verify `X-Hub-Signature-256` against the raw request body, before parsing JSON, with a constant-time comparison. Accept only the fork's `push` (to `main`) and `pull_request` events, and ignore the rest.
- **Turnstile:** verify server-side with `siteverify` on every submission (tokens are single-use and expire after 300 s), and send the client IP.
- **Logs and privacy:** decide what Workers observability keeps. `report-relay` turns it off so submissions and IP addresses aren't stored. Submissions here are public PRs anyway, but IPs aren't.

---

## 8. Decisions (Scott, 2026-12-19)

### Decided
1. **Address:** `https://awesomeunreal.scottkirvan.com`, on the existing `scottkirvan.com` zone. It may change again before v1, so it's one config value (§5). When it does change, keep the old hostname as a Cloudflare route that 301-redirects to the new one, so installed PWAs and feed subscribers follow.
2. **Cloudflare account and plan:** the account that holds `scottkirvan.com` and `report-relay`, on the Workers Free plan.
3. **Docs** move to Cloudflare at `/docs/` on the same address, in the same deploy.
4. **Submission PRs** are opened by a new GitHub App just for AwesomeUnreal, separate from `report-relay`'s (§5).
5. **No news feed in Stage 2.** Stage 2 is core functionality on Cloudflare; `/api/news` comes later.
6. **Data files ship with the site.** `catalog.json`, `llms.txt` and README previews are static assets built in the same run as the pages, so they can't disagree. R2 holds images.
7. **Images:** in Stage 2, admins and editors add images to any listing from the dashboard. They take effect immediately, with no approval step. In Stage 3, verified authors manage their own listings' images. Both use `resource_images`.
8. **Admin dashboard** is in Stage 2, behind Cloudflare Access: one allow-list, and the same powers for everyone on it. Stage 2 is short-lived, so roles wait for Stage 3.
9. **Always publish the best data available,** even when some entries fail to enrich (`enrichment.md`).
10. **Repo visibility:** `ScottKirvan/AwesomeUnreal` will go private; it's public for now for convenience. Before it does, see `design.md` §"Repository Topology": GitHub Actions minutes become limited (a separate public data repo for the enriched data and its pipeline may be needed), and the old-address redirect pages need their public home in `ScottKirvan/ScottKirvan.github.io` (§6 item 3).
11. **Schema changes** (§4):
    - `readme_html_path` replaces `readme_r2_key`;
    - CHECK constraints on fixed-value columns;
    - `resources_fts` for search;
    - `submissions` gains `name`, `description` and `subject_url`, with indexes for pending duplicates and webhook lookup;
    - new `resource_images` and `admin_actions` tables;
    - `author_meta.media_json` is dropped in favor of `resource_images`.
    - No stored sort order: sorting is up to the user.
12. **Images appear right away:** detail pages load their images from `GET /api/resources/:id/images` when viewed. The browser compresses uploads to WebP, and the Worker only validates them.
13. **No Worker Cron Trigger in Stage 2.** Enrichment stays on the GitHub Actions schedule (§5).

### Still open
1. **Lexicon (NSID) namespace and OAuth client-ID hostname for Stage 3.** `com.scottkirvan.awesomeunreal` is under consideration. Authority over it comes from DNS control of `awesomeunreal.scottkirvan.com` (a `_lexicon` TXT record), not from where the app is hosted. It ties the namespace to keeping `scottkirvan.com`. Both must not change once users write records (`guardrails.md` §4). Choose them before Stage 3 goes live; Stage 2 doesn't need them.
2. **Credential for `POST /api/admin/refresh`.** Starting the enrichment workflow needs Actions write access on `ScottKirvan/AwesomeUnreal`, but the GitHub App is installed only on the fork. Installing it here too would also give it this repo's Contents and Pull requests permissions, since an App's permissions apply to every repo it's installed on.
3. **Workers observability:** what logs to keep. `report-relay` turns logging off so submissions and IP addresses aren't stored.

# Cloudflare Architecture & Backend Spec

> **Status:** Draft Spec (reviewed 2026-12-19 for Stage 2; see §7 and §8)  
> **Companion Docs:** [`design.md`](design.md) · [`atproto.md`](atproto.md) · [`permissions.md`](permissions.md) · [`rollout.md`](rollout.md) · [`guardrails.md`](guardrails.md) · [`news_aggregator.md`](news_aggregator.md)

---

## 1. High-Level Architecture

Using **Cloudflare Workers with Static Assets** unifies the Astro PWA frontend, API routes, GitHub submission/sync workers, Cron Triggers, and the `atproto` Jetstream listener in a single `wrangler.jsonc` deployment.

```mermaid
flowchart TB
    User["User / UE 5.9 Companion Plugin / MCP Agent"] --> Worker["Cloudflare Worker (Astro PWA + API + MCP)"]
    Worker --> D1["Cloudflare D1 (Catalog + AppView Index + Submissions)"]
    Worker --> R2["Cloudflare R2 (Sanitized READMEs + catalog.json + llms.txt)"]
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
| **Workers + Static Assets** | `ASSETS` | 2 | Serves the Astro PWA (`app/dist/`), handles `/api/*`, `/feeds/rss.xml`, `/mcp`, webhooks, and (Stage 3) `/oauth/*` |
| **D1 (SQLite)** | `DB` | 2 | Structured catalog, GitHub/`uplugin` enrichment, and submission tracking; (Stage 3) `atproto` AppView index and permissions |
| **R2 (Object Storage)** | `BUCKET` | 2 | Sanitized `README.md` HTML previews, `/catalog.json`, `/llms.txt`, and future auto-generated Python API docs |
| **Rate Limiting** | `SUBMIT_LIMIT` (name TBD) | 2 | Per-IP limits on `POST /api/submissions` (and other write routes). A `ratelimits` binding in `wrangler.jsonc`, the same mechanism `report-relay` uses |
| **KV** | `KV` | 3 | Short-TTL `atproto` OAuth state/sessions. Not needed in Stage 2 (see §7) |
| **Durable Object** | `JETSTREAM_DO` | 3 | Holds an outbound WebSocket to `atproto` Jetstream (filtered to our Lexicon NSIDs) and reconnects itself with a Durable Object alarm |
| **Turnstile** | — | 2 | Bot/spam verification on the "Submit a Resource" form before calling GitHub's API |
| **Cron Triggers** | — | 2–3 | Optional in Stage 2 (see §5); in Stage 3, a health check that restarts the Jetstream Durable Object if it has gone quiet |

---

## 3. Core API & Route Map

Stage 2 ships everything under **Public Read** and **Submission & GitHub Sync** except `GET /api/submissions/mine`, `GET /api/ratings-summary` and `GET /api/news` (see §6). Everything under **`atproto` OAuth & Write** is Stage 3.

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
- `GET /api/submissions/mine` — *(Authenticated; Stage 3, needs `atproto` login)* Lists the user's submitted resources and current pipeline status (`opened` → `ci_passed` → `merged` → `upstream_pr`).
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
  enrichment_status TEXT NOT NULL DEFAULT 'ok', -- 'ok' | 'rate_limited' | 'not_found' | 'error' (CatalogResource.enrichmentStatus; absent = 'ok')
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

- **Bindings (Stage 2):** `ASSETS` (Astro `app/dist/`), `DB` (D1), `BUCKET` (R2), a `ratelimits` binding for write routes, and Turnstile (secret only, no binding). Stage 3 adds `KV` and `JETSTREAM_DO`.
- **Plain vars:** `TURNSTILE_SITE_KEY` (public), the GitHub App's ID or client ID (public), the Data Fork's `owner/repo`, and the fork's live branch (`main`).
- **Secrets (`wrangler secret put`; locally in `.dev.vars`, never committed):**
  - `GITHUB_APP_PRIVATE_KEY`: **[Proposed — unconfirmed]** a GitHub App installed only on `ScottKirvan/awesome-unreal`, with Contents and Pull requests read/write, rather than a personal `GITHUB_TOKEN`. The App can't touch other repos, and its PRs come from a bot account. `report-relay` already uses this pattern.
  - `GITHUB_WEBHOOK_SECRET`
  - `TURNSTILE_SECRET_KEY`
  - *(Stage 3)* `ATPROTO_OAUTH_JWK` (confidential client key for ATProto OAuth)
- **Deploy credentials (GitHub Actions secrets, not Worker secrets):** `CLOUDFLARE_API_TOKEN`, scoped to Workers, D1 and R2 edit on this account, and `CLOUDFLARE_ACCOUNT_ID`.
- **Cron Trigger:** **[Proposed — unconfirmed]** none in Stage 2. Enrichment already runs in GitHub Actions: four sliced runs a day (`deploy-pages.yml`, `30 */6 * * *`, `enrich.ts --mode slice`), each refreshing the stalest quarter of the catalog, plus `repository_dispatch` from the fork. A Worker can't do the enrichment itself on the Free plan (see §7), so a Worker cron would only duplicate the Actions schedule. In Stage 3, add one cron for the Jetstream Durable Object health check.

---

## 6. Stage 2 Handoff Checklist (Implementation Scope)

For any agent implementing **Stage 2** before Stage 3 (`atproto` OAuth / Jetstream). The agent brief is [`stage2_brief.md`](stage2_brief.md).

1. **Current Stage 1 Baseline:**
   - Frontend & enrichment live in `app/` (Astro static PWA, output `app/dist/`), configured with `site: 'https://scottkirvan.github.io'` and `base: '/AwesomeUnreal/app'` in `app/astro.config.mjs`. The PWA manifest's `start_url`, `scope`, icon path and `navigateFallback` repeat that base.
   - Enrichment (`app/scripts/enrich.ts`) runs in GitHub Actions and writes `app/public/catalog.json`, `llms.txt`, `feeds/*.xml` and `readmes/*.html`. These are build outputs, not committed.
   - Data Fork is `ScottKirvan/awesome-unreal` (`main` branch; `master` mirrors upstream `insthync/awesome-unreal`). Its live workflows are `issue-to-pr.yml`, `vet-submission.yml`, `sync-upstream.yml`, `push-upstream.yml` and `notify-app.yml`, plus the `submit-resource.yml` Issue Form. They live only on the fork; this repo keeps no copy.
2. **Stage 2-Only Scope (Defer Stage 3):**
   - **Include in Stage 2:**
     - `wrangler.jsonc` (`ASSETS`, `DB`, `BUCKET`, the rate-limit binding);
     - D1 migration `0001_stage2.sql` (`resources` and `submissions` tables only);
     - publishing `catalog.json`, `llms.txt` and `readmes/<id>.html` to R2, and catalog rows to D1, from the enrichment workflow;
     - read endpoints: `GET /api/catalog`, `GET /api/resources/:id` (without the Stage 3 review and attestation fields), `GET /feeds/rss.xml`, `GET /catalog.json`, `GET /llms.txt` and `POST /mcp`;
     - submission and webhook endpoints: `POST /api/submissions` with Turnstile and rate limits, and `POST /api/webhooks/github`;
     - the in-app submission form;
     - a deploy workflow (see item 4).
   - **Defer to Stage 3:**
     - `atproto` OAuth (`/oauth/*`) and `KV`;
     - the `JETSTREAM_DO` Durable Object;
     - the `reviews`, `code_reviews`, `stacks`, `profiles`, `watches`, `feeds` and permissions tables;
     - the `atproto` write endpoints;
     - `GET /api/submissions/mine` and `GET /api/ratings-summary`.
   - **Open:** `GET /api/news`. `news_aggregator.md` puts it in Stage 2 on D1, but `rollout.md` doesn't list it. Scott to decide (see §8).
   - **Temporary Stage 1 Admin PAT:** `app/src/pages/settings.astro` and the `Refresh Now (Admin)` button in `app/src/pages/resources/[id].astro` can stay until replaced by a Worker `POST /api/admin/refresh` endpoint. Stage 2 has no login, so that endpoint needs its own gate (for example a shared admin secret) or waits for Stage 3.
3. **Cutover from GitHub Pages:**
   - New domain and path (see §8). Update `site`, `base` and every manifest path together, preferably from one config value.
   - Installed PWAs and their service workers are bound to the old `scottkirvan.github.io/AwesomeUnreal/app/` origin and scope. Ship a final GitHub Pages build of `/AwesomeUnreal/app/` that unregisters the old service worker and redirects to the new address (GitHub Pages can't send HTTP redirects).
   - Decide whether the VitePress docs stay on GitHub Pages at `/AwesomeUnreal/`.
4. **Deploy pipeline:** a workflow, extending or alongside `deploy-pages.yml`, that:
   - enriches and builds;
   - applies D1 migrations (`wrangler d1 migrations apply <db> --remote`);
   - loads the catalog rows into D1 and uploads the R2 objects;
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
     - `/mcp` queries.
   - `cd app && npm run typecheck && npm test && npm run build` passes with zero errors, and the Worker's own tests pass in CI.
   - `wrangler dev` serves `app/dist/` and all Stage 2 endpoints locally.
   - After deploy: the Stage 1 features (search, filters, detail pages, README previews, static feeds, offline browsing) work on the new address with no regressions.

---

## 7. Cloudflare Constraints & Gotchas (Stage 2)

Figures are Cloudflare's published limits as last known. Check the current pages (Workers limits, D1 limits, R2 pricing) before relying on them.

- **Workers Free plan:**
  - 100,000 requests a day;
  - **10 ms of CPU time per request**;
  - 50 subrequests (outbound `fetch`es) per request.

  So enrichment (hundreds of GitHub API calls plus README sanitizing) has to stay in GitHub Actions, as Stage 1 does. Request handlers must stay light: D1 queries, R2 reads, one Turnstile check, one GitHub PR. Large-result RSS and `/mcp` responses should be cached (next item). Workers Paid raises CPU to 30 s by default if needed.
- **Worker responses aren't cached automatically.** Static assets and R2 objects are, but a Worker's own response isn't. Edge-cache `GET /feeds/rss.xml?...` and `GET /api/catalog?...` with the Cache API (`caches.default`, keyed on the normalized query string) or a Cache Rule, and purge or version on each catalog sync.
- **Static Assets routing:** by default a request that matches a file in `app/dist/` is served without running the Worker. `/catalog.json` and `/llms.txt` are meant to come from R2, so either leave them out of the build output, or set `assets.run_worker_first` for those paths. Otherwise the stale build copy wins. Astro builds a multi-page site, so use `not_found_handling: "404-page"`, not single-page-app mode.
- **Rate limiting:** don't build counters in KV. KV is eventually consistent and limited to about one write a second per key, so counts race. Use the Workers `ratelimits` binding, as `report-relay` does.
- **D1:** one database for Stage 2; Free plan storage is 500 MB per database. Bulk loads from Actions (`wrangler d1 execute <db> --remote --file=…`) should use batched upserts: there's a per-statement size limit, and the Free plan has daily row-write limits.
- **R2:** upload from Actions with `wrangler r2 object put` per object, or with any S3-compatible sync tool and an R2 API token. There are no egress fees. Set `content-type: text/html; charset=utf-8` on README previews.
- **GitHub App auth inside a Worker:**
  - The Worker signs an RS256 JWT with WebCrypto, then exchanges it for an installation token. GitHub hands out the private key as PKCS#1 PEM (`BEGIN RSA PRIVATE KEY`), but WebCrypto `importKey` needs PKCS#8. Convert it once (`openssl pkcs8 -topk8 -nocrypt`) before `wrangler secret put`.
  - Cache the installation token (valid for an hour) for its lifetime.
- **Webhooks:** verify `X-Hub-Signature-256` against the raw request body, before parsing JSON, with a constant-time comparison. Accept only the fork's `push` (to `main`) and `pull_request` events, and ignore the rest.
- **Turnstile:** verify server-side with `siteverify` on every submission (tokens are single-use and expire after 300 s), and send the client IP.
- **Logs and privacy:** decide what Workers observability keeps. `report-relay` turns it off so submissions and IP addresses aren't stored. Submissions here are public PRs anyway, but IPs aren't.

---

## 8. Open Decisions (Scott)

1. **Domain and path** for the app on Cloudflare. It needs a zone on this Cloudflare account; `scottkirvan.com` already hosts `report.scottkirvan.com`. The URL is expected to change again before v1. Most of Stage 2 doesn't depend on it: D1, R2, the Worker code and the tests are unaffected. What does depend on it, all of which should come from one config value:
   - the Worker's custom-domain route;
   - Astro `site`/`base` and the PWA manifest paths;
   - Turnstile's allowed hostnames;
   - the GitHub App webhook URL;
   - any absolute URLs in `llms.txt`, RSS items and `catalog.json`.
   
   Two things don't move cleanly:
   - **Installed PWAs and subscribed feed URLs** are tied to the old address. When it changes, keep the old hostname as a Cloudflare route that sends 301 redirects to the new one.
   - **Stage 3 `atproto`:** the NSID and the OAuth `client-metadata.json` URL are effectively permanent once users write records. Lock the final domain before Stage 3 goes live (`guardrails.md` §4), not before Stage 2.
2. **Docs:** do they stay on GitHub Pages at `/AwesomeUnreal/`, or move with the app?
3. **GitHub App or personal token** for opening fork PRs (§5 proposes an App).
4. **`GET /api/news` in Stage 2 or later** (`news_aggregator.md` and `rollout.md` disagree).
5. **R2 or static assets for `catalog.json`, `llms.txt` and README previews.** **[Proposed — unconfirmed]** R2 as specified: it lets the daily sync update data without a Worker redeploy. The alternative is keeping them as build assets, which is simpler but redeploys the Worker on every sync.
6. **Lexicon (NSID) domain and OAuth client-ID hostname for Stage 3.** These are separate from the app URL and must not change once users write records (`guardrails.md` §4). Choose them before Stage 3 goes live; Stage 2 doesn't need them.
7. **Repo visibility (decided):** `ScottKirvan/AwesomeUnreal` will go private; it's public for now for convenience. Before it does, see `design.md` §"Repository Topology": GitHub Actions minutes become limited (a separate public data repo for the enriched data and its pipeline may be needed), and the old-address redirect pages need a public home, because GitHub Pages stops for private repos on GitHub Free.

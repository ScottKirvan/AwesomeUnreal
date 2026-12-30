# Staged Rollout Plan: Awesome Unreal App

> **Status:** Draft Roadmap  
> **Companion Docs:** [`design.md`](design.md) · [`cloudflare.md`](cloudflare.md) · [`atproto.md`](atproto.md) · [`permissions.md`](permissions.md) · [`guardrails.md`](guardrails.md) · [`news_aggregator.md`](news_aggregator.md). The Data Fork's branch model is described in `design.md`; there is no separate data-fork spec yet.

```mermaid
flowchart LR
    S1["Stage 1: GitHub Pages PWA (Static + GitHub Actions)"] --> S2["Stage 2: Cloudflare Backend (Workers + D1 + R2 + Turnstile)"]
    S2 --> S3["Stage 3: atproto Users & Community (OAuth + Lexicons + Dashboard)"]
```

---

## Stage 1: GitHub Pages PWA *(Zero Backend, Zero Cloudflare)*

**Goal:** Ship a fast, genuinely useful public app and validate the `awesome-unreal` enrichment pipeline without managing any server infrastructure.

### What Ships
- **Data Fork (`<you>/awesome-unreal`):**
  - 3-branch model (`master` mirror, `main` live superset, `submit/<slug>` feature branches).
  - GitHub Actions for daily upstream sync (`sync-upstream.yml`), PR vetting (`vet-submission.yml` — lint, link check, duplicate check, AI code review), and upstream PR push (`push-upstream.yml`).
- **Enrichment & Static Build Pipeline (GitHub Actions in PWA Repo):**
  - Parses `fork:main/README.md` into structured JSON.
  - Enriches GitHub repos (stars, `last_pushed_at` UE-version upper bound, `archived`, license, `.uplugin` / `Build.cs` metadata, relative README image rewriting + HTML sanitization).
  - Generates static `/catalog.json`, `/llms.txt`, and per-category static RSS feeds (e.g., `/feeds/ai.xml`).
- **Astro PWA Frontend (Deployed to GitHub Pages):**
  - `community.obsidian.md`-style app grid with instant client-side search and URL-driven filters (35 categories, UE4/UE5, license, runtime/editor, health).
  - Detail pages with sanitized `README.md` previews, `.uplugin` inspector, AI code-review summaries, and 1-click `git submodule add` / `.uproject` JSON snippets.
  - **"Submit a Resource" (No-Backend Flow):** Links to a pre-filled **GitHub Issue Form** on the Data Fork; a GitHub Action validates it and opens the `submit/<slug>` PR automatically.
  - **Admin "Refresh Now" (`/settings/`), removed 2026-12-28:** the PAT saved in browser `localStorage` on `/settings/` is gone, and the Refresh and Run Code Review buttons stay hidden behind `__MISSING_ADMIN_GATE__`. A single plugin is refreshed from GitHub Actions until the Cloudflare Worker's `POST /api/admin/refresh`, controlled by the site's permissions (`editor:curate`) like the rest of the admin routes, is built.

### Stage 1 "Done Looks Like"
- Live public PWA on GitHub Pages with installability. Offline use is not a design goal: the service worker precaches only the app shell, and pages opened before are available offline.
- Daily automated sync from `insthync/awesome-unreal` working cleanly.
- Developers can search, filter, inspect `.uplugin`/AI review data, and submit new resources via GitHub.

---

## Stage 2: Cloudflare Backend *(Same Astro PWA + Dynamic APIs)*

**Goal:** Move the exact same Astro static output onto Cloudflare to unlock dynamic search/RSS/MCP endpoints and seamless in-app submissions—without user-auth complexity yet.

### What Ships
- **Hosting Migration:** Deploy the Astro app and the VitePress docs onto **Cloudflare Workers with Static Assets** (`wrangler.jsonc`) at `https://awesomeunreal.scottkirvan.com`, with the app at `/` and the docs at `/docs/`. `catalog.json`, `llms.txt` and README previews ship as static assets with the site.
- **Storage & Edge Services:** Enable **Cloudflare D1** (`resources`, `submissions`, `resource_images`, `admin_actions`), **R2** (resource images), the Workers **Rate Limiting** binding for write routes, and **Turnstile**. Admin routes are controlled by the site's own permissions: a signed-in account that `can(subject, 'editor:curate')` allows. KV waits for Stage 3 OAuth sessions (see `cloudflare.md` §7).
- **Automated Sync Upgrade:**
  - The GitHub Actions enrichment job (four sliced runs a day; see `enrichment.md`) loads the updated catalog into D1 with `wrangler` and redeploys the site with the fresh data files. Enrichment stays in Actions because a Worker on the Free plan is limited to 10 ms CPU and 50 subrequests per request (see `cloudflare.md` §7).
  - `POST /api/webhooks/github` updates submission PR statuses and triggers syncs on `fork:main` pushes.
- **New Dynamic Capabilities:**
  - **In-App Submission Form:** Replaces the GitHub Issue Form link. Anyone can submit, logged in or not, through Turnstile-protected `POST /api/submissions`. autoQA vets the submission and publishes it in D1. The vetted submission is then handed to the Data Fork as a versioned payload, and the Data Fork opens its own PR, applying its own README rules (`au_vetting.md`, `cloudflare.md` §3).
  - **Admin Dashboard:** `/admin/`, for signed-in accounts the site's permissions allow (`editor:curate`: editors, admins and the owner): enrichment failures, submissions, and image uploads for any listing that take effect immediately. It replaces the Stage 1 PAT-based Refresh button.
  - **Dynamic Custom-Query RSS Feeds:** `GET /feeds/rss.xml?...` turns any URL filter combination into an edge-cached custom RSS feed.
  - **Live API & MCP Server:** `GET /api/catalog` and read-only **`POST /mcp`** endpoint for UE 5.9 and IDE coding agents.

- **Cutover:** move the app and docs to `awesomeunreal.scottkirvan.com`; Stage 2 hosts them only on Cloudflare. By Scott's decision it's a clean break: the old `www.scottkirvan.com/AwesomeUnreal/` addresses get no redirects. Old links 404 once GitHub Pages is turned off, and Stage 1 installs of the PWA keep a stale cached shell until reinstalled from the new address. That's acceptable pre-alpha (`cloudflare.md` §6 item 3).
- **Not in Stage 2:** the news feed (`news_aggregator.md`), which comes later.

### Stage 2 "Done Looks Like"
- Zero regressions from Stage 1, now running on Cloudflare's edge.
- Users can build and subscribe to custom-filtered RSS feeds directly from the search bar.
- Submissions happen directly inside the PWA, and agents can query `POST /mcp`.

---

## Stage 3: `atproto` Users & Community Layer *(OAuth + Lexicons + Dashboard)*

**Goal:** Layer on decentralized, user-owned accounts (`atproto`) to unlock community trust signals, personalization, and Verified Author controls—while keeping browsing 100% login-free.

### What Ships
- **Prerequisites (from `guardrails.md`):** Lock final domain-based NSID, publish `_lexicon` DNS TXT record, and serve `client-metadata.json` from the Cloudflare Worker.
- **ATProto OAuth & AppView Indexer:**
  - `/oauth/login` & `/oauth/callback` (sessions in KV).
  - D1 AppView tables (`reviews`, `code_reviews`, `stacks`, `profiles`, `watches`, `feeds`, `did_moderation`, `github_links`, `author_meta`).
  - Write-through Worker endpoints (write to user's PDS + immediately upsert D1) + optional **Jetstream Durable Object** for off-app edits/deletes.
- **Community & Personalized Features:**
  - **User Dashboard:** Manage saved & shareable custom search feeds (`org.awesomeunreal.feed`), **Project Stacks** (`org.awesomeunreal.stack`), **My Engine Profile** (`org.awesomeunreal.profile`), **Watchlist** (`org.awesomeunreal.watch`), and submission PR status tracking.
  - **Reviews, Stars & UE Compatibility Matrix:** Live `/api/ratings-summary` merged onto Astro cards (`works` / `needs-patch` / `broken` per UE version) + community code reviews.
  - **Private Discord Webhooks (D1-Only):** Bind private Discord Webhook URLs to saved feeds or watchlists.
  - **GitHub Account Linking & Verified Author Controls:** `read:user read:org` GitHub OAuth links `github_user_id ↔ did` in D1 (supporting personal repos and org-admin claims), unlocking a **Verified Author** badge and card customization (`org.awesomeunreal.authorMeta` — pinning repo/README images, tagline, docs link, and author opt-out).

### Stage 3 "Done Looks Like"
- Browsing remains 100% login-free, while logged-in `atproto` users own their reviews, compatibility reports, Stacks, and saved feeds.
- Plugin authors can claim their repo cards and add screenshots/corrections without waiting on a `README.md` PR.
- Companion Unreal Editor Plugin (UE 5.9 + MCP) can 1-click install entire Project Stacks and report engine-version compatibility.

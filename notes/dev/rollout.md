# Staged Rollout Plan: Awesome Unreal Marketplace

> **Status:** Draft Roadmap  
> **Companion Docs:** `awesome_unreal_web_design_doc.md` · `data_fork_git_spec.md` · `cloudflare_spec.md` · `atproto_lexicon_spec.md` · `guardrails.md`

```mermaid
flowchart LR
    S1["Stage 1: GitHub Pages PWA (Static + GitHub Actions)"] --> S2["Stage 2: Cloudflare Backend (Workers + D1 + R2 + Turnstile)"]
    S2 --> S3["Stage 3: atproto Users & Community (OAuth + Lexicons + Dashboard)"]
```

---

## Stage 1: GitHub Pages PWA *(Zero Backend, Zero Cloudflare)*

**Goal:** Ship a fast, genuinely useful public marketplace and validate the `awesome-unreal` enrichment pipeline without managing any server infrastructure.

### What Ships
- **Data Fork (`<you>/awesome-unreal`):**
  - 3-branch model (`master` mirror, `main` live superset, `submit/<slug>` feature branches) per `data_fork_git_spec.md`.
  - GitHub Actions for daily upstream sync (`sync-upstream.yml`), PR vetting (`vet-submission.yml` — lint, link check, duplicate check, AI code review), and upstream PR push (`push-upstream.yml`).
- **Enrichment & Static Build Pipeline (GitHub Actions in PWA Repo):**
  - Parses `fork:main/README.md` into structured JSON.
  - Enriches GitHub repos (stars, `last_pushed_at` UE-version upper bound, `archived`, license, `.uplugin` / `Build.cs` metadata, relative README image rewriting + HTML sanitization).
  - Generates static `/catalog.json`, `/llms.txt`, and per-category static RSS feeds (e.g., `/feeds/ai.xml`).
- **Astro PWA Frontend (Deployed to GitHub Pages):**
  - `community.obsidian.md`-style marketplace grid with instant client-side search and URL-driven filters (35 categories, UE4/UE5, license, runtime/editor, health).
  - Detail pages with sanitized `README.md` previews, `.uplugin` inspector, AI code-review summaries, and 1-click `git submodule add` / `.uproject` JSON snippets.
  - **"Submit a Resource" (No-Backend Flow):** Links to a pre-filled **GitHub Issue Form** on the Data Fork; a GitHub Action validates it and opens the `submit/<slug>` PR automatically.
  - **[TEMPORARY — Clean up in Stage 2/3] Tailscale Admin "Refresh Now":** `app/scripts/admin-server.ts` (run behind `tailscale serve`) + the `?adminUrl=...` probe in `[id].astro` allow triggering single-item `workflow_dispatch` refreshes from the web UI while Stage 1 has no backend auth. Remove this temporary Tailscale helper and replace it with Cloudflare Worker `POST /api/admin/refresh` gated by maintainer `atproto` DID / repo-owner verification in Stage 2/3.

### Stage 1 "Done Looks Like"
- Live public PWA on GitHub Pages with installability and offline browsing.
- Daily automated sync from `insthync/awesome-unreal` working cleanly.
- Developers can search, filter, inspect `.uplugin`/AI review data, and submit new resources via GitHub.

---

## Stage 2: Cloudflare Backend *(Same Astro PWA + Dynamic APIs)*

**Goal:** Move the exact same Astro static output onto Cloudflare to unlock dynamic search/RSS/MCP endpoints and seamless in-app submissions—without user-auth complexity yet.

### What Ships
- **Hosting Migration:** Deploy Astro `dist/` onto **Cloudflare Workers with Static Assets** (`wrangler.jsonc`).
- **Storage & Edge Services:** Enable **Cloudflare D1** (`resources` + `submissions` tables), **R2** (sanitized READMEs, `/catalog.json`, `/llms.txt`), **KV** (rate limits, ETags), and **Turnstile**.
- **Automated Sync Upgrade:**
  - GitHub Action enrichment job pushes updated catalog + READMEs to Cloudflare D1/R2 (staying well within the Workers Free 50-subrequest limit).
  - `POST /api/webhooks/github` updates submission PR statuses and triggers syncs on `fork:main` pushes.
- **New Dynamic Capabilities:**
  - **In-App Submission Form:** Replaces the GitHub Issue Form link—Turnstile-protected `POST /api/submissions` opens `submit/<slug>` PRs directly via GitHub App/PAT.
  - **Dynamic Custom-Query RSS Feeds:** `GET /feeds/rss.xml?...` turns any URL filter combination into an edge-cached custom RSS feed.
  - **Live API & MCP Server:** `GET /api/catalog` and read-only **`POST /mcp`** endpoint for UE 5.9 and IDE coding agents.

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
  - **GitHub Account Linking & Verified Author Controls:** Minimal `read:user` GitHub OAuth links `github_user_id ↔ did` in D1, unlocking a **Verified Author** badge and card customization (`org.awesomeunreal.authorMeta` — pinning repo/README images, tagline, docs link, and author opt-out).

### Stage 3 "Done Looks Like"
- Browsing remains 100% login-free, while logged-in `atproto` users own their reviews, compatibility reports, Stacks, and saved feeds.
- Plugin authors can claim their repo cards and add screenshots/corrections without waiting on a `README.md` PR.
- Companion Unreal Editor Plugin (UE 5.9 + MCP) can 1-click install entire Project Stacks and report engine-version compatibility.

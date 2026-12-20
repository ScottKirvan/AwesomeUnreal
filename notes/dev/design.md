# Design Doc: Awesome Unreal Web App

> **Status:** Early Brainstorming / Whiteboarding  
> **Upstream Data Source:** [insthync/awesome-unreal](https://github.com/insthync/awesome-unreal) (`Unlicense` license)

---

## Project Summary

An **independent, open-source Unreal Engine plugin and tool app** (delivered as an **Astro-based Progressive Web App** on Cloudflare) built on a maintained fork of [`insthync/awesome-unreal`](https://github.com/insthync/awesome-unreal) (`Unlicense`).

The system splits cleanly into **two repositories**:
1. **The Data Fork:** Stays synced with `insthync/awesome-unreal` while acting as a curated superset that retains entries upstream hasn't merged or doesn't accept. New additions arrive via an in-app Cloudflare submission flow, pass through fork CI (lint, link/anti-spam checks, and AI code review) plus human review, and are pushed upstream when they meet the lightweight upstream bar (working link + non-spam).
2. **The PWA & Ecosystem:** Ingests and enriches the catalog with GitHub health metrics, Unreal-specific metadata (`.uplugin`/`Build.cs` inspection, UE4/UE5 version bounds), sanitized `README.md` previews, and AI code-review summaries—modeled after `community.obsidian.md` and starting with the ~35 existing categories.

Browsing and discovery remain **100% login-free**, while optional **AT Protocol (`atproto`)** accounts unlock user-owned community reviews, star ratings, structured UE compatibility matrices, shareable **Project Stacks**, saved engine profiles, watchlists, and submission tracking. Beyond the browser, a machine-readable catalog (`/catalog.json`, `llms.txt`, MCP) powers a **UE 5.9 + MCP Companion Unreal Editor Plugin** (and optional CLI) for 1-click project integration and agent-assisted development—with future room for auto-generated Python/Blueprint API docs, active UE5 fork discovery, and expanded categories like Verse and editor scripts.

### What Success Looks Like
- **For Unreal Developers (Discovery & Trust):** Finding a maintained, license-compatible, UE5-ready open-source plugin takes seconds. Developers can immediately see Runtime vs. Editor-only scope, required engine plugins, AI/community code-review context, and real-world UE version compatibility.
- **For In-Editor & AI Workflows (UE 5.9 + MCP):** Developers (and their AI coding agents via MCP) can search the app, pull an entire **Project Stack**, and wire vetted plugins into `Plugins/` and `.uproject` without leaving Unreal Editor.
- **For the Open-Source Ecosystem:** Submitting a resource is frictionless, fork CI + AI review catches bad links/spam/red flags automatically, and valid submissions flow cleanly back upstream to `insthync/awesome-unreal` while valuable tools rejected upstream still have a home.
- **For the Community (`atproto` & Ownership):** Reviews, compatibility reports, and Project Stacks live as portable, user-owned `atproto` records rather than locked in a proprietary silo.

---

## Tech Stack (Proposed / Discussed)

- **Frontend / PWA:** [Astro](https://astro.build/) ([Docs](https://docs.astro.build/)) + `@vite-pwa/astro` + interactive UI islands (e.g., Vue / React / TS)
- **Hosting & Edge Backend:** Cloudflare (Pages / Workers, D1, KV / R2 — *exact primitives TBD*)
- **Identity & Community Data:** AT Protocol (`atproto` OAuth / DIDs / Lexicon records + Cloudflare AppView indexer)
- **Source & CI/CD:** GitHub (Two-repo split: Data Fork + PWA Repo) + GitHub Actions (upstream sync, lint, link/anti-spam checks, AI code review)
- **In-Editor Ecosystem:** Unreal Engine 5.9 Companion Plugin (C++ / Slate / MCP) + `/catalog.json`, `llms.txt`, MCP endpoints

---

## 1. Established Context & Positioning

- **Product Positioning:** An **independent open-source Unreal plugin/tool app** that syncs with `insthync/awesome-unreal` (rather than just a thin frontend for the README).
- **Source Repository:** `insthync/awesome-unreal` is an actively maintained Markdown list (`README.md` + `LICENSE`) with ~35 flat `## Category` sections covering UE4 and UE5 repos, tools, and docs.
- **Licensing:** `Unlicense` (public-domain equivalent), allowing free parsing, caching, transformation, and redistribution.
- **Existing Landscape:**
  - Generic awesome-list indexers (e.g., `awesome.ecosyste.ms`) mirror lists with basic GitHub stats but no Unreal-specific refinement.
  - Community hubs (e.g., `unreal.org`) curate a small set of top-level links and reference `awesome-unreal` as a single entry.
  - Stores (e.g., `Fab`) focus on store packages rather than open-source GitHub repos.
  - **Gap:** No dedicated web app currently wraps and refines `insthync/awesome-unreal` for Unreal developers.

---

## 2. Decided Architecture & Workflow

### Repository Topology & Fork Relationship
- **Two-Repo Split (Public Data / Private App):**
  1. **Data Fork (`<you>/awesome-unreal`) — Public:** Pure data/list repo (`README.md`, `LICENSE`, fork CI checks, upstream sync). Stays public (`Unlicense`) for unlimited GitHub Actions minutes and clean PRs to `insthync/awesome-unreal`.
  2. **PWA Repo (`ScottKirvan/AwesomeUnreal`) — Private:** Independent private repo containing the Astro PWA frontend, Cloudflare Workers/Pages config, sync/enrichment pipeline, community/review backend, and any optional monetization (e.g., dev-friendly sponsorships/ads).
     - **Public for now, for convenience; it will go private.** Before it does:
       - **Actions minutes:** private repos have a monthly minutes allowance (2,000 on GitHub Free), while public repos are unlimited. The enrichment pipeline runs four times a day. Moving the enriched data and its pipeline into a separate **public** data repo may be needed, which would also give it its own GitHub API rate-limit budget. That data is already public (`catalog.json`, `llms.txt`).
       - **Old-address redirects:** the redirect pages at `scottkirvan.github.io/AwesomeUnreal/` and `/AwesomeUnreal/app/` are served by GitHub Pages from this repo. Pages stops for private repos on GitHub Free, so those redirects must move to a public repo (or the account must have a paid plan) first. Otherwise installed PWAs and bookmarks lose their way to the new address.
  3. **Companion Unreal Editor Plugin *(when built)* — Public (Open Source):** Kept open-source (e.g., MIT) so developers can inspect and trust the C++ code running inside Unreal Editor.
- **Fork as Superset:** The data fork will be kept in sync with `insthync/awesome-unreal`, but is expected to get ahead of upstream and **retain items that upstream does not accept** (or hasn't merged yet).
- **Branch Workflow:** Submissions target feature branches on the data fork rather than committing directly to the main branch.

### Submission, Vetting & Code Review Pipeline
1. **Submission (Cloudflare App):** Users submit additions/changes via an automated Cloudflare app (accessible directly from the app header/nav), which opens a PR on the fork.
2. **Automated Vetting (Fork CI):** CI on the fork runs **automated lint, CI checks** (e.g., working link, non-spam, formatting), and **AI code reviews** on the PR / linked repo.
3. **Human Review & Upstream PR Bar:**
   - **Upstream PRs (`insthync/awesome-unreal`):** Lightweight bar—human review only needs to confirm **the link works and the submission isn't spam** before pushing upstream.
   - **Fork / App:** Retains full enrichment and AI code-review context on the listing.

### User-Facing Experience (PWA & Ecosystem)
- **Form Factor:** **Progressive Web App (PWA)** modeled after `community.obsidian.md` (Obsidian's community plugins & themes browser).
- **Proposed Frontend / SSG:** [Astro](https://astro.build/) ([Docs](https://docs.astro.build/)) — static-first site generator built via GitHub Actions / Cloudflare Pages, using interactive islands for the filterable card grid, submission flow, and `atproto` reviews.
- **Taxonomy:** Start with the ~35 existing categories from `insthync/awesome-unreal`.
- **URL-Driven Search & Custom RSS Feeds:** Rich search and filtering lives in URL query parameters, allowing any user to turn their exact filter combination into a **custom, shareable RSS feed** (usable in feed readers or Discord RSS bots).
- **Navigation Entry Point:** "Submit a Resource" lives directly in the app header/nav.
- **Card & Detail View Features:**
  - **GitHub Metadata:** GitHub stars, repository activity (e.g., last updated / maintenance status), and links to GitHub / docs.
  - **Unreal Metadata & `.uplugin` / `Build.cs` Inspector:** UE version compatibility (e.g., UE4 / UE5), Runtime vs. Editor-only (`Modules[].Type`), required engine plugins (`Plugins[]`), `SupportedTargetPlatforms`, and C++ vs. Blueprint-only / prebuilt binary detection.
  - **App-Native Community Signals (Leaning `atproto`):** Our own stars/ratings, **community reviews** (including community code reviews), and a structured **UE Compatibility Matrix** (`{ ueVersion, status: "works" | "needs-patch" | "broken" }`) inside the review Lexicon.
  - **AI Code Review Summary:** Visibility into automated/AI code review findings so developers have a clearer picture of what they're downloading.
  - **README Preview:** Rendered preview of the repository's `README.md` inside the detail view.
  - **One-Click Project Integration Snippets (and Optional CLI):** Copyable `git submodule add` commands and auto-generated `.uproject` plugin JSON snippets (with optional CLI helper to automate adding/enabling plugins).
- **Machine-Readable Catalog (`/catalog.json` / `llms.txt` / MCP):** Expose the enriched, AI-reviewed catalog via a structured API/endpoint so developers and AI coding agents can query it directly.
- **Companion Unreal Editor Plugin (UE 5.9 + MCP):** An in-editor plugin (powered by the catalog API and **MCP**) that brings the app directly inside Unreal Editor—enabling both human browsing and **MCP-driven AI agent workflows in UE 5.9** to search vetted plugins, inspect compatibility/reviews, 1-click install into `Plugins/` + `.uproject`, and report engine-version compatibility.
- **Authenticated User Features (Browsing Stays 100% Login-Free):** Logging in (e.g., via `atproto` OAuth/DID) unlocks a **User Dashboard** with:
  - **Saved & Shareable Custom Feeds:** Save search-filter queries as named feeds (stored in `atproto`), display them on the dashboard, share them, or pipe them to RSS / Discord Webhooks.
  - **Reviews, Stars & UE Compatibility Reports:** Leave ratings, code-review notes, and engine-version test results.
  - **Shareable "Project Stacks":** Assemble and share curated plugin bundles (e.g., *"UE 5.8 Multiplayer FPS Stack"*) as `atproto` Lexicon records—and 1-click install an entire Stack into a `.uproject` via the Companion Plugin or CLI.
  - **Saved "My Engine Profile":** Persist default filters (target UE version, platforms, acceptable licenses) across web and MCP queries.
  - **Watchlist / Change Alerts:** Follow production plugins for alerts on newly discovered active UE5 forks, compatibility updates, or AI/community code-review flags.
  - **Submission Status Tracking:** Track submitted resources through the fork PR → CI/AI review → merge → upstream PR pipeline.
  - **GitHub Account Linking & Verified Author Controls:** Link a GitHub account (via `read:user read:org` OAuth) to verify personal repo and GitHub Org ownership and unlock a **Verified Author** badge plus card customization—pinning existing repo/README images (or optional compressed WebP uploads), adding demo links, and correcting/enriching card metadata.

### Discussed Technical Constraints
- **Avoid direct client-side GitHub fetching:** Unauthenticated GitHub API rate limits (60 req/hr), token exposure risks, and raw Markdown parsing on every page load make direct browser-to-GitHub fetching unsuitable.
- **Sync / ETL layer needed:** `README.md` (plus target repo READMEs/metadata) should be ingested and parsed on a schedule (or ETag check) into structured data rather than parsed live on every request.
- **Parser edge cases in `README.md`:** Hand-edited entries include varying separators (`-` vs `--`), entries without descriptions, and non-GitHub URLs.
- **Dynamic Backend / Indexer Needed:** Because the app includes its own stars, reviews, and `atproto` indexing, it needs persistent storage (e.g., Cloudflare D1) rather than a purely static site.
- **Untrusted README Sanitization & Image Rewriting:** Pre-fetched third-party `README.md` files rendered on detail pages must be sanitized (e.g., stripping `<script>` / unsafe HTML) to prevent XSS—especially important with `atproto` OAuth sessions—and relative image paths should be rewritten to `raw.githubusercontent.com` URLs so GitHub serves existing README images directly.

---

## 3. Open Questions & Decisions (To Be Discussed)

### Frontend & Astro Validation
1. **Astro + PWA + Cloudflare Fit:** Confirm `@vite-pwa/astro` service-worker caching plays nicely with dynamic `/api/*` calls (`atproto` reviews/ratings) so offline/cached PWA views don't serve stale auth or review state.
2. **Client-Side Hydration for Live Ratings:** Confirm how the static Astro card grid merges live `atproto` rating summaries from Cloudflare D1 on load.

### AT Protocol (`atproto`) & Review Model
3. **Confirm `atproto` Lexicons & Indexing:**
   - Custom Lexicon records in each user's PDS (e.g., review/star rating, tested UE version, and/or code-review attestation), indexed into Cloudflare D1 for fast app queries.
   - *(Fallback alternatives if needed later: GitHub Discussions or native D1 + GitHub OAuth.)*
4. **AI Code Review Output & Surface:** What should the AI review summarize for listings/PRs *(e.g., what the code actually does, external network/binary red flags, UE architecture notes)*, and how should it be stored/displayed alongside community reviews?
5. **Fork Lint & CI Scope:** Define the exact lint/CI rules for fork PRs *(working link, anti-spam, Markdown formatting, duplicate check)*.

### Data & Enrichment
6. **UE Version Detection:** How should UE4/UE5 versions be determined during sync? *(e.g., `.uplugin` `EngineVersion`, descriptions/topics, **and last-updated date as an upper-bound clue** for older/neglected plugins—e.g., untouched for 3+ years means at best ~UE 5.3)*

### Git & Sync Mechanics
7. **Handling Fork Divergence:** How should we avoid `README.md` merge conflicts when syncing from upstream while keeping fork-only items? *(e.g., standard git merge on a `fork` branch vs. a separate overlay file)*
8. **Upstream-Missing Resilience:** Ensure the sync workflow fails gracefully without breaking builds if `insthync/awesome-unreal` ever becomes unavailable.

### Cloudflare Stack
9. **Cloudflare Architecture:** Which Cloudflare primitives fit best for the PWA, catalog cache, README previews, and `atproto` AppView/D1 index? *(e.g., Cloudflare Pages/Workers + D1 + R2/KV + Durable Objects if running a Jetstream consumer)*

---

## 4. Future Expansion (Brainstorm)

- **High-Level Category Grouping:** Evolve beyond the initial 35 flat categories into top-level tabs/buckets such as **Plugins**, **Sample Projects & Templates**, **Scripts & Editor Automation** (Python / EUW / CI), **Verse** (UEFN / UE6), **AI & MCP Tools**, and **Resources / Docs**.
- **Auto-Generated Python (and Blueprint) API Docs for Plugins:** Parse `UCLASS` / `UFUNCTION` / `UPROPERTY` macros and doc comments from plugin C++ headers during sync to auto-generate Python `unreal.*` API reference pages—critical not only for human developers, but also for **MCP / AI agents** (e.g., via UE 5.9 MCP / Python Remote Execution) that need accurate plugin APIs instead of guessing.
- **Uncovered / Fragmented Ecosystem Gaps to Explore:**
  - **Active Community Fork Finder & Successor Adoption:** Surface active UE5 forks of abandoned UE4 plugins (one of the biggest pain points on GitHub). Follow an Obsidian-style adoption model: no hostile takeovers—forks can be submitted as separate listings or linked as an official **Successor** (`successorUrl` / `forkOf`) when the original is archived/abandoned (with author consent or maintainer verification), displaying a *"Maintained Successor →"* banner on the archived listing and alerting `atproto` watchers.
  - **Cross-linking Fab & Open-Source Mirrors:** Link free Fab listings to their GitHub source/reviews.
  - **Prebuilt GitHub Release Asset Parsing:** Inspect `/releases/latest` asset filenames (e.g., `Plugin-UE5.6-Win64.zip`) during enrichment to infer exact built UE versions, target platforms, and direct prebuilt download links.
  - **Core Engine Plugins & Modified Engine Forks (UE 5.9+ EULA):** Under the UE 5.9 EULA (allowing public sharing of Engine source with EULA notice and fork labeling), index built-in `Engine/Plugins/**/*.uplugin` manifests (making `Required Plugins` clickable, surfacing community gotchas/alternatives/Project Stacks, and generating Python/Blueprint API docs) as well as modified Engine forks.
  - **Standalone Snippets:** HLSL shaders (`.usf`/`.ush`), PCG graphs, Material functions, and Verse snippets that aren't full plugins.
- **Community & Permissions Model (Brainstorm):**
  - **Discord-Style Roles & Scoped Overrides (D1):** Named roles (`Logged-in`, `Trusted Reviewer`, `Moderator / Admin`) plus per-repo overrides for `Verified Authors` (`github_links`) scoped to `authorMeta` edits, single-item refreshes, and catalog-fix PRs on repos they own.
  - **Letterboxd-Style UI & Actions:** Per-item quick action bar (*Using / Used*, *Watchlist*, *Star Rating*, *Review + UE Compatibility*), annotated **Project Stacks** (like Letterboxd Lists), and social/activity feeds.
  - **Community Newsfeed:** Ingest public/approved Unreal news sources (e.g., Unreal blog RSS, Unreal Source, approved Discord announcement channels) into `news.json` (Stage 1) / Cloudflare D1 (Stage 2) as the primary store—never `localStorage`—with optional syndication to an official `atproto` account for native Bluesky/`atproto` followers and replies.
- **Scope, Policy & Ecosystem Utilities:**
  - **Unreal-Only & Commercial Products Policy:** Keep the platform strictly focused on Unreal Engine. Free/open-source listings remain the core catalog, while legitimate paid resources (**Commercial Products / Paid Services**—such as paid Fab plugins, commercial tools, or paid courses) may be submitted by `tier_1+` users into a clearly separated commercial section (with ownership claims for non-GitHub/Fab listings handled via manual `external_claim` petitions). Paid promotional placements stay clearly labeled as ads / sponsored placements (and ad-free browsing can be a `tier_1+` perk, similar to Letterboxd).
  - **Chat Offload (No Forum):** Keep the site focused on catalog + chronological news/rumors + structured reviews/stacks; offload real-time discussion to a Discord channel (e.g., Unreal Source).
  - **Client-Side `.uproject` Checker & Migration Notes:** Drop a `.uproject` locally in the browser (zero upload) to check enabled plugins against our compatibility matrix, licenses, and active UE5 forks, alongside lightweight *"5.x → 5.y"* migration notes.

---

## 5. Next / Spec Work (TBD)

- **AT Protocol (`atproto`) Lexicon Spec (TBD):** Define custom Lexicon schemas for reviews/star ratings, UE compatibility reports, code-review attestations, Project Stacks, and engine profiles, plus AppView/Jetstream indexing rules.
- **Cloudflare Spec (TBD):** Define exact Cloudflare architecture and bindings (Pages vs. Workers, D1 schema, R2/KV caching for READMEs & `/catalog.json`, submission PR worker, and cron/webhook sync triggers).

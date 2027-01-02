# Cloudflare Integration Worklist

> **Purpose:** Running checklist of every volatile / mock / static hook across AwesomeUnreal that needs to be wired to Cloudflare (D1, Worker, R2, Access, Web Analytics) once the CF backend is online.  
> **Companion Spec:** [`cloudflare.md`](cloudflare.md)

---

## 1. Enrich Review & Curation Queue (`/review/`)

- **Current state:** Volatile browser-only session state in `localStorage` (`awesomeue_curation_drafts_v2`) + static JSON seed in `app/src/data/curation.json` (`app/src/pages/review.astro`, `app/src/lib/curation.ts`).
- **CF hooks needed:**
  - [ ] Persist `status` (`approved` | `flagged` | `rejected`), multi-select `flags[]` (`external-service`, `commercial-plugin`, `proprietary-backend`, `royalty-eula`, `standalone`), `dependencyName`, `note`, and `fields` metadata overrides to D1 (`curation_overrides`).
  - [ ] Persist PR-style `timeline` events and reviewer comments to D1 (`curation_events`).
  - [ ] Protect review/curation write endpoints (`/api/admin/curation/*`) with the site's permissions (`editor:curate`).
  - [ ] Replace `Clear Session` / `Copy All Drafts` / `Testing Data Only` banner in `app/src/pages/review.astro` with live D1 save status (and optional Data Fork PR sync).
  - [ ] Apply D1 `curation_overrides` in catalog queries (`app/src/lib/catalog.ts` equivalent in Worker) so `rejected` entries hide immediately and `fields` edits/warning banners go live without a full rebuild.

---

## 2. Analytics & Popularity Signals

- **Current state:** No live site pageview analytics (GitHub Pages does not expose visitor logs; only repo-level GitHub traffic is visible via API).
- **CF hooks needed:**
  - [ ] Enable Cloudflare Web Analytics on the custom domain.
  - [ ] Feed real pageview / outbound-click counts into popularity/ranking (`app/src/lib/sort.ts`, `DEVmeter` on `/members/` and `/members/[login]/`, and `/news/` ranking).

---

## 3. Stage 3 Community & Profile Prototypes

- **Current state:** The client-side mock prototypes (`/preview/`, `/preview/dashboard/`, `/preview/profile/`, `/preview/review/`) have been removed; the hooks below are still needed.
- **CF hooks needed:**
  - [ ] Dashboard: Wire Saved Feeds (`org.awesomeunreal.feed`) + Discord webhook delivery, Project Stacks (`org.awesomeunreal.stack`), Watchlist alerts (`org.awesomeunreal.watch`), and Submissions (`POST /api/submissions` with Turnstile + Rate Limiting).
  - [ ] Profile: Wire `org.awesomeunreal.profile`, ATProto OAuth sessions (`KV`), and GitHub account linking.
  - [ ] Review: Wire community ratings, UE Compatibility Matrix (`org.awesomeunreal.review`), Code Review commit-drift attestation (`org.awesomeunreal.codeReview`), and Verified Author customization (`org.awesomeunreal.authorMeta`) to AppView D1 + Jetstream consumer.

---

## 4. Resource Pages, Enrichment & Media

- **Current state:** Static GitHub Actions enrichment (`app/scripts/enrich.ts`, `app/src/lib/githubEnricher.ts`). The plugin page (`app/src/pages/resources/[id].astro`) has no admin controls: its PAT-driven Refresh Now and Run Code Review buttons were removed. A single plugin's refresh runs from GitHub Actions with `.github/workflows/deploy.yml` (`enrich_mode: single`, `target`), and its code review with `.github/workflows/code-review.yml` (`target`).
- **CF hooks needed:**
  - [ ] Single-plugin refresh and code review started by the Worker, controlled by the site's permissions, with Refresh Now and Run Code Review buttons back on the plugin page.
  - [ ] Store uploaded/cached resource & news thumbnails in R2 (`BUCKET`) instead of hotlinking external URLs.
  - [ ] Expose live `reviewSignals` directly from D1 so `/review/` reflects new data immediately (new submissions already appear at once in the editor queue, `/admin/`).

---

## 5. Community Reviews & Member Badges

- **Current state:**
  - **Reviews:** Deterministic 1–3 stub/example reviews (`app/src/lib/reviews.ts`) rendered on `/resources/[id]/` with a `GET /api/resources/:id` client-side hydration hook (`app/src/pages/resources/[id].astro`).
  - **Badges:** hidden: `BADGES_ENABLED` in `app/src/lib/badgeFeature.ts` is `false`, so the build has no Badge Manager (`/admin/badges/`, source kept in `app/src/pages/admin/_badges.astro`), no badge links, no `badges/` assets and no earned badges on the Members page. Setting it to `true` brings back the Stage 1 static evaluation (`maintainer`, `contributor`, `experimentalist`, `maven`) from `app/src/lib/badges.ts` and `app/public/badges/manifest.json`, and the Badge Manager, whose Save to Repo has had no handler since the PAT removal.
- **CF hooks needed:**
  - [ ] Implement `GET /api/resources/:id` and `POST /api/reviews` in `worker/` backed by D1 `reviews` (`org.awesomeunreal.review`) so real user reviews replace the stub example reviews on `/resources/[id]/`.
  - [ ] Store uploaded badge patch icons in R2 (`BUCKET`) and manifest overrides in D1/KV; protect `/admin/badges/` writes with the site's permissions instead of a browser-stored GitHub PAT.
  - [ ] Persist and award Stage 2 badges in D1 (`og`, `supporter`, `hunter-seeker`, `night-owl`, `early-bird`, `stalker`, `frequent-visitor`, and beta-review `experimentalist` triggers; see [`gamification.md`](gamification.md)).
  - [ ] Wire the 3-tier **Au Vetting** pipeline (`submitter → autoQA pass 1 → submitter diff → autoQA pass 2 code review → editor queue + blacklist + fork replacement rules`) and manual admin code-review triggers in `worker/` (see [`au_vetting.md`](au_vetting.md)).

---

## 6. Cutover Cleanup Checklist

- [ ] Remove `"Testing Data Only"` volatile banner from `app/src/pages/review.astro`.
- [ ] Migrate any confirmed overrides from `app/src/data/curation.json` into D1 `curation_overrides` (keep `curation.json` as export/backup if desired).
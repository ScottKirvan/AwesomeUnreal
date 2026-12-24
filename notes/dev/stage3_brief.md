# Stage 3 Brief: AT Protocol, User Profiles & Permissions

> **For:** the agent starting Stage 3 (phase 3) of the Awesome Unreal app.  
> **Read first:** [`CLAUDE.md`](../../CLAUDE.md) (conventions; they apply in full), [`rollout.md`](rollout.md) (Stage 3), [`atproto.md`](atproto.md), [`permissions.md`](permissions.md), [`cloudflare.md`](cloudflare.md) (§2–§6), and [`design.md`](design.md).

## Precondition

Stage 3 builds on **Stage 2's Cloudflare Worker, D1 database, and custom domain** (`stage2_brief.md`). Do not start implementing live OAuth or D1 AppView endpoints until Stage 2 is deployed and verified (unless explicitly asked to prototype static Astro UI layouts or Lexicon JSON first).

## Goal

Layer decentralized, user-owned accounts (`atproto` OAuth + PDS write-through + Jetstream sync), user profiles, Letterboxd-style community actions (ratings, reviews, UE compatibility reports, Project Stacks, watchlists, saved feeds), and the Discord-style RBAC permissions model onto the Stage 2 Worker and Astro PWA—while keeping browsing **100% login-free**.

## What to build (in small, PR-sized increments)

1. **ATProto OAuth & Session Plumbing:**
   - Serve `client-metadata.json` from the Worker (`guardrails.md` §4).
   - Implement `GET /oauth/login` and `GET /oauth/callback` using `ATPROTO_OAUTH_JWK` and HTTP-only session cookies (adding the `KV` binding in `wrangler.jsonc` or D1-backed sessions—coordinate with whatever Stage 2 established).
   - Resolve user DIDs (`did:plc:...` / `did:web:...`) and `@handle`s cleanly without requiring a Bluesky (`app.bsky.*`) account.

2. **D1 Stage 3 Migration (`0002_stage3.sql`) & Permissions Engine:**
   - Add the Stage 3 AppView and auth tables from `cloudflare.md` §4 (`reviews`, `code_reviews`, `stacks`, `profiles`, `watches`, `feeds`, `discord_webhooks`, `github_links`, `author_meta`, `accounts`, `role_grants`, `ops_scopes`, `entitlements`, `cohorts`, `item_maintainers`, `petitions`, `did_moderation`).
   - Implement `can(subject, action, resource)` following the exact 6-step evaluation order in `permissions.md` §7.

3. **User Profiles (`org.awesomeunreal.profile`) & GitHub Linking (`read:user read:org`):**
   - Implement `PUT /api/profile` (PDS write-through + D1 upsert) with `profileSource` (`custom` | `bsky` | `github`), local field overrides, `@handle` fallback, automatic **re-sync on login**, and a **manual "Re-sync Profile" button**.
   - Support up to 8 `links[]` (`mobygames`, `imdb`, `igdb`, `artstation`, `epic`, `fab`, `github`, `youtube`, `itch`, `discord`, etc.).
   - Implement `GET /oauth/github/login` & `callback` with **`read:user read:org`** scope (never `repo`) for personal repo ownership and automated GitHub Org admin verification; automatically transfer `item_maintainers` when the same `github_user_id` is re-verified on a new DID (`permissions.md` §3).

4. **Letterboxd-Style Community Actions & AppView:**
   - Implement `POST /api/reviews` (`org.awesomeunreal.review`, 1–5 stars, text review, and structured `{ ueVersion, status: "works" | "needs-patch" | "broken", platform }`) and `GET /api/ratings-summary` merged client-side onto static Astro cards (counting only each DID's most recent rating per `subjectUrl`).
   - Implement `POST /api/code-reviews` (`org.awesomeunreal.codeReview` with commit-drift detection against the resource's `headSha` in `resources.record_json`), `POST/GET /api/stacks` (`org.awesomeunreal.stack`), `POST/DELETE /api/watch` (`org.awesomeunreal.watch`), `POST/GET /api/feeds` (`org.awesomeunreal.feed`), and D1-only `POST/DELETE /api/webhooks/discord`.

5. **Producer Controls, Petitions & Stage 1 Cleanup:**
   - Implement `POST /api/author/listings/:id` (`org.awesomeunreal.authorMeta` for verified owners/co-maintainers; note `tier_1` repo manifest overrides free `authorMeta` fields when both exist).
   - Implement the `petitions` workflow (`org_claim`, `replacement_repo`, `external_claim`) for `ops` (`petitions` scope).
   - **Remove temporary Stage 1 admin PAT workaround:** Delete `app/src/pages/settings.astro` (`awesomeue_gh_pat` in `localStorage`) and replace the temporary client-side PAT dispatch in `app/src/pages/resources/[id].astro` with server-side `POST /api/admin/refresh` gated by `admin`/`owner` role or `producer` repo ownership.

6. **Jetstream Durable Object (`JETSTREAM_DO`):**
   - Connect to `atproto` Jetstream filtered to our Lexicon NSIDs (plus Cron keepalive) so off-app PDS edits/deletes immediately update/delete D1 rows (`atproto.md` §5).

## Constraints & Open Decisions (don't lock without asking Scott)

- **Placeholder NSID (`guardrails.md` §4):** `org.awesomeunreal.*` is a **placeholder** because the current domain (`awesomeunreal.scottkirvan.com`) is temporary. Do **not** publish `_lexicon` DNS TXT records or open `atproto` writes to real public users until Scott locks the final domain and NSID.
- **Data vs. Auth Split (`permissions.md` §1):** User content lives in their `atproto` PDS (never deleted by staff); roles, `ops_scopes`, `entitlements`, `cohorts`, `item_maintainers`, `petitions`, `github_links`, and `discord_webhooks` stay strictly in D1.
- **Paid Tiers (`tier_1` / `tier_2`):** Tier names, pricing, and final perk mappings are TBD (`permissions.md` §8). Keep all `atproto`-owned actions in `free`.
- **Commercial Products & Ads (`design.md` §4):** Keep commercial/Fab-only submissions (`tier_1+`, `editor`-approved) separated from the core free/open-source catalog, and keep promotional placements clearly labeled `AD` (ad-free for `tier_1+`).

## Done means

- Unit tests and given/when/then acceptance tests cover OAuth session handling, `can()` permissions across all roles/scopes/cohorts/tiers, Lexicon write-through & D1 indexing, GitHub `read:user read:org` linking + `item_maintainers` transfer, and Jetstream delete sync.
- `app/` and `worker/` `typecheck`, `test`, and `build` all pass in CI.
- Temporary Stage 1 `localStorage` PAT (`app/src/pages/settings.astro`) is removed.
- Browsing remains 100% login-free, and the deployed app shows zero Stage 1/2 regressions.

Work in small steps, one concern per branch and PR, and report what's verified and what isn't.

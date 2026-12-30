# Stage 2 Brief: Cloudflare Backend

> **For:** the agent starting Stage 2 (phase 2) of the Awesome Unreal app.  
> **Read first:** [`CLAUDE.md`](../../CLAUDE.md) (conventions; they apply in full), [`rollout.md`](rollout.md) (Stage 2), [`cloudflare.md`](cloudflare.md) (§2–§8 are the spec), and [`design.md`](design.md) (the product).

## Goal

Move the existing Stage 1 app and docs off GitHub Pages onto **Cloudflare Workers with Static Assets** at `https://awesomeunreal.scottkirvan.com` (app at `/`, docs at `/docs/`), with no regressions. Then add the Stage 2 dynamic features:
- live search and filter API;
- custom-query RSS feeds;
- a read-only MCP endpoint for coding agents;
- in-app resource submissions, open to anyone: autoQA vets and publishes them in D1, then hands them to the Data Fork, which opens its own PR (`au_vetting.md`);
- an admin dashboard for accounts the site's permissions allow (`editor:curate`), showing enrichment failures and submissions, where admins and editors can add images to listings.

No user accounts yet. `atproto` is Stage 3.

## What to build

The full list is `cloudflare.md` §6. In short:

1. **Worker + `wrangler.jsonc`:**
   - It serves the combined app and docs build as static assets, including `catalog.json`, `llms.txt` and README previews.
   - It binds `DB` (D1), `BUCKET` (R2, images) and a rate-limit binding, on the custom domain.
   - It implements the Stage 2 routes in `cloudflare.md` §3:
     - the public read routes, including `/mcp`;
     - `POST /api/submissions` (with Turnstile and rate limiting);
     - `POST /api/webhooks/github`;
     - the admin routes, controlled by the site's permissions (`editor:curate`).
2. **D1 migration `0001_stage2.sql`:** `resources` (with `resources_fts`), `submissions`, `resource_images`, `r2_pending_deletes`, `admin_actions` and `cache_generation`, exactly as specified in `cloudflare.md` §4.
3. **Data publishing:** extend the GitHub Actions enrichment pipeline to load catalog rows into D1 (batched upserts; never delete and re-insert every row).
4. **In-app submission form**, replacing the link to the GitHub Issue Form.
5. **Admin dashboard** at `/admin/`: enrichment failures, submissions and listing images. Image add and remove take effect immediately, and every change is logged.
6. **Deploy workflow** `deploy.yml`, replacing `deploy-pages.yml`:
   - enrich;
   - build the app and docs;
   - apply D1 migrations;
   - load D1;
   - `wrangler deploy`.

   It runs on the triggers `deploy-pages.yml` used, including the sliced schedule (`enrichment.md`).
7. **Cutover** from `www.scottkirvan.com/AwesomeUnreal/` (app and docs): a clean break with no redirects (`cloudflare.md` §6 item 3).

## Constraints (load-bearing; don't change without asking Scott)

- **Same Astro static build.** Stage 2 hosts the Stage 1 output; it doesn't rewrite the frontend.
- **Enrichment stays in GitHub Actions.** A Free-plan Worker can't do it within 10 ms CPU and 50 subrequests per request (`cloudflare.md` §7).
- **The D1 schema in `cloudflare.md` §4 is the contract** that Stage 3 builds on. Don't rename columns or tables; propose changes instead.
- **Au doesn't edit the Data Fork or follow its README schema.** Vetted submissions reach `ScottKirvan/awesome-unreal` only as the versioned `submission v1` payload (`cloudflare.md` §3). The Data Fork's own workflow validates and formats the entry and opens the PR, and its existing workflows (`vet-submission.yml` and the rest) must keep working on those PRs. Read those workflows on the fork itself; this repo keeps no copy.
- **No KV in Stage 2.** Admin routes are controlled by the site's own permissions: the `atproto` sign-in session and `can(subject, 'editor:curate')` (`worker/src/permissions.ts`), which replaced the planned Cloudflare Access gate. Jetstream waits for Stage 3.
- **Secrets only via `wrangler secret` and GitHub Actions secrets,** never committed. Local values go in `.dev.vars`, which is git-ignored.

## Open questions

`cloudflare.md` §8 lists the questions that are Scott's to answer; ask, don't pick. Everything else in the spec is settled: build to it. Keep the base URL a single config value, since the address may change again before v1. Mark anything you choose as `[Proposed — unconfirmed]`, as `CLAUDE.md` requires.

## Cloudflare gotchas already found

These are in `cloudflare.md` §7; read it before writing the Worker. The ones most likely to cost a day:
- **Worker responses aren't edge-cached by default.** Cache RSS and catalog queries with the Cache API.
- **Static assets win over the Worker** for matching paths. Make sure nothing in the build shadows a Worker route, or use `run_worker_first` for those paths.
- **Don't rate-limit with KV counters.** Use the `ratelimits` binding, as `report-relay` does.
- **GitHub App keys come as PKCS#1,** and WebCrypto needs PKCS#8. Reuse `report-relay`'s `pemToPkcs8`.
- **Verify the Access JWT in the Worker;** don't trust Access alone, or a plain email header.
- **Verify webhook HMACs against the raw body,** with a constant-time comparison.

## Done means

Every item in `cloudflare.md` §6 "Verification Criteria" is checked with fresh command output, per `CLAUDE.md` "Verification Discipline":
- Unit tests come with all new Worker code. Acceptance tests are written in given/when/then terms for submissions, RSS, MCP, the webhook, admin access and image uploads.
- `cd app && npm run typecheck && npm test && npm run build` passes, and the Worker's tests pass in CI.
- `wrangler dev` serves the app and every Stage 2 endpoint locally.
- The local D1 migration applies cleanly.
- The deployed app shows no Stage 1 regressions.

Work in small steps, one concern per branch and PR, starting with the Worker skeleton that serves `app/dist/` locally. Report what's verified and what isn't.

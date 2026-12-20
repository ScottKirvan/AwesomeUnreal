# Stage 2 Brief: Cloudflare Backend

> **For:** the agent starting Stage 2 (phase 2) of the Awesome Unreal app.  
> **Read first:** [`CLAUDE.md`](../../CLAUDE.md) (conventions; they apply in full), [`rollout.md`](rollout.md) (Stage 2), [`cloudflare.md`](cloudflare.md) (§2–§8 are the spec), and [`design.md`](design.md) (the product).

## Goal

Move the existing Stage 1 app off GitHub Pages onto **Cloudflare Workers with Static Assets**, with no regressions, and add the Stage 2 dynamic features:
- live search and filter API;
- custom-query RSS feeds;
- a read-only MCP endpoint for coding agents;
- in-app resource submissions that open PRs on the Data Fork.

No user accounts yet. `atproto` is Stage 3.

## What to build

The full list is `cloudflare.md` §6. In short:

1. **Worker + `wrangler.jsonc`:**
   - It serves `app/dist/` as static assets.
   - It binds `DB` (D1), `BUCKET` (R2) and a rate-limit binding.
   - It implements:
     - `GET /api/catalog`;
     - `GET /api/resources/:id`;
     - `GET /feeds/rss.xml`;
     - `GET /catalog.json` and `GET /llms.txt` (from R2);
     - `POST /mcp`;
     - `POST /api/submissions` (with Turnstile and rate limiting);
     - `POST /api/webhooks/github`.
2. **D1 migration `0001_stage2.sql`:** the `resources` and `submissions` tables from `cloudflare.md` §4, exactly as specified there.
3. **Data publishing:** extend the GitHub Actions enrichment pipeline to load catalog rows into D1 and upload `catalog.json`, `llms.txt` and `readmes/<id>.html` to R2.
4. **In-app submission form**, replacing the link to the GitHub Issue Form.
5. **Deploy workflow:**
   - enrich;
   - build;
   - apply D1 migrations;
   - publish data;
   - `wrangler deploy`.
   
   It runs on the triggers `deploy-pages.yml` already uses.
6. **Cutover plan** from `scottkirvan.github.io/AwesomeUnreal/app/`, including installed PWAs (`cloudflare.md` §6 item 3).

## Constraints (load-bearing; don't change without asking Scott)

- **Same Astro static build.** Stage 2 hosts the Stage 1 output; it doesn't rewrite the frontend.
- **Enrichment stays in GitHub Actions.** A Free-plan Worker can't do it within 10 ms CPU and 50 subrequests per request (`cloudflare.md` §7).
- **The D1 schema in `cloudflare.md` §4 is the contract** that Stage 3 builds on. Don't rename columns or tables; propose changes instead.
- **Submissions open PRs on `ScottKirvan/awesome-unreal`** in `submit/<slug>` branches, and the fork's existing workflows (`vet-submission.yml` and the rest) must keep working on them. The live fork has `issue-to-pr.yml`, which the copy in `data-fork/.github/` lacks; resync that first.
- **No login and no KV in Stage 2.** `atproto` OAuth, Jetstream and the Stage 3 tables wait.
- **Secrets only via `wrangler secret` and GitHub Actions secrets,** never committed. Local values go in `.dev.vars`, which is git-ignored.

## Decisions that are Scott's (ask; don't pick)

All of these are listed in `cloudflare.md` §8:
- the domain and path;
- whether the docs stay on GitHub Pages;
- GitHub App or personal token;
- whether `/api/news` is in Stage 2;
- R2 or static assets for the data files;
- ~~the repo visibility mismatch in `design.md`~~ (decided: the repo goes private later; see `design.md` §"Repository Topology" for what has to happen first).

Until he answers, build so the choice is one config value: for example a single base-path setting that feeds Astro's `site` and `base` and the PWA manifest. Mark anything you choose as `[Proposed — unconfirmed]`, as `CLAUDE.md` requires.

## Cloudflare gotchas already found

These are in `cloudflare.md` §7; read it before writing the Worker. The ones most likely to cost a day:
- **Worker responses aren't edge-cached by default.** Cache RSS and catalog queries with the Cache API.
- **Static assets win over the Worker** for matching paths. Keep `catalog.json` and `llms.txt` out of `app/dist/`, or use `run_worker_first`.
- **Don't rate-limit with KV counters.** Use the `ratelimits` binding, as `report-relay` does.
- **GitHub App keys come as PKCS#1,** and WebCrypto needs PKCS#8. Convert the key before storing it.
- **Verify webhook HMACs against the raw body,** with a constant-time comparison.

## Done means

Every item in `cloudflare.md` §6 "Verification Criteria" is checked with fresh command output, per `CLAUDE.md` "Verification Discipline":
- Unit tests come with all new Worker code. Acceptance tests are written in given/when/then terms for submissions, RSS, MCP and the webhook.
- `cd app && npm run typecheck && npm test && npm run build` passes, and the Worker's tests pass in CI.
- `wrangler dev` serves the app and every Stage 2 endpoint locally.
- The local D1 migration applies cleanly.
- The deployed app shows no Stage 1 regressions.

Work in small steps, one concern per branch and PR, starting with the Worker skeleton that serves `app/dist/` locally. Report what's verified and what isn't.

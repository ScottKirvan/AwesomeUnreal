# CLAUDE.md — AwesomeUnreal

AwesomeUnreal is a PWA catalog of open-source Unreal Engine plugins, tools and resources,
enriched from the Data Fork `ScottKirvan/awesome-unreal`. Stage 1 ran on GitHub Pages;
Stage 2 runs on Cloudflare at `https://awesomeunreal.scottkirvan.com`.

## Keeping This File Current

This file is the primary context for every agent here. Record key files, commands and
decisions as they emerge, in the same commit as the work they document.

Session-level collaboration preferences and working habits are recorded in
`notes/dev/habits.md`—keep it updated as new habits emerge.

## Working Conventions

- Never commit or push to `main`: branch, then PR.
- Before building on a previously used branch, run `git fetch --prune` and confirm its
  remote ref still exists; a merged PR's branch may be gone. When resuming a branch, run
  `git fetch origin && git rebase origin/main` before touching files.
- Branch names describe the work (e.g. `fix/login-timeout`), with no random or generated
  suffixes. If a name is taken, pick a more specific one. Names assigned by tooling must
  follow this too: rename with `git branch -m` before the first push.
- One concern per branch and PR.
- Conventional commits: `feat:` / `fix:` / `docs:` / `chore:` / `refactor:` / `test:`;
  breaking changes use `feat!:`. `feat:` is only for new user-facing capabilities.
  Corrections are `fix:`, even when they close an issue.
- CI, lint and formatting pass before committing or opening a PR. Take the commands from
  this project's CI config and `package.json`, not from another project.
- Prefer narrow, localised changes and modularity that contains the blast radius. A
  change that has to touch unrelated code is a design signal worth raising.
- Refactor as you go; don't defer it.
- In unfamiliar domains, use primary sources (official docs, specs, RFCs) and flag
  uncertainty instead of assuming.
- Default to no comments. Comment only a non-obvious *why*: a hidden constraint, a
  subtle invariant or a workaround. Unclear code needs better naming and structure, not
  comments.

## Change as Experiment

Work in small, verifiable steps, not a plan executed end to end. Land a step, check that
it moved things the right way, then choose the next step from what you learned. Don't
run ahead, anticipate the next three steps or fix adjacent problems: staying inside the
current step is deliberate.

## Testing

Tests are load-bearing, not scaffolding.
- Unit tests come with all new code, test-first where practical. Every bug fix gets a
  red/green test: a failing test that reproduces the bug, then the fix.
- Acceptance tests describe behavior from the outside (given/when/then) and are the
  spec. If a change can't be stated that way, the requirement isn't clear enough to build.
- When a mistake is logged in `notes/dev/mistakes.md`, ask whether a regression or
  acceptance test would have caught it.

## No Shortcuts

Nothing is deferred without the user's explicit permission. A known issue is a bug:
never mark it "won't fix", "by design" or "out of scope" on your own. If a library can't
meet the requirements, find an alternative or build it; never bend the requirement to
fit the limitation.

## Verification Discipline

Never claim something works, is fixed or is verified unless a command run at that
moment shows it: not memory, not what the code is supposed to do, not a sub-agent's
report. Your own claims get the same skepticism as a sub-agent's.
- Before running anything, state concrete, checkable success criteria (e.g. "a PR
  against branch X contains files A and B").
- Check each criterion with a fresh command and cite its output.
- Track every required scenario (each code path, the dev setup and the real target). A
  passing sub-step isn't a finished task.
- Report against the criteria: say plainly what is and isn't verified.

## Communication

- Ask questions in plain text, never with a multiple-choice tool such as
  `AskUserQuestion`. Fixed options lose nuance and render poorly in some interfaces.
- Answer exactly what was asked, briefly. If the sources don't say, answer "I don't
  know". NEVER present a guess as fact.

## Autonomy

- Make technical decisions within the requirements yourself. Escalate only when
  something would change scope, defer a requirement or contradict the user's goal.
- Structural choices you make (naming, module boundaries, how pieces relate) are
  proposals. Write them into docs and comments as `[Proposed — unconfirmed]`, never as
  settled. Only the user confirming one settles it; don't unmark your own.
- A description of a change isn't authorization. If the user separates *what* from
  *when*, wait for the go-ahead, even for a small, fully specified change.
- **IF YOU CANNOT DO EXACTLY WHAT WAS ASKED, STATE THE CONSTRAINT AND STOP.** Don't
  substitute an alternative, even an obvious one; the user chooses any workaround.
- **Two-strike auto-comply:** after a second correction on the same point, comply
  immediately, without re-explaining.

## Attribution

No attribution anywhere: commit messages, PR bodies or issue text ("Generated with",
"Co-Authored-By", "Created by Claude", any AI or tool credit). Hosting integrations can
inject footers server-side. After every commit and every PR create or update, read back
what actually landed (`git log`, the re-fetched PR body) and remove any attribution
found. A commit or PR isn't finished until that check has run.

## GitHub Issues and PRs

- Templates come from `ScottKirvan/.github` through GitHub's fallback: `[BUG]` titles use
  `bug_report.md`, `[FEATURE]` uses `feature_request.md`, `[GENERAL]` uses
  `general_report.md`. PRs fill every checklist section.
- Before creating an issue, check for duplicates (`gh issue list --state open --limit
  100`, or the equivalent search tool where `gh` isn't available).
- Create issues only when asked.

## Sub-Agent Workflow

- Brief sub-agents on **what** to build, not **how**. They're an independent second
  opinion on the approach.
- State load-bearing choices as constraints in the brief: any choice that, made wrong,
  would foreclose a decision already made or cascade into other components.
  Architecture (e.g. whether one component delegates to another) is the case most often
  mistaken for "how". Local, reversible choices are theirs.
- Sub-agents follow this file but don't create PRs.
- Review a sub-agent's diff and tests as a real code review (correctness, requirements,
  test quality) before opening the PR. Fix simple issues yourself; send significant
  deviations back to the sub-agent.

## Project Structure & Commands

- **Data Fork:** `ScottKirvan/awesome-unreal` (`main` branch; a fork of
  `insthync/awesome-unreal`). Its workflows and Issue Form live only on the fork; this
  repo keeps no copy.
- **Site address:** `site-address.mjs` (repo root) is the one place for the origin, app
  base (`/`) and docs base (`/docs/`) of each environment (`production`, `staging`);
  every build and the Worker read it. Builds pick one with `SITE_ENV` (unset means
  production) and record it in `site-environment.json` (`build-environment.mjs`);
  `npm run stage` refuses a build made for another environment. It also holds each
  environment's Cloudflare Web Analytics token (production only); `web-analytics.mjs` turns it
  into the loader the app layout and the docs add, which loads the beacon only at that
  environment's own address.
- **Docs (`docs/`):** VitePress site, served at `/docs/`.
- **Catalog Explorer:** `app/src/pages/explore/index.astro`, at `/explore/` [Proposed — unconfirmed].
  Its old address `/preview/home/` answers a 301 to it, keeping the query, from the Worker
  (`worker/src/movedPages.ts`); a moved page's old path must also be in `run_worker_first`, or
  the 404 page answers without running the Worker.
- **App (`app/`):** Astro static PWA. Run from `app/`: `npm run typecheck`, `npm test`,
  `npm run build` (renders `llms.txt` and feeds, then the static output and service worker
  in `app/dist/`), `npm run test:e2e` (Playwright), and `npm run enrich` (the catalog
  pipeline; see `notes/dev/enrichment.md`).
- **Worker (`worker/`):** Cloudflare Worker (Static Assets, D1 `DB`, R2 `BUCKET`), serving
  the app, docs and API. Run from `worker/` after building the app and docs:
  `npm run typecheck`, `npm test`, `npm run stage`, `npm run dev`, `npm run types`
  (regenerate after editing `wrangler.jsonc`), and `npm run load-catalog`. A test file
  starts workerd once and restores the migrated D1 before each test with
  `worker/test/freshState.ts` rather than `server.reset()`; rate-limit counts are kept
  apart with `freshRateLimiter` (`worker/test/rateLimitWindow.ts`) [Proposed — unconfirmed].
  Every route's writes that carry the session cookie must come from the site's own origin and,
  with a body, send JSON (the profile media upload excepted); `handle()` enforces this once with
  `worker/src/auth/crossSiteWrites.ts`, so tests send `origin` on cookie writes as a browser
  would [Proposed — unconfirmed].
- **Profile page:** `app/src/pages/profile.astro` (`/profile/`) keeps its markup, its pre-paint
  `is:inline` script (the account shell from the sign-in hint cookie) and a short bundled script
  that hands its elements to `initProfilePage` in `app/src/lib/profileAccountPage.ts`, which runs
  session, then profile data, then the account views. Each view is its own module, given its
  `[data-account-view]` panel: `accountViews.ts` (menu and `?view=`), `accountStacks.ts` (My
  Stacks), `accountReviews.ts` (My Reviews), `accountWatchlist.ts` (Bookmarks, Watchlist, staff
  feeds and webhooks), `accountActivity.ts` (Activity) and `accountApiKeys.ts` (Settings' API
  keys); `collectionCards.ts` holds the card helpers they share with `memberProfileClient.ts`
  [Proposed — unconfirmed]. Their pure parts are unit-tested in `app/tests/profileAccount.test.ts`;
  the DOM wiring is covered by `app/e2e/profile.e2e.ts`.
- **Homepage engagement:** `app/src/pages/index.astro`'s script hands the feed's cards (`root`),
  `base` and its toast to `initHomeEngagement` in `app/src/lib/homeEngagement.ts`, which fills
  rating summaries, vote counts and impression counts, records impressions of cards in view, and
  casts votes from the page's click handler; it uses `engagementClient.ts` for the vote and
  impression APIs [Proposed — unconfirmed]. Its pure parts are unit-tested in
  `app/tests/homeEngagement.test.ts`; the DOM wiring is covered by `app/e2e/homeEngagement.e2e.ts`.
- **Homepage feed interactions:** the same script makes its toast with `createFeedToast`
  (`app/src/lib/feedToast.ts`) and hands the feed (`root`), its tabs, `base`, the toast and
  `engagement.vote` to `initHomeFeedInteractions` in `app/src/lib/homeFeedInteractions.ts`, which
  owns the feed tabs, card menus, bookmarks, add to stack, hidden cards, the UE Underground pin and
  the one delegated card click listener, and returns the hydration steps (`applyPersistedHidden`,
  `hydrateWatches`, `hydrateStacks`) the page runs in order. `homeStackCards.ts` builds the live
  stack cards, `addRecentReviewCards` in `homeReviews.ts` clones the page's review card
  `<template>` into the mixed feed, and `homeCommunityMembers.ts` merges signed-in members into the
  catalog search's maintainer cards (the page then re-runs its catalog filters) [Proposed —
  unconfirmed]. Their pure parts are unit-tested in `app/tests/homeFeedInteractions.test.ts`; the
  DOM wiring is covered by `app/e2e/homeFeedInteractions.e2e.ts`.
- **Homepage catalog panel:** the same script first hands the panel's elements, the rail and bottom
  bar links and `base` to `initHomeCatalogPanel` in `app/src/lib/homeCatalogPanel.ts`, which owns
  the in-page catalog: the Home, Plugins and Resources rail views, live search, the filter dialog,
  chips, sort, card badge and avatar links, and the address (read on load, rewritten with
  `replaceState` after each change). It returns `maintainerCards` and `catalogCardElements` for
  `loadCommunityMembers` and `applyFilters`, which the page calls with `syncUrl: false` once members
  merge. The pure parts (address parsing and writing, card matching, sorting, counts and chips) are
  `app/src/lib/homeCatalogFilters.ts` [Proposed — unconfirmed], unit-tested in
  `app/tests/homeCatalogFilters.test.ts`; the DOM wiring is covered by
  `app/e2e/homeCatalogPanel.e2e.ts`.
- **Submissions:** the form is `app/src/pages/submit.astro` (`/submit/`); `POST
  /api/submissions` and `GET /api/submissions/preview` (the form's prefill from the URL)
  are `worker/src/submissions.ts`, sharing `app/src/lib/submissionForm.ts` with the form.
  It needs the Worker secret `TURNSTILE_SECRET_KEY` and refuses every submission without
  it; locally, put Cloudflare's test site key and secret in `worker/.dev.vars`
  (`cloudflare.md` §5). `worker/src/github.ts` reads GitHub only with the submission GitHub
  App: without the secrets `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_PRIVATE_KEY`, the
  preview and intake refuse with 503 `not_configured` (locally, put them in `.dev.vars`).
- **autoQA:** `.github/workflows/autoqa.yml` (started by intake through the refresh GitHub App
  (`worker/src/workflows.ts`), with an hourly schedule for production as the backstop, or by hand)
  vets one `received` submission per run: claim, pass 1 (the app's enrichment and the fork
  rules), the reusable scanner, then the verdict (`published`, `held` or `autoqa_failed`)
  in D1, starting a deploy when published. The steps are `npm run autoqa -- claim | pass1 |
  finish | listed` (`worker/scripts/autoqa.mjs`); the logic is `app/src/lib/autoqa.ts`,
  and `app/src/lib/submittedListings.ts` merges published submissions into enrichment
  (`enrich.ts --submissions`). Spec: `cloudflare.md` §3, `au_vetting.md`.
- **Editor queue:** the page is `app/src/pages/admin/index.astro` (`/admin/`); `GET
  /api/admin/queue` and the accept, reject, undo-reject and edit routes are `worker/src/admin/`,
  sharing `app/src/lib/adminQueue.ts` with the page. The page's script hands its elements to
  `initAdminPage` in `app/src/lib/adminDashboard.ts` (`dashboardAccess`: the gate and tabs from
  the session, then the first allowed tab, each panel loading when first opened); the panels are
  `adminQueuePanel.ts` (Editor Queue: views, Load more, card actions), its text in
  `adminQueueView.ts`, `adminUserPanels.ts` (Permissions & Roles, Moderation),
  `adminPetitionsPanel.ts` (Petitions) and `adminStatus.ts` (`showStatus`) [Proposed —
  unconfirmed]. Their pure parts are unit-tested in `app/tests/admin*.test.ts`; the DOM wiring by
  `app/e2e/adminQueue.e2e.ts` and `app/e2e/adminDashboard.e2e.ts`. Site permissions control it: every
  admin route needs a signed-in session (`worker/src/auth/`) whose subject
  `can(subject, 'editor:curate')` allows (`worker/src/permissions.ts`), else 401 or 403;
  `admin_actions` records the editor's DID and handle. Roles other than `maintainer` are
  granted by hand in D1 (`role_grants`, `ops_scopes`). It starts deploys only with the refresh GitHub
  App's optional secrets `GITHUB_REFRESH_APP_CLIENT_ID` and `GITHUB_REFRESH_APP_PRIVATE_KEY`
  (`cloudflare.md` §3, §5).
- **Permission decisions:** permission rules live only in the Worker (`worker/src/permissions.ts`).
  `GET /api/me` reports the Worker's decisions for what the app gates on in `user.can`: booleans
  keyed by the Worker action each reports (`editor:curate`, `mod:suspend_did`, `ops:petitions`,
  `admin:manage_roles`, `owner:manage_admins`, `feed:create`, `webhook:manage`), plus `staff`
  (may do any of `editor:curate`, `mod:suspend_did` or `ops:petitions`). `worker/src/auth/meDecisions.ts`
  computes them with `can` on the subject `loadSubject` gives the routes. The names are
  `app/src/lib/permissionDecisions.ts`, which the Worker imports; the app reads a decision only
  with `allows(me, name)` and never decides access from `roles`, which `/api/me` keeps for display
  [Proposed — unconfirmed]. The Worker's real answers per kind of account are
  `worker/test/fixtures/me-responses.json`, which the app's unit tests (`app/tests/meFixtures.ts`)
  and e2e mocks (`signedInAs({ as })`) use; `worker/test/meDecisions.test.ts` fails when it's
  stale (from `worker/`, rewrite it with `UPDATE_ME_FIXTURES=1 npx vitest run test/meDecisions.test.ts`).
- **Member badges (hidden):** the earned-badge feature (`app/src/lib/badges.ts`,
  `app/public/badges/`, the Badge Manager in `app/src/pages/admin/_badges.astro`) is hidden, not
  deleted: `BADGES_ENABLED` in `app/src/lib/badgeFeature.ts` is `false`. While it is off, the
  menu's and admin dashboard's Badge Manager links and the Members page's earned badges are not
  rendered, the `member-badges` integration in `app/astro.config.mjs` injects no `/admin/badges/`
  route (the leading `_` keeps the page out of file routing) and removes `badges/` from `dist/`.
  To bring it back, set `BADGES_ENABLED` to `true`, then turn the tests that pin the hidden state
  (`app/tests/badgeFeature.test.ts`, `app/e2e/badgesHidden.e2e.ts`) into tests of the shown
  state [Proposed — unconfirmed]. The dev server still serves `public/badges/`; only the build
  drops it.
- **Rank history:** DEVmeter (members) and plugin popularity are two separate algorithms in
  `app/src/lib/devRank.ts` (`computeDevRanks`, `computePluginPopularityRanks`); each is the one
  source for its badge (`members/[owner].astro` via `app/src/lib/memberPages.ts`, and
  `resources/[id].astro`), the members directory order and its D1 history (`devrank_history`,
  `plugin_rank_history`, planned in `worker/scripts/catalog-load.mjs`). Both rank the resources
  the site shows (rejected left out) as of the catalog's `generatedAt` (`rankReferenceTime`), so
  a build and a load of one catalog agree [Proposed — unconfirmed]. The badges' trend and the
  history card (`RankTrend.astro`, `RankHistoryCard.astro`) fetch `GET /api/devrank-history` /
  `GET /api/plugin-rank-history` (`worker/src/profile/members.ts`) in the browser
  (`app/src/lib/rankHistoryClient.ts`); trend, stats and chart geometry are
  `app/src/lib/rankTrend.ts`. The trend compares the current rank with the rank held 24 hours
  ago (`TREND_WINDOW_MS`). A member profile's DEVmeter badge (`MemberProfileView.astro`) and
  card (`DevMeterHistoryCard.astro`) are one implementation on `members/[owner]` (built with
  the rank) and `/profile/`, which embeds the `computeDevRanks` order (`mpv-devmeter-ranking`)
  and fills both in the browser for the shown profile's GitHub login (`renderMemberDevRank`,
  `app/src/lib/devMeterRank.ts`) [Proposed — unconfirmed].
- **Deploy:** `.github/workflows/deploy.yml` enriches once (`enrich` job), then the
  `cloudflare` job builds `app/` and `docs/` into one Workers Static Assets directory,
  applies D1 migrations, loads the catalog and runs `wrangler deploy`. Push to `main`, the
  schedule and the fork's dispatch deploy production; a manual run deploys staging
  (`wrangler … --env staging`, at `staging.awesomeunreal.scottkirvan.com`) unless
  `deploy_target` is `production`, which only `main` may choose.
- **Stage 2 (Cloudflare):** spec in `notes/dev/cloudflare.md` (constraints §7, open
  decisions §8); agent brief in `notes/dev/stage2_brief.md`.

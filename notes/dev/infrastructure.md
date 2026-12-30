# Infrastructure: as built

What actually exists for AwesomeUnreal, what each piece is for, and where pieces are extra,
overlap or are missing. It was taken from the live Cloudflare account, the GitHub repositories
and `main` (`17869fc`) on 2026-12-29, then updated on 2026-12-30 with the author's decisions on
the findings. The plan is in `cloudflare.md`. This file records what is there; where the two
differ, this file says so.

Each item under **Findings** gives the author's decision and where it was carried out.

## At a glance

| Layer | Pieces |
|---|---|
| Hosting | Two Cloudflare Workers with Static Assets: production and staging, each on its own custom domain |
| Data | Cloudflare D1 (one database per environment), Cloudflare R2 (one bucket per environment) |
| Edge protection | Workers Rate Limiting (four limiters per environment), Cloudflare Turnstile (one widget per environment) |
| Identity | ATProto OAuth (Bluesky and any PDS) for sign-in; a GitHub OAuth App for linking a GitHub account; site roles and permissions in D1 |
| Automation | GitHub Actions in this repo (8 workflows plus Dependabot), in the Data Fork (6 workflows), and two shared repos |
| GitHub Apps | The submission App (on the Data Fork); the refresh App (on this repo) |
| Source of the catalog | The Data Fork's `README.md` (`ScottKirvan/awesome-unreal`) |

```mermaid
flowchart LR
  Fork["Data Fork README<br/>ScottKirvan/awesome-unreal"] -- "data-fork-updated (PAT)" --> Deploy
  Deploy["deploy.yml<br/>enrich, build, migrate, load, deploy"] --> Worker
  Worker["Worker (prod / staging)<br/>app + docs + API + MCP"] --> D1[("D1")]
  Worker --> R2[("R2 images")]
  Visitor["Visitor"] --> Worker
  Visitor -- "/submit/" --> Worker
  Worker -- "GitHub App: read repo" --> GH["GitHub API"]
  AutoQA["autoqa.yml"] -- "claim / verdict" --> D1
  AutoQA -- "published: start" --> Deploy
  Worker -- "refresh App: start" --> Deploy
  Worker <-- "OAuth, records" --> PDS["User's ATProto PDS"]
```

## Cloudflare

All of it is on one Cloudflare account, on the Free plan.

### Workers

| Worker | Custom domain | Serves |
|---|---|---|
| `awesome-unreal` | `awesomeunreal.scottkirvan.com` | Production |
| `awesome-unreal-staging` | `staging.awesomeunreal.scottkirvan.com` | Staging (`wrangler … --env staging`) |

- Both serve the Astro app at `/` and the VitePress docs at `/docs/` as Static Assets.
- The Worker answers first for `/api/*`, `/oauth/*`, `/feeds/rss.xml`, `/mcp` and `/*.html`.
- `workers_dev` and preview URLs are off. Workers Logs keeps request logs (with headers, and so client IP addresses) and the Worker's own output for up to 7 days, with query strings redacted (`cloudflare.md` §7, `docs/privacy.md`).
- **Worker routes:** catalog and resources, images, RSS, MCP, submissions (preview and intake), OAuth (ATProto and GitHub), the session and `/api/me`, profiles and members, reviews, stacks, watches, feeds, petitions, author metadata, Discord webhooks, and admin (the editor queue, users, roles, ops scopes, moderation).

### Bindings, per environment

| Binding | Production | Staging | Used for |
|---|---|---|---|
| `DB` (D1) | `awesome-unreal` | `awesome-unreal-staging` | Catalog, submissions, accounts, sessions, roles, AppView tables, audit |
| `BUCKET` (R2) | `awesome-unreal-images` | `awesome-unreal-images-staging` | Listing images, avatars and banners |
| `ASSETS` | the combined app and docs build | same | Static files |
| `MCP_RATE_LIMITER` | ns 1101, 120/min | ns 1102 | MCP tool calls |
| `SUBMISSION_RATE_LIMITER` | ns 1103, 5/min | ns 1104 | `POST /api/submissions` |
| `OAUTH_RATE_LIMITER` | ns 1105, 10/min | ns 1106 | `GET /oauth/login` |
| `PREVIEW_RATE_LIMITER` | ns 1107, 30/min | ns 1108 | `GET /api/submissions/preview` |

**Vars:** `SITE_ENV`, `TURNSTILE_SITE_KEY`, and `DEPLOY_REF` (set by `deploy.yml` at deploy time).

**Not used:** KV, Durable Objects, Queues, Cron Triggers and Cloudflare Access.

### Worker secrets

| Secret | Production | Staging | Read by |
|---|---|---|---|
| `TURNSTILE_SECRET_KEY` | ✓ | ✓ | Submission intake |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_PRIVATE_KEY` | ✓ | ✓ | The submission GitHub App, for reading repositories |
| `ATPROTO_OAUTH_JWK` | ✓ | ✓ | ATProto OAuth client key (`private_key_jwt`) |
| `SESSION_SECRET` | ✓ | ✓ | Signing session cookies |
| `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` | ✓ | **missing** | Linking a GitHub account (`worker/src/auth/githubOAuth.ts`) |
| `GITHUB_REFRESH_APP_CLIENT_ID`, `GITHUB_REFRESH_APP_PRIVATE_KEY` | ✓ | ✓ | Starting deploys from the editor queue, and autoQA after intake |

### D1

| Database | Id |
|---|---|
| `awesome-unreal` | `9db4b8d2-44fc-430c-8f88-a154390b9ac5` |
| `awesome-unreal-staging` | `12c9dfad-8a85-49d6-9918-bb080a388f24` |

`worker/migrations/0001`–`0009` are applied by `deploy.yml`. The tables, grouped:
- **Catalog:** `resources` (with FTS), `cache_generation`, `resource_images`, `r2_pending_deletes`.
- **Submissions:** `submissions` (also the blacklist, as `status = 'unpublished'`).
- **Identity:** `accounts`, `oauth_state`, `oauth_sessions`.
- **Permissions:** `role_grants`, `ops_scopes`, `entitlements`, `cohorts`, `item_maintainers`.
- **The Stage 3 AppView tables** (reviews, stacks, profiles, watches, feeds and the rest), and `admin_actions` (audit).

### Web Analytics

Cloudflare Web Analytics, set up with the JS snippet for `awesomeunreal.scottkirvan.com` (the dashboard offers no automatic setup for this hostname, and choosing the zone would inject the beacon on every `scottkirvan.com` subdomain). The site token is production's `webAnalyticsToken` in `site-address.mjs`; staging has none. `web-analytics.mjs` makes the inline loader that the app layout and the docs' `head` add; it loads `https://static.cloudflareinsights.com/beacon.min.js` only when the page is at production's address, so test servers and local previews of a production build don't count.

### Turnstile

Two Managed-mode widgets: "Awesome Unreal" for `awesomeunreal.scottkirvan.com`, and "Awesome Unreal (staging)" for `staging.awesomeunreal.scottkirvan.com`.

### Cloudflare API token (used by GitHub Actions)

A custom token, as the `CLOUDFLARE_API_TOKEN` Actions secret, scoped to this account and the `scottkirvan.com` zone:
- Workers Scripts Edit;
- D1 Edit;
- Workers R2 Storage Edit;
- Workers KV Storage Edit (unused; kept for Stage 3);
- Workers Tail Read;
- Account Settings Read;
- Zone Workers Routes Edit;
- User Details Read and Memberships Read.

## GitHub

### Repositories

| Repository | Role |
|---|---|
| `ScottKirvan/AwesomeUnreal` | This repo: the app, docs, Worker and workflows |
| `ScottKirvan/awesome-unreal` | The Data Fork: its `README.md` is the catalog's source (a fork of `insthync/awesome-unreal`) |
| `ScottKirvan/AwesomeUnreal-CodeReview` | The static code-review scanner, called as a reusable workflow (`vet.yml@v1.0.0`) |
| `ScottKirvan/.github` | Issue and PR templates, and the shared release workflows (release notes, changelog PRs) |

### Workflows in this repo

| Workflow | Runs on | Job |
|---|---|---|
| `deploy.yml` | push to `main`, every 6 h (`30 */6`), `data-fork-updated`, by hand | Enrich the catalog, build app and docs, apply D1 migrations, load the catalog, deploy. By hand, it defaults to staging |
| `autoqa.yml` | hourly (`17 * * * *`), by hand | Vet one waiting submission: claim, pass 1, scan, verdict; start a deploy when published |
| `code-review.yml` | by hand (also from `deploy.yml`) | Code-review a listed resource and save the report in `app/data/code-reviews/` |
| `app-ci.yml`, `worker-ci.yml` | pull requests | Tests, builds and checks |
| `release.yml` | push, by hand | release-please, then the shared release-notes, changelog and Discord-notify workflows |
| `pre-release-staging.yml` | by hand | Drafts release notes before a release (shared workflow). It doesn't deploy anything |
| `update-starline.yml` | weekly, by hand | Updates the star-history chart on the `starlines` branch |
| Dependabot | monthly | Grouped GitHub Actions updates |

### Actions secrets in this repo

| Secret | Used by |
|---|---|
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | `deploy.yml`, `autoqa.yml` |
| `GEMINI_API_KEY` | The shared release-notes workflows in `ScottKirvan/.github`, through `secrets: inherit` in `release.yml` and `pre-release-staging.yml` |
| `DISCORD_WEBHOOK` | `release.yml`'s `discord-notify` job: the shared `reusable-discord-notify.yml` posts each release's blurb to Discord, through `secrets: inherit` |

The built-in `GITHUB_TOKEN` starts the follow-on runs: autoQA's next run, autoQA's deploy, and code reviews.

### Workflows in the Data Fork

| Workflow | Job |
|---|---|
| `notify-app.yml` | On a push to `main` that changes `README.md`, sends `data-fork-updated` to this repo, using the `APP_DISPATCH_TOKEN` secret (a personal access token) |
| `issue-to-pr.yml` and the `submit-resource.yml` Issue Form | The Stage 1 way to submit, being retired (awesome-unreal#18) |
| `vet-submission.yml` | Checks the format of PRs that change the README |
| `awesome-lint.yml` | awesome-lint on the README |
| `sync-upstream.yml` | Keeps the fork in step with `insthync/awesome-unreal` |
| `push-upstream.yml` | Opens a PR upstream for a merged fork PR, using `UPSTREAM_PR_TOKEN`; by hand only (awesome-unreal#19) |

### GitHub Apps and OAuth

| Identity | Installed on | Permissions | Used by |
|---|---|---|---|
| The submission App | `ScottKirvan/awesome-unreal` | Contents read/write, Metadata read | The Worker reads repository metadata for the submission preview and intake. Planned: sending `submission v1` to the fork |
| The refresh App | `ScottKirvan/AwesomeUnreal` | Actions read/write, Metadata read | The Worker starts `deploy.yml` from the editor queue, and `autoqa.yml` after intake (#197). Planned: Refresh |
| A GitHub OAuth App | n/a | Users' GitHub identity | Linking a GitHub account to a site account; grants `maintainer` for repos the account owns |

## ATProto: identity and user data

The public explanation is [Data & Identity Architecture](../../docs/architecture.md) on the docs site. This section records what is built.

- **Sign-in:** ATProto OAuth. Any handle works, and the PDS is discovered from the handle's DID.
  - The flow uses PAR, PKCE and DPoP, with `private_key_jwt` client authentication. The client metadata is at `/oauth/client-metadata.json`, and the public key at `/oauth/jwks.json`, from `ATPROTO_OAUTH_JWK`.
  - Sessions live in D1 (`oauth_sessions`), behind an HMAC-signed, `SameSite=Lax` cookie, plus a non-secret `au_signed_in` hint cookie. Login is rate-limited.
- **User-owned records** are written through to the user's own PDS (`com.atproto.repo.createRecord`, `putRecord` and `deleteRecord`, in `worker/src/auth/pdsClient.ts`), and copied into D1 as the AppView, for fast reads and totals.
  - **Lexicons:** `lexicons/` holds six (`review`, `stack`, `watch`, `profile`, `feed` and `authorMeta`) under the namespace `org.awesomeunreal` (`worker/src/lexicons/namespace.ts`). The namespace is still an open decision (`cloudflare.md` §8).
- **Stays in D1 and R2 only:** sessions, GitHub links, Discord webhook URLs, moderation and audit, and uploaded avatars and banners.
- **Roles and permissions:** `worker/src/permissions.ts` (`can(subject, action)`), from `role_grants`, `ops_scopes`, entitlements, cohorts and item maintainers.
  - Admin routes use it: `editor:curate` for the editor queue; `admin:manage_roles`, `owner:manage_admins` and the rest for `/api/admin/users`, `/roles`, `/ops-scopes` and `/moderation`.
  - The first `owner` grant was made by hand.
- **Not built:** a Jetstream (firehose) consumer. Records the site writes are copied into D1 as they're written, but records written to a PDS by other apps are never indexed (see Findings).

## How the main flows run

- **The catalog:**
  1. The fork's README changes, or a schedule or push fires `deploy.yml`.
  2. Enrichment reads GitHub and builds `catalog.json`, the README pages, the feeds and `llms.txt`. It merges the target's published submissions from D1.
  3. The build ships them as Static Assets.
  4. The catalog load writes changed rows into D1, and keeps published submissions.
- **Submissions:**
  1. `/submit/` → preview through the submission App → Turnstile → D1 `received`.
  2. autoQA (hourly or by hand) → `published`, `held` or `autoqa_failed`. Published starts a deploy.
  3. The editor queue (`/admin/`, `editor:curate`) accepts, rejects or edits, and starts a deploy through the refresh App.
  4. **Not built:** the handoff to the fork (`submission v1`), and `POST /api/webhooks/github`.
- **Code reviews of listed resources:** `deploy.yml`'s `auto_code_review` job runs `code-review.yml` for plugins new to the README. It saves the report to `app/data/code-reviews/` on `main`, then refreshes that listing.

## Findings

These are things that are extra, overlapping, missing or inconsistent, with the evidence for each. Each ends with the author's decision.

### Extra (candidates to remove)
1. **The `github-pages` environment**, with its `pages-build-deployment` workflow still listed. GitHub Pages is off (the Pages API answers 404) since the move to Cloudflare. The environment can be deleted in the repo's settings. **Decision: removed.** The environment was deleted on 2026-12-30.
2. **The `DISCORD_WEBHOOK` Actions secret.** No workflow in this repo, the fork or `ScottKirvan/.github` reads it; the shared release workflows write a Discord blurb into the release notes but post nothing. The Worker's Discord code is the Stage 3 user-webhooks feature and doesn't use it. Remove it, unless it's kept as a standard secret on purpose (`BojuStudio_devops_agent/notes/repo-standardization.md` mentions it). **Correction: it is used.** `release.yml`'s `discord-notify` job calls `reusable-discord-notify.yml` in `ScottKirvan/.github`, which posts with it; the first audit missed that job. Kept.
3. **The `autoqa-code-review` trigger on `code-review.yml`.** Nothing sends that event: the deploy starts code reviews with `gh workflow run`, and autoQA calls the scanner directly. Only a test checks the trigger exists. Remove it, or say what should send it. **Decision: removed** (#198).

### Overlap
4. **Two ways to submit a resource:** the in-app form (`/submit/`, vetted by autoQA) and the fork's Stage 1 Issue Form (`submit-resource.yml` → `issue-to-pr.yml`). The last Issue-Form submission was on 2026-12-19. Retire the Issue Form, or decide it stays as a second route. **Decision: retire the Issue Form** (awesome-unreal#18, which also points `contributing.md` at the submit form).
5. **Two "staging" stores of unlisted entries:** `app/src/data/curation.json` `stagingEntries` (3 entries, merged by enrichment as `isStaging`) and published submissions in D1 (also merged as `isStaging`). Both put Staging listings on the site. Move the three into submissions, or keep `curation.json` for hand-curated entries only. **Decision: one store.** The three entries were already in the README, so `stagingEntries` and its code path were removed (#201); published submissions are the only Staging listings.
6. **Two places code reviews are kept:** listed resources' reports are committed to `app/data/code-reviews/` by `code-review.yml`, while submissions' reports go into D1 (`submissions.autoqa_json`) and the record. Both run the same scanner, and both are intended. When the README takes over a submission, the review comes from the record. Worth knowing, but not necessarily a problem. **Decision: intended;** no change.
7. **The Stage 1 admin token:** `app/src/pages/settings.astro` and the Refresh button still use a personal token stored in the browser. This is planned to go once the dashboard's Refresh exists (`cloudflare.md` §6). **Decision: retire it** once the dashboard's Refresh exists (roadmap item 2).

### Missing or inconsistent
8. **Staging has no GitHub OAuth secrets** (`GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`), so linking GitHub can't work on staging. Production has both. **Decision: deferred** while staging isn't in use.
9. **The fork's `push-upstream.yml` needs `UPSTREAM_PR_TOKEN`, which isn't set** (the fork's only secret is `APP_DISPATCH_TOKEN`; see fork issue #8). Its runs report success, so it's most likely skipping quietly, and no upstream PRs to `insthync/awesome-unreal` are opened. **Decision: by hand only** (awesome-unreal#19); a missing token now fails the run instead of skipping quietly.
10. **The autoQA schedule barely fires:** one scheduled run in about 11 hours after it merged, against GitHub's documented delays and drops at the top of the hour. The refresh App will let the Worker start autoQA when a submission arrives (planned). **Decision: fixed** by starting autoQA from intake through the refresh App (#197), with the schedule as the backstop.
11. **No Jetstream consumer:** the plan has a Durable Object reading the firehose (`cloudflare.md` §1). Without it, the D1 AppView holds only records written through this site. **Decision: deferred** to Stage 3. Until then, records other apps write to a user's PDS never reach the site; they aren't merely slow.
12. **The fork's `APP_DISPATCH_TOKEN` is a personal access token.** It works, but it's tied to one account and its scopes and expiry aren't visible from here. The refresh App can't replace it: a `repository_dispatch` needs Contents write on this repo. **Checked:** the fork's dispatch on 2026-12-26 09:27:02 started a deploy 9 seconds later, so the token works. Its expiry isn't visible from a secret; check it in the owner's token settings.
13. **Workers logs are off** (`observability.enabled: false`) until the decision in `cloudflare.md` §8. Failures in the Worker, such as a GitHub lookup that fails, leave no record. **Decision: on, with request logs** (#200, then the request-logs PR): the author wants rich analytics, so the privacy policy describes the logs, IP addresses included, instead of promising none are kept. Query strings are redacted.
14. **Release notes linked to the retired GitHub Pages site:** the footer's "User Guide" link pointed to `<owner>.github.io/<repo>/`. Found while checking finding 2. **Fixed** (#199): it links to the docs site, checked against `site-address.mjs` by a test.

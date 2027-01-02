# Cloudflare Architecture & Backend Spec

> **Status:** Draft Spec (updated for Stage 2 on 2026-12-19; open questions in §8)  
> **Companion Docs:** [`design.md`](design.md) · [`atproto.md`](atproto.md) · [`permissions.md`](permissions.md) · [`rollout.md`](rollout.md) · [`guardrails.md`](guardrails.md) · [`news_aggregator.md`](news_aggregator.md)

---

## 1. High-Level Architecture

Using **Cloudflare Workers with Static Assets** unifies the Astro PWA frontend, API routes, GitHub submission/sync workers, Cron Triggers, and the `atproto` Jetstream listener in a single `wrangler.jsonc` deployment.

```mermaid
flowchart TB
    User["User / UE 5.9 Companion Plugin / MCP Agent"] --> Worker["Cloudflare Worker (Astro PWA + API + MCP)"]
    Worker --> D1["Cloudflare D1 (Catalog + AppView Index + Submissions)"]
    Worker --> R2["Cloudflare R2 (Resource images)"]
    Worker --> RL["Rate Limiting binding (write routes)"]
    Worker -.-> KV["Cloudflare KV (Stage 3: OAuth Sessions)"]
    Worker --> Turnstile["Cloudflare Turnstile (Anti-Spam)"]

    GitHubFork["Data Fork (<you>/awesome-unreal)"] -- "Webhook / Cron Sync" --> Worker
    Actions["GitHub Actions (enrichment + autoQA)"] -- "Picks up received submissions (started by intake; schedule as backstop)" --> D1
    Actions -- "Publishes vetted submissions" --> D1
    Actions -- "submission v1 (repository_dispatch)" --> GitHubFork
    GitHubFork -- "Opens its own PR" --> GitHubFork

    PDS["User's atproto PDS"] <-- "OAuth + Record Writes" --> Worker
    Jetstream["atproto Jetstream Firehose"] --> DO["Durable Object (Jetstream Consumer)"]
    DO --> D1
```

---

## 2. Cloudflare Primitives & Responsibilities

| Primitive | Binding | Stage | Purpose |
| :--- | :--- | :--- | :--- |
| **Workers + Static Assets** | `ASSETS` | 2 | Serves the Astro PWA at `/` and the VitePress docs at `/docs/`, plus the data files built with them (`/catalog.json`, `/llms.txt`, README previews). The Worker handles `/api/*`, `/feeds/rss.xml`, `/mcp`, `/admin/*`, webhooks, and (Stage 3) `/oauth/*` |
| **D1 (SQLite)** | `DB` | 2 | Structured catalog, GitHub/`uplugin` enrichment, submission tracking, resource images and the admin action log; (Stage 3) `atproto` AppView index and permissions |
| **R2 (Object Storage)** | `BUCKET` | 2 | Resource images: uploaded by admins and editors in Stage 2, and by verified authors in Stage 3. Later, large generated material such as Python API docs |
| **Site permissions** | `DB` | 2 | Restricts `/api/admin/*` (and what `/admin/` can show) to signed-in accounts whose roles allow `editor:curate` (`worker/src/permissions.ts`): `editor`, `ops` with the `edit` scope, `admin` and `owner`. Stored in D1 (`role_grants`, `ops_scopes`); no Cloudflare product or plan limit is involved. `[Proposed — unconfirmed]` |
| **Rate Limiting** | `SUBMISSION_RATE_LIMITER`, `PREVIEW_RATE_LIMITER`, `MCP_RATE_LIMITER` | 2 | Per-IP limits on `POST /api/submissions` (and other write routes), on `GET /api/submissions/preview` and on MCP tool calls. `ratelimits` bindings in `wrangler.jsonc`, the same mechanism `report-relay` uses |
| **KV** | `KV` | 3 | Short-TTL `atproto` OAuth state/sessions. Not needed in Stage 2 (see §7) |
| **Durable Object** | `JETSTREAM_DO` | 3 | Holds an outbound WebSocket to `atproto` Jetstream (filtered to our Lexicon NSIDs) and reconnects itself with a Durable Object alarm |
| **Turnstile** | — | 2 | Bot/spam verification on the "Submit a Resource" form before calling GitHub's API |
| **Cron Triggers** | — | 2–3 | Optional in Stage 2 (see §5); in Stage 3, a health check that restarts the Jetstream Durable Object if it has gone quiet |

---

## 3. Core API & Route Map

Stage 2 ships everything under **Public Read**, **Submission & GitHub Sync** and **Admin** except `GET /api/submissions/mine`, `GET /api/ratings-summary` and `GET /api/news` (see §6). Everything under **`atproto` OAuth & Write** is Stage 3.

### Public Read & Ecosystem Endpoints
- `GET /catalog.json` — A static asset built with the site, so it always matches the pages; full enriched catalog for the Companion Unreal Editor Plugin, CLI, and external tools.
- `GET /api/catalog` — Parameterized D1 search/filter endpoint (`?q=&category=&ue=&license=&moduleType=`) powering live filtering. Built in Stage 2; the contract below is `[Proposed — unconfirmed]`:
  - Parameters, read the way the app's catalog page reads its own URL: `q` (substring, case-insensitive, over name, description, owner, author, non-bot contributors, topics, category and category group); `categoryGroup`, `category`, `ue`, `license`, `moduleType` (each a comma list or repeated, matching any value); `showArchived=1|0`; `sort` (the app's keys: `popular`, `readme`, `stars`, `updated`, `name`, `author`, `sponsorable`, `forks`, `created`, `ue`) and `dir=asc|desc` (default per key; as in the app, a `dir` without `sort` is ignored); `limit` (1 to 100, default 50) and `offset`. Unknown parameters are ignored; an invalid value or a repeated single-valued parameter is a 400 `{ "error": "invalid_parameter", "parameter", "message" }`.
  - Default visibility matches the app: archived listings hidden unless `showArchived=1`, staging and fork listings shown, `curation.status: "rejected"` never shown.
  - Response: `{ "total", "offset", "limit", "resources": [ ...catalog records ] }`, each record exactly as in `record_json`, which is the `catalog.json` shape.
  - Sorting uses the app's own `app/src/lib/sort.ts`. The `readme` sort and every tie-break use the catalog (README) order, read from `resources.catalog_order` (§4).
- `GET /feeds/rss.xml` — Uses the exact same query parameters as `/api/catalog` to generate an edge-cached custom RSS/Atom feed for any user-built search query. Built in Stage 2; the contract below is `[Proposed — unconfirmed]`:
  - Parameters: exactly `/api/catalog`'s, parsed by the same code (`worker/src/catalogQuery.ts`), including `limit` (1 to 100, default 50) and `offset`. The items are the page `/api/catalog` returns for the same query, in the same order (`catalogPage` in `worker/src/catalog.ts`). An invalid parameter gets the API's 400 JSON error, not XML, so a client sees the same error from both routes.
  - Response: RSS 2.0 ([spec](https://www.rssboard.org/rss-specification)) as `application/rss+xml; charset=utf-8` ([RSS Autodiscovery](https://www.rssboard.org/rss-autodiscovery)). Items come from the app's own generator (`generateRss` in `app/src/lib/generators.ts`, which the static category feeds also use), so each item is byte-for-byte what a static feed renders for that resource, with absolute URLs on the Cloudflare address from `site-address.mjs`. The channel title and description name the query (values sorted, so every spelling of one query gets one text), the channel has no `lastBuildDate` (D1 holds no catalog build time), and `atom:link rel="self"` ([RFC 4287 §4.2.7.2](https://www.rfc-editor.org/rfc/rfc4287#section-4.2.7.2)) is the request's origin, `/feeds/rss.xml` and the canonical query (`canonicalCatalogSearch`).
  - Text drops the characters XML 1.0 doesn't allow (§2.2 `Char`, such as most C0 controls), then escapes `& < > " '`. This applies to the static feeds too.
  - GET and HEAD only (405 with `Allow: GET, HEAD` otherwise). Cached like `/api/catalog` (§7), under its own key. Each body gets a strong `ETag` (a SHA-256 prefix, stored with the cached copy), and `If-None-Match` is compared weakly ([RFC 9110 §13.1.2](https://www.rfc-editor.org/rfc/rfc9110#section-13.1.2)), so a `W/` tag from Cloudflare's compression still matches. A match is a 304 with the `ETag` and `Cache-Control` and no body.
  - No static file can answer it: `assets.run_worker_first` lists `/feeds/rss.xml`, and the app writes a category slugged `rss` (or any slug starting `_`) to `feeds/_<slug>.xml` (`categoryFeedPath`), so the build never produces that file.
- `GET /llms.txt` — A static asset built with the site; concise, AI-agent-friendly index of vetted plugins and endpoints.
- `POST /mcp` — Read-only MCP (Model Context Protocol) endpoint querying D1 for UE 5.9 and IDE coding agents (search by category, UE version, license, runtime/editor, and compatibility matrix). Built in Stage 2 (`worker/src/mcp.ts`, `worker/src/mcpTools.ts`); the contract below is `[Proposed — unconfirmed]`:
  - **Transport:** Streamable HTTP of [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), stateless: one JSON response per POST, no sessions, no SSE, no Durable Objects or KV. A request whose `_meta` carries `io.modelcontextprotocol/protocolVersion` (or whose `MCP-Protocol-Version` is `2026-07-28`) is served under 2026-07-28, with the required `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers checked against the body (400 `HeaderMismatch`), `server/discover`, and 404 for other methods. An `initialize` request gets the handshake of 2025-11-25 or 2025-06-18 ([versioning](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning#backward-compatibility-with-initialization-based-versions)), still without sessions; an older requested version is answered with 2025-11-25. 2025-03-26 isn't served (it allowed batches), so a request with no `MCP-Protocol-Version` other than `initialize` is a 400. An unknown version is a 400 `UnsupportedProtocolVersionError` listing the supported ones. Anything but POST is a 405 with `Allow: POST`.
  - **Tools:** `search_catalog` takes `/api/catalog`'s parameters as typed arguments (lists as arrays, `showArchived` as a boolean), passes them through `parseCatalogQuery` and `catalogPage`, and returns `{ total, offset, limit, resources }` with each record compacted by D1 (id, name, description cut to 280 characters, catalog page URL, subject URL, category and group slugs, license, module type, UE versions, stars, archived, last activity). `get_resource` returns `/api/resources/:id`'s body. `list_filter_values` returns the category groups, categories, UE versions, licenses and module types in use, with counts including archived listings, and the sort keys. Invalid arguments are tool errors (`isError: true`) carrying the API's message; an unknown tool is a JSON-RPC `-32602`. Results are cached like the read API's, under `/mcp/<tool>`, the canonical query and the cache generation.
  - **Compatibility matrix:** left out. It needs the Stage 3 reviews.
  - **Security:** a request with an `Origin` other than the site's own is a 403 (DNS rebinding). Bodies are capped at 64 KB and tool text at 256 K characters. Tool calls are rate limited by the `MCP_RATE_LIMITER` binding (120 a minute per `CF-Connecting-IP` and Cloudflare location), since the [tools spec](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#security-considerations) requires rate limiting; Cloudflare advises against IP keys, but an anonymous endpoint has no other client identity. Every tool is annotated read-only and only runs SELECTs.
- `GET /api/ratings-summary` — Lightweight JSON (`{ [resourceId]: { avgRating, reviewCount, ueMatrix } }`) merged client-side onto static Astro cards.
- `GET /api/resources/:id` — Returns full D1 metadata, `atproto` reviews, compatibility matrix, code-review attestations, and the README preview path.
  - Stage 2 response `[Proposed — unconfirmed]`: `{ "resource": <record_json>, "images": [...] }` (images as below), or a JSON 404 for an unknown or rejected listing. Stage 3 adds its fields beside `resource`.
- `GET /api/resources/:id/images` — The listing's images (R2 URLs, alt text, order). Detail pages load this when viewed, so a newly added image appears right away without waiting for a rebuild.
  - Stage 2 response `[Proposed — unconfirmed]`: `{ "images": [{ "id", "url", "altText", "sortOrder", "width", "height", "contentType" }] }` in `sort_order`, or a JSON 404 for an unknown or rejected listing. `uploaded_by` is never exposed.
- `GET /api/images/:imageId` — Serves one image from R2 with its stored `content-type`; the `url` in the listings above points here. Cached by browsers as immutable, on the assumption that a replaced image gets a new id. `[Proposed — unconfirmed]`
- Every `/api/*` read route answers GET and HEAD only (405 with `Allow: GET, HEAD` otherwise). The JSON routes answer with `content-type: application/json; charset=utf-8`; their successful responses are edge-cached (§7) and sent to browsers with `cache-control: no-cache`; errors carry `no-store`.
- `GET /api/news` *(Planned for after Stage 2)* — Returns ingested Unreal community newsfeed items from D1 (populated via scheduled Worker/bot from public RSS/approved Discord channels, optionally syndicated to an official `atproto` account).

### Submission & GitHub Sync Endpoints
The process is `au_vetting.md`. Anyone can submit, logged in or not. autoQA publishes into D1, and the Data Fork PR comes later, so D1 and the Data Fork may diverge.
- `POST /api/submissions` — Open to anyone; Turnstile and a per-IP rate limit protect it. It validates the URL (format and reachability) and checks for duplicates against D1 (listings and pending submissions). It then records the submission in D1, returning the submission's id, and starts autoQA at once (below). `[Proposed — unconfirmed]`
  - **Intake (built; `worker/src/submissions.ts`).** Intake records the submission, then starts autoQA. Its only requests are `siteverify`, the submitted URL, for a GitHub repository that repository's metadata from GitHub's API, and the dispatch of `autoqa.yml`. The contract is `[Proposed — unconfirmed]`:
    - Request: `content-type: application/json`, at most 16 KB, `{ "name", "url", "category", "description", "turnstileToken" }`. `name` (up to 100 characters) and `description` (up to 300, which Scott chose: every README entry fits, the longest being 289) are trimmed, single-line text. `description`'s line breaks first become single spaces (`joinLines`: a run of whitespace holding a line break is one space), since a README entry is one line, and the cap counts the joined text; any other control character is refused. A character is a Unicode code point of the trimmed text, so an emoji counts once; `SUBMISSION_LIMITS` and `characterCount` in `app/src/lib/submissionForm.ts` hold the rule, and both the form and the Worker use them; `url` is a full `http`/`https` URL of up to 2,048 characters, without credentials, on a host with a dot in its name; `category` is a catalog category name (`resources.category`), as the form's choices, which come from the catalog's categories and filter groups (`groupCategories`).
    - **Who names it** (the author's rule; the details are `[Proposed — unconfirmed]`). A GitHub repository URL is one whose canonical subject URL is `https://github.com/<owner>/<repo>` and nothing more (`githubRepository` in `app/src/lib/submissionForm.ts`; a path inside a repository, such as `/tree/main/Plugins/X`, is another resource). For one, the Worker ignores any `name` sent and stores the repository's `name` as GitHub's API spells it (`name_source = 'github'`). Reading GitHub never blocks a submission: if it fails (rate limit, error, an answer without a usable name, or no answer within 5 seconds), the name is the repository segment of the URL as typed, without `.git` (`url_path`). For any other URL, `name` is required and stored as typed (`submitter`), which flags it for the editor queue.
    - Checks, in order: the Turnstile secret is set (else 503 `not_configured`, for every request); the rate limit (429 `rate_limited` with `Retry-After: 60`); the body (415 `unsupported_media_type`, 413 `too_large`, 400 `invalid_json`); the fields (400 `invalid_field` with `field` and `message`; a missing token is 400 `turnstile_required`); the category and an existing listing with the same subject URL (409 `duplicate`), both read from D1 before the token is spent; Turnstile; reachability; for a GitHub repository, its name from GitHub (never a refusal); then the insert, where the pending-submission index refuses a second pending submission for the URL (409 `duplicate`).
    - Turnstile is verified with `siteverify` ([server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)), sending the secret, the token, the client IP (`CF-Connecting-IP`) as `remoteip` and an `idempotency_key`. A network failure, a non-2xx answer or `internal-error` is retried once with the same key, then 503 `turnstile_unavailable`. `timeout-or-duplicate` (expired or reused) and every other failure are 403 `turnstile_failed`; a token over 2,048 characters is refused without asking. `missing-input-secret` and `invalid-input-secret` are 503 `not_configured`. A passing answer must also carry this environment's host (from `site-address.mjs`) as `hostname` and `submit-resource` as `action`, else 403 `turnstile_failed`: the guide's best practices say to "validate the action and hostname when specified". Cloudflare's three documented test secrets are the only exception, detected by their exact values, because their answers carry `hostname: "example.com"` and no `action` (checked against `siteverify` on 2026-12-26); any other secret gets both checks.
    - Reachability: a `GET` with `redirect: "manual"`, following up to 5 redirects by hand (each must stay `http`/`https`) within one 8-second deadline, so at most 8 subrequests per submission with the two `siteverify` attempts, and at most 12 with GitHub's (installation lookup, token exchange, and the repository read with one redirect for a renamed repository). The final answer must be below 400; the body is never read. Otherwise 400 `invalid_field` on `url`.
    - Duplicates compare the canonical subject URL: `normalizeSubjectUrl` from `app/src/lib/subjectUrl.ts`, the function the catalog's own ids and `resources.subject_url` come from, lowercased for `https://github.com/` URLs, since GitHub owner and repo names are case-insensitive. Only the comparison folds case: ids, `resources.subject_url` and the stored `submissions.subject_url` keep it, so no listing or page URL moves. For pending submissions the comparison is `submissions.subject_key`, a `VIRTUAL` generated column that the partial unique index covers, so the database enforces it; listings are compared with the same expression on `resources.subject_url` (`subjectKey` in `submissions.ts`).
    - Accepted: 201 `{ "id", "status": "received" }`, the row stored with `status = 'received'`, `name_source` as above, `submitted_url` as entered (trimmed) and `subject_url` canonical. Every response carries `cache-control: no-store`; any other method is a 405 with `Allow: POST`.
    - Intake uses the IP address for the rate limit key (`submit:<ip>`) and `remoteip`, and never stores it in D1, logs it from its own code or returns it. Workers Logs' request logs record it with each request's headers (§7).
  - `GET /api/submissions/config` `[Proposed — unconfirmed]` — `{ "turnstileSiteKey", "accepting" }` for the form: the environment's public `TURNSTILE_SITE_KEY`, and whether `TURNSTILE_SECRET_KEY` is set. `no-store`. The form at `/submit/` reads it, so each environment's key stays in `wrangler.jsonc` alone; when `accepting` is false it says submissions aren't open and can't be sent.
  - `GET /api/submissions/preview?url=` `[Proposed — unconfirmed]` (`preview` in `worker/src/submissions.ts`) — Public; lets the form fill in the name and description from the URL alone, without leaving the page. It answers `{ "nameSource", "name", "description" }` (`SubmissionPreview` in `app/src/lib/submissionForm.ts`), worked out as intake works out the name: `github` with the repository's name and its GitHub description (line breaks joined), `url_path` with the URL's repository segment and `""` when GitHub can't be read, or `submitter` with `name: null` and `""` for any other URL, which it never fetches. The form locks the name for `github` and `url_path` and lets the visitor edit the description; on any failure of this endpoint it uses the same fallback (`fallbackPreview`). One `url` parameter, checked like intake's (else 400 `invalid_parameter` with `parameter: "url"`); GET and HEAD only (405 with `Allow: GET, HEAD`); `cache-control: no-store`. It stores nothing (no D1, KV or Cache API writes) and logs nothing; the IP address is only its rate limit key (`preview:<ip>`, `PREVIEW_RATE_LIMITER`, §5). At most 4 subrequests (installation lookup, token exchange, the repository and one redirect); a preview measured about 0.2 ms of Worker CPU without the App, and 2 ms when it signs an App JWT and exchanges it each time (`worker/test/previewCpu.test.ts`, 50 runs, with GitHub answering from memory).
  - **Reading GitHub** (`worker/src/github.ts`) `[Proposed — unconfirmed]`: `GET /repos/{owner}/{repo}`. Always with the submission GitHub App's installation token (§5). Without both App secrets there is no GitHub path: the preview and intake answer 503 `not_configured`, and `/api/submissions/config` reports `accepting: false`, so the form says submissions aren't open. GitHub documents that endpoint as working with installation access tokens, and "without authentication or the aforementioned permissions if only public resources are requested" ([Get a repository](https://docs.github.com/en/rest/repos/repos#get-a-repository)); the App is installed only on the Data Fork, so the token reads other repositories as public resources. The docs say this per endpoint, not in so many words for repositories the App isn't installed on; production showed it on 2026-12-28, when the token read `insthync/awesome-unreal`. When GitHub fails even with the token (an outage, a timeout, a bad answer), a submission still goes through, named from the URL path (`url_path`). Rate limits ([REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)): at least 5,000 requests an hour for an installation.
- **autoQA** (built; `.github/workflows/autoqa.yml`, `worker/scripts/autoqa.mjs`, `app/src/lib/autoqa.ts`) runs in GitHub Actions, because a Free-plan Worker can't enrich or review code (§7). Running in GitHub Actions, where the blacklist is, and holding a URL that isn't a GitHub repository are the author's decisions; everything else here is `[Proposed — unconfirmed]`:
  - **Pick-up.** After intake records a submission, the Worker starts `autoqa.yml` with the refresh GitHub App (§5, `worker/src/workflows.ts`): production from `main`, staging from `DEPLOY_REF`, with `deploy_target` set to the Worker's environment and no `submission` input, so the run vets the oldest waiting one. The dispatch runs after the response (`waitUntil`): a slow or refused GitHub never delays or refuses a submission, and without the App's secrets nothing is started. `[Proposed — unconfirmed]` The schedule is the backstop for a dispatch that fails. A schedule (`17 * * * *`, hourly, off the top of the hour, which [GitHub](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) names as its busiest time for delayed scheduled runs) vets production's submissions from `main`, which is where scheduled runs always run. A manual run (`workflow_dispatch`) vets staging by default or production from `main`, chosen by `.github/scripts/deploy-target.sh` as in `deploy.yml`; its `submission` input names one submission, which may be `autoqa_failed`, to retry it. Each run vets one submission, the oldest `received` one, so any submission recorded before autoQA existed is picked up like the rest. When more are waiting, the run starts the next one with `gh workflow run autoqa.yml` (a `GITHUB_TOKEN` can start `workflow_dispatch` runs, unlike other events). One at a time keeps the scanner's fixed artifact name (`code-review-report`) unique in a run.
  - **Once only.** Claiming is one guarded `UPDATE … WHERE status = 'received' … RETURNING` (`claimSql` in `worker/scripts/submission-store.mjs`), and the verdict is written only `WHERE status = 'autoqa' AND autoqa_run_id = <this run>`, so a submission is vetted once even if two runs overlap; D1 recommends that single guarded statement for conditional state changes ([SQL statements](https://developers.cloudflare.com/d1/sql-api/sql-statements/)). Runs per target also share a `concurrency` group (`autoqa-production`, `autoqa-staging`, `cancel-in-progress: false`), which allows one running and one pending run ([concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)).
  - **Can't finish.** The `finish` job runs `if: always()`, so a failed enrichment, a failed or cancelled scan or a missing report sets `autoqa_failed` with the reason in `status_detail`. A run that dies without it leaves the claim; the next claim fails any claim older than 8 hours (`STALE_CLAIM_HOURS`; the scanner's job has GitHub's 6-hour default), naming the run. Either way the next submission is still claimed.
  - **Pass 1** (the `pass1` job): the submission's entry (`submittedEntry` in `app/src/lib/submittedListings.ts`, its category's slug and group read from D1) goes through the app's own `enrichEntry`, so the record has a README listing's fields and shape. Then the rules of `au_vetting.md` step 2 that need no human (`pass1Rules`): a fork of an unlisted repository is allowed (rule 1); the upstream of a listed fork is allowed, noting that replacing the fork's listing needs an editor (rule 2); a fork of an archived listing that has commits its parent lacks (GitHub's [compare API](https://docs.github.com/en/rest/commits/commits#compare-two-commits), `ahead_by`) is allowed, noting that the replacement needs an editor (rule 3); no license, a `royalty-eula` or `custom-license` review signal, an archived repository or no push for 3 years holds it for a petition (rule 4). A fork of a listed repository that rule 3 doesn't cover is held for an editor. If the catalog already lists the subject URL (the README gained it since intake), it publishes under that listing's id.
  - **Pass 2** (the `scan` job): the scanner `ScottKirvan/AwesomeUnreal-CodeReview/.github/workflows/vet.yml@v1.0.0`, given only the repository URL and no secrets (a called workflow gets `GITHUB_TOKEN` and only the secrets passed to it, [reusing workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations)). Unsafe means any Safety finding of severity `fail`. A secret's location is removed from the stored review, as `code-review.yml` does. A URL that isn't a GitHub repository has no code to scan, so it is held for an editor (`not-github`); that is the author's decision.
  - **Blacklist.** By the author's decision, the blacklist is the `submissions` table itself: an editor's rejection is a submission with `status = 'unpublished'` and the reason in `status_detail`, and there is no other store. Pass 1 reads every rejection (`REJECTIONS_SQL`), each with the upstream its own autoQA run recorded (`autoqa_json`'s `outcome.repository.forkParent`), or, for a rejected GitHub submission autoQA never vetted, the upstream GitHub reports now (`forkParentOf`). Pass 2 (`blacklistMatches` in `app/src/lib/autoqa.ts`) holds the submission when a rejection is for the same resource, compared by subject key as duplicates are (GitHub owner and repo case-insensitive; other URLs exactly), for the repository it forks (from pass 1's own GitHub read), or for a fork of it. The hold names the rejected submission, its URL and its reason. The outcome records `blacklist: { checked: true, against, rejectionsChecked, matches }`, and `{ checked: false, reason }` only when pass 1 didn't finish; it also records the vetted repository's upstream (`repository.forkParent`) for later checks. How the relations are read and recorded is `[Proposed — unconfirmed]`.
  - **Verdict** (`decideAutoqa`): `published` with `resource_id` when safe and nothing holds it; `held` with every reason in `status_detail` otherwise; `autoqa_failed` when a pass couldn't finish. Each sets `autoqa_run_id` and `autoqa_json` (the outcome and the redacted review; `AutoqaRecord`). A published verdict starts a deploy of the same target (`gh workflow run deploy.yml -f enrich_mode=incremental`, production from `main`), since only a deploy puts the listing in the static site.
  - **Credentials:** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (D1, only in the claim, pass 1 and verdict steps) and `GITHUB_TOKEN`. Without the Cloudflare secrets the claim job skips with a notice.
  - **Free plan:** a run with nothing waiting is one claim job: four small statements (`PRAGMA table_info`, the stale-claim sweep, the claim, a count), writing no rows. A vetted submission writes its row twice (claim and verdict) plus index entries, and pass 1 reads the catalog's listings and the rejections once (plus one GitHub request per rejected GitHub submission autoQA never vetted). That is far inside D1's Free limits of 5 million rows read and 100,000 written a day ([D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)). This repository is public, so standard GitHub-hosted runners cost no Actions minutes; an idle run takes about a minute, 24 a day. GitHub disables a public repository's schedules after 60 days without repository activity.
- **Submitted listings** `[Proposed — unconfirmed]`:
  - D1 `submissions` is where they live: every status in `LISTED_STATUSES` (`published`, `handed_off`, `pr_opened`, `merged`, `pr_rejected`, `upstream_pr`) with a `resource_id` is listed.
  - Every deploy's `enrich` job reads them (`npm run autoqa -- listed`, from the target's own D1) and passes them to `enrich.ts --submissions`, which appends each as a staging entry (`isStaging: true`, the existing Staging badge, `submission: { id, autoqa }`, and autoQA's review as `codeReview`) and enriches it like any entry. So the site, `catalog.json`, the feeds and `llms.txt` (built from the catalog), and D1 `resources` (the catalog load), with `/api/catalog`, `/api/resources/:id`, RSS and MCP, all have it, after every scheduled, push and Data Fork deploy. A push deploy enriches incrementally instead of shipping the cache unchanged, because the cache is shared by both targets and each must merge its own submissions. Enrichment also deletes every cached README file no record of this run names, so nothing of the other target's submissions (record, README file, review, feed item or `llms.txt` count) ships (`app/tests/enrichEnvironments.test.ts`).
  - The catalog load never deletes a listed submission's row (`PROTECTED_IDS_SQL` in `worker/scripts/catalog-load.mjs`, checked again inside each delete statement), even from a catalog without it. Once an editor sets `unpublished`, the next load and enrichment drop it.
  - When the README gains the same subject URL (compared by subject key, so a GitHub URL in another case matches), the README entry replaces the submitted one and takes its `resource_id` (`mergeSubmittedEntries`), so there is one listing with the same id, page and images even when the README's name differs; non-GitHub ids are made from the name, so they would otherwise differ. The submission's own marks come off the record (`applySubmittedListings`).
  - The submission statuses are `submissions.status`'s CHECK list, set by `0003_submission_pipeline.sql` `[Proposed — unconfirmed]`: `received` (intake), `autoqa` (autoQA running), `autoqa_failed` (it couldn't finish), `published` or `held` (pass 2's verdict), `handed_off` (the `submission v1` payload was sent), `pr_opened`, then `merged` or `pr_rejected` (the Data Fork PR), `upstream_pr`, and `unpublished` (an editor rejected the listing). The first six are pending: the partial unique index allows one pending submission per subject URL. `0003` maps rows written under `0001`'s statuses: `opened` and `ci_passed` to `pr_opened`, `rejected` to `pr_rejected`; `merged` and `upstream_pr` keep their names.
- **Handoff to the Data Fork** `[Proposed — unconfirmed]`:
  - A published submission is sent to `ScottKirvan/awesome-unreal` as a `repository_dispatch` event, `submit-resource`, with a versioned payload, `submission v1`: `{ "version": 1, "submissionId", "name", "url", "category", "description" }`.
  - **`description` is at most 300 characters**, counted as Unicode code points of the trimmed text (Python's `len()` counts the same way). The Data Fork's own lint enforces the same limit on README entries, so a description Au accepts is never refused there for its length.
  - **`category` is a section code name, not a heading.** The Data Fork maintains and owns the lookup from code name to README heading. A code name never changes when its heading is reworded, so a rename doesn't break the payload.
  - Au reads the same lookup. Its README parser assigns each listing's `categorySlug` from it instead of generating one from the heading text, and the submission form offers its entries. `[Proposed — unconfirmed]` The lookup is a file in the Data Fork's repo; its name and format are the Data Fork's choice.
  - **`other`:** submitters pick "Other" when no section fits (for example, a kind of resource the README has no section for yet). The payload then carries `"category": "other"`, and the Data Fork's PR leaves the section for a maintainer to choose. `[Proposed — unconfirmed]` How the Data Fork marks such a PR is its own choice.
  - The Data Fork's own workflow validates it against its README rules, formats the entry and opens the PR. Au never edits Data Fork files or follows its README schema; this payload is the whole interface.
  - The receiving workflow is built on the Data Fork, which is the source of truth for its workflows.
- **PR outcomes:**
  - **Merged:** the entry becomes an ordinary catalog listing.
  - **Rejected:** the listing stays published, and goes to the editor queue to keep it as an Au-only listing or unpublish it.
- `GET /api/submissions/mine` — *(Authenticated; Stage 3, needs `atproto` login)* Lists the user's submitted resources and their current status.
- `POST /api/webhooks/github` — Verifies `X-Hub-Signature-256`. On `push` to the fork's live branch, it triggers a catalog sync. On `pull_request` events for Data Fork submission PRs, it updates the submission's status.

### Admin Endpoints (Stage 2, controlled by site permissions)
Every admin request is made by a signed-in account (the Stage 3 session, `worker/src/auth/`) whose permissions allow `editor:curate`; the Worker checks it on every request (§7). Each change is recorded in `admin_actions`. The author decided on site permissions in place of Cloudflare Access, which the first version of the editor queue used.
- `GET /admin/` — Dashboard: enrichment failures (`resources.enrichment_status`, reason, last good refresh), recent submissions and their status, and listing images. The first part, the **editor queue**, is built (`app/src/pages/admin/index.astro`); the enrichment failures and images come next. The page is a static asset and holds no data: it asks `GET /api/admin/queue`, and on 401 offers the site's own sign-in dialog (`Layout.astro`), which returns to `/admin/`; on 403 it says the account isn't allowed, or is suspended. `[Proposed — unconfirmed]`
- **Editor queue** (built; `worker/src/admin/`, contract in `app/src/lib/adminQueue.ts`, shared by the page and the Worker). Everything below is `[Proposed — unconfirmed]` unless it says it is the author's decision:
  - **Who may use it.** A signed-in account for which `can(subject, 'editor:curate')` holds (`worker/src/permissions.ts`, with the subject from `loadSubject` in `worker/src/auth/subject.ts`). As the engine stands, that is the `editor` role, the `ops` role with the `edit` ops scope, or `admin` or `owner` through the admin bypass. For every `/api/admin/*` request the Worker reads the session cookie (`resolveSessionFromRequest`, suspended accounts included so they can be told so), then: no valid session is 401 `unauthenticated`; a suspended account is 403 `account_suspended`; any other account without the permission is 403 `forbidden`. Only then does it match the route, so an unknown admin path answers 404 only to an editor. The editor is the session's DID and handle. Every answer is `no-store`. `[Proposed — unconfirmed]`
  - **Changes come only from the dashboard.** `POST` and `PATCH` must carry an `Origin` equal to the request's own origin (403 `cross_origin`; a missing `Origin` is refused too), and a JSON body (`application/json`, at most 8 KB). The session cookie is `SameSite=Lax` (`buildSessionCookie` in `worker/src/auth/session.ts`), so browsers don't send it on another site's `fetch` or form `POST`; the `Origin` check also covers a same-site but cross-origin page, which Lax doesn't (sibling subdomains of `scottkirvan.com` are the same site). A JSON body also can't come from a plain HTML form. `[Proposed — unconfirmed]`
  - `GET /api/admin/queue?view=&limit=&offset=` — `{ editor, view, total, offset, limit, submissions, categories, deploys }` (`editor` is `{ did, handle }`), read from D1 at request time. `view` is `needs_action` (the default) or `rejected` `[Proposed — unconfirmed]`; `limit` is 1–100 (default 50), `offset` 0 or more (400 `invalid_parameter` otherwise). `submissions` are newest first (`created_at`, then `id`). The `rejected` view lists every `unpublished` submission (reason `rejected`), so a rejection can be undone. The default view is every submission that needs a human:
    - `held` (reason `held`) and `autoqa_failed` (`autoqa_failed`), always;
    - a listed one (`LISTED_STATUSES`, with a `resource_id`) that the README doesn't list yet (`pending`): its `resources` row is missing, or still carries the submission's marks (`record_json -> '$.submission'`);
    - one whose name the submitter typed (`name_source = 'submitter'`, `typed_name`), unless rejected or in the README.

    Each is `QueueSubmission`: `id, name, nameSource, url` (as entered), `subjectUrl, category, description, status, statusDetail, resourceId, inReadme, reasons`, `autoqa` (autoQA's `outcome`: fork rules, Safety, blacklist), `scores` (the code review's bucket ids, labels and scores; D1 extracts them, so the Worker never parses the findings), `createdAt, updatedAt` and `history` (its `admin_actions`, oldest first). `categories` are the catalog's (`resources.category`), for the edit form. `deploys` says whether this Worker can start a deploy (below). The four reads are one D1 batch.
  - `POST /api/admin/submissions/:id/accept` — `held` or `autoqa_failed` becomes `published`, with `status_detail` cleared and `resource_id` set by autoQA's own rule: the catalog listing with the same subject key (not curation-rejected), else `makeResourceId(subject_url, name)`, computed with Web Crypto by `resourceIdFor` in `app/src/lib/resourceId.ts` (tested equal to `makeResourceId`). So the next deploy lists it exactly as one autoQA published, and a README entry takes it over under the same id (`mergeSubmittedEntries`). A listed one stays as it is and the acceptance is recorded (`{ confirmed: <status> }`), for example to confirm a typed name. `received`, `autoqa` and `unpublished` are 409 `invalid_status`. Accepting `autoqa_failed` when another submission of the resource is pending trips the pending-submission index: 409 `duplicate`, nothing recorded.
    - **Accepting `autoqa_failed`** keeps whatever `autoqa_json` autoQA left, which may be none (a stale claim) or a partial outcome (Safety `not_scanned`, blacklist `{ checked: false }`). No record is made up, so the listing's `submission.autoqa` says truthfully that autoQA didn't finish; the editor's acceptance and who made it are in `admin_actions`. Re-running autoQA is a separate thing (its `submission` input). `[Proposed — unconfirmed]`
  - `POST /api/admin/submissions/:id/reject` `{ "reason" }` — the reason is required (trimmed, lines joined, at most 500 characters; 400 `invalid_field` on `reason`). Any status but `unpublished` becomes `unpublished` with the reason in `status_detail` (the blacklist, the author's decision): pass 2 reads it (`REJECTIONS_SQL`), and a listed one leaves `LISTED_SQL`, so the next deploy takes it off the site. Rejecting a `received` or `autoqa` one is safe: autoQA's claim and verdict are guarded on those statuses. The audit record's `from` holds the prior `status`, `statusDetail` and `resourceId`, which an undo restores.
  - `POST /api/admin/submissions/:id/undo-reject` `[Proposed — unconfirmed]` (no body needed) — an `unpublished` submission gets back the `status`, `status_detail` and `resource_id` it had just before its rejection, so it leaves the blacklist (`REJECTIONS_SQL`) and is queued or listed again as it was. One rejected while autoQA was vetting it (`autoqa`) goes back to `received`, with no `status_detail`, because that autoQA run has ended; autoQA then vets it again (`undoTarget` in `app/src/lib/adminQueue.ts`). The prior state is read from the latest `submission_reject` row in `admin_actions` for the submission (`created_at`, then `rowid`), never guessed: without one, or with one whose `from` names no status, it is 409 `rejection_not_found` and nothing changes. A record written before rejections kept `resourceId` leaves the row's `resource_id`, which reject never changes. Any other status is 409 `invalid_status`, so only the latest rejection can be undone. The update is guarded on `status = 'unpublished'` and the `updated_at` the Worker read (409 `conflict`); restoring a pending status while another submission of the resource is pending trips the pending-submission index (409 `duplicate`, nothing recorded). A restored listed status starts a deploy, as an accept does.
  - `PATCH /api/admin/submissions/:id` `{ "name"?, "description"?, "category"? }` — at least one; any other field is 400 `invalid_field`. The rules are the form's (`parseSubmissionEdit`): single-line text, `name` up to 100 characters, `description` up to 300 with its lines joined (`SUBMISSION_LIMITS`, `characterCount`, `joinLines` in `app/src/lib/submissionForm.ts`), and `category` one of the catalog's. A GitHub-derived name can be changed too; `name_source` keeps saying where the submitted name came from. `resource_id` never changes. The update is guarded on the `updated_at` the Worker read (409 `conflict` if the row changed meanwhile); an edit that changes nothing records nothing.
  - **Answers.** Each change answers `ActionResult`: `{ submission, inQueue, deploy }`. 404 `not_found` for an unknown id. The change and its `admin_actions` row are one D1 batch, and the row is written only if the change landed (its `INSERT … SELECT … WHERE EXISTS` checks the new state and the `updated_at` just set).
  - **Audit.** `admin_actions` (rebuilt by `0009_admin_actions_actor.sql`, §4): `actor_did` and `actor_handle` from the session (the handle as the session holds it, or null), `action` `submission_accept`, `submission_reject`, `submission_undo_reject` or `submission_edit`, `target_id` the submission id, `detail_json` what changed (`from`/`to` status, the reason, or each edited field's `from` and `to`; an undo's `to` is the restored `status`, `statusDetail` and `resourceId`, and `rejection` names the undone record's `createdAt` and `actorDid`), `created_at`.
  - **Reaching the site.** A deploy is what puts D1's submissions on the static site. After an accept that publishes, a reject of a listed one, an undo that restores a listed one, or an edit of a listed one, the Worker starts `deploy.yml` (`workflow_dispatch`, `enrich_mode=incremental`, `deploy_target` its own `SITE_ENV`) with the refresh GitHub App (§5; `worker/src/admin/deploy.ts`); that is the only way it starts a deploy. Production dispatches from `main`. Staging dispatches from `DEPLOY_REF`, the branch its own deploy came from (`wrangler deploy --var DEPLOY_REF:$GITHUB_REF_NAME` in `deploy.yml`), so a branch under test stays on staging. `deploy` is `started`, `not_needed`, `not_configured` (no App secrets, or staging with no `DEPLOY_REF`) or `failed` with a message. The change is saved either way, and the dashboard says it shows on the site when the deploy finishes, or at the next deploy.
  - **CPU** (`worker/test/adminCpu.test.ts`, 50 replays each in workerd, D1 answering from memory, so the figure is Worker CPU): a page of 100 queued submissions, each with a full code review in `autoqa_json`, with the session cookie verified and the subject loaded and checked, measured 1.3 ms mean (3 ms at most); an accept that starts a deploy with a cached installation token, 0.3 ms; the first dispatch in an isolate also signs an App JWT (about 2 ms, as `previewCpu.test.ts` measured for the submission App).
- `POST /api/admin/images` / `DELETE /api/admin/images/:id` — Add or remove an image on any listing. It takes effect immediately; there's no approval step. The browser compresses the image to WebP before upload; the Worker only validates type and size, keeping within the 10 ms CPU limit.
- `POST /api/admin/refresh` — Re-enriches one listing by starting the enrichment workflow in `single` mode. Replaces the Stage 1 `localStorage` PAT and its Refresh button. The workflow is started by the refresh GitHub App (§5).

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
- `POST /api/author/listings/:id` — *(Verified Author only)* Writes `org.awesomeunreal.authorMeta` to PDS + D1 (supports selecting existing repo/README images or optional compressed WebP uploads to R2 with max 5 images / 2 MB guardrails; uploads are stored in `resource_images`, the same table admins use).

---

## 4. D1 Database Schema (SQLite)

```sql
-- 1. Enriched Catalog (synced from Data Fork + GitHub)
-- One row per Stage 1 CatalogResource. record_json holds the record as the site shows it
-- (catalog.json after the app's curation and normalization), so a new catalog field needs
-- no migration. catalog_order is the record's position in the catalog (the README order),
-- and search_json the text the app's search matches. The catalog load writes these three.
-- Every other column is a VIRTUAL generated column derived from them (computed on read,
-- never stored) for the filters, sorts, search and integrity rules of the Stage 2 API. A new filter or sort adds one with
-- ALTER TABLE ADD COLUMN, which SQLite allows for VIRTUAL columns.
CREATE TABLE resources (
  id TEXT NOT NULL PRIMARY KEY      -- a PRIMARY KEY can't be generated, so the CHECK ties it to record_json
    CHECK (id IS record_json ->> '$.id'),
  record_json TEXT NOT NULL
    CHECK (json_valid(record_json) AND json_type(record_json) = 'object'),
  catalog_order REAL NOT NULL DEFAULT 0, -- only its order relative to other rows matters
  search_json TEXT NOT NULL DEFAULT '{}' -- catalogSearchFields(record) from app/src/lib/catalogSearch.ts
    CHECK (json_valid(search_json) AND json_type(search_json) = 'object'),
  subject_url TEXT AS (record_json ->> '$.subjectUrl') NOT NULL UNIQUE,
  name TEXT AS (record_json ->> '$.name') NOT NULL,
  description TEXT AS (record_json ->> '$.description'),
  topics_json TEXT AS (record_json -> '$.topics'),
  category TEXT AS (record_json ->> '$.category') NOT NULL,
  category_slug TEXT AS (record_json ->> '$.categorySlug') NOT NULL,
  category_group TEXT AS (record_json ->> '$.categoryGroup'),
  category_group_slug TEXT AS (record_json ->> '$.categoryGroupSlug'),
  source_type TEXT AS (record_json ->> '$.sourceType') NOT NULL
    CHECK (source_type IN ('github', 'external')),
  author TEXT AS (coalesce(nullif(record_json ->> '$.upluginMeta.createdBy', ''), record_json ->> '$.githubOwner')),
  ue_versions_json TEXT AS (record_json -> '$.ueVersions') NOT NULL, -- ?ue= matches with json_each
  license TEXT AS (record_json ->> '$.license'),
  module_type TEXT AS (record_json ->> '$.moduleType') NOT NULL
    CHECK (module_type IN ('runtime', 'editor', 'both', 'unknown')),
  is_staging INTEGER AS (coalesce(record_json ->> '$.isStaging', 0)) NOT NULL,
  is_fork INTEGER AS (coalesce(record_json ->> '$.isFork', 0)) NOT NULL,
  is_archived INTEGER AS (record_json ->> '$.isArchived') NOT NULL,
  github_stars INTEGER AS (record_json ->> '$.githubStars') NOT NULL,
  github_forks INTEGER AS (coalesce(record_json ->> '$.githubForks', 0)) NOT NULL,
  is_sponsorable INTEGER AS (coalesce(json_array_length(record_json, '$.fundingLinks'), 0) > 0) NOT NULL,
  stars_last_year INTEGER AS (record_json ->> '$.starsLastYear'), -- NULL = not fetched
  last_pushed_at TEXT AS (record_json ->> '$.lastPushedAt'),
  default_branch_committed_at TEXT AS (record_json ->> '$.defaultBranchCommittedAt'),
  repo_created_at TEXT AS (record_json ->> '$.repoCreatedAt'),
  enrichment_status TEXT AS (coalesce(record_json ->> '$.enrichmentStatus', 'ok')) NOT NULL
    CHECK (enrichment_status IN ('ok', 'rate_limited', 'not_found', 'error')),
  curation_status TEXT AS (record_json ->> '$.curation.status'), -- 'rejected' is hidden from the API
  updated_at TEXT AS (record_json ->> '$.updatedAt') NOT NULL,
  search_name TEXT AS (search_json ->> '$.name'),  -- this and each search_ column below: one resources_fts column
  search_desc TEXT AS (search_json ->> '$.desc'),
  search_owner TEXT AS (search_json ->> '$.owner'),
  search_author TEXT AS (search_json ->> '$.author'),
  search_contributors TEXT AS (search_json ->> '$.contributors'),
  search_topics TEXT AS (search_json ->> '$.topics'),
  search_category TEXT AS (search_json ->> '$.categoryName'),
  search_category_group TEXT AS (search_json ->> '$.categoryGroupName')
);

-- Search for GET /api/catalog?q= (external-content FTS5 over resources). Its columns hold the
-- app's own lowercased search text, and the case-sensitive trigram tokenizer matches any
-- substring of one column exactly, as the app's search matches a lowercased query.
-- The catalog load keeps it in step, writing entries only for the rows it changes ('rebuild' would rewrite them all).
CREATE VIRTUAL TABLE resources_fts USING fts5(
  search_name, search_desc, search_owner, search_author, search_contributors, search_topics,
  search_category, search_category_group,
  content='resources', content_rowid='rowid', tokenize='trigram case_sensitive 1'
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
-- One row per submission, from intake to the Data Fork PR's outcome (au_vetting.md).
CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  submitter_did TEXT,               -- Stage 3 (atproto login); NULL in Stage 2
  name TEXT NOT NULL,
  name_source TEXT NOT NULL         -- where name came from; the editor queue flags 'submitter' (typed, not from GitHub)
    CHECK (name_source IN ('github', 'url_path', 'submitter')),
  description TEXT NOT NULL,
  submitted_url TEXT NOT NULL,      -- as entered
  subject_url TEXT NOT NULL,        -- normalizeSubjectUrl from app/src/lib/subjectUrl.ts, as resources.subject_url
  subject_key TEXT AS (CASE WHEN subject_url LIKE 'https://github.com/%' THEN lower(subject_url) ELSE subject_url END) VIRTUAL, -- duplicates compare this: GitHub owner and repo names are case-insensitive
  category TEXT NOT NULL,           -- a catalog category name, as resources.category
  status TEXT NOT NULL
    CHECK (status IN ('received', 'autoqa', 'autoqa_failed', 'published', 'held', 'handed_off', 'pr_opened', 'merged', 'pr_rejected', 'upstream_pr', 'unpublished')),
  status_detail TEXT,               -- why it was held, failed or unpublished
  autoqa_run_id INTEGER,            -- the GitHub Actions run vetting it
  autoqa_json TEXT                  -- autoQA's outcome and code review (AutoqaRecord in app/src/lib/submittedListings.ts)
    CHECK (autoqa_json IS NULL OR (json_valid(autoqa_json) AND json_type(autoqa_json) = 'object')),
  resource_id TEXT,                 -- the listing it published as (not a foreign key, so the row outlives it)
  fork_pr_number INTEGER,
  upstream_pr_number INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- At most one pending submission per URL: every status before the outcome is settled.
CREATE UNIQUE INDEX idx_submissions_pending_subject ON submissions(subject_key)
  WHERE status IN ('received', 'autoqa', 'published', 'held', 'handed_off', 'pr_opened');
-- Webhook events find their submission by fork PR number.
CREATE INDEX idx_submissions_fork_pr ON submissions(fork_pr_number);

-- Listing images, stored in R2. Admins and editors add them in Stage 2; verified authors in Stage 3.
CREATE TABLE resource_images (
  id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL UNIQUE,      -- e.g. 'images/<resource_id>/<id>.webp'
  alt_text TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL,        -- Stage 2: Cloudflare Access email; Stage 3: author DID
  created_at TEXT NOT NULL
);
CREATE INDEX idx_resource_images_resource ON resource_images(resource_id, sort_order);

-- R2 objects awaiting deletion. The catalog load queues a removed resource's image keys
-- here in the transaction that deletes it, deletes the objects once that commits, then
-- clears the keys; a run that stops in between is finished by the next. An image key must
-- never be reused, or a queued delete could remove the new object.
CREATE TABLE r2_pending_deletes (
  r2_key TEXT NOT NULL PRIMARY KEY,
  queued_at TEXT NOT NULL
) WITHOUT ROWID;                    -- one b-tree, so each queued key is one row written

-- Who changed what in the admin dashboard.
CREATE TABLE admin_actions (
  id TEXT PRIMARY KEY,
  actor_did TEXT NOT NULL,          -- the signed-in account whose permission allowed the change
  actor_handle TEXT,                -- its handle at the time, if known
  action TEXT NOT NULL,             -- e.g. 'submission_accept' | 'submission_reject' | 'submission_edit'
  target_id TEXT,                   -- submission, resource or image id
  detail_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_admin_actions_created ON admin_actions(created_at DESC);

-- The read API's cache generation: one row, bumped by every write to resources or
-- resource_images. The Worker puts it in each cache key, so changed data gets a new key.
-- The catalog load changes resources_fts only with its row, in one transaction, so it is covered.
CREATE TABLE cache_generation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL
);
CREATE TRIGGER resources_insert_bumps_cache AFTER INSERT ON resources BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resources_update_bumps_cache AFTER UPDATE ON resources BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resources_delete_bumps_cache AFTER DELETE ON resources BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resource_images_insert_bumps_cache AFTER INSERT ON resource_images BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resource_images_update_bumps_cache AFTER UPDATE ON resource_images BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;
CREATE TRIGGER resource_images_delete_bumps_cache AFTER DELETE ON resource_images BEGIN INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1; END;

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
  ue_versions_json TEXT,            -- images live in resource_images, not here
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

**`resources` notes.** Storing each record as JSON with the API's columns derived from it is Scott's decision. The details below are `[Proposed — unconfirmed]`:
- The loader writes only `id`, `record_json` and `catalog_order`, upserting with `INSERT ... ON CONFLICT(id) DO UPDATE SET record_json = excluded.record_json, catalog_order = excluded.catalog_order WHERE resources.record_json IS NOT excluded.record_json`. That keeps the row's `rowid` (which `resources_fts` uses) and its `resource_images`. Writing a derived column directly is an error.
- `catalog_order` keeps the rows in catalog (README) order; only its order relative to other rows matters. To write as few rows as possible, the loader keeps the longest run of rows whose stored values already increase in the new order and places every other row between its neighbours (a `REAL`, so there is always room; if repeated placing ever exhausts a gap, every row is renumbered). Removing a record rewrites no other row; inserting or moving one rewrites only that row. A row whose record is unchanged but whose position must change gets `UPDATE resources SET catalog_order = ...` alone, with no search-index writes. `[Proposed — unconfirmed]`
- Derived columns are `VIRTUAL`, not `STORED`, so nothing is stored twice. A `STORED` column can't be added later with `ALTER TABLE ADD COLUMN` ([SQLite: Generated Columns](https://www.sqlite.org/gencol.html)).
- Optional fields whose absence has a documented meaning read as that meaning: `isStaging` and `isFork` as `0`, `enrichmentStatus` as `'ok'`. Other absent optional fields read as `NULL`.
- `r2_pending_deletes` is an outbox for R2 deletes: the catalog load queues a removed resource's image keys in the transaction that deletes it, deletes the objects after the commit, then clears the keys (§6 item 4). Its name, columns and `WITHOUT ROWID` are `[Proposed — unconfirmed]`.
- The only index on `resources` is the `subject_url` uniqueness. The catalog is small enough to scan, and on D1 every index adds a row written on each upsert that touches it ([D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)), against the Free plan's daily limit. Add an index on a derived column when a query needs one.
- The migrations, run in order, must leave exactly the Stage 2 statements above; `worker/test/schemaSpec.test.ts` fails if they drift apart. `0001_stage2.sql` is applied to the production and staging databases and is never edited. A later migration may hold only `CREATE` statements and table rebuilds (`ALTER TABLE … RENAME TO`, `INSERT INTO … SELECT`, `DROP TABLE`), since SQLite can't change a `CHECK` in place ([ALTER TABLE](https://www.sqlite.org/lang_altertable.html)). D1 records each applied file in `d1_migrations` and applies only the ones not recorded ([D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)).
- `0003_submission_pipeline.sql` rebuilds `submissions` with the pipeline's statuses and the columns autoQA and the handoff need (`status_detail`, `autoqa_run_id`, `resource_id`) and `subject_key`, which the pending-submission index now covers (§3), copying any existing rows (`worker/test/d1Schema.test.ts` applies it to a database that ran only `0001` and holds rows). `[Proposed — unconfirmed]`
- The blacklist is `submissions` itself, by the author's decision: a row with `status = 'unpublished'` is an editor's rejection, with its reason in `status_detail` (§3, "Blacklist"). It needs no table or column of its own.
- `0007_submission_autoqa.sql` rebuilds `submissions` again to add `autoqa_json`, autoQA's outcome and code review (§3, "autoQA"), a JSON object or `NULL`. Rows from before it are copied with `NULL`, including the `received` ones, which autoQA then vets (`d1Schema.test.ts` applies it to a database that ran `0001`–`0006` and holds submissions). `[Proposed — unconfirmed]`
- `0009_admin_actions_actor.sql` rebuilds `admin_actions` to name the actor by account DID (`actor_did`, required) and handle (`actor_handle`), since site permissions decide who may use the dashboard; `actor_email` goes. Nothing before it wrote the table, so it copies rows with no DID, and any row would fail `NOT NULL` and stop the migration rather than lose its actor (`d1Schema.test.ts` checks both). `[Proposed — unconfirmed]`
- `0004_submission_name_source.sql` rebuilds `submissions` again to add `name_source` (§3, "Who names it"): `github`, `url_path` or `submitter`, the last flagging a typed name for the editor queue. Rows from before it are copied as `submitter`, since every earlier name was typed (`d1Schema.test.ts` applies it to a database that ran `0001`–`0003` and holds pipeline rows). `[Proposed — unconfirmed]`
- The read API's additions `[Proposed — unconfirmed]`:
  - `author`, `github_forks`, `is_sponsorable` and `curation_status` carry the fields the app's catalog page filters and sorts on. `author` is the app's: the plugin descriptor's `createdBy`, else the owner.
  - `search_json` holds the app's own search text for the record: `catalogSearchFields` from `app/src/lib/catalogSearch.ts`, which the catalog page also uses, gives one JavaScript-lowercased string per searched field, with topics and non-bot contributors joined by commas. The loader writes it with the record and rewrites it whenever it differs from what the app derives now, even if the record didn't change. The `search_*` columns are its fields, and `resources_fts` indexes them with the trigram tokenizer, `case_sensitive 1`. The Worker lowercases `q` with the app's own `normalizeCatalogQuery`, so an exact substring match on one column is the app's match, Unicode case, commas and quotes included. A trigram query needs at least three characters ([SQLite FTS5 §4.3.4](https://www.sqlite.org/fts5.html#the_trigram_tokenizer)); shorter ones use `GLOB`, case-sensitive like the index, on the same columns.
  - `cache_generation` and its triggers version the edge cache: any write to `resources` or `resource_images` bumps it. The catalog load writes a row's `resources_fts` entries in the same transaction as the row, so the row's trigger covers them and the bump commits with them. A direct write to `resources_fts` alone, such as a manual `rebuild`, fires no trigger (a virtual table can't have one); follow it with `INSERT INTO cache_generation (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1`.
  - The loader stores each record as the site shows it: it passes `catalog.json`'s resources through the app's own `siteResources` (`app/src/lib/catalog.ts`), which applies `app/src/data/curation.json`, normalizes `ueVersions` and overlays saved code reviews. Rejected records are stored too, with their `curation`, so a rejection keeps the row and its images; the API hides them from the catalog, the resource routes and the image route, as the site has no page for them. Because the loader imports the app's TypeScript, `npm run load-catalog` runs it with `tsx`.

---

## 5. Secrets & Configuration (`wrangler.jsonc`)

- **Account and plan:** the Cloudflare account that already holds the `scottkirvan.com` zone and `report-relay`, on the **Workers Free plan** (§7 limits apply).
- **Address:** `https://awesomeunreal.scottkirvan.com`, as a Worker custom domain on the `scottkirvan.com` zone. The app is at `/` and the docs at `/docs/`. Keep the base URL a single config value feeding Astro `site`/`base`, the PWA manifest, the docs base, Turnstile hostnames, the webhook URL and absolute URLs in `llms.txt` and RSS, so a later move is one change. The address may change again before v1. When it does, keep the old hostname as a Cloudflare route that 301-redirects to the new one, so installed PWAs and feed subscribers follow.
  - **Where it lives:** `site-address.mjs` at the repo root holds the origin, app base and docs base of each environment: `production` (`https://awesomeunreal.scottkirvan.com`) and `staging` (`https://staging.awesomeunreal.scottkirvan.com`), both with the app at `/` and the docs at `/docs/`. Astro (`site`, `base`, manifest, service worker), VitePress (`base`), the app's docs links, `llms.txt` and RSS (rendered at build time), the asset staging (`npm run stage`), `npm run check-deploy-config` and `code-review.yml` all read it. `[Proposed — unconfirmed]`
  - **Choosing the environment:** builds and scripts use `SITE_ENV` (`production` or `staging`). Unset means production, so plain `npm run build` and the tests are unchanged; any other value, including an empty one, fails the build. The Worker gets its environment from the `SITE_ENV` var of its wrangler environment, and the dynamic RSS feed uses that environment's app address. `[Proposed — unconfirmed]`
  - **Builds record their environment:** the app build (an Astro `astro:build:done` hook) and the docs build (VitePress `buildEnd`) each write `site-environment.json` (`{"environment": "…"}`, nothing else) into their output, through `build-environment.mjs` at the repo root. `npm run stage` refuses, staging nothing, when either build's record is missing or names another environment than `SITE_ENV`, and says to rebuild with the right `SITE_ENV`. The records are copied into the staged assets, so they're served at `/site-environment.json` and `/docs/site-environment.json`. `[Proposed — unconfirmed]`
- **Staging (sandbox for testing branches):** the wrangler environment `staging` in `worker/wrangler.jsonc` (`wrangler … --env staging`), on the same account. It's its own Worker, `awesome-unreal-staging`, at the custom domain `staging.awesomeunreal.scottkirvan.com`, with its own D1 database `awesome-unreal-staging` (`DB`) and R2 bucket `awesome-unreal-images-staging` (`BUCKET`), no `workers.dev` or preview URLs, and observability off. `[Proposed — unconfirmed]`
  - Per [Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/) and [configuration](https://developers.cloudflare.com/workers/wrangler/configuration/#environments): `routes`, `workers_dev`, `preview_urls`, `observability`, `assets` and `name` are inheritable, so the staging environment sets its own route and repeats the other three, which would otherwise come from production; `vars` and bindings aren't inherited, so it declares its own `vars`, `d1_databases` and `r2_buckets`. A custom domain on a multi-level subdomain gets its own certificate ([custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)); the hostname must have no CNAME record before the first deploy.
  - `wrangler types` types the bindings of every environment by default ([`wrangler types`](https://developers.cloudflare.com/workers/wrangler/commands/workers/)), so `worker-configuration.d.ts` types `SITE_ENV` as `"staging" | "production"`.
  - `worker/test/deployConfig.test.ts` checks both environments: each one's only route is the custom domain of its `site-address.mjs` address, it sets `SITE_ENV` to itself, and no two share a Worker, route, database or bucket.
- **Bindings (Stage 2):** `ASSETS` (the combined app and docs build), `DB` (D1), `BUCKET` (R2, images), a `ratelimits` binding for write routes, and Turnstile (secret only, no binding). Who may use the admin routes is in D1 (§3), so it needs no binding or var. Stage 3 adds `KV` and `JETSTREAM_DO`.
- **Plain vars:** `TURNSTILE_SITE_KEY` (public), the Data Fork's `owner/repo`, and the fork's live branch (`main`). Both GitHub Apps' client IDs are optional secrets (below), so the two Apps are configured the same way.
  - **`DEPLOY_REF`** `[Proposed — unconfirmed]`: not in the config; `deploy.yml` adds it to the deployed Worker (`wrangler deploy --var DEPLOY_REF:$GITHUB_REF_NAME`, which joins the config's vars, as the dry run shows). Staging's editor queue starts its deploys from that branch; production always uses `main`.
  - **Who gets into the editor queue** `[Proposed — unconfirmed]`: an account's roles, in D1. Today only `maintainer` is granted by code (linking a GitHub account that owns a listed repository, `worker/src/auth/githubOAuth.ts`); `editor`, `ops` with its scopes, `admin` and `owner` are granted by hand with an `INSERT` into `role_grants` (and `ops_scopes`), for example `npx wrangler d1 execute DB --remote --command "INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES ('did:plc:…', 'editor', 'did:plc:<granter>', '<ISO time>')"` in `worker/`, with `--env staging` for staging. The account must have signed in once, so it has an `accounts` row. `admin:manage_roles` exists in the engine but no route uses it yet.
  - **Turnstile:** each environment has its own Managed-mode widget ("Awesome Unreal" for `awesomeunreal.scottkirvan.com`, "Awesome Unreal (staging)" for `staging.awesomeunreal.scottkirvan.com`), so each has its own secret and analytics. Its sitekey is that environment's `TURNSTILE_SITE_KEY` in `worker/wrangler.jsonc`, and its secret is `TURNSTILE_SECRET_KEY` (`wrangler secret put TURNSTILE_SECRET_KEY`, and the same with `--env staging`). A site key and a secret only work as a pair. Without `TURNSTILE_SECRET_KEY` the Worker deploys and runs, and `POST /api/submissions` answers every request with 503 `not_configured`.
  - Locally, `worker/.dev.vars` (ignored by git) holds Cloudflare's test keys ([testing](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)), because a real widget renders only on its own hostname: `TURNSTILE_SITE_KEY=1x00000000000000000000AA` (always passes; `wrangler dev` lets `.dev.vars` override `vars`) and `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA` (always passes); `2x0000000000000000000000000000000AA` always fails and `3x0000000000000000000000000000000AA` answers `timeout-or-duplicate`. `npm run types` and `npm run typecheck` pass `--env-file types.env` (an empty, committed file) to `wrangler types`, so a `.dev.vars` never changes the generated types: Wrangler reads `.dev.vars` only when no env file is given (`getVarsForDev` in Wrangler 4.176.0; the [command reference](https://developers.cloudflare.com/workers/wrangler/commands/workers/) documents `--env-file` but not this interaction), and `worker/test/typesCheck.test.ts` checks it with a real `.dev.vars`. Declaring the secret in `secrets.required` instead would make `wrangler deploy` fail without it and stop `wrangler dev` loading undeclared `.dev.vars` keys ([secrets](https://developers.cloudflare.com/workers/configuration/secrets/)), so the optional secret is typed in `SubmissionEnv`, as that page advises for optional secrets.
  - **Rate limit** `[Proposed — unconfirmed]`: `SUBMISSION_RATE_LIMITER`, 5 submissions a minute per `CF-Connecting-IP` and Cloudflare location ([Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/): counters are per location, and `period` is 10 or 60 seconds), namespace `1103` in production and `1104` in staging, apart from MCP's `1101`/`1102` and `report-relay`'s `3810`/`3811`. Cloudflare advises against IP keys, but an anonymous form has no other client identity. Every request counts, including refused ones.
  - **Preview rate limit** `[Proposed — unconfirmed]`: `PREVIEW_RATE_LIMITER`, 30 previews a minute per `CF-Connecting-IP` and Cloudflare location, namespace `1107` in production and `1108` in staging, apart from the submission, MCP and OAuth namespaces (`1101`–`1106`). The form asks once the URL has stopped changing for 400 ms. Every request counts, including refused ones.
- **Secrets (`wrangler secret put`; locally in `.dev.vars`, never committed):**
  - `GITHUB_APP_PRIVATE_KEY`: for a **new GitHub App just for AwesomeUnreal**, separate from `report-relay`'s. A GitHub App's permissions apply to every repo it's installed on, so sharing one would give `report-relay`'s App write access to code. It's installed only on `ScottKirvan/awesome-unreal`, with Contents read/write. GitHub requires that permission to send a `repository_dispatch` event, even though the App never edits files there. It needs no Pull requests permission, because the Data Fork opens its own PRs (§3). `[Proposed — unconfirmed]` The autoQA workflow uses it to send the `submission v1` handoff, so its key may live as a GitHub Actions secret rather than a Worker secret. Reuse `report-relay`'s GitHub App auth code (JWT signing, `pemToPkcs8`, installation-token exchange).
  - **In the Worker** `[Proposed — unconfirmed]`: intake and `GET /api/submissions/preview` read repository metadata with the same App, from two required Worker secrets, `GITHUB_APP_CLIENT_ID` (the JWT's `iss`; GitHub recommends the client ID over the App ID, [Generating a JWT](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app)) and `GITHUB_APP_PRIVATE_KEY` (`wrangler secret put …`, and the same with `--env staging`). Without both, the preview and intake refuse with 503 `not_configured` (§3); running the Worker locally needs both in `worker/.dev.vars` too. `worker/src/github.ts` reuses `report-relay`'s `createAppJwt` and `pemToPkcs8` (`ScottKirvan/report-relay`, `src/github.ts` at `18c0eb3`) and its exchange: `GET /repos/ScottKirvan/awesome-unreal/installation`, then `POST /app/installations/{id}/access_tokens` narrowed to that repository and `metadata: read` ([Generating an installation access token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)). The token is kept in the isolate until five minutes before its `expires_at`. Turning the App on is only setting the two secrets: `worker/test/github.test.ts` and `submissionsApi.test.ts` run the exchange against a stubbed GitHub that verifies the JWT's RS256 signature against the key's public half.
  - `GITHUB_REFRESH_APP_PRIVATE_KEY`: for a second GitHub App, installed only on `ScottKirvan/AwesomeUnreal`, whose only permission is Actions read/write. `POST /api/admin/refresh` uses it to start the enrichment workflow. A separate App keeps the submission App from gaining write access to this repo's code, because an App's permissions apply to every repo it's installed on. Both Apps use the same auth module, with different keys and client IDs.
    - **Built for the editor queue** `[Proposed — unconfirmed]`: two optional Worker secrets named like the submission App's, `GITHUB_REFRESH_APP_CLIENT_ID` (the App's client ID, the JWT's `iss`) and `GITHUB_REFRESH_APP_PRIVATE_KEY` (`wrangler secret put …`, and the same with `--env staging`). `worker/src/admin/deploy.ts` uses `worker/src/github.ts`'s App auth: `GET /repos/ScottKirvan/AwesomeUnreal/installation`, then an installation token narrowed to `AwesomeUnreal` and `actions: write`, kept per App and repository until five minutes before it expires, then `POST /repos/ScottKirvan/AwesomeUnreal/actions/workflows/deploy.yml/dispatches` ([Create a workflow dispatch event](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event); GitHub Apps need Actions write for it, [permissions required for GitHub Apps](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps#repository-permissions-for-actions)). Without both secrets the queue still saves every change and says it shows on the site at the next deploy.
    - Creating it: GitHub › Settings › Developer settings › GitHub Apps › New GitHub App; no webhook; Repository permissions › Actions: Read and write (Metadata: read is added automatically), nothing else; "Only on this account". Install it only on `ScottKirvan/AwesomeUnreal`. Copy its Client ID and generate a private key; `wrangler secret put GITHUB_REFRESH_APP_CLIENT_ID` and `wrangler secret put GITHUB_REFRESH_APP_PRIVATE_KEY` in `worker/`, then the same with `--env staging`.
  - `GITHUB_WEBHOOK_SECRET`
  - `TURNSTILE_SECRET_KEY`
  - *(Stage 3)* `ATPROTO_OAUTH_JWK` (confidential client key for ATProto OAuth)
- **Deploy credentials (GitHub Actions secrets, not Worker secrets):** `CLOUDFLARE_API_TOKEN`, scoped to Workers, D1 and R2 edit on this account, and `CLOUDFLARE_ACCOUNT_ID`. Until both are set, the deploy workflow skips the Cloudflare job with a notice, so nothing deploys (§6 item 4).
  - Token permissions `[Proposed — unconfirmed]`: Account › Workers Scripts › Edit, Account › D1 › Edit and Account › Workers R2 Storage › Edit on this account, and Zone › Workers Routes › Edit on `scottkirvan.com`. That's the [Edit Cloudflare Workers template](https://developers.cloudflare.com/fundamentals/api/reference/template/)'s script, R2 and routes permissions, without its KV and Tail, plus D1. Cloudflare's [custom domains page](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) doesn't say which token permission attaches a custom domain; Workers Routes Edit is assumed and unverified until the first deploy.
- **Worker config:** production's only route is the custom domain `awesomeunreal.scottkirvan.com` (`routes` with `custom_domain: true`), and staging's is `staging.awesomeunreal.scottkirvan.com`, each with `workers_dev` and `preview_urls` off, so each environment has one public address. `worker/test/deployConfig.test.ts` fails if a route differs from `site-address.mjs`. Workers Logs is on in both environments with request (invocation) logs (`"observability": { "enabled": true, "head_sampling_rate": 1, "redact_query_string": true, "logs": { "enabled": true, "invocation_logs": true } }`), which the author chose (§7, "Logs and privacy"); each environment sets it, since environments don't inherit it, and Cloudflare turns it on by default for new Workers ([configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)).
- **D1 database ID:** each environment's `DB` entry in `worker/wrangler.jsonc` has its database's `database_id`. A deploy without one would make `wrangler deploy` create a new database ([automatic provisioning](https://developers.cloudflare.com/workers/wrangler/configuration/)), so the deploy job runs `npm run check-deploy-config` (`worker/scripts/check-deploy-config.mjs`, with `--env staging` for staging) first, and it fails before anything remote runs. The same check fails when the build's `SITE_ENV` and the wrangler environment's `SITE_ENV` var disagree, when the staged app or docs build (`site-environment.json` in the assets directory) was built for another environment or isn't staged, or when production is deployed from any ref but `refs/heads/main`.
- **Cron Trigger:** none in Stage 2. Enrichment already runs in GitHub Actions: four sliced runs a day (`deploy.yml`, `30 */6 * * *`, `enrich.ts --mode slice`), each refreshing the stalest quarter of the catalog, plus `repository_dispatch` from the fork. autoQA's hourly pick-up is a GitHub Actions schedule too (`autoqa.yml`, §3). A Worker can't do the enrichment itself on the Free plan (see §7), so a Worker cron would only duplicate the Actions schedule. In Stage 3, add one cron for the Jetstream Durable Object health check.

---

## 6. Stage 2 Handoff Checklist (Implementation Scope)

For any agent implementing **Stage 2** before Stage 3 (`atproto` OAuth / Jetstream). The agent brief is [`stage2_brief.md`](stage2_brief.md).

1. **Current Stage 1 Baseline:**
   - Frontend & enrichment live in `app/` (Astro static PWA, output `app/dist/`). Stage 1 built it for GitHub Pages with `site: 'https://scottkirvan.github.io'` and `base: '/AwesomeUnreal/app'`. Since the cutover (item 3), `site-address.mjs` (§5) holds only the Cloudflare address, and `app/astro.config.mjs` derives `site`, `base` and the PWA manifest's `start_url`, `scope` and icon paths from it.
   - Stage 1's live address was `https://www.scottkirvan.com/AwesomeUnreal/app/`. The user site `ScottKirvan/ScottKirvan.github.io` has the custom domain `www.scottkirvan.com`, so `scottkirvan.github.io/AwesomeUnreal/...` 301-redirects there. Stage 1 installs of the PWA are bound to the `www.scottkirvan.com` origin and the `/AwesomeUnreal/app/` scope. `www` is a DNS-only CNAME on Cloudflare pointing to GitHub Pages, not proxied.
   - Enrichment (`app/scripts/enrich.ts`) runs in GitHub Actions and writes `app/public/catalog.json` and `readmes/*.html`; `npm run build` renders `llms.txt` and `feeds/*.xml` from the catalog. These are build outputs, not committed.
   - Data Fork is `ScottKirvan/awesome-unreal` (`main` branch; `master` mirrors upstream `insthync/awesome-unreal`). Its live workflows are `issue-to-pr.yml`, `vet-submission.yml`, `sync-upstream.yml`, `push-upstream.yml` and `notify-app.yml`, plus the `submit-resource.yml` Issue Form. They live only on the fork; this repo keeps no copy.
2. **Stage 2-Only Scope (Defer Stage 3):**
   - **Include in Stage 2:**
     - `wrangler.jsonc` (`ASSETS`, `DB`, `BUCKET`, the rate-limit binding, the custom domain);
     - D1 migration `0001_stage2.sql`: `resources` (with `resources_fts`), `submissions`, `resource_images`, `r2_pending_deletes`, `admin_actions` and `cache_generation`, as in §4, and `0003_submission_pipeline.sql`, which rebuilds `submissions` for the pipeline;
     - catalog rows loaded into D1 from the enrichment workflow. `catalog.json`, `llms.txt` and `readmes/<id>.html` ship as static assets with the site, so pages and data always come from the same run;
     - read endpoints: `GET /api/catalog`, `GET /api/resources/:id` (without the Stage 3 review and attestation fields), `GET /api/resources/:id/images`, `GET /feeds/rss.xml`, `GET /catalog.json`, `GET /llms.txt` and `POST /mcp`;
     - submission and webhook endpoints: `POST /api/submissions` with Turnstile and rate limits, and `POST /api/webhooks/github`;
     - the in-app submission form;
     - the admin dashboard and admin endpoints (§3), open to signed-in accounts whose site permissions allow `editor:curate` (the author's decision, in place of the Cloudflare Access allow-list first planned). The editor queue (`/admin/`, `GET /api/admin/queue`, accept, reject and edit) is built; images, `POST /api/admin/refresh`, the enrichment-failures view and retiring `settings.astro` are next;
     - the VitePress docs served at `/docs/` from the same deploy;
     - a deploy workflow (see item 4).
   - **Defer to Stage 3:**
     - `atproto` OAuth (`/oauth/*`) and `KV`;
     - the `JETSTREAM_DO` Durable Object;
     - the `reviews`, `code_reviews`, `stacks`, `profiles`, `watches`, `feeds` and permissions tables;
     - the `atproto` write endpoints;
     - `GET /api/submissions/mine` and `GET /api/ratings-summary`.
   - **Not in Stage 2:** `GET /api/news` and the news feed. Stage 2 is core functionality on Cloudflare; the news feed comes after.
   - **Temporary Stage 1 Admin PAT:** removed on 2026-12-28, before a replacement existed: the `/settings/` page and its PAT are gone, the plugin page's `Refresh Now (Admin)` and `Run Code Review (Admin)` buttons were removed, and the Badge Manager's Save to Repo stays hidden behind `__MISSING_ADMIN_GATE__` (shown only when `/api/me` reports the Worker's `editor:curate` decision; `app/src/lib/permissionDecisions.ts`). The whole member-badge feature, the Badge Manager included, is now hidden behind `BADGES_ENABLED` (`app/src/lib/badgeFeature.ts`; see CLAUDE.md, "Member badges (hidden)"). The buttons come back once the Worker starts a single plugin's refresh and code review behind the same site permissions (`cloudflare_worklist.md` §4); until then a single plugin's refresh or code review is started from GitHub Actions (`deploy.yml` with `enrich_mode: single`, or `code-review.yml`).
3. **Cutover from GitHub Pages:**
   - Stage 2 hosts the app and docs only on Cloudflare, at `https://awesomeunreal.scottkirvan.com` (app at `/`, docs at `/docs/`). `site`, `base` and every manifest path come from the one address in `site-address.mjs`.
   - **A clean break, by Scott's decision (pre-alpha):** the old addresses get no redirects and no replacement service worker, so there's nothing to maintain.
     - Old links and bookmarks under `www.scottkirvan.com/AwesomeUnreal/` (and `scottkirvan.github.io/AwesomeUnreal/`, which 301s there) 404 once this repo's GitHub Pages site is turned off.
     - Stage 1 installs of the PWA keep their old service worker and its cached app shell, bound to `https://www.scottkirvan.com/AwesomeUnreal/app/` (item 1). They don't move to the new address on their own; users reinstall from it. That's acceptable pre-alpha.
   - The deploy workflow is `deploy.yml` (renamed from `deploy-pages.yml`) and deploys only to Cloudflare. Its GitHub Pages build, artifact and deploy job are gone, and so are the `pages: write` and `id-token: write` permissions.
   - The last GitHub Pages deploy stays live, frozen, until Pages is turned off in this repo's settings. Scott does that by hand.
4. **Deploy pipeline:** the `cloudflare` job in `deploy.yml`. It:
   - enriches (reusing `enrich.ts --mode slice --schedule` for scheduled runs; see `enrichment.md`);
   - builds the app and the docs into one static-assets directory (app at `/`, docs at `/docs/`);
   - applies D1 migrations (`wrangler d1 migrations apply <db> --remote`);
   - loads the catalog rows into D1, writing only the rows that changed and deleting rows for entries no longer in the list. Never delete and re-insert every row: `resource_images` cascades from `resources`, so that would wipe the images. The loader is built; the workflow step runs, from `worker/`:

     ```sh
     npm run load-catalog -- --remote --catalog ../app/public/catalog.json
     ```

     The database is the `DB` binding (`--database` overrides it), and the R2 bucket is the `bucket_name` of the `BUCKET` binding in `worker/wrangler.jsonc`. `--env <name>` picks a wrangler environment: it's passed to every wrangler command the loader runs and used to read the bucket, so `--env staging` loads the staging database and bucket.

     How it works (`worker/scripts/catalog-load.mjs`, CLI `worker/scripts/load-catalog.mjs`) `[Proposed — unconfirmed]`:
     - It loads `catalog.json`'s resources as the site shows them (§4, `siteResources`). It reads `id, record_json, catalog_order` and the image keys with `wrangler d1 execute --json --command`, and writes only resources whose `JSON.stringify` text differs from the stored `record_json`, plus the fewest `catalog_order` rewrites that keep the rows in catalog order (§4). A run with nothing changed writes nothing. Measured locally on a 240-record catalog (`rows_written`): first load 1,200, of which 240 are `cache_generation` trigger bumps; reload with no change 0; one changed record 4 (3 without the trigger); one record moved 2 (1); one record without images removed 3 (2).
     - Each changed resource takes three statements: remove its old `resources_fts` entry, upsert the row, add the new entry. A resource that only moved takes one `UPDATE` of its `catalog_order`. Each is conditional on the row's current state, so replaying a plan is a no-op. `resources_fts` is never rebuilt, since a rebuild rewrites every row's entries against the Free plan's daily row-write limit.
     - Text goes into the SQL as hex literals (`CAST(X'…' AS TEXT)`), so record content can't end a literal or trip wrangler's statement splitter. Every statement must fit D1's 100,000-byte statement limit; a record that can't fails the run before anything is written. Hex doubles the text, and a record's upsert carries both its JSON and its search text (which repeats its name, description and other searched fields), so the two together can be up to about 49,900 bytes (the largest record in the live catalog on 2026-12-24 was 4,637 bytes).
     - All of a load's catalog statements go in one file, run with `wrangler d1 execute --file`: locally that is one D1 batch (one transaction), remotely D1's import, which returns the database to its original state if execution fails. So a load lands whole or not at all. The remote half rests on wrangler's own note when it runs an import; D1's docs don't state it, and it's unverified until the first remote run. Wrangler also warns that the database is unavailable to queries while an import runs; how long that is for a typical run is unmeasured.
     - Removing a resource goes through `r2_pending_deletes`. The transaction that deletes the row (and, by cascade, its `resource_images`) first copies its image keys into that table, so an image added since the loader read the database is queued too. Only after it commits does the loader delete those objects (`wrangler r2 object delete`) and then the queued rows. Every run starts by draining keys an earlier run left queued. So:
       - a failure before the commit changes nothing in the database or R2;
       - a failure after it leaves the keys queued, and the next run deletes them;
       - no `resource_images` row ever points at a deleted object, and no object is orphaned for good.
     - Deleting a key that's already gone counts as done. R2's docs don't say what a delete of a missing key returns: the [object delete API](https://developers.cloudflare.com/api/resources/r2/subresources/buckets/subresources/objects/methods/delete) documents only 200 and a generic 4XX, and the [error codes](https://developers.cloudflare.com/r2/api/error-codes/) list `NoSuchKey` as 404. Wrangler 4.176.0 treats any 404 from that API as success, and locally the CLI test deletes an already-gone key without error. That 404 handling would also hide a missing bucket, so the bucket must exist before the first load.
     - The target is `--local` (with `--persist-to` for tests) or `--remote`; nothing else differs. Runs must not overlap, so the workflow needs a `concurrency` group;
   - runs `wrangler deploy`.

   It uses the deploy credentials from §5 and runs on the existing triggers: push to `main`, the sliced schedule (four runs a day; reuse `enrich.ts --mode slice --schedule`), and `repository_dispatch` from the fork. Those deploy production. A manual **Run workflow** (`workflow_dispatch`) deploys staging (§5) by default, from any branch.

   How the workflow is built `[Proposed — unconfirmed]`:
   - **Deploy target.** The manual run's `deploy_target` input is `staging` (the default) or `production`. The `enrich` job's `Choose Deploy Target` step, right after checkout, runs `.github/scripts/deploy-target.sh`, which `code-review.yml` shares. It picks production for push, schedule and `repository_dispatch`, and the input for a manual run. Production must come from `refs/heads/main`: any other ref, an unknown target or an unknown event fails the step before enrichment or any Cloudflare step. It outputs `site_env` and `wrangler_env` (empty for production, the top-level config). The `cloudflare` job sets them as `SITE_ENV` and `WRANGLER_ENV` for every step, so the builds, staging and config check use that environment's address, and the dry run, config check, migrations, catalog load and deploy all get `--env "$WRANGLER_ENV"` when it's set. `npm run check-deploy-config` checks again that the build, the wrangler environment and the ref agree. So a manual run on a branch can't deploy production or touch its database or bucket, and a manual run on `main` deploys production only when `production` is chosen.
   - **Callers.** The detail page's admin Refresh and Run Code Review buttons send `deploy_target` set to the environment the page was built for, so a staging page refreshes staging and a production page production.
   - **Code reviews.** `code-review.yml` has the same `deploy_target` input (`staging` by default; `repository_dispatch` is production) and chooses with the same script. A production review, only from `main`, is saved to `main` and refreshes production (`persist` job, as before). A staging review saves nothing to `main`: the `refresh-staging` job, which can only start workflows (`actions: write`), runs `deploy.yml` on the review's own branch with `deploy_target=staging`. The review is in the run's summary and artifact; staging doesn't show it, since it isn't saved to the repository. `[Proposed — unconfirmed]`
   - **One enrichment.** The `enrich` job checks the arguments, typechecks, tests and enriches, then uploads `catalog.json`, `readmes/` and `news.json` as the `enriched-catalog` artifact. The `cloudflare` job downloads it into `app/` and builds the app and docs from it. `llms.txt` and the feeds are neither cached nor shared, since the build renders them from the catalog.
   - **Skipped without credentials.** A job's `if:` can't read secrets ([GitHub: using secrets](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)), so the `build` job's first step sees only `secrets.… != ''` and sets the `cloudflare` output. When either secret is missing, it writes a `::notice` naming it, and the `cloudflare` job is skipped, so nothing deploys.
   - **Order.** The `cloudflare` job builds the app and docs, stages the assets, runs `wrangler deploy --dry-run`, runs `npm run check-deploy-config`, applies the migrations (`wrangler d1 migrations apply DB --remote`), loads the catalog and deploys, each with the target's `--env`. Each step runs only if the ones before it passed. Only the last three steps get the credentials, and, in the `enrich` job, the step that reads the target's listed submissions before enrichment (§3, "Submitted listings"). `[Proposed — unconfirmed]` `worker-ci.yml` runs the same dry run on pull requests for both bundles, with no account: production, then a staging rebuild (`SITE_ENV=staging`) with the Worker acceptance test and `wrangler deploy --dry-run --env staging`.
   - **No overlap.** The workflow's `concurrency` group is per target (`deploy-production`, `deploy-staging`, `cancel-in-progress: false`) and covers both jobs, so catalog loads into one database never overlap and staging and production don't wait for each other. A manual run the deploy-target step will refuse (production off `main`, or an unknown target) gets a group named after its run ID, so it can't wait on or cancel a queued deploy.
   - **Enrichment cache.** Both targets share the `enrich-` cache. A run can't restore caches made for child or sibling branches ([dependency caching](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)), so a staging run on a branch can't write a cache that `main` reads; a staging run on `main` can, but it enriches with `main`'s own code.
   - **Triggers.** `worker/**` is added to the push paths, so a Worker-only change deploys.
5. **Verification Criteria for Stage 2:**
   - Local D1 migration applies cleanly (`wrangler d1 migrations apply <db> --local`).
   - Worker routes have Vitest unit tests covering:
     - Turnstile validation;
     - rate limiting;
     - duplicate and reachability checks;
     - GitHub webhook HMAC-SHA256 verification, with a constant-time comparison;
     - dynamic RSS XML escaping;
     - `/mcp` queries;
     - the session and `editor:curate` check on every admin route (signed out, without the permission and suspended are all refused; built: `worker/test/adminApi.test.ts`, with real sessions on local D1);
     - image upload validation (type and size) and the `admin_actions` record of each change;
     - the catalog load keeping images when rows are updated.
   - `cd app && npm run typecheck && npm test && npm run build` passes with zero errors, and the Worker's own tests pass in CI.
   - `wrangler dev` serves `app/dist/` and all Stage 2 endpoints locally.
   - After deploy: the Stage 1 features (search, filters, detail pages, README previews, static feeds, installability) work on the new address with no regressions.
   - After cutover: nothing the Worker serves refers to the old GitHub Pages addresses (`worker/test/acceptance.test.ts`). The old addresses aren't redirected (item 3).

---

## 7. Cloudflare Constraints & Gotchas (Stage 2)

Figures are Cloudflare's published limits as last known. Check the current pages (Workers limits, D1 limits, R2 pricing) before relying on them.

- **Workers Free plan:**
  - 100,000 requests a day;
  - **10 ms of CPU time per request**;
  - 50 subrequests (outbound `fetch`es) per request.

  So enrichment (hundreds of GitHub API calls plus README sanitizing) has to stay in GitHub Actions, as Stage 1 does. Request handlers must stay light: D1 queries, R2 reads, one Turnstile check, one GitHub PR. Large-result RSS and `/mcp` responses should be cached (next item). Workers Paid raises CPU to 30 s by default if needed.
- **Worker responses aren't cached automatically.** Static assets and R2 objects are, but a Worker's own response isn't. Edge-cache `GET /feeds/rss.xml?...` and `GET /api/catalog?...` with the Cache API (`caches.default`, keyed on the normalized query string) or a Cache Rule, and purge or version on each catalog sync.
  - The read API versions rather than purges `[Proposed — unconfirmed]`: the Cache API's `delete` only reaches the data center the Worker runs in ([Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/)). Each request reads `cache_generation` (one row) and keys the cache on the path, the canonical query and that generation, so a write moves every request to a new key at once, everywhere. Stored copies get `max-age=3600`, which bounds how long a missed bump could serve stale data.
  - A cache miss on a page of 100 records from a 240-record catalog measured about 2 ms of Worker CPU locally (`worker/test/catalogCpu.test.ts`); one response of all 240 measured about 4 ms, most of it parsing and re-encoding the records' JSON, which is why pages stop at 100.
  - `/feeds/rss.xml` keeps the same 100-item cap. On a cache miss, 100 items from the 240-record catalog measured about 3.5 ms mean and 5 ms at most (`catalogCpu.test.ts`, 50 runs each), against 1.8 ms for the same page as JSON; the extra is parsing each record and rendering the XML. The cap keeps a miss near a third of the 10 ms budget, and polling readers mostly get cache hits or 304s.
  - `/mcp` `search_catalog` has D1 build the compact records, so a miss on 100 of them measured about 1.7 ms mean and 3 ms at most (`catalogCpu.test.ts`, 50 runs each); `get_resource` and `list_filter_values` measured about 0.25 ms.
- **Static Assets routing:** by default a request that matches a static file is served without running the Worker. That's what `/catalog.json`, `/llms.txt` and the README previews want, since they ship with the site. Make sure no static file shadows a Worker route (`/api/*`, `/mcp`, `/feeds/rss.xml`, `/admin/*`), or set `assets.run_worker_first` for those paths ([Static Assets binding](https://developers.cloudflare.com/workers/static-assets/binding/); `worker/wrangler.jsonc` lists `/api/*`, `/feeds/rss.xml`, `/mcp` and `/*.html`, and the Catalog Explorer's old address `/preview/home(/)`, which the Worker redirects to `/explore/` (`worker/src/movedPages.ts`)). Astro builds a multi-page site, so use `not_found_handling: "404-page"`, not single-page-app mode.
- **Rate limiting:** don't build counters in KV. KV is eventually consistent and limited to about one write a second per key, so counts race. Use the Workers `ratelimits` binding, as `report-relay` does.
- **D1:** one database for Stage 2; Free plan storage is 500 MB per database. Bulk loads from Actions (`wrangler d1 execute <db> --remote --file=…`) should use batched upserts: there's a per-statement size limit, and the Free plan has daily row-write limits.
- **R2:** holds images only, written by the Worker on admin upload. Enabled on the account (2026-12-25) with bucket `awesome-unreal-images`. Pricing as shown when it was enabled: you pay only above the monthly free limits, which are 10 GB of storage (then $0.015 per GB a month), 1M Class A operations (writes and lists; then $4.50 per million) and 10M Class B operations (reads; then $0.36 per million). There are no egress fees. Store each image's `content-type` with it, and delete the R2 object when its `resource_images` row goes, including rows removed by the cascade when a listing leaves the catalog.
- **Admin authorization:** every admin route checks the session and `editor:curate` itself, on every request; nothing at the edge stands in for it. The editor's identity is the session's DID, never a header. The session cookie is `SameSite=Lax`, so changes also require a same-origin `Origin` (§3). Cloudflare Access was the first plan and the first version of the queue; the author replaced it with site permissions.
- **GitHub App auth inside a Worker:**
  - The Worker signs an RS256 JWT with WebCrypto, then exchanges it for an installation token. GitHub hands out the private key as PKCS#1 PEM (`BEGIN RSA PRIVATE KEY`), but WebCrypto `importKey` needs PKCS#8. `report-relay` converts it in code (`pemToPkcs8`); reuse that rather than converting by hand.
  - Cache the installation token (valid for an hour) for its lifetime.
- **Webhooks:** verify `X-Hub-Signature-256` against the raw request body, before parsing JSON, with a constant-time comparison. Accept only the fork's `push` (to `main`) and `pull_request` events, and ignore the rest.
- **Turnstile:** verify server-side with `siteverify` on every submission (tokens are single-use and expire after 300 s), and send the client IP.
- **Logs and privacy:** the author wants rich analytics, so the site makes no promise not to record IP addresses. Workers Logs keeps, for up to 7 days, one request (invocation) log per request and the Worker's own `console` output, errors and uncaught exceptions. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) records each request's URL, method, headers, selected `cf` properties and response status, so the client IP (`cf-connecting-ip`), user agent and referrer are kept; `docs/privacy.md` ("Server Logs") says so. Workers Logs redacts header values named like `cookie`, `auth`, `token`, `key` or `secret`, so the session cookie isn't kept. `redact_query_string` drops query strings, because the OAuth callback's `code` isn't caught by those rules. The Worker's own code still never logs a session token or a secret.

---

## 8. Open Questions (Scott)

1. **Lexicon (NSID) namespace and OAuth client-ID hostname for Stage 3.** `com.scottkirvan.awesomeunreal` is under consideration. Authority over it comes from DNS control of `awesomeunreal.scottkirvan.com` (a `_lexicon` TXT record), not from where the app is hosted. It ties the namespace to keeping `scottkirvan.com`. Both must not change once users write records (`guardrails.md` §4). Choose them before Stage 3 goes live; Stage 2 doesn't need them.

# Catalog Enrichment Pipeline

`cd app && npm run enrich` fetches `ScottKirvan/awesome-unreal:main/README.md`, enriches
each entry from GitHub (repo metadata, `.uplugin` and the README as sanitized HTML), and
writes `public/catalog.json` and `public/readmes/*.html`. Options: `--mode
incremental|full|single|slice`, `--target <id|url>`, `--slices <n>`, `--schedule
"<cron>"`, `--schedule-file <workflow.yml>`, `--submissions <file>`, `--readme-file <file>`
(the Data Fork README from a file instead of GitHub, for offline runs and tests),
`--check-args` and `--limit <n>`.

After writing `catalog.json`, enrichment deletes every `readmes/*.html` that no record's
`readmeHtmlPath` names (`unreferencedReadmeFiles` in `src/lib/incremental.ts`): files of
entries that left the README, and files the other deploy target left in the shared cache.
So `public/` holds only this run's catalog and its READMEs.

## Submitted listings `[Proposed — unconfirmed]`

`--submissions <file>` merges the submissions autoQA published, as `npm run autoqa --
listed` writes them from D1 (`notes/dev/cloudflare.md` §3), into the entries
(`mergeSubmittedEntries` in `src/lib/submittedListings.ts`): each is appended as a staging
entry and enriched like any entry, unless the README already has its subject URL, in
which case the README entry takes the submission's id. After enrichment,
`applySubmittedListings` puts the submission's marks on its record (`isStaging`,
`submission`, autoQA's `codeReview`) and takes them off records that are no longer
submissions. `--check-args` checks the file too. A cached record whose entry now has
another id is enriched again rather than kept under its old id.

`deploy.yml` reads the file from the deploy target's D1 before enriching, whenever it will
deploy, and passes it on every enrichment, including the full fallback. A push then
enriches incrementally instead of using the cache unchanged, because the cache is shared by
staging and production and each must merge its own submissions.

`npm run build` renders `public/llms.txt` and `public/feeds/*.xml` from
`public/catalog.json` first (`scripts/render-catalog-feeds.ts`), with absolute URLs on
the site address (`site-address.mjs` at the repo root). Rendering at
build time keeps those URLs matching the build even when the catalog comes from an
earlier run's cache. `[Proposed — unconfirmed]`

## Sliced scheduled enrichment (#41)

`--mode slice` refreshes `ceil(githubEntries / N)` GitHub entries per run: the ones that
have gone longest without a successful refresh (oldest `updatedAt` first, with README
order breaking ties). Every failed, new or external entry is refreshed on top of that.
If the cached catalog is missing, the run falls back to a full enrichment.

N is taken from the first of these that's present:
1. `--slices <n>`;
2. the runs per day of `--schedule "<cron>"` (`slicesPerDayFromCron` in
   `app/src/lib/slice.ts`);
3. the single cron line of the workflow named by `--schedule-file` (`cronFromWorkflow` in
   `app/src/lib/workflowSchedule.ts`).

How `deploy.yml` uses it:
- Scheduled runs pass `github.event.schedule`.
- Hand-started `slice` runs pass `--schedule-file` with the workflow's own path, plus
  `--slices` only when that input is filled in. That keeps the cron line the one place N
  is set.
- `--check-args` validates the arguments offline and exits. The enrich step runs it first,
  so bad inputs fail before typecheck, tests or enrichment.

- Schedule `30 */6 * * *` (00:30, 06:30, 12:30 and 18:30 UTC),
  so N = 4.
- Any healthy entry whose `updatedAt` is 24 hours old or more is
  refreshed even beyond the slice, so a skipped run doesn't break the once-a-day guarantee.
- External (non-GitHub) entries cost no API calls, so they're
  refreshed on every slice run and don't count toward the slice size.
- The workflow names its own path for `--schedule-file`
  (`../.github/workflows/deploy.yml`, from `app/`); `app/tests/workflows.test.ts` checks it.

## Enrichment failure status (#33)

Every `CatalogResource` written by `enrichEntry` carries an optional `enrichmentStatus`:
`'ok' | 'rate_limited' | 'not_found' | 'error'`. Records without it (from older catalogs)
are treated as `ok`. `app/src/lib/enrichReport.ts` logs failures per entry, adds one
`::warning` annotation per reason, and writes a table to `$GITHUB_STEP_SUMMARY` when that
is set. The field maps to the D1 `resources.enrichment_status` column in
`notes/dev/cloudflare.md` §4.

- Incremental mode re-enriches every cached entry whose status
  isn't `ok`, including `not_found`, at one API call per dead repo.
- On a transient failure (`rate_limited` or `error`) of the
  repo or tree request, the previous record's data is published with the failure status
  (README text refreshed, `updatedAt` kept from the last good fetch). `not_found`
  publishes the placeholder instead. Each failure carries a `stage` (`repo` | `tree` |
  `graphql`) that decides this.
- When only the GraphQL lookup fails, the fresh record is published with the
  GraphQL-derived data taken from the previous record, if there is one:
  `defaultBranchCommittedAt`, `latestRelease` (with its `notes`), `recentCommits`, `memberProfile` and `imageUrl` (the
  fresh README image when the previous record had none); `fundingLinks` unless a
  FUNDING.yml supplied fresh ones; and the previous `upluginMeta.hasPrebuiltBinaries`
  and `ueVersions`, merged into the fresh ones because release assets only add those
  signals. It still carries the failure status, so it's retried and reported, whether
  or not the repo has a FUNDING.yml.
- A failed git tree request (other than a 404 for a missing
  branch or a 409 for an empty repo) or a rate-limited or failed GraphQL lookup
  marks the entry failed. Failed `raw.githubusercontent.com` fetches (`.uplugin`, README,
  `FUNDING.yml`) stay non-fatal, as before.
- The enrich step doesn't exit non-zero on failures. They surface as
  annotations, and the deploy ships the best data available (fresh where it fetched,
  last good data where it didn't).

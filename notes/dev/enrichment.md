# Catalog Enrichment Pipeline

`cd app && npm run enrich` fetches `ScottKirvan/awesome-unreal:main/README.md`, enriches
each entry from GitHub (repo metadata, `.uplugin` and the README as sanitized HTML), and
writes `public/catalog.json` and `public/readmes/*.html`. Options: `--mode
incremental|full|single|slice`, `--target <id|url>`, `--slices <n>`, `--schedule
"<cron>"`, `--schedule-file <workflow.yml>`, `--check-args` and `--limit <n>`.

`npm run build` renders `public/llms.txt` and `public/feeds/*.xml` from
`public/catalog.json` first (`scripts/render-catalog-feeds.ts`), with absolute URLs on
the address `SITE_HOST` selects (`site-address.mjs` at the repo root). Rendering at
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

How `deploy-pages.yml` uses it:
- Scheduled runs pass `github.event.schedule`.
- Hand-started `slice` runs pass `--schedule-file` with the workflow's own path, plus
  `--slices` only when that input is filled in. That keeps the cron line the one place N
  is set.
- `--check-args` validates the arguments offline and exits. The enrich step runs it first,
  so bad inputs fail before any build or enrichment work.

- Schedule `30 */6 * * *` (00:30, 06:30, 12:30 and 18:30 UTC),
  so N = 4.
- Any healthy entry whose `updatedAt` is 24 hours old or more is
  refreshed even beyond the slice, so a skipped run doesn't break the once-a-day guarantee.
- External (non-GitHub) entries cost no API calls, so they're
  refreshed on every slice run and don't count toward the slice size.
- The workflow names its own path for `--schedule-file`;
  Stage 2's workflow passes its own path the same way.
- The docs build step runs after the app step, so the argument
  check comes first.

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
  `defaultBranchCommittedAt`, `latestRelease`, `memberProfile` and `imageUrl` (the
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

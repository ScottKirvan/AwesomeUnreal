# Catalog Enrichment Pipeline

`cd app && npm run enrich` fetches `ScottKirvan/awesome-unreal:main/README.md`, enriches
each entry from GitHub (repo metadata, `.uplugin` and the README as sanitized HTML), and
writes `public/catalog.json`, `public/llms.txt`, `public/feeds/*.xml` and
`public/readmes/*.html`. Options: `--mode incremental|full|single`, `--target <id|url>`
and `--limit <n>`.

## Enrichment failure status (#33)

Every `CatalogResource` written by `enrichEntry` carries an optional `enrichmentStatus`:
`'ok' | 'rate_limited' | 'not_found' | 'error'`. Records without it (from older catalogs)
are treated as `ok`. `app/src/lib/enrichReport.ts` logs failures per entry, adds one
`::warning` annotation per reason, and writes a table to `$GITHUB_STEP_SUMMARY` when that
is set. The field maps to the D1 `resources.enrichment_status` column in
`notes/dev/cloudflare.md` §4.

- [Proposed — unconfirmed] Incremental mode re-enriches every cached entry whose status
  isn't `ok`, including `not_found`, at one API call per dead repo.
- [Proposed — unconfirmed] On a transient failure (`rate_limited` or `error`) of the
  repo or tree request, the previous record's data is published with the failure status
  (README text refreshed, `updatedAt` kept from the last good fetch). `not_found`
  publishes the placeholder instead. Each failure carries a `stage` (`repo` | `tree` |
  `funding`) that decides this.
- [Proposed — unconfirmed] When only the GraphQL funding lookup fails, the fresh record
  is published with only `fundingLinks` taken from the previous record, if there is one.
  It still carries the failure status, so it's retried and reported.
- [Proposed — unconfirmed] A failed git tree request (other than a 404 for a missing
  branch or a 409 for an empty repo) or a rate-limited or failed GraphQL funding lookup
  marks the entry failed. Failed `raw.githubusercontent.com` fetches (`.uplugin`, README,
  `FUNDING.yml`) stay non-fatal, as before.
- Decided: the enrich step doesn't exit non-zero on failures. They surface as
  annotations, and the deploy ships the best data available (fresh where it fetched,
  last good data where it didn't).

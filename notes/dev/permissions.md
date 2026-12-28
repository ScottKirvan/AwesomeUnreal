# Users, Roles & Permissions Spec

This document defines the identity, role, entitlement, and authorization model for our technical catalog platform. It is designed to serve both consumers and GitHub-backed maintainers while keeping user-owned social data on the AT Protocol (`atproto`) and operational access control in our Cloudflare backend datastore. Rather than bundling permissions into rigid, overlapping account types, the model separates identity, authority roles, paid tiers, and feature-flag cohorts so the system stays easy to reason about as new features, tiers, and staff workflows are added.

## 1. Architectural Split: User Data vs. Auth State

| Concern | Source of Truth | Key |
| --- | --- | --- |
| User content & social state (bookmarks, stacks, shared lists, future social records) | User's `atproto` repo (not stored on our servers) | User DID |
| Catalog read/syndication surface | AppView / backend index + RSS (searches, stacks, TBD) + MCP (catalog item API knowledge) | Item ID / Query |
| Auth & authorization state (roles, ops scopes, paid tiers, feature-flag cohorts, linked GitHub IDs, co-maintainer invites, moderation labels/hides) | Backend datastore (Cloudflare) | User DID |

Core constraint: Because user content lives in the user's own `atproto` repository, staff cannot delete user source data. Moderation authority operates strictly on our index/AppView (hiding, filtering, labeling, or suspending access to write/display paths).

## 2. Orthogonal Authorization Axes

Every request is evaluated across four independent axes rather than combined role names:

1. **Identity & Linked Accounts**
   - `anonymous` (unauthenticated) vs. `member` (authenticated via `atproto` DID).
   - Optional linked GitHub account (`github_user_id`, immutable numeric ID) for members; required for maintainers.

2. **Roles (RBAC — Authority & Ownership)**
   - Stackable (e.g., an editor can also be a maintainer).
   - `member` (default when signed in), `maintainer`, `mod`, `editor`, `ops`, `admin`, `owner`.
   - `ops` uses a deny-by-default model with explicit, opt-in capability scopes stored in `ops_scopes`.

3. **Entitlements (Paid Tiers — Unified Track)**
   - A single, Letterboxd-style unified track applying across both member and maintainer capabilities:
     - `free` — all core participation, `atproto`-owned actions, and basic maintainer/syndication features stay open.
     - `tier_1` (pro-style, proposed) — expanded AppView conveniences, insights, and maintainer tooling.
     - `tier_2` (patron-style, proposed) — includes all `tier_1` capabilities plus supporter/cosmetic perks only (no extra functional power).
   - Exact tier names, pricing, and final perk mappings are TBD.

4. **Access & Display Flags (Cohorts / Badges)**
   - `alpha` and `beta` are feature-flag cohorts, kept separate from RBAC so testers receive early features and feedback access without gaining staff authority.
   - `staff` is a display/badge flag carrying zero permissions on its own; a staff member's actual authority always comes from their assigned role(s) and scopes.

## 3. Account & Role Definitions

- **Unregistered Visitor (`anonymous`)**
  - Browse public catalog entries, public stacks/threads, RSS feeds, and MCP endpoints.
  - Submit suggestions (flagging issues, suggesting new catalog items) into a review queue.

- **Registered Member (`member` — `atproto` DID)**
  - Everything an unregistered visitor can do, plus user-owned stateful features stored in their `atproto` repo: bookmarking, creating personal lists (stacks), sharing lists, and future TBD social features.
  - Linking a GitHub account is optional.

- **Maintainer (`maintainer` — requires linked GitHub account via `read:user read:org` OAuth)**
  - Everything a member can do, plus create/manage catalog entries they own or co-maintain.
  - Co-ownership / maintainer groups: Day-to-day co-maintainers are added via explicit invite to other linked GitHub accounts.
  - GitHub Org-owned items (working default): A user who is a GitHub Org admin/owner (verified via `read:org`) can claim the item automatically; anyone else must submit a petition.
  - Unlinking & re-verification: If a maintainer unlinks GitHub, creation/sync capabilities are suspended (existing items are preserved rather than deleted). Re-verifying the same `github_user_id` via GitHub OAuth on the same or a new `atproto` DID automatically restores/transfers their `item_maintainers` access.

- **Moderator (`mod`)** *(separate from Editor)*
  - AppView/social layer authority: review flags, hide/filter/label user content within our index, suspend accounts in our AppView.
  - No catalog-editing authority; cannot destroy source records in a user's `atproto` repo.

- **Editor (`editor`)** *(separate from Mod)*
  - Catalog layer authority: curate catalog metadata, tags, categories, and featured placements; review and approve/reject unregistered item suggestions; apply a **popularity nerf** (`popularityMultiplier`) to flagged/reported catalog items.
  - No user-suspension or billing authority.

- **Ops (`ops`) — Scoped / Deny-by-Default**
  - Baseline authority: Zero permissions by default.
  - An admin (or owner) grants explicit, opt-in scopes per ops account as needed:
    - `petitions` — review and resolve org repo claim petitions, external/commercial ownership claim petitions (`external_claim`), and replacement-repo petitions (claiming a replacement for a neglected/abandoned or upstream fork in the catalog)
    - `backend` — system diagnostics, index rebuilds, cache/RSS/MCP ops
    - `reports` — read-only reporting and dashboards
    - `mod` — AppView content hides, labels, flags, suspensions
    - `edit` — catalog metadata curation, approvals, featured items
    - `user_edit` — editing user records, GitHub links, cohort flags, account status
    - `data_mgmt` — deep data insights and direct data management

- **Admin (`admin`)**
  - Full admin authority (not a limited or scoped role): user and role management (excluding owner), granting/revoking ops scopes, resolving petitions, manual entitlement overrides/comps, and system configuration.

- **Owner (`owner`)**
  - Top-level authority: billing/org settings, assigning/removing admin roles, break-glass ownership transfers.

## 4. Paid Tier Capabilities (Proposed)

All paid capabilities operate on the AppView, curation, convenience, and recognition layers rather than locking away `atproto`-owned user data.

- **`free` (Core / Open)**
  - Full catalog browsing, submitting suggestions, `atproto` bookmarking/stacks/sharing, baseline RSS & MCP access, and (for maintainers) creating/editing listings and inviting co-maintainers.

- **`tier_1` (pro-style — Utility & Insights)** *(proposed)*
  - **Members:**
    - Clone/copy lists (stacks): Duplicate someone else's stack into your own `atproto` repo as a starting point.
    - Cross-user insights: View aggregated AppView stats for other users (not just your own).
    - Expanded AppView conveniences and limits (e.g., saved searches, alerts, higher RSS/MCP caps, personal stats).
  - **Maintainers:**
    - Repo manifest support: Define catalog metadata directly via a manifest file in the GitHub repo (takes precedence over / overrides free `org.awesomeunreal.authorMeta` fields when both exist).
    - Immediate update triggers: Force a refresh/re-sync on demand instead of waiting for scheduled polling.
    - Preview code reviews: View/preview code review items before they go live.
    - Listing analytics and richer presentation/customization.
    - **Commercial Products / Paid Services submissions:** Ability to submit legitimate paid Unreal resources (e.g. commercial Fab plugins, paid tools/services, paid courses/classes) into a clearly separated **Commercial Products / Paid Services** section (subject to `editor` approval).

- **`tier_2` (patron-style — Supporter & Cosmetic)** *(proposed)*
  - Includes all `tier_1` capabilities—no extra functional power over `tier_1`.
  - Adds supporter recognition and cosmetic perks only (e.g., patron badge, profile/display customization, supporters page listing).

## 5. Baseline Permission Matrix

| Capability / Action | Anon | Member (free / tier_1+) | Maintainer (free / tier_1+) | Mod | Editor | Ops | Admin / Owner |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Browse catalog, public stacks, RSS, MCP | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Submit suggestions (flag / suggest item) | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Bookmark, create & share stacks (atproto) | No | Yes | Yes | Yes | Yes | Yes | Yes |
| Create / edit owned or invited catalog items | No | No | Yes | Own only† | Own only† | Own only† | Yes |
| Invite co-maintainers (linked GitHub) | No | No | Own items | Own only† | Own only† | Own only† | Yes |
| Claim GitHub Org item (automated) | No | No | Org admin/owner | Org admin/owner | Org admin/owner | Org admin/owner | Yes |
| Expanded AppView conveniences & limits *(proposed)*¹ | No | tier_1+ | tier_1+ | tier_1+ | tier_1+ | tier_1+ | Yes |
| Maintainer manifest, immediate sync & review previews *(proposed)*² | No | No | tier_1+ | Own only† | Own only† | Own only† | Yes |
| Patron / supporter badge & cosmetic perks (proposed) | No | tier_2 | tier_2 | tier_2 | tier_2 | tier_2 | Yes |
| Access alpha / beta features | No | Cohort flag | Cohort flag | Cohort flag | Cohort flag | Cohort flag | Yes |
| Hide/filter/label content & suspend (AppView) | No | No | No | Yes | No | `mod` scope | Yes |
| Curate catalog, nerf item popularity & approve suggestions | No | No | No | No | Yes | `edit` scope | Yes |
| Resolve Org & replacement-repo petitions | No | No | No | No | No | `petitions` scope | Yes |
| Backend ops, reports, user edits, data mgmt | No | No | No | No | No | Explicit scope | Yes |
| Assign staff roles, ops scopes & manage plans | No | No | No | No | No | No | Yes |

¹Includes cloning/copying lists (stacks), cross-user insights, saved searches, alerts, and higher RSS/MCP caps. ²Includes listing analytics, repo manifest support, immediate update triggers, and previewing code reviews. †Only if the staff account also holds `maintainer` + a linked GitHub account (and `tier_1+` for paid maintainer features).

## 6. Cloudflare Datastore Entities (Logical Model)

Keyed to `did` (e.g., `did:plc:...` or `did:web:...`):

```text
accounts
  did (PK), status (active | suspended), created_at
github_links
  did (PK/FK), github_user_id (UNIQUE, immutable), github_login, verified_at
role_grants
  did, role (maintainer | mod | editor | ops | admin | owner), granted_by_did, granted_at
ops_scopes
  did, scope (petitions | backend | reports | mod | edit | user_edit | data_mgmt), granted_by_did, granted_at
entitlements
  did (PK), tier_id (free | tier_1 | tier_2), status (active | past_due | canceled), expires_at, source
cohorts
  did, flag (alpha | beta | staff), added_at
item_maintainers
  item_id, did, role (owner | co_maintainer), invited_by_did, accepted_at
petitions
  id, item_id, type (org_claim | replacement_repo | external_claim), github_org_id, replacement_repo_url, requester_did, status (pending | approved | denied), resolved_by_did
```

## 7. Evaluation Order

```text
can(subject, action, resource):
  1. If action is public_read or anon_suggestion -> allow
  2. If !subject.did or subject.status == 'suspended' -> deny
  3. If action requires cohort -> require cohort in subject.cohorts
  4. If action requires github_link -> require valid github_links row
  5. If action requires role/scope/ownership -> check role_grants, ops_scopes, or item_maintainers
  6. If action requires tier entitlement -> check active entitlements.tier_id
```

## 8. Open Items / Out of Scope

- TBD: Final paid tier names, pricing, and confirmation of all proposed `tier_1` / `tier_2` perks.
- TBD: Additional `atproto` social features beyond bookmarking and stacks; additional RSS feed types.
- TBD: Finalizing the GitHub Org claim verification flow (if the automated admin/owner check needs adjustments).
- Out of scope: Spam prevention and rate-limiting rules (handled in a separate spec).

# Au Vetting Pipeline

Three-tier vetting workflow for Stage 2 (`worker/` + Cloudflare D1) and manual admin code reviews.

## Roles
- **Submitter:** Anyone, logged in or not. Anonymous submissions are protected by Turnstile and per-IP rate limits. Account linking (step 3) applies only to logged-in submitters, from Stage 3.
- **autoQA:** Automated two-pass static vetting & code-review pipeline.
- **Editor:** Sub-admin permissions-based role with full edit, accept/reject, and blacklist authority.

## What is built
- Step 1 (intake) and the autoQA passes of steps 2 and 4, with the publish or held outcome, are built (`cloudflare.md` §3, "autoQA" and "Submitted listings"). Step 3 isn't, so pass 2 follows pass 1 directly. Step 5 (the handoff) isn't built. Step 6's editor queue is built at `/admin/`, open to accounts whose site permissions allow `editor:curate` (`cloudflare.md` §3, "Editor queue"); its items are the `submissions` rows that are `held` or `autoqa_failed`, listed but not yet in the README, or named by their submitter, and a separate "Rejected" view lists the rejections so one can be undone. Re-running the code review from the queue isn't built. `[Proposed — unconfirmed]`
- Pass 1's automatic rules: rule 1 allows; rules 2 and 3 allow the submission but leave replacing the other listing to an editor (Au can't remove a README listing); rule 4 holds the submission until a petition, which needs people (Stage 3 `petitions`). A fork of a listed repository that rule 3 doesn't cover is held for an editor. Rule 4's questionable license is no license, or a `royalty-eula` or `custom-license` review signal; abandonment is an archived repository or no push for 3 years. `[Proposed — unconfirmed]`
- Pass 2's Safety bucket is the code review's; unsafe means any Safety check fails. The four bucket scores are kept with the outcome and shown with the listing. `[Proposed — unconfirmed]`
- **Blacklist** (the author's decision): the `submissions` table itself. A submission an editor rejected has `status = 'unpublished'`, with the reason in `status_detail`; there is no separate table. Pass 2 holds a submission when a rejection is for the same resource (compared by subject key, as duplicates are: GitHub owner and repo case-insensitive), for the repository it forks, or for a fork of it, and names the rejection and its reason. How those relations are worked out and recorded is `[Proposed — unconfirmed]` (`cloudflare.md` §3, "Blacklist").
- **A URL that isn't a GitHub repository** is held for an editor, not published (the author's decision): there is no code for pass 2 to scan.
- A published submission is shown as Staging until the README lists its URL; then the README listing takes its place under the same id. `[Proposed — unconfirmed]`

## Process
1. **Submitter intake:** Submitter enters the repository URL (minimal step). The form fills in the name and short description from it (`cloudflare.md` §3, `GET /api/submissions/preview`):
   - **GitHub repository:** the name is the repository's own, as GitHub spells it, and the submitter can't change it (a maintainer or editor can, later). The description is GitHub's, and the submitter can edit it.
   - **Any other URL:** the submitter types the name, and the submission is flagged for the editor queue (`submissions.name_source = 'submitter'`).
2. **autoQA Pass 1 (Enrichment & Fork Rules):**
   - Populates enrichment metadata, sanity checks, and fork detection:
     1. Downstream fork not in DB → allow.
     2. Upstream matching an existing downstream fork → upstream replaces downstream fork.
     3. Downstream fork of an archived upstream that diverges → allow replacement.
     4. Questionable license or abandonment → require petition.
3. **Submitter review & tag:**
   - Submitter reviews autoQA's output and fills fields autoQA cannot verify (e.g., gore/adult content flags).
   - For logged-in submitters (Stage 3), account linking identifies whether the submitter is a maintainer or contributor.
   - Any edits made by the submitter are diff-tagged for the editor.
   - Clicking **Save** completes submitter vetting.
4. **autoQA Pass 2 (Read-Only Health, Safety & Code Review):**
   - Computes the four 0–100 buckets (**Safety**, **UE Style**, **Code Quality**, **Repo Health**).
   - Checks whether the repo or any related fork was previously blacklisted.
   - **Safe & not blacklisted:** Published in D1 straight away and added to the editor vetting queue. This happens before, and independently of, any Data Fork PR.
   - **Unsafe or blacklisted match:** Not published; added to the editor vetting queue with a warning.
   - Logged-in submitters' account pages show live vetting progress and publish status (Stage 3).
5. **Handoff to the Data Fork:**
   - A published submission is sent to `ScottKirvan/awesome-unreal` as a versioned submission payload (`cloudflare.md` §3). The Data Fork validates it against its own README rules, formats the entry and opens its own PR. Au never edits the Data Fork's files or follows its schema.
   - The Data Fork PR is further down the pipeline. D1 and the Data Fork may diverge while it's open, or if it's rejected.
   - **PR merged:** the entry appears in the README, and the next catalog load turns the submitted listing into an ordinary catalog listing.
   - **PR rejected:** the listing stays published, and goes to the editor queue to decide whether it stays as an Au-only listing or is unpublished.
6. **Editor queue:**
   - Editor has full edit access over all autoQA fields and reviews submitter diffs.
   - **Accept:** Remains/becomes published.
   - **Reject:** Unpublishes the item and records it in the **blacklist** with a reason: the submission's `status` becomes `unpublished` and the reason goes in `status_detail`.
   - **Undo a rejection** (asked for by the author): the submission returns to the status it had just before the rejection, with its `status_detail` and `resource_id`, so it leaves the blacklist and is queued or listed again as it was. One rejected while autoQA was vetting it goes back to `received`, for autoQA to vet again.
   - Admins can also trigger a manual code review run on demand.
   - **As built** (`cloudflare.md` §3, "Editor queue") `[Proposed — unconfirmed]`:
     - Site permissions decide who is an editor (the author's decision): a signed-in account whose roles allow `editor:curate` (`editor`, `ops` with the `edit` scope, `admin` or `owner`), all with the same powers in the queue. Each change is recorded in `admin_actions` with the editor's DID and handle.
     - The queue shows, newest first, each submission's name, URL, category, description, whether the submitter typed the name, autoQA's outcome (fork rules, Safety, blacklist, bucket scores), its history and its timestamps.
     - **Accept** publishes a `held` or `autoqa_failed` submission under the id autoQA would give it, so the next deploy lists it and a README entry takes it over as for any published submission. An `autoqa_failed` one keeps the partial record autoQA left, or none, so its listing shows it wasn't fully vetted. Accepting one that is already published records that an editor confirmed it.
     - **Reject** needs a reason; it works on any status but `unpublished`, and a published one leaves the site at the next deploy.
     - **Undo rejection** is offered on each submission in the queue's "Rejected" view, after a confirm step; the default view stays on what needs action. The prior state comes from the latest `submission_reject` record in `admin_actions`; without one that names it, the undo is refused rather than guessing a status. Only the latest rejection can be undone, and the undo is recorded as `submission_undo_reject`.
     - **Edit** corrects the name (a GitHub-derived one too), the description (the form's 300-character rule) and the category, before or after accepting.
     - A change that alters the site starts a deploy through the refresh GitHub App when it is configured (`cloudflare.md` §5); otherwise the dashboard says it shows at the next deploy.

# Au Vetting Pipeline

Three-tier vetting workflow for Stage 2 (`worker/` + Cloudflare D1/Access) and manual admin code reviews.

## Roles
- **Submitter:** Anyone, logged in or not. Anonymous submissions are protected by Turnstile and per-IP rate limits. Account linking (step 3) applies only to logged-in submitters, from Stage 3.
- **autoQA:** Automated two-pass static vetting & code-review pipeline.
- **Editor:** Sub-admin permissions-based role with full edit, accept/reject, and blacklist authority.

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
   - **Reject:** Unpublishes the item and records it in the **blacklist** with a reason.
   - Admins can also trigger a manual code review run on demand.

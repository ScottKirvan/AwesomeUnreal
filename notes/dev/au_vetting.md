# Au Vetting Pipeline

Three-tier vetting workflow for Stage 2 (`worker/` + Cloudflare D1/Access) and manual admin code reviews.

## Roles
- **Submitter:** Any logged-in member.
- **autoQA:** Automated two-pass static vetting & code-review pipeline.
- **Editor:** Sub-admin permissions-based role with full edit, accept/reject, and blacklist authority.

## Process
1. **Submitter intake:** Submitter enters the repository URL (minimal step).
2. **autoQA Pass 1 (Enrichment & Fork Rules):**
   - Populates enrichment metadata, sanity checks, and fork detection:
     1. Downstream fork not in DB → allow.
     2. Upstream matching an existing downstream fork → upstream replaces downstream fork.
     3. Downstream fork of an archived upstream that diverges → allow replacement.
     4. Questionable license or abandonment → require petition.
3. **Submitter review & tag:**
   - Submitter reviews autoQA's output and fills fields autoQA cannot verify (e.g., gore/adult content flags).
   - Account linking identifies whether the submitter is a maintainer or contributor.
   - Any edits made by the submitter are diff-tagged for the editor.
   - Clicking **Save** completes submitter vetting.
4. **autoQA Pass 2 (Read-Only Health, Safety & Code Review):**
   - Computes the four 0–100 buckets (**Safety**, **UE Style**, **Code Quality**, **Repo Health**).
   - Checks whether the repo or any related fork was previously blacklisted.
   - **Safe & not blacklisted:** Published and added to the editor vetting queue.
   - **Unsafe or blacklisted match:** Not published; added to the editor vetting queue with a warning.
   - Submitter's account page shows live vetting progress and publish status.
5. **Editor queue:**
   - Editor has full edit access over all autoQA fields and reviews submitter diffs.
   - **Accept:** Remains/becomes published.
   - **Reject:** Unpublishes the item and records it in the **blacklist** with a reason.
   - Admins can also trigger a manual code review run on demand.

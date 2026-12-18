# Project Guardrails & Edge-Case Checklist

> **Status:** Reference Notes (To Review Before Implementation)  
> **Related Docs:** `awesome_unreal_web_design_doc.md` · `atproto_lexicon_spec.md` · `cloudflare_spec.md` · `data_fork_git_spec.md`

---

## 1. AI Code Review Cost & Trigger Guardrails
- **Avoid blanket re-reviews:** Do not re-run LLM code reviews on every docs/README typo commit.
- **Trigger rules:** Run AI code reviews on **new submission PRs**, and only re-run on existing catalog repos when source files (`.cpp`, `.h`, `.uplugin`, `.Build.cs`) or release tags change.
- **Cache by commit:** Key AI review outputs by `(subject_url, commit_sha)` so unchanged code is never reviewed twice.

## 2. Repo Renames, Transfers & Dead Links (`404`s)
- **Preserve `atproto` review history:** When a GitHub repo is renamed or transferred to an org, GitHub redirects the old URL. The sync job should detect redirects and store `previous_urls` / aliases in D1 so existing `atproto` reviews and Stacks don't get orphaned.
- **Dead-link handling:** Flag `404` / unreachable URLs during sync so they can be marked unavailable in the marketplace or queued for cleanup in the Data Fork.

## 3. Author Opt-Out & Licensing Transparency
- **Display repo license clearly:** Show each linked repository's own license (`MIT`, `GPL`, `AGPL`, `UE EULA`, etc.) on cards and detail pages—separate from `insthync/awesome-unreal`'s `Unlicense`.
- **Author Opt-Out:** Provide a simple opt-out mechanism (e.g., via Verified Author controls or a removal request) if a repo maintainer prefers not to have their `README.md` mirrored or an AI code review displayed.

## 4. AT Protocol (`atproto`) Production Prerequisites
- **OAuth `client-metadata.json`:** ATProto OAuth requires serving a public HTTPS `client-metadata.json` (redirect URIs, scopes, JWKS) from your live domain via the Cloudflare Worker.
- **Namespace & DNS Lock:** Before allowing real users to write `atproto` records, lock your final domain-based NSID (e.g., `com.<domain>.*`) and publish the `_lexicon` DNS TXT record pointing to your DID.

## 5. Day-1 "Zero Reviews" UX
- **Complete cards without community data:** At launch, listings will have GitHub stars, activity, `.uplugin` metadata, and AI summaries, while `atproto` reviews and Project Stacks start at zero. Design cards so they feel informative without community ratings.
- **Low-friction first contribution:** Make *"Works on UE 5.x?"* a fast, low-friction prompt to help seed the compatibility matrix early.

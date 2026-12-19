# Project Guardrails & Edge-Case Checklist

> **Status:** Reference Notes (To Review Before Implementation)  
> **Related Docs:** [`design.md`](design.md) · [`atproto.md`](atproto.md) · [`cloudflare.md`](cloudflare.md) · [`rollout.md`](rollout.md)

---

## 1. AI Code Review Cost & Trigger Guardrails
- **Avoid blanket re-reviews:** Do not re-run LLM code reviews on every docs/README typo commit.
- **Trigger rules:** Run AI code reviews on **new submission PRs**, and only re-run on existing catalog repos when source files (`.cpp`, `.h`, `.uplugin`, `.Build.cs`) or release tags change.
- **Cache by commit:** Key AI review outputs by `(subject_url, commit_sha)` so unchanged code is never reviewed twice.

## 2. Repo Renames, Transfers & Dead Links (`404`s)
- **Preserve `atproto` review history:** When a GitHub repo is renamed or transferred to an org, GitHub redirects the old URL. The sync job should detect redirects and store `previous_urls` / aliases in D1 so existing `atproto` reviews and Stacks don't get orphaned.
- **Dead-link handling:** Flag `404` / unreachable URLs during sync so they can be marked unavailable in the app or queued for cleanup in the Data Fork.

## 3. Author Opt-Out & Licensing Transparency
- **Display repo license clearly:** Show each linked repository's own license (`MIT`, `GPL`, `AGPL`, `UE EULA`, etc.) on cards and detail pages—separate from `insthync/awesome-unreal`'s `Unlicense`.
- **Author Opt-Out:** Provide a simple opt-out mechanism (e.g., via Verified Author controls or a removal request) if a repo maintainer prefers not to have their `README.md` mirrored or an AI code review displayed.

## 4. AT Protocol (`atproto`) Production Prerequisites
- **Three addresses with different lifetimes.** Keep them separate:
  - **NSID domain: permanent.**
    - The lexicon namespace (for example `com.<domain>.awesomeunreal.*`) is stamped into every record users write to their own PDS. An HTTP redirect never touches it.
    - Records keep their NSID forever. Renaming means a new lexicon that the AppView must read alongside the old one, with users re-writing their own records.
    - Choose it from a domain you'll own indefinitely; it doesn't have to be the app's domain.
    - Keep its `_lexicon` DNS TXT record (pointing to your DID) published for as long as any records exist. Losing the domain lets someone else take over the namespace.
    - The current `org.awesomeunreal.*` is a placeholder (`atproto.md`) and only works if `awesomeunreal.org` is owned and kept.
  - **OAuth client ID: stable.**
    - For atproto OAuth the client ID *is* the public HTTPS URL of `client-metadata.json` (redirect URIs, scopes, JWKS), served by the Cloudflare Worker.
    - Changing that URL creates a new OAuth client: every user signs in again and existing sessions stop working. Don't count on a redirect; authorization servers match the client ID exactly.
    - Host it on a hostname that won't change, which can differ from where the app's pages are served.
  - **App URL: can change.** Pages, API, RSS and MCP can move. Keep old hostnames as Cloudflare routes that send 301 redirects to the new one, so installed PWAs and subscribed feeds follow (`cloudflare.md` §8).
- **Namespace & DNS Lock:** Before allowing real users to write `atproto` records, lock the NSID domain and the OAuth client-ID hostname above, and publish the `_lexicon` DNS TXT record. The app's final URL doesn't need to be settled for this.

## 5. Day-1 "Zero Reviews" UX
- **Complete cards without community data:** At launch, listings will have GitHub stars, activity, `.uplugin` metadata, and AI summaries, while `atproto` reviews and Project Stacks start at zero. Design cards so they feel informative without community ratings.
- **Low-friction first contribution:** Make *"Works on UE 5.x?"* a fast, low-friction prompt to help seed the compatibility matrix early.

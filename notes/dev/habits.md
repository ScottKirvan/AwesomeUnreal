# Working Habits & Preferences

Preferences recorded during working sessions with Scott. Keep this file updated as new habits emerge.

1. **Trigger the GitHub build workflow on testable branches:** When a branch is ready to test, launch the `deploy-pages.yml` GitHub Actions workflow (`gh workflow run deploy-pages.yml --ref <branch>`) so the build/preview can be tested directly.
2. **Hyperlink every issue and PR number:** Whenever mentioning an issue or PR number in responses, notes, or docs, format it as a clickable Markdown link (e.g., `[#75](https://github.com/ScottKirvan/AwesomeUnreal/pull/75)`).
3. **Open and maintain PRs proactively:** When a task is complete and ready for testing (or potentially ready to merge to `main`), open the PR right away so it can be merged without an extra round-trip, and keep the PR up to date as work continues on the branch.
4. **Rebase-and-merge + immediate branch deletion:** PRs are merged with rebase-and-merge and the remote branch is deleted immediately on merge. Always check `git fetch --prune` and `main` before continuing work rather than assuming a previous branch still exists.
5. **Wait for explicit go-ahead after discussion:** When in a discussion or design phase, do not start coding right after a single answer—wait for explicit confirmation to begin implementation, since follow-up comments may refine or change the design.
6. **No intro text on published web pages:** Keep published pages clean and direct—do not add explanatory intro paragraphs or boilerplate copy to pages.
7. **Use the repo's issue and PR templates:** Check `.github/ISSUE_TEMPLATE/` and `.github/pull_request_template.md` first (or `ScottKirvan/.github` via GitHub's fallback), and follow the repo's standard structures (`[FEATURE]` with `Problem / Motivation`, `Proposed Solution`, `Alternatives Considered`, `Use Case`, `Additional Context`; `[BUG]` with `Description`, `Steps to Reproduce`, `Expected Behavior`, `Actual Behavior`, `Environment`, `Possible Solution`; PRs using `pull_request_template.md` with `Summary`, `Type of Change`, `Testing`, `Checklist`, and `Screenshots / recordings`).
8. **Outline testing instructions in every PR:** Include concrete, cold-start verification steps (`Steps to verify`, `Expected result`, and relevant test environment details) in the PR's `## Testing` section so a reviewer can test the change directly.
9. **Always hyperlink URLs:** Whenever referencing a URL in responses, notes, or docs, format it as a clickable Markdown link (e.g., `[fab.com](https://www.fab.com)`) rather than bare or backticked text.
10. **Don't block the user while waiting on background work:** Keep independent tasks moving in parallel, avoid unnecessary wait/timer turns, and hand control back cleanly when genuinely waiting on an external event.
11. **Never skip or substitute part of an explicit request:** Do not take shortcuts or rely on indirect checks when asked to verify everything; if you are not going to do exactly what was asked, stop and explain why before proceeding.
12. **Batch `docs:` changes into a single PR:** Group documentation/notes updates together rather than opening separate PRs for each small docs change.

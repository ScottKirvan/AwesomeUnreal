# Working Habits & Preferences

Preferences recorded during working sessions with Scott. Keep this file updated as new habits emerge.

1. **Trigger the GitHub build workflow on testable branches:** When a branch is ready to test, launch the `deploy-pages.yml` GitHub Actions workflow (`gh workflow run deploy-pages.yml --ref <branch>`) so the build/preview can be tested directly.
2. **Hyperlink every issue and PR number:** Whenever mentioning an issue or PR number in responses, notes, or docs, format it as a clickable Markdown link (e.g., `[#75](https://github.com/ScottKirvan/AwesomeUnreal/pull/75)`).
3. **Open and maintain PRs proactively:** When a task is complete and ready for testing (or potentially ready to merge to `main`), open the PR right away so it can be merged without an extra round-trip, and keep the PR up to date as work continues on the branch.
4. **Rebase-and-merge + immediate branch deletion:** PRs are merged with rebase-and-merge and the remote branch is deleted immediately on merge. Always check `git fetch --prune` and `main` before continuing work rather than assuming a previous branch still exists.
5. **Wait for explicit go-ahead after discussion:** When in a discussion or design phase, do not start coding right after a single answer—wait for explicit confirmation to begin implementation, since follow-up comments may refine or change the design.
6. **No intro text on published web pages:** Keep published pages clean and direct—do not add explanatory intro paragraphs or boilerplate copy to pages.
7. **Use the repo's issue template when filing GitHub issues:** Check `.github/ISSUE_TEMPLATE/` first if present, and follow the repo's standard issue structure (`[FEATURE]` with `Problem / Motivation`, `Proposed Solution`, `Alternatives Considered`, `Use Case`, `Additional Context`; `[BUG]` with `Description`, `Steps to Reproduce`, `Expected Behavior`, `Actual Behavior`, `Environment`, `Possible Solution`).

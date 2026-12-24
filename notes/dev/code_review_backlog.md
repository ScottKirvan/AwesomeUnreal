Based on the chat transcript, here is what is **still skipped** (not yet implemented in [`app/src/lib/codeReview.ts`](../../app/src/lib/codeReview.ts) or [`.github/workflows/code-review.yml`](../../.github/workflows/code-review.yml)) and **why**:

### 1. External Tools & Sandboxed Engine Gates
- **Skipped:** **Gitleaks / TruffleHog** (secrets & webhooks), **OSV-Scanner / Syft** (SBOM/CVEs), **`clang-format` / `clang-tidy` / `cppcheck`**, **`lizard` / `jscpd`** (complexity & duplication), **OpenSSF Scorecard**, and **Sandboxed `RunUAT BuildPlugin` / UHT / `.uasset` Content Validator**.
- **Why:** We kept the initial runner zero-dependency (`Node`/`tsx` + `git`) so it runs in seconds both locally and on standard GitHub `ubuntu-latest` runners without installing LLVM, Go, Python, or an Unreal Engine container.

### 2. Git History & Churn Metrics
- **Skipped:** **"Big bang" commit shape**, **file thrashing/churn (`git log --numstat`)**, and **bus factor (contributor absence factor)**.
- **Why:** `code-review.yml` uses `git clone --depth=1` (shallow clone) for speed and disk savings, which omits commit history.

### 3. Multi-Endpoint GitHub API Responsiveness Metrics
- **Skipped:** **Median human response time** to issues/PRs, **bot-closed issue ratio**, **open "UE5.x fix" PR backlog**, and **active forks ahead of upstream**.
- **Why:** These require multiple paginated GitHub API calls per repo (issues, comments, PRs, forks), which we skipped in the initial pass to keep `code-review.yml` fast and low-quota.

### 4. Deeper Static Rules Not Yet Written in `codeReview.ts`
- **Safety:** Symlink escape checks, `File.*`/`Directory.*` out-of-directory writes in `.Build.cs`, raw `socket(` in C++.
- **UE Style:** Epic naming prefixes (`U`/`A`/`S`/`I`/`E`/`T`/`F`, `b` booleans, `Out` params), portable primitives (`int32` vs `int`/`long`), PascalCase filename matching, `PCHUsage` / `bUsePrecompiled`, Allar `.uasset` filename prefixes (`T_`, `M_`, `SM_`, `BP_`), and `.uplugin` `EngineVersion` drift.
- **Code Quality / Slop:** Restating-the-code comment lexical overlap, step-narration (`// Step 1:`), emoji/ASCII-banner density, Markdown backticks/bold in comments, `if (this)` / empty `else {}` defensive theater, and heavy allocations inside `Tick()`.
- **Why:** We implemented the highest-signal rules first and left the more complex AST/lexical-overlap and naming-convention rules for a follow-up pass.

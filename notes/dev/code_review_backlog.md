# Code Review & Vetting Implementation Status

Tracks what is currently implemented in [`app/src/lib/codeReview.ts`](../../app/src/lib/codeReview.ts) and [`.github/workflows/code-review.yml`](../../.github/workflows/code-review.yml) vs. what remains from the full Unreal Engine vetting & health specification, and why.

## Currently Implemented (v1 — Zero-Dependency Static Runner)
- **Safety:** `.uplugin` `PreBuildSteps`/`PostBuildSteps` and `Program` module detection, prebuilt binaries/scripts (distinguishing `ThirdParty/` vs. unexplained binaries), `.gitmodules`, `.Build.cs`/`.Target.cs` capabilities (`Process`, `HttpClient`/`WebClient`, `Registry`, `DllImport`, `Assembly.Load`, `Environment.GetEnvironmentVariable`), C++ capabilities (`CreateProc`/`ExecProcess`/`ShellExecute`/`popen`/`system`, `LoadLibrary`/`dlopen`, `FHttpModule`/`WinHttp`/`curl`/`connect`, env/credential path probing, long base64/hex evasion blobs).
- **UE Style:** Committed `Binaries/`/`Intermediate/`/`Saved/`/`DerivedDataCache/`, `#pragma once`, `*.generated.h` last-include order, monolithic `Engine.h` includes, raw `UObject*` `UPROPERTY` drift (with comments stripped to avoid false positives).
- **Code Quality (Slop / Prototype Risk):** C++ `try/catch`, `LogTemp` without `DEFINE_LOG_CATEGORY`, non-ASCII prose leakage (em-dashes, smart quotes, ellipses) in full-line and inline comments, placeholder `TODO`/`FIXME` density, and UE Automation tests / `Tests/` presence.
- **Repo Health:** GitHub API metadata (`license`, `archived`, `fork`, `pushed_at` staleness, tagged releases) fetched in `code-review.yml` (with explicit `repo-metadata-missing` penalty if omitted), `.github/workflows/` CI presence, and `CHANGELOG.md` presence.

---

## Skipped / Backlog & Rationale

### 1. External Tools & Sandboxed Engine Gates
- **Items:**
  - [ ] **Gitleaks / TruffleHog** (secret & hardcoded Discord/Slack webhook scanning)
  - [ ] **OSV-Scanner / Syft** (third-party dependency & SBOM vulnerability audit)
  - [ ] **`clang-format` (`UE-Clang-Format`), `clang-tidy`, `cppcheck`**
  - [ ] **`lizard` & `jscpd`** (cyclomatic complexity & token duplication)
  - [ ] **OpenSSF Scorecard** (`scorecard --repo=...`)
  - [ ] **Sandboxed `RunUAT BuildPlugin`, UnrealHeaderTool (UHT), and `.uasset` Content Validator**
- **Why skipped:** Kept v1 zero-dependency (`Node`/`tsx` + `git`) so it runs in seconds both locally and on standard GitHub `ubuntu-latest` runners without installing LLVM, Go, Python, or an Unreal Engine container.

### 2. Git History & Churn Metrics
- **Items:**
  - [ ] **"Big bang" commit shape** (> 80–90% of LOC in 1–3 commits)
  - [ ] **File thrashing / churn** (`git log --numstat`)
  - [ ] **Bus factor** (contributor absence factor)
- **Why skipped:** `code-review.yml` uses `git clone --depth=1` (shallow clone) for speed and disk savings, which omits commit history.

### 3. Multi-Endpoint GitHub API Responsiveness Metrics
- **Items:**
  - [ ] **Median human response time** to issues and PRs
  - [ ] **Bot-closed issue ratio** ("stale bot theater")
  - [ ] **Open "UE5.x fix" PR backlog**
  - [ ] **Active forks ahead of upstream**
- **Why skipped:** Requires multiple paginated GitHub API calls per repository (issues, comments, PRs, forks); deferred to keep `code-review.yml` fast and low-quota.

### 4. Deeper Static Rules in `codeReview.ts`
- **Safety:**
  - [ ] Symlink escape checks (symlinks pointing outside plugin directory)
  - [ ] `File.*` / `Directory.*` out-of-directory writes in `.Build.cs`
  - [ ] Raw `socket(` calls in C++
- **UE Style:**
  - [ ] Epic naming conventions (`U`/`A`/`S`/`I`/`E`/`T`/`F` prefixes, `b` booleans, `Out` params)
  - [ ] Portable primitives (`int32` vs raw `int`/`long`/`short`)
  - [ ] PascalCase filename-to-class matching
  - [ ] `PCHUsage` / `bUsePrecompiled` checks
  - [ ] Allar's `.uasset` filename prefix checks (`T_`, `M_`, `MI_`, `SM_`, `BP_`)
  - [ ] `.uplugin` `EngineVersion` vs. current UE release drift
- **Code Quality / Slop:**
  - [ ] Restating-the-code comment lexical overlap
  - [ ] Step-narration comments (`// Step 1:`, `// First, ...`)
  - [ ] Emoji & ASCII-banner density, Markdown backticks/bold in comments
  - [ ] `if (this)` / empty `else {}` defensive theater
  - [ ] Heavy allocations / `TArray` rebuilding inside `Tick()`
- **Why skipped:** Scoped v1 to the highest-signal regex/tree checks first; AST/lexical-overlap and naming-convention rules are queued for v2.

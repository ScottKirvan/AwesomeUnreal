# Code Review & Plugin Vetting Guide

::: warning Disclaimer — For Information & Entertainment Only
All automated code reviews, scores, AI-agent indicators, and warnings on Awesome Unreal are provided **for informational and entertainment purposes only**. They make **no claim, warranty, or guarantee of fitness, merchantability, correctness, or safety**. Automated static analysis has blind spots, false positives, and false negatives. **Use any third-party plugin entirely at your own risk**—inspect the source code yourself before compiling or running it. If something breaks, leaks data, or nukes your project, **that is on you, not us—we know nothing.**
:::

## How the Review Works

Awesome Unreal treats every third-party repository as **untrusted data first**. All automated checks run statically on a full git checkout (without submodules) and **never** invoke UnrealBuildTool (UBT) or launch the Unreal Editor.

1. **Plugin Root Scoping:** If the repo contains a `.uplugin` manifest, source, binary, and style checks are scoped to that `.uplugin` directory so sibling Unity folders, example apps, or docs don't distort the plugin's score. If no `.uplugin` exists, Unreal-specific style checks are skipped (`non-unreal-repo`).
2. **Four Unblended Buckets + Overall Score:** Every reviewed repo gets **four independent 0–100 scores**—**Safety**, **Code Quality**, **UE Style**, and **Repo Health**—plus an **Overall** score (the average of the four buckets). Each scored check shows `earned/max` points so you can see exactly how the score was built.
3. **AI-Agent Indicators vs. AI Slop Warning:** Comment style tells (such as em dashes, step narration, or AI attribution) are emitted as **0-point `INFO` indicators**—using an AI coding agent is not penalized on its own. A separate **`Suspected AI Slop / Unfinished Prototype`** warning only fires on non-mature repos (under 90 days old or lacking multi-contributor/release/incremental history) when **2 or more Unreal prototype tells** co-occur with either a UE hallucination tell (`cpp-try-catch`, `logtemp-spam`, `generated-header-order`) + **Code Quality < 50/100**, or **AI-agent indicators + big-bang commits**.

The static scanner, CLI, and workflow live in the standalone [AwesomeUnreal-CodeReview](https://github.com/ScottKirvan/AwesomeUnreal-CodeReview) repository. You can clone it and run the core static scanner locally on your own machine:

```bash
git clone https://github.com/ScottKirvan/AwesomeUnreal-CodeReview.git
cd AwesomeUnreal-CodeReview
npm ci
npx tsx scripts/vet-plugin.ts /path/to/plugin-checkout
```

---

## 1. Safety (Supply-Chain & Capabilities)

Flags capabilities a normal UE plugin should not have without explicit justification.

### Escaping Symlinks (`symlink-escape`)
- **Failure called out:** Symbolic links inside the repo that point outside the plugin root (e.g., `../../etc/passwd`).
- **What it means for users:** Could expose or overwrite files outside the checkout directory when packaged or copied.
- **How the dev can fix it:** Replace symlinks with relative in-repo copies or proper module dependencies.
- **False positives & blind spots:** Legitimate local-dev symlinks fail in CI anyway; binary/archive payloads downloaded at build time are not resolved statically.

### `.uplugin` Build Hooks (`uplugin-build-steps`) & Program Modules (`uplugin-program-module`)
- **Failure called out:** `PreBuildSteps` / `PostBuildSteps` shell hooks in `.uplugin`, or `Program` module types inside a plugin.
- **What it means for users:** `PreBuildSteps` and `PostBuildSteps` can execute arbitrary shell commands on your machine as soon as you build or generate project files.
- **How the dev can fix it:** Remove shell hooks from `.uplugin` and move build logic into standard Unreal `*.Build.cs` module rules.
- **False positives & blind spots:** Some legitimate SDK wrappers use build steps to copy third-party DLLs; only `.uplugin` JSON is inspected, not external batch files referenced indirectly.

### Unexpected Binaries (`unexpected-binaries`) & Helper Scripts (`helper-scripts-present`)
- **Failure called out:** Committed opaque binaries (`.dll`, `.exe`, `.so`, `.dylib`, `.lib`, `.a`) fail under `unexpected-binaries` (30 pts); plain-text scripts (`.bat`, `.ps1`, `.sh`, `.py`) outside `.github/` and `ThirdParty/` warn under `helper-scripts-present` (10 pts).
- **What it means for users:** Prebuilt binaries cannot be audited by reading source code and are a common supply-chain risk. Plain-text helper scripts are auditable and not auto-run by Unreal, though they still ship inside a root `.uplugin` checkout.
- **How the dev can fix it:** Remove committed binaries or compile them from source; move CI and packaging helper scripts into `.github/scripts/` so they are excluded from plugin packaging and copies.
- **False positives & blind spots:** Legitimate `Source/ThirdParty/` SDKs often ship vendor `.lib`/`.dll` files; obfuscated payloads disguised with non-standard extensions can evade extension matching.

### Git Submodules (`gitmodules-present`)
- **Failure called out:** A `.gitmodules` file referencing external repositories.
- **What it means for users:** Submodules pull unreviewed external code that may change or disappear independently of the main repo.
- **How the dev can fix it:** Vendor small dependencies directly or document optional external dependencies clearly.
- **False positives & blind spots:** Many clean plugins use submodules for pinned third-party C++ libraries; static scans with `--no-recurse-submodules` do not inspect code inside submodule repos.

### `.Build.cs` / `.Target.cs` C# Capabilities (`buildcs-process-spawn`, `buildcs-network`, `buildcs-host-tamper`, `buildcs-file-write`, `buildcs-env-var`)
- **Failure called out:** `System.Diagnostics.Process` / `ProcessStartInfo`, `HttpClient` / `WebClient` / `WebRequest`, `Microsoft.Win32.Registry` / `DllImport` / `Assembly.Load`, or `File.*` / `Directory.*` writes inside C# build scripts (`FAIL`). Reading `Environment.GetEnvironmentVariable` is reported separately as a 0-point `INFO` check (`buildcs-env-var`).
- **What it means for users:** `*.Build.cs` executes during project file generation—before you ever compile or run the plugin.
- **How the dev can fix it:** Remove process spawning, network downloads, registry edits, and arbitrary file writes from `.Build.cs`, or restrict paths strictly to `ModuleDirectory`/`PluginDirectory`.
- **False positives & blind spots:** Checking `File.Exists` or benign version-stamping via `git` triggers the same pattern; string concatenation or reflection can bypass regex matching.

### C++ Dangerous Capabilities (`cpp-process-exec`, `cpp-dynamic-load`, `cpp-network`, `cpp-host-paths`, `cpp-evasion-blob`)
- **Failure called out:** Process spawning (`CreateProc`, `system(`, `ShellExecute`), dynamic library loading (`LoadLibrary`, `dlopen`), raw sockets / `FHttpModule` / `WinHttp` / `curl`, host credential paths (`.ssh`, `APPDATA`, `USERPROFILE`), or long base64/hex blobs.
- **What it means for users:** Normal gameplay/math plugins shouldn't spawn shells, probe user credential folders, or decode hidden binary blobs.
- **How the dev can fix it:** Remove unused network/process calls, use standard UE asset/save paths instead of host user directories, and store large lookup tables in clean assets or readable constants.
- **False positives & blind spots:** Networking, analytics, or launcher plugins legitimately use `FHttpModule` or `CreateProc`; `#define` macro obfuscation or split string literals can evade pattern scans.

### Secrets & Dependency Vulnerabilities (`gitleaks-secrets`, `osv-vulnerabilities`)
- **Failure called out:** Hardcoded API keys, tokens, or Discord/Slack webhooks (via Gitleaks), or known CVEs in vendored lockfiles (via OSV-Scanner).
- **What it means for users:** Leaked tokens or vulnerable third-party libraries expose your build or runtime environment.
- **How the dev can fix it:** Revoke leaked secrets, scrub git history, and upgrade vulnerable packages in `package-lock.json` / `requirements.txt` / `vcpkg.json`.
- **False positives & blind spots:** Dummy test tokens in unit tests can trigger Gitleaks (Unreal `ProjectID` GUIDs in `Config/*.ini` are allowlisted; secret `file:line` evidence is redacted from public pages and restricted to admins, editors, and the repo owner). OSV-Scanner only catches C/C++ libraries that include a supported lockfile/manifest.

---

## 2. Code Quality (Maintainability & Prototype/Slop Risk)

Measures structural complexity, C++/UE engineering discipline, and prototype/slop tells.

### Monolithic Source Files (`monolithic-source-file`)
- **Failure called out:** Any C++ `.h` or `.cpp` file exceeding **1,500 lines**.
- **What it means for users:** Giant single-file dumps are hard to audit, slow to compile, and painful to debug or patch when an engine update breaks something.
- **How the dev can fix it:** Split large files into focused classes/translation units by responsibility.
- **False positives & blind spots:** Hand-written physics solvers or generated binding tables can legitimately exceed 1,500 lines; conversely, bad code split across twenty 200-line files won't trigger this rule.

### Cyclomatic Complexity (`lizard-complexity`)
- **Failure called out:** Functions with Cyclomatic Complexity Number (`CCN > 15`) reported by `lizard` (30-point weight).
- **What it means for users:** Deeply nested branches and giant functions are where subtle state bugs hide and maintenance becomes brittle.
- **How the dev can fix it:** Extract helper functions, use early returns, and replace nested `if/else` chains with lookup tables or state machines.
- **False positives & blind spots:** Large `switch` dispatchers or math/solver kernels can have high `CCN` while still being clean; `lizard` measures branching, not algorithmic correctness.

### Static C++ Analysis (`cppcheck-issues`)
- **Failure called out:** Uninitialized variables, potential null dereferences, buffer issues, or unsafe C calls reported by `cppcheck`.
- **What it means for users:** Indicates memory-safety or undefined-behavior risks in native C++.
- **How the dev can fix it:** Fix the flagged lines or initialize members cleanly.
- **False positives & blind spots:** Skipped automatically when no `.cpp`/`.c`/`.cc` translation units exist. Without a full `compile_commands.json` from UBT, `cppcheck` may miss issues hidden behind UE reflection macros (`UCLASS`, `GENERATED_BODY`) or flag macro-expanded code.

### Code Duplication (`jscpd-duplication`)
- **Failure called out:** More than **8%** duplicated token blocks across scanned files via `jscpd`.
- **What it means for users:** Copy-pasted logic means bug fixes often get applied to one copy and missed in others.
- **How the dev can fix it:** Extract shared helpers or templates.
- **False positives & blind spots:** Boilerplate Unreal module/interface stubs in small plugins can inflate percentage duplication.

### C++ `try/catch` Blocks (`cpp-try-catch`)
- **Failure called out:** `try { ... } catch` blocks in UE C++ source.
- **What it means for users:** Unreal disables C++ exceptions by default (`bEnableExceptions = false`), so `try/catch` is a classic tell of code written without compiling in UE or copied from non-UE C++.
- **How the dev can fix it:** Replace `try/catch` with Unreal error checks, `TOptional`, `TValueOrError`, or `check`/`ensure` guards.
- **False positives & blind spots:** Plugins wrapping third-party STL libraries with `bEnableExceptions = true` in `.Build.cs` legitimately use `try/catch`.

### `LogTemp` Spam (`logtemp-spam`)
- **Failure called out:** 3 or more `UE_LOG(LogTemp, ...)` calls without a `DEFINE_LOG_CATEGORY` in the plugin.
- **What it means for users:** Floods the Output Log with unfilterable messages—typical of stitched-together prototypes.
- **How the dev can fix it:** Declare `DEFINE_LOG_CATEGORY(LogMyPlugin)` / `DECLARE_LOG_CATEGORY_EXTERN(...)` and use it instead of `LogTemp`.
- **False positives & blind spots:** Tiny 1-file utility plugins might intentionally use `LogTemp` once or twice (only `>= 3` triggers).

### Defensive Theater (`defensive-theater`) & `Tick()` Allocations (`tick-allocations`)
- **Failure called out:** `if (this)` checks, empty `else {}` blocks, or `NewObject` / `SpawnActor` / `TArray<` allocations inside `Tick()`.
- **What it means for users:** `if (this)` and empty `else {}` are cargo-cult boilerplate; allocating in `Tick()` causes frame hitches and GC pressure.
- **How the dev can fix it:** Remove `if (this)` and empty `else` branches, and pre-allocate buffers or move spawns out of `Tick()`.
- **False positives & blind spots:** Helper functions called *from* `Tick()` that allocate won't be caught by a single-function `Tick` scan.

### Placeholder Comments (`placeholder-todos`) & Automation Tests (`automation-tests` / `no-automation-tests`)
- **Failure called out:** 4+ `TODO` / `FIXME` / `For now, just...` / `Example usage` comments, or absence of `Tests/` / `IMPLEMENT_SIMPLE_AUTOMATION_TEST`.
- **What it means for users:** Unfinished placeholders and zero tests suggest prototype-grade code that hasn't been regression-tested.
- **How the dev can fix it:** Finish or remove stub comments and add basic Unreal Automation smoke tests.
- **False positives & blind spots:** Small editor utilities often rely on manual in-editor testing; conversely, having an empty `Tests/` file satisfies the file-presence check without proving test depth.

### Git History Shape (`git-big-bang-commits`, `git-high-churn`)
- **Failure called out:** `>= 85%` of total lines landed in the top 3 commits (when `totalCommits > 1`), or high deleted/added line churn (`> 1.5`).
- **What it means for users:** Can indicate a one-shot AI dump or blind trial-and-error thrashing.
- **How the dev can fix it:** Commit incremental, focused changes.
- **False positives & blind spots:** Legitimate developers who develop privately and squash-commit on open-source release will trigger `git-big-bang-commits`; single-commit initial repos (`totalCommits === 1`) are not penalized.

### AI Coding Agent Indicators (`ai-attribution`, `comment-prose-leak`, `step-narration-comments`, `comment-markdown-emoji`) — **0 Points (`INFO`)**
- **Failure called out:** Explicit AI attribution or agent config files (`Generated by Claude/ChatGPT/Copilot`, `Co-authored-by` AI trailers in commits, `CLAUDE.md`, `.cursorrules`, `.github/copilot-instructions.md`), non-ASCII prose punctuation in comments (em/en dashes `—`/`–`, smart quotes, ellipses), `// Step 1:` / `// First,` narration, or emoji / Markdown backticks in comments.
- **What it means for users:** Informational only—suggests an AI coding agent likely drafted or edited the comments. **Carries 0 penalty points** and is not bad on its own.
- **How the dev can fix it:** Use plain ASCII comments that explain *why* rather than restating *what*.
- **False positives & blind spots:** **Non-English comments (e.g., Korean, Japanese, Chinese) or Unicode math symbols** in comments—or typographic dashes pasted from docs/Notion—can trigger `comment-prose-leak` even when written by a human, and developers who naturally write inline `` `backticks` `` in comments can trigger `comment-markdown-emoji`.

---

## 3. UE Style (Unreal Engine Conventions)

Checks adherence to Epic's C++ and asset conventions without compiling UHT.

- **Missing `#pragma once` (`missing-pragma-once`) & `*.generated.h` Order (`generated-header-order`):** Reflected headers must include `#pragma once` and put `*.generated.h` last, or UHT fails to compile. *Blind spot:* Pure non-UObject C++ headers don't use `.generated.h`.
- **Monolithic `Engine.h` Includes (`engine-h-include`):** Including `Engine.h` in headers slows down every translation unit that includes it; use `CoreMinimal.h` + forward declarations.
- **Raw `UObject*` `UPROPERTY()` (`raw-uobject-ptr`):** UE5 prefers `TObjectPtr<T>` for `UPROPERTY` object pointers. *False positive:* Plugins intentionally targeting UE4.27 + UE5 compatibility often keep raw `UObject*`.
- **Boolean `b` Prefix (`epic-bool-prefix`) & Non-Portable Primitives (`non-portable-primitives`):** Epic requires `b` prefixes on `bool` properties and `int32`/`uint32` instead of `unsigned int`/`long`. *False positive:* Third-party C++ interop wrappers.
- **`.Build.cs` Hygiene (`missing-pch-usage`, `precompiled-flag`):** Omitting explicit `PCHUsage` or setting `bUsePrecompiled = true` when shipping source.
- **`.uasset` Naming (`uasset-naming`) & `.uplugin` Engine Drift (`uplugin-engine-drift`):** Checks Allar-style prefixes (`T_`, `M_`, `MI_`, `SM_`, `BP_`, `MF_`, etc.) and flags `.uplugin` `EngineVersion` older than UE 5.2. *Blind spot:* Binary `.uasset` internals are not parsed.
- **Formatting Drift (`clang-format-drift`):** Checks C++ formatting via `clang-format`. *False positive:* Slate's bracketed syntax (`SNew(...)`) often clashes with standard `clang-format` rules.
- **Committed Build Artifacts (`committed-build-artifacts`):** Flags `Binaries/`, `Intermediate/`, `Saved/`, or `DerivedDataCache/` committed to git, which bloats clones and causes stale-binary crashes.

---

## 4. Repo Health

Evaluates whether the repository is alive, licensed, and maintained.

- **License Clarity (`license-clear`, `license-missing`, `license-custom`):** Checks for a clear OSI license vs. missing or `NOASSERTION`. Without a license, all rights are reserved by default.
- **Archived (`repo-archived`) & Fork Status (`repo-fork`):** Archived repos are read-only upstream; forks should be checked against upstream divergence.
- **Commit Pulse (`repo-active`, `repo-stale-1y`, `repo-stale-2y`) & Releases (`has-releases`, `no-releases`):** Flags repos untouched for >1 or >2 years or without tagged releases. *False positive:* Feature-complete math/utility plugins can be stable with few commits.
- **Maintainer Responsiveness (`responsive-maintainer`, `slow-maintainer-response`, `stale-bot-theater`, `unmerged-ue-fix-prs`, `active-forks-ahead`):** Measures median human response time on issues/PRs, bot-closed issue ratio, open PRs mentioning UE5 fixes, and forks actively ahead of upstream. *Blind spot:* Requires GitHub API access and can be skewed if maintainers handle support on Discord instead of GitHub Issues.
- **CI, Changelog, Bus Factor & OpenSSF Scorecard (`ci-present`/`ci-missing`, `changelog-present`/`changelog-missing`, `git-bus-factor`, `openssf-scorecard`):** Checks for `.github/workflows/`, `CHANGELOG.md`, single-author bus factor, and OpenSSF Scorecard score. *False positive:* Solo indie plugins normally have a bus factor of 1.

---

## Fork Rules

1. **Downstream fork, not in DB:** Allow submission.
2. **Upstream matches existing downstream fork:** Upstream replaces the downstream fork.
3. **Downstream fork of archived upstream:** Allow replacement if the downstream fork diverges from the archived upstream.
4. **Unclear license or abandonment:** Requires a manual petition / editor review.

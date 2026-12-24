# Code Review & Plugin Vetting Standards

Awesome Unreal treats every third-party Unreal Engine plugin repository as **untrusted data first**. All automated checks run statically on a bare checkout without invoking UnrealBuildTool (UBT) or launching the Editor.

You can run the exact same checks locally on your own machine or in GitHub Actions on your own token budget using `app/scripts/vet-plugin.ts`:

```bash
cd app
npx tsx scripts/vet-plugin.ts /path/to/plugin-checkout
```

## Four Unblended Score Buckets (0–100)

Instead of hiding trade-offs behind a single pass/fail number, every reviewed plugin is scored across **four independent 0–100 buckets**:

### 1. Safety (Supply-Chain & Capabilities)
Flags capabilities a normal UE plugin should not have without explicit justification:
- **`.uplugin` build hooks:** `PreBuildSteps` or `PostBuildSteps` (arbitrary shell execution during build).
- **Unexpected binaries & scripts:** Committed `.dll`, `.exe`, `.so`, `.dylib`, `.lib`, `.a`, `.bat`, `.ps1`, `.sh`, or `.py` files.
- **`.Build.cs` / `.Target.cs` (C#):** `System.Diagnostics.Process`, `ProcessStartInfo`, `HttpClient` / `WebClient` / `WebRequest`, `Microsoft.Win32.Registry`, `Environment.GetEnvironmentVariable`, `DllImport`.
- **C++ capabilities:** `FPlatformProcess::CreateProc` / `ExecProcess`, `system(`, `popen(`, `ShellExecute`, `CreateProcess`, `LoadLibrary` / `GetProcAddress` / `dlopen`, raw sockets / WinHttp / `curl`, host credential paths (`.ssh`, `APPDATA`, `LOCALAPPDATA`).
- **Git submodules:** Presence of `.gitmodules` pointing to external repositories.

### 2. UE Style & Hygiene
Checks adherence to Unreal Engine conventions without requiring full UBT header compilation:
- **`#pragma once`** in headers and `*.generated.h` as the last `#include` in reflected headers.
- **UE5 style drift:** Raw `UObject*` `UPROPERTY()` fields vs. `TObjectPtr<...>`, unconditional `Engine.h` includes.
- **Repository hygiene:** Committed `Binaries/`, `Intermediate/`, `Saved/`, or `DerivedDataCache/` folders.

### 3. Code Quality (Slop / Prototype Risk)
Scores whether the code looks engineered and maintainable rather than a hastily stitched prototype (100 = clean, 0 = high prototype/slop risk):
- **UE logging & exceptions:** Over-reliance on `LogTemp` without a `DEFINE_LOG_CATEGORY`, or C++ `try { ... } catch` blocks (disabled by default in UE).
- **Prose leakage in comments:** Non-ASCII em dashes (`—`), en dashes (`–`), smart quotes (`“ ”`), or Markdown formatting leaked into C++ comments.
- **Unfinished placeholders:** High density of `TODO: implement`, `For now, just...`, or `Example usage` comments.
- **Test surface:** Presence of `Tests/` or `IMPLEMENT_SIMPLE_AUTOMATION_TEST` coverage.

### 4. Repo Health
Evaluates whether the repository is alive, maintainable, and cleanly licensed:
- **Pulse & compatibility:** Recent commits, tagged releases, and alignment with current UE5 releases.
- **License clarity:** Valid OSI/clear license vs. `NOASSERTION` or missing license.
- **CI & automation:** `.github/workflows/` presence.
- **Maintenance status:** Archived flag and fork status.

## Fork Rules
1. **Downstream fork, not in DB:** Allow submission.
2. **Upstream matches existing downstream fork:** Upstream replaces the downstream fork.
3. **Downstream fork of archived upstream:** Allow replacement if the downstream fork diverges from the archived upstream.
4. **Unclear license or abandonment:** Requires a manual petition / editor review.

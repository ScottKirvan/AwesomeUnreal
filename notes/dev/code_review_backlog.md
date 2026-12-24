# Code Review & Vetting — Remaining Engine-Only Items

All static, git-history, external CLI (`Gitleaks`, `OSV-Scanner`, `clang-format`, `cppcheck`, `lizard`, `jscpd`, `OpenSSF Scorecard`), and GitHub API responsiveness checks are now wired into [`app/src/lib/codeReview.ts`](../../app/src/lib/codeReview.ts), [`app/scripts/vet-plugin.ts`](../../app/scripts/vet-plugin.ts), and [`.github/workflows/code-review.yml`](../../.github/workflows/code-review.yml).

The only items from the vetting spec that remain outside the standard GitHub-hosted `ubuntu-latest` runner are those that require an **Unreal Engine installation / build**:

- **Sandboxed `RunUAT BuildPlugin`:** Compiling the plugin against a target UE version inside a disposable container/VM.
- **UnrealHeaderTool (UHT) & `clang-tidy`:** Deep AST/reflection validation and `clang-tidy` checks requiring a UBT-generated `compile_commands.json`.
- **In-Editor `.uasset` Content Validator:** Inspecting binary `.uasset` properties (texture settings, Blueprint variables, stale redirectors) via Unreal Editor commandlets / Asset Standards Validator.

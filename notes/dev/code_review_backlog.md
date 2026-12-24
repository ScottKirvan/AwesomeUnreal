# Code Review & Vetting — Skipped Items

Only items requiring an **Unreal Engine installation / build** are skipped on the standard GitHub-hosted `ubuntu-latest` runner:

- **Sandboxed `RunUAT BuildPlugin`:** Skipped because compiling a plugin requires an Unreal Engine installation inside a disposable container or VM.
- **UnrealHeaderTool (UHT) & `clang-tidy`:** Skipped because UHT reflection checks and accurate `clang-tidy` analysis require UnrealBuildTool and a generated `compile_commands.json`.
- **In-Editor `.uasset` Content Validator:** Skipped because inspecting binary `.uasset` properties (texture settings, Blueprint variables, stale redirectors) requires Unreal Editor commandlets / Asset Standards Validator.

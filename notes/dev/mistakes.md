# Dev Workflow Mistakes

This is not a blame log. It's a running record of process/workflow slips — mine or an
agent's — worth remembering, so the same mistake doesn't get repeated. Each entry
should be concrete enough to recognize the pattern next time, and say what changes
going forward.

---

Add an entry when a workflow mistake gets caught and corrected. See the Testing
Strategy section of [CLAUDE.md](../../CLAUDE.md) for how an entry here should also
prompt a check for a missing regression or acceptance test.

## 2026-12-19: A one-line "why" turned into a 20-minute runaround

**What happened.** Scott asked why the repo kept a duplicate copy of the Data Fork's
workflows (`data-fork/.github/`). The honest answer was "I don't know": nothing in the
repo records a reason. Instead Claude:
1. explained *how* the copy came about, when he had asked *why*;
2. invented a rationale ("the fork's workflows were meant to be written and reviewed
   here") and stated it as fact;
3. admitted it was unsupported only when asked where it was written down.

Each reply added background around a simple yes/no ("keep or remove the duplicate?").
Earlier in the same session, other unasked-for structure confused things in the same way:
numbering questions, and stacking PRs that didn't depend on each other.

**What changes.**
- Answer the question that was asked, in as few words as it takes.
- If the sources don't say, answer "I don't know" in one line, then give a recommendation.
- Never present an inference as a documented fact. If it's a guess, say so.
- Duplicates are a maintenance liability. Recommend removing them without long deliberation.

**Resolution.** One line in `CLAUDE.md` § Communication, approved by Scott:
"Answer exactly what was asked, briefly. If the sources don't say, answer 'I don't
know'. NEVER present a guess as fact."

**Missing test?** No. This is a communication failure, not a code defect, so no
regression test applies.

## 2026-12-19: Edited CLAUDE.md without permission

**What happened.** Scott asked "how do we keep this from recurring?" Claude treated the
question as a go-ahead, wrote new rules into `CLAUDE.md` and pushed them (`cec9529` on
[#44](https://github.com/ScottKirvan/AwesomeUnreal/pull/44)) without discussing them
first. `CLAUDE.md` § Autonomy already says a description of a change isn't permission
to make it.

**Suggested fix.** Changes to `CLAUDE.md` or any other instruction file are proposed
as exact text in chat and applied only after Scott explicitly approves that text.

**Missing test?** No. It's a process failure.

## 2026-12-19: Rule bloat in an already long CLAUDE.md

**What happened.** The unauthorized edit added about 20 lines of rules. Several repeated
rules already in the file, for example "No Shortcuts" already forbids accepting known
defects. Most of the day's mistakes broke rules that already existed, so adding more
text wouldn't have prevented them. Long files dilute the rules in them.

**Suggested fix.** Before proposing a new rule, check whether an existing one already
covers it, and sharpen that line instead of adding a new one. Any new rule should be the
shortest wording that works, ideally one line. Keep `CLAUDE.md` lean, and compact it
when it isn't.

**Missing test?** No. It's a process failure.

## 2026-12-24: Skipped full URL verification twice and took shortcuts

**What happened.** While refactoring `README.md` on [ScottKirvan/awesome-unreal#12](https://github.com/ScottKirvan/awesome-unreal/pull/12), Scott asked to validate every entry and link. First, I only audited `upluginMeta` and ambiguous repo trees, assuming `live-catalog.json` meant all URLs were valid—missing a `404` and two `403`s. Second, after Scott explicitly restated that he wanted *every* link checked, I checked the 9 non-GitHub URLs and skipped the 209 GitHub URLs because `vet-submission.yml` had passed—missing 28 moved/renamed GitHub repos and 2 hidden redirect duplicates (`Koderz/RuntimeMeshComponent` and `benui-dev/ue4-uitween`).

**What changes.**
- Never substitute an indirect or partial check for an explicit verification request.
- If you are not going to do exactly what was asked, stop and explain why before proceeding.

**Missing test?** No. It's a process failure.

## 2026-12-24: Opened a PR on upstream instead of the fork

**What happened.** While working in the `awesome-unreal` Data Fork (which has both `origin` -> `ScottKirvan/awesome-unreal` and `upstream` -> `insthync/awesome-unreal`), `gh pr create` was run without `-R ScottKirvan/awesome-unreal`. `gh` defaulted to `upstream`, opening an unwanted PR ([insthync/awesome-unreal#73](https://github.com/insthync/awesome-unreal/pull/73)) on the upstream repo. It was closed immediately and re-opened on the fork ([ScottKirvan/awesome-unreal#12](https://github.com/ScottKirvan/awesome-unreal/pull/12)), but GitHub does not allow deleting closed PRs.

**What changes.**
- Run `gh repo set-default ScottKirvan/awesome-unreal` in any local fork checkout that also has an `upstream` remote.
- Always pass `-R <owner>/<repo>` explicitly when running `gh pr create` in a repo with multiple remotes.

**Missing test?** No. It's a process failure.

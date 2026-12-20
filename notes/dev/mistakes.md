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

**Resolution.** These rules are now in `CLAUDE.md` § Communication ("Answering" and
"PR shape"). Every session and agent in this repo loads that file before starting, so
the fix doesn't depend on any one session's memory.

**Missing test?** No. This is a communication failure, not a code defect, so no
regression test applies.

# Gamification & Achievement Symbols Design

Distilled from Yu-kai Chou's Octalysis framework and [Badge Gamification Guide](https://yukaichou.com/gamification-study/badge-gamification-guide/) (Game Technique #2: *Achievement Symbols*), applied to Awesome Unreal's strat-style member patches.

## 1. Core Principles

1. **Achievement Symbols, Not Participation Trophies:** A badge without a real challenge or meaningful contribution is hollow. Every patch should pass the *bragging-rights test*: *"Would an Unreal developer proudly display this patch on their profile?"*
2. **Desired Actions First:** Design patches to reinforce high-value community behaviors—maintaining open-source UE resources, contributing PRs, testing beta/experimental builds, filing actionable issues, and writing compatibility reviews.
3. **Tactile Craft (Strat-Style Patches):** Generic clip-art kills pride of ownership. Bold, high-contrast tactical patches give each symbol distinct identity and collectability.
4. **Balance the Octalysis Core Drives:**
   - **CD2 — Development & Accomplishment:** Earned through real effort, skill, or milestone thresholds.
   - **CD4 — Ownership & Possession:** A curated patch rack on the profile that members build over time.
   - **CD5 — Social Influence & Relatedness:** Visible on member cards and profiles for peer recognition.
   - **CD6 — Scarcity & Impatience:** Limited cohort or event patches (e.g. `OG`, UnrealFest).
   - **CD7 — Unpredictability & Curiosity:** Secret "Easter-egg" patches discovered organically rather than listed as a checklist.
   - **Avoid CD8 (Loss/Anxiety) & Grind Fatigue:** Don't punish lapsed visits or reward trivial clicks.

## 2. Audit of Initial Launch Patches

| Patch | Stage | Octalysis Drive | Assessment & Refinement |
| --- | --- | --- | --- |
| **Maintainer** | Stage 1 | CD2 Accomplishment, CD5 Social | **Keep.** Core identity symbol for shipping and maintaining an open-source UE resource. |
| **Contributor** | Stage 1 | CD2 Accomplishment, CD5 Social | **Keep.** Rewards real merged commits across catalog repos. |
| **Maven** (500+ ★) | Stage 1 | CD2 Accomplishment, CD5 Social | **Keep.** High-prestige impact symbol. Candidate for tiered chevrons later (500 / 2k / 10k ★). |
| **Experimentalist** | Stage 1 | CD2 Accomplishment | **Keep.** Rewards bleeding-edge builders; in Stage 2, also award for submitting beta UE compatibility reviews. |
| **OG** (First 100) | Stage 2 | CD6 Scarcity, CD5 Social | **Keep.** Classic limited-cohort scarcity patch with strong bragging rights. |
| **Supporter** (`$`) | Stage 2 | CD5 Social, CD4 Ownership | **Keep.** Patronage recognition for sustaining the project. |
| **Hunter / Seeker** | Stage 2 | CD2 Accomplishment | **Keep.** Reinforces filing actionable GitHub issues and bug reports. |
| **Night Owl** | Stage 2 | CD7 Curiosity (Easter Egg) | **Make secret.** Showing this as a locked checklist invites contrived clock-watching; works best as a surprise unlock. |
| **Early Bird** | Stage 2 | CD7 Curiosity (Easter Egg) | **Make secret.** Same as Night Owl—reveal only once triggered. |
| **Stalker** | Stage 2 | CD7 Curiosity (Easter Egg) | **Make secret.** Fun surprise for members who follow/track many maintainers; keep hidden until earned. |
| **Frequent Visitor** | Stage 2 | CD2 Accomplishment (Risk: PBL) | **Refine or fold.** Raw visit counts risk feeling like a participation trophy. Tie to a meaningful streak (e.g. returning across 4+ distinct weeks) or replace with a reviewer/curator milestone. |

## 3. Concrete Next Steps

1. **Support `secret: true` in `badges.ts` / `manifest.json`:** Hide secret Easter-egg patches (`night-owl`, `early-bird`, `stalker`) from the locked patch grid until unlocked, preserving CD7 surprise and delight.
2. **Refine `frequent-visitor`:** Require meaningful multi-week engagement rather than raw page loads before enabling in Stage 2.
3. **Add Review & Event Patches (Stage 2+):** Introduce patches tied directly to desired Stage 2 actions—e.g. *First Compatibility Review*, *UnrealFest* location check-in, and tiered *Maven* chevrons.

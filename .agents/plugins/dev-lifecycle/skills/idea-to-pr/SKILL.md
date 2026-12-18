---
name: idea-to-pr
description: >-
  Master end-to-end Antigravity workflow skill turning ideas into shipped and
  merged single or stacked Pull Requests: Stage 1 Think Tank Swarm, GitHub
  Stacked PR slicing, iterative Dev/QA loops with fail-if-broken tests, 3/4-lens
  Reviewing Swarm, native GitHub CI checks, automatic squash-merge on green, and
  post-ship Metrics & Retro evaluation (plus zero-impact CVE auto-patching).
---

# Idea to PR — Autonomous Multi-Team Lifecycle

Orchestrate these stages natively through Antigravity whenever the user shares
an idea, feature request, or bug report. (For automated zero-impact CVE bumps,
use [cve-patching](../cve-patching/SKILL.md).)

> **Branch, PR & Merge Authorization (`AUTO_MERGE_ON_GREEN`):** The user has
> authorized creating feature/stack branches, opening Pull Requests, and
> **squash-merging verified PRs on their behalf** once QA, unanimous Reviewing
> Swarm `APPROVE` (`3` non-UI lenses, `4` UI lenses), and native GitHub CI `Checks`
> are all green. Never push directly to `main` or `master`, and never ask the
> user to merge PRs.

## Stage 1: Triage & Think Tank Swarm (`think-tank` + `spec-and-docs`)

1. Orient from `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/MILESTONES.md`, and
   `docs/METRICS.md`.
2. **Trivial 1-line fix:** Skip Think Tank and mini-spec; proceed directly to a
   single `fix/<slug>` branch.
3. **Non-trivial idea or feature:** Run [think-tank](../think-tank/SKILL.md)
   (`thinker-product`, `thinker-architect`, `thinker-devil` -> converged
   `product-architect` spec via [spec-and-docs](../spec-and-docs/SKILL.md)).
4. **Sizing decision:** Choose **Single PR** (`feat/<slug>` off `main`) OR
   **GitHub Stacked PRs** (`stack/<slug>/01-...` off `main`, `02-...` off `01-...`,
   etc.) for large problems.

## Stage 2: Execute Per PR / Per Stack Slice (Sequential on `workspace: "inherit"`)

Repeat these sub-steps sequentially for the Single PR or for each slice
`01 .. N` in the stack:

1. **Branch:**
   - Single PR: `git checkout -b feat/<slug> main`
   - Stack slice `01`: `git checkout -b stack/<slug>/01-<slice> main`
   - Stack slice `k` (`k > 1`): `git checkout -b stack/<slug>/0k-<slice> <base-branch>`
     (off `main` if earlier slices already merged, or off `stack/<slug>/0(k-1)-<prev>`
     if keeping earlier slices open concurrently).
2. **Design Blueprint ([design-studio](../design-studio/SKILL.md) Phase A, UI Slices):**
   When the slice touches `apps/web/` or visual UI, `designer-lead` produces a
   concrete layout/token blueprint aligned with `docs/DESIGN.md` before Dev codes.
3. **Dev <-> QA Loop ([dev-and-qa-flow](../dev-and-qa-flow/SKILL.md)):**
   Development implements the slice + **fail-if-broken regression tests**;
   Testing & QA verifies break-sensitivity, edge cases, full checks, and
   `browser` UI QA (capturing desktop `1280x800` & mobile `390x844` screenshots
   on UI slices, iterating up to 5 rounds until `PASS`).
4. **Design Critic Audit ([design-studio](../design-studio/SKILL.md) Phase B, UI Slices):**
   `designer-critic` (`reviewer-design`) audits the real desktop & mobile
   screenshots against `docs/DESIGN.md` + Anti-AI-Slop rules, looping visual
   fixes through Dev + QA up to 5 rounds until `APPROVE`.
5. **Reviewing Swarm Loop ([review-swarm](../review-swarm/SKILL.md)):**
   Parallel read-only reviewers (`reviewer-spec`, `reviewer-security`,
   `reviewer-qa`, plus `reviewer-design` on UI slices) audit `git diff <base>...HEAD`
   and loop fixes through Dev + QA until unanimous `APPROVE` (up to 5 rounds).
6. **Commit, Push, Open PR, Native CI & Auto-Merge:**
   - Update spec status (`Implemented` on final slice) & `docs/MILESTONES.md`.
   - Commit cleanly and push: `git push -u origin "$(git branch --show-current)"`.
   - Open PR via `github` skill targeting its stack base (`--base main` or
     `--base <parent-slice-branch>`), including a **Stack Map** in the PR body
     using `.github/pull_request_template.md` (with REST fallback
     `gh api -X POST repos/{owner}/{repo}/pulls` if GraphQL returns `HTTP 403`).
   - Verify native GitHub CI completes green (`gh pr checks <num> --watch --interval 5`
     or `gh run watch`); if CI fails, fix on the same branch, re-push, and
     re-verify.
   - **Auto-Merge on Green:** Once all checks pass, squash-merge the PR on the
     user's behalf (`gh pr merge <num> --squash --delete-branch`, or REST fallback
     `gh api -X PUT repos/{owner}/{repo}/pulls/<num>/merge -f merge_method=squash`
     + delete remote branch), then sync local `main` (`git checkout main && git pull origin main`).
     If earlier open stack slices target a merged branch, retarget/rebase the next
     slice onto updated `main` before merging it.

## Stage 3: Metrics & Workflow Retro (`workflow-retro`)

1. Run [workflow-retro](../workflow-retro/SKILL.md) to append the shipped PR /
   stack scorecard row to `docs/METRICS.md`.
2. If retro triggers fire (escalation, `> 3` QA/Review rounds, unexpected CI
   failure, or every ~5 PRs), have `metrics-analyst` inspect and open + merge a
   minimal, right-sized `chore/workflow-retro-*` PR (adding nuance OR trimming
   prompt bloat) after Reviewing Swarm + CI pass.
3. Report merged PR link(s), fail-if-broken QA & native CI results, Reviewing
   Swarm verdicts, and any retro updates.

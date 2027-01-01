# Implementation plan: plan, implement, accept, repeat

Date: 1 January 2027. Status: proposed follow-up to the running task **Analyze agent logic and skills**. This document adds the explicit implementation/acceptance loop to the existing reliability work. It does not claim that the proposed runtime behavior is implemented.

## Baseline and relationship to the existing plan

The source plan is [the Pong React reliability action plan](pong-react-reliability-action-plan.md), AL-01–AL-12. Supporting delivery records are [P0 containment](p0-coding-session-implementation.md), [script runners](script-runners.md), [telemetry](session-telemetry.md), and [AL-06 task progress](task-progress.md). The broader [implementation roadmap](implementation-roadmap.md) remains background scope.

This assessment inspected the shared working tree based on commit `ddc4af1`, including uncommitted implementation changes, and read the recent activity of the named running task. That task is actively editing the same checkout. Status below is a review snapshot, not a frozen release or an independent full-suite certification. Existing test counts in delivery records describe those increments only; the latest AL-06 full-suite verification was still in progress in the inspected task activity.

Earlier discussion said there was only a tool loop. The current checkout now also has AL-06 task-state tracking and evidence-based final reporting. These are useful foundations, but they still do not enforce the proposed outer repair-until-acceptance loop.

| Existing item | Observed status | Carry forward |
| --- | --- | --- |
| AL-01 whole-task budgets | Core cumulative accounting delivered; original checklist retains accounting follow-ups | Reuse existing root limits for every planning, repair, acceptance and summary request; audit remaining accounting gaps |
| AL-02 deadlines and stopping | Deadline, inherited cancellation and checkpoint preservation delivered; AL-05/06 add reporting | Keep bounded terminal outcomes; verify approval-wait treatment and current stop evidence |
| AL-03 trustworthy execution | Managed checks, pipefail, script adapters and bounded output delivered | Add explicit repair postconditions and runner/discovery evidence where supported; process exit alone is insufficient |
| AL-04 repair containment | Default failure cap and protection across renamed checks/edits delivered | Connect diagnostic transitions and outer-loop attempts without resetting limits |
| AL-05 observability | Marked delivered and verified in the existing plan | Extend metadata for plan revision, cycle and acceptance outcome without raw project content |
| AL-06 task progress | Implemented in current source; latest validation in flight at inspection | Extend rather than replace task state, check freshness, scopes and private checkpoints |
| AL-07 skill selection/continuation | Open; catalog, explicit loading and model-selected read_skill already exist | Make selected guidance and supported continuation explicit and bounded |
| AL-08 compact skills | Open; selected bodies can appear in active guidance and historical loader results | Reduce projected duplication and split broad workflows |
| AL-09 edit reliability | Open with existing checked editing and diagnostic mechanisms | Add missing incident regressions and structural verification |
| AL-10 context/current state | Partial existing context fitting, summaries and runtime context checks; original item remains open | Preserve structured plan and acceptance state across compaction and safe resume |
| AL-11 incident benchmark | Open | Add outer-loop success, premature-final and blocked-task cases |
| AL-12 performance optimization | Deferred pending measurements | Optimize only after the new loop is measured |

Unchecked requirements in the original plan remain open unless independently verified. This document does not modify the other task's source files or check off its work.

## Required agent behavior

1. Read the prompt and project `agent.md`; discover relevant bundled/project `skills/skill-*.md` guidance with existing override and approval rules.
2. Inspect the repository and create a bounded implementation plan with acceptance criteria.
3. Enter the outer loop: implement the next steps or repair acceptance failures, then evaluate acceptance against current evidence.
4. If acceptance is incomplete and recovery is authorized and feasible within the remaining limits, return to implementation in the same task.
5. If all required criteria are satisfied, enter final-answer-only mode and report the evidence.
6. If progress requires permission/input, an outcome is unknown, or a hard limit is reached, stop with a concrete blocked report.

```text
prompt + agent.md + selected skills
                  |
          inspect -> plan + criteria
                  |
          +-> implement / repair
          |       |
          |    acceptance evaluation
          |       |
          +-------+ recoverable unmet criteria, limits remain
                  |
             all satisfied -> final answer
             hard blocker  -> blocked report
```

The existing model/tool loop runs inside this workflow. Do not introduce a second tool dispatcher or recursively call `runAgent` for repairs: a new manual turn currently resets task-local evidence and budgets. Compression is context maintenance within the loop; it never resets task effort or acceptance evidence.

Analysis-only tasks can finish with inspection evidence. Verification-only tasks cannot acquire write permission from this loop. A small task may have one plan step; planning must scale to the request.

## Current gap in the implementation

`src/features/task/index.ts` tracks required check labels, command identities, mutation generations, failures and terminal reports. Passing evidence becomes stale after potentially mutating operations; changing a label or command cannot erase a failing identity. The task schema currently has no implementation steps or acceptance-criterion mapping.

In `src/harness.ts`, a tool-free model response calls `taskProgress.finish()` and returns either that response or a blocked report. Recoverable missing, stale or failed checks do not automatically schedule another implementation cycle. A configured but unmet trusted workflow also rejects premature completion rather than providing a general repair cycle.

`workflow.verify` is a trusted, pure boolean callback. It remains the authority for application-defined semantic verification. Markdown guidance and model-authored acceptance text cannot install verifiers or grant permissions. Successful check exits and model assertions must remain distinct from semantic verification.

## Ordered implementation increments

### IL-01 — Establish the baseline and acceptance model

Depends on: current AL-06 implementation settling. Status: planned.

- Review the latest AL-06 validation and reconcile outstanding AL-01–AL-04 requirements with tests before changing behavior.
- Extend the task schema with bounded plan steps, stable IDs, criterion references, plan revision, cycle number and pending work. Keep the existing check identities and mutation freshness rules.
- Distinguish model-proposed criteria from application-defined checks and user requirements. Criteria can be recorded as satisfied, unmet, pending, stale, unknown or requiring human review; self-reported completion is not verified evidence.
- Select one validated runtime update interface for the plan, using the existing tool/schema/authorization pipeline if model-authored updates are required. Reject unsupported fields and oversized plans. Planning operations cannot mutate approval policy or executable verifier definitions.
- Define the readiness policy explicitly: all required steps resolved, all required criteria supported by fresh evidence, no unresolved blockers, and any configured trusted contract satisfied. Criteria lacking a supported verification method remain unverified or require human review.

Targets: `src/features/task/schema.ts`, `src/features/task/index.ts`, `src/agent.ts`, task/harness tests.

Acceptance: two independent criteria cannot be satisfied by one unrelated passing check; a model claim cannot mark an unmet trusted criterion verified; task snapshots are bounded and cloned; old callers and analysis tasks retain supported behavior.

### IL-02 — Enforce the bounded implementation/acceptance loop

Depends on: IL-01. Status: planned. This is the central new capability.

- Separate nonterminal acceptance assessment from `finish()`, so asking whether a task is ready does not irreversibly close it.
- At a premature tool-free response, inspect readiness before emitting success. For recoverable unmet criteria, retain the complete response, project bounded factual feedback about pending criteria and continue the existing harness loop.
- Apply feedback after failed batches as well as model attempts to finish. Preserve one result per proposed tool, sequential dispatch and per-result checkpoints.
- Continue for missing/stale checks and repairable check failures only when task scope permits the necessary work. Verification-only failures requiring edits produce a blocker.
- Keep denied operations, unknown side effects, cancellation, deadlines and exhausted budgets terminal. Never retry them automatically or invent a new recovery allowance.
- Count every continuation request against existing model/token/deadline limits; add a bounded no-progress/cycle policy if existing caps do not cover repeated text-only endings. Successful edits do not reset repair failure counts.
- After acceptance, reuse final-answer-only enforcement, including blocking unexpected tool proposals. Preserve the existing trusted-contract path and its regression coverage.

Targets: `src/harness.ts`, task state, workflow integration, progress/loop accounting, `src/run-tools.ts` only where existing integration requires it.

Acceptance: deterministic transcripts prove fail -> repair -> rerun -> pass completes in one manual turn; premature final text with a missing check continues; a late edit invalidates an earlier pass; endless text-only endings stop within limits. Denial/unknown outcomes cause zero automatic replays. Final success permits no additional side effects.

### IL-03 — Make acceptance evidence reliable

Depends on: IL-01–IL-02; incorporates remaining AL-03/04/09 work. Status: planned.

- Bind each criterion to explicit check identities or supported trusted postconditions. Keep runner setup, syntax/types, runtime and assertion failures distinct.
- Require evidence that the intended tests were discovered/executed where a supported runner can establish it. Report unavailable counts honestly; zero discovered tests must not silently satisfy a criterion requiring tests.
- Require scripted repair postconditions: intended replacement count, resulting file inspection and relevant syntax/type/focused checks.
- Add incident fixtures for pipeline false success, malformed heredocs, escaped transforms, clock binding, timer lifecycle and changed return contracts.
- Feed diagnostic transitions into repair progress without allowing renamed checks or command variations to clear unresolved failures.

Targets: managed checks, command-result fitting, progress/evidence, filesystem tools and incident fixtures.

Acceptance: creating a repair script is not evidence of executing it; timeout after passing assertions remains incomplete; unrelated passing commands cannot close an acceptance failure; weakened assertions cannot qualify as independently verified task success.

### IL-04 — Align agent and skill guidance with the loop

Depends on: IL-01–IL-03; carries AL-07/08. Status: planned.

- Document the plan -> implement -> accept -> repair loop in agent guidance and the relevant TypeScript/testing/debugging skills. Keep workflow instructions short and consistent with implemented tools.
- Keep project `agent.md` as the existing hashed guidance snapshot. Preserve project skill overrides, explicit references, intent/negation, `SKILLS=0` and access approvals.
- Preserve selected skill names/hashes and supported selection reasons for an active task; validate contents on continuation rather than restoring stale instructions or permissions.
- Split core test execution from Jest/React diagnosis and terminal gameplay instructions. Avoid repeatedly projecting full bodies already represented by active guidance, while retaining complete historical tool blocks.
- Keep guidance subordinate to the user and harness policy. Skills describe workflows; they do not enable execution or certify acceptance.

Targets: `src/features/skills/index.ts`, guidance/session integration, `skills/skill-typescript-test.md`, debugging/React skills, `agent.md`, skill evaluation scripts.

Acceptance: explicit selection, unrelated/negated intent, overrides, changed contents, resume and opt-out have distinct tests. Projection tests show accurate loaded flags and no unnecessary duplicate active body. A workflow evaluation must repair and verify a real fixture failure, not just load guidance.

### IL-05 — Preserve the loop through compression and continuation

Depends on: IL-01–IL-04; carries AL-10. Status: planned.

- Checkpoint structured plan revision, pending steps, acceptance evidence references, current mutation generation, last diagnostic and stop reason with existing private session rules.
- Project compact authoritative task state after context reduction; do not rely on a prose summary to reconstruct passed checks or permissions.
- Preserve goals, constraints, current file evidence and pending work in summaries. Mark obsolete observations historical and keep complete transcript/tool pairing unchanged.
- Revalidate acceptance freshness on resume; never restore a saved pass as fresh proof after external edits. New sessions cannot silently inherit another task's plan from “go on.”
- Verify final model requests and summary inputs fit the actual configured allowance after guidance, skills and task-state projection. All summary calls consume existing totals.

Targets: context, session schemas/checkpoints, task projection, runtime context fitting and guidance/skills.

Acceptance: forced compression between failure and repair retains the same unmet criterion and counters; restart/resume preserves pending work but revalidates passes; old sessions remain readable; no duplicate or orphaned tool results; summaries cannot renew the task budget.

### IL-06 — Evaluate and release using measured outcomes

Depends on: IL-01–IL-05; carries AL-11 and gates AL-12. Status: planned.

- Extend AL-05 metadata with bounded cycle, transition and acceptance counts; exclude criterion prose, source, commands and diagnostics from default telemetry.
- Add immutable temporary fixtures for a clean implementation, repairable failing test, multiple criteria, premature final response, zero tests, late mutation, compression/resume, denied action and a legitimately blocked task.
- Run deterministic harness cases separately from local Ollama trials. Use at least three trials per evaluated model/profile under fixed settings and keep every failure/timeout in the denominator.
- Independently check fixture postconditions. Report verified success, truthful blocked outcome and false completion separately, plus calls, cycles, repairs, summaries, token usage and timings.
- Freeze numerical performance thresholds from measured baselines before final candidate evaluation. Begin AL-12 optimization only after identifying the largest measured cost.

Acceptance: zero false-success and hard-budget violations in deterministic fixtures; recoverable tasks demonstrate same-turn repair and acceptance; blocked tasks stop truthfully without unauthorized edits or replay. A performance improvement cannot compensate for reduced verified completion quality.

## Delivery and verification rules

Implement IL-01 through IL-06 in order, reusing delivered AL work. For every increment, add meaningful regressions, implement the focused change, run `npm run check` and focused tests, then complete code changes with `npm run test:coverage` and its 86% line/branch/function thresholds. Run `npm run verify:skills` when skill contracts change. Use isolated `HARNESS_HOME` and temporary projects; do not mutate the live Pong React project for evaluation.

Update configuration examples, packaged defaults, README, `agent.md`, detailed runtime documentation and `docs/skills.md` when their contracts change. Preserve existing authorization, deletion confirmation, cancellation, local-model execution, sequential mutations, deferred persistence and unknown-outcome recovery rules.

Close an increment only with recorded commands, real results and criterion-level evidence. A documentation update or a prompt instructing the model to “keep trying” does not establish runtime enforcement.

## Completion criteria for the new agent workflow

- [ ] A coding task has an inspectable plan and bounded acceptance criteria.
- [ ] Recoverable implementation/acceptance failures return to implementation within the same manual turn.
- [ ] Every required criterion has fresh evidence or an explicit unresolved status.
- [ ] No edit, renamed check, summary or new cycle erases a failure or renews effort limits.
- [ ] Hard blockers stop truthfully; denied and unknown operations are never automatically replayed.
- [ ] Agent/skill guidance and compression preserve the same active plan and obligations.
- [ ] Accepted completion enters final-answer-only mode and reports evidence accurately.
- [ ] Deterministic regressions, coverage and separately labeled local-model evaluations support release.

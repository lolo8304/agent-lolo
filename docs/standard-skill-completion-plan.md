# Trusted workflow completion contracts

Status: implemented after explicit user approval. Earlier diagnostic and unsuccessful prompt/schema experiments remain in the evaluation report; none were reclassified as passes.

## Application API

`Agent` and `AgentHarness` accept an optional `workflow` object implementing `WorkflowCompletionContract` from `src/features/workflow/index.ts`:

```typescript
const agent = new Agent({
  workflow: {
    verify({ prompt, messages, turnStart, signal }) {
      // Application-owned, pure verification for this explicitly bounded task.
      // Inspect actual paired tool calls/results, their inputs, and all required checks.
      // Return true only when every required postcondition is satisfied.
      return verifyAllRequiredSteps(prompt, messages.slice(turnStart), signal);
    },
  },
});
```

`verifyAllRequiredSteps` represents the caller's checker, not an automatically provided semantic oracle. See the skill workflow's complete implementation in [scripts/evaluate-small-model.ts](../scripts/evaluate-small-model.ts). Configure a contract only for a task whose completion criteria the application can actually verify. Ordinary tasks without a contract retain the normal model-led loop.

`messages` is an independent snapshot of the retained transcript, not a compacted projection. `turnStart` identifies the current manual prompt; callers can inspect earlier retained results when explicitly validating a resumed task. `signal` is the same cancellation signal used by the agent. Callbacks may be synchronous or asynchronous, must return a boolean, and must be pure. Cancellation interrupts the harness's wait; it cannot undo arbitrary outside work started by a caller's callback.

Contracts cannot be supplied by `.env`, a model tool or repository Markdown. Profile settings do not automatically invent completion criteria.

## Execution boundary

1. After the initial history checkpoint, run the trusted checker. Unresolved tool blocks prevent accepting completion.
2. Execute ordinary tools through the existing sequential validation/authorization pipeline. Persist each result in the same grouped user message. After the complete successful batch, apply normal budget checks, then reevaluate postconditions.
3. A satisfied contract switches the current turn into a final-answer-only phase. Remove tool declarations and tool-choice controls from the request before transport, including after request hooks. Add a fixed final-answer instruction. The final inference still uses the ordinary budgeted callback, usage accounting, context projections, cancellation and display hooks.
4. Do not depend on provider-specific tool-choice support. If the provider returns any tool calls anyway, retain all assistant blocks, block every side effect, checkpoint one error result per proposal in one grouped message, and raise `WorkflowCompletionError`. Do not retry that final response.
5. Failed, denied or unknown-outcome batches do not trigger completion. Callback exceptions/invalid values, unmet postconditions, empty/truncated final responses and exhausted budgets remain failures.

Completion state is local to a manual turn. A later turn reruns the checker against fresh state. Default `run_phase` workers do not inherit the lead's contract; callers configuring a separate worker Agent can provide that worker's own trusted contract and the existing shared budget.

## Skill workflow and scoring

The evaluation driver explicitly configures this contract for its synthetic arithmetic skill. It requires guidance to reach a model request before execution, exactly one successful skill load when selection is required, and the exact successful `calculate(add, 2, 3)` operation producing 5. It does not assume a successful calculation completes an unrelated coding task.

Scoring still requires the original operation, ordering, call counts, zero errors and final verification code. It additionally checks that one tool-free final-answer request occurred. Call/error totals and bounded diagnostic traces are derived from retained assistant/tool-result blocks, including blocked proposals that do not run execution hooks. A noncompliant provider cannot earn a pass merely because the unwanted call was blocked.

The fixtures use immutable tool adapters, not real shell/GitHub/Kubernetes actions. Catalog verification validates skill files without executing them. See [the evaluation report](optimization-evaluation.md#trusted-completion-contract-verification) for fresh measurements.

## Verified boundaries

Regression tests cover whole-batch checkpoint ordering, blocked final calls, missing postconditions, failed/denied/unknown outcomes, snapshot isolation, new-turn reset, cancellation during verification, invalid callbacks, ordinary step/token budgets, incomplete final answers, request-hook attempts to reintroduce tools and lead/worker isolation.

This API enforces execution boundaries for explicit workflows. The correctness of the caller's postconditions remains the application's responsibility, and model final-answer content still needs task-appropriate scoring.

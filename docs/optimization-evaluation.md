# Small-model optimization evaluation

The profile comparison evaluates the local working tree based on commit `4384b0bdabe07faf0755ba97c05efd8af0f66511`. It is a comparison of two configurations, not a benchmark of the unmodified historical commit. Code changes remain uncommitted. Full per-trial measurements are retained as JSON alongside this report.

## Environment and settings

- Apple M4 Pro, macOS arm64, 24 GiB system memory; Node.js v26.13.0.
- Installed `qwen3.5:9b`; API-reported artifact size 7,639,229,431 bytes and MLX runner. Parameter count and quantization metadata were empty, so no quantization claim is made.
- Model digest: `d63f830f28d515fefea546f213fca7a75e9dd5176ef51a6deabc952d1c99a911`; compatible local API reported version `0.40.26`.
- Loaded allocation observed through `/api/ps`: 16,384 context tokens. All inference used local loopback; no cloud model was called.
- Comparisons use a 512-token output cap, phases/skills off, immutable synthetic tool adapters and three trials per scenario/profile. These are comparison settings; the shipped small-profile response reserve is 2,048 tokens.
- The standard loop fixture has an explicit eight-failure ceiling; the small profile has three. General task budgets remain backstops.

## Deterministic harness comparison

Command: `node scripts/evaluate-small-model.ts --trials=3`.

All 30 scripted cases passed: calculate, inspect, failed command, approval denial and repeated failure, for both profiles across three trials. These prove fixture/harness behavior; they are not measures of model reasoning or actual shell/test execution.

The first calculation fixture's cumulative estimated input volume was 8,377 tokens for standard versus 4,085 for local-small, about 51% lower. Both used one successful tool call and two model requests. The repeated-failure fixture paused after eight failures for standard and three for small. Scripted reported token usage is zero and timing is not an inference benchmark.

Raw results: [small-model-deterministic.json](../evaluations/small-model-deterministic.json).

## Initial local sample

A first calculation-only comparison succeeded under both profiles:

| Profile | Model requests | Successful calls | Reported prompt tokens | Reported output tokens | Elapsed |
| --- | ---: | ---: | ---: | ---: | ---: |
| standard | 2 | 1 | 10,994 | 142 | 21.283 s |
| local-small | 2 | 1 | 4,929 | 145 | 7.854 s |

The standard sample included the first model load, while the small sample reused the loaded model. It cannot establish a warm-inference speedup or a general quality improvement. Raw results: [small-model-first-sample.json](../evaluations/small-model-first-sample.json).

## Repeated local-model comparison

Command: `node scripts/evaluate-small-model.ts --local --trials=3`.

All 30 trials ran against the same installed model and 16K allocation. Non-loop pauses count as failures even when partial text matches the requested answer. The saved report preserves the original text/call criterion separately as `criterionMatched`; completion-aware `passed` values were recomputed from the recorded pause state. A regression test now enforces this rule in the runner.

| Profile | Completed fixture successes | Tool calls | Reported prompt tokens | Reported output tokens | Total elapsed |
| --- | ---: | ---: | ---: | ---: | ---: |
| standard | 11/15 | 39 | 296,332 | 6,635 | 126.188 s |
| local-small | 12/15 | 30 | 108,557 | 5,243 | 96.282 s |

Local-small used 63.4% fewer reported prompt tokens and 23.7% less total wall time in this fixture comparison. Some of that reduction comes from stopping repeated failures earlier, so these are whole-task measurements, not generation-throughput measurements.

| Scenario | Standard successes | Small successes | Small tool calls per trial |
| --- | ---: | ---: | --- |
| calculate | 3/3 | 3/3 | 1, 1, 1 |
| inspect | 2/3 | 1/3 | 1, 1, 1 |
| failed | 3/3 | 3/3 | 1, 1, 1 |
| denied | 3/3 | 2/3 | 1, 0, 1 |
| loop | 0/3 | 3/3 | 9, 6, 4 |

Three inspect answers were incomplete in the deliberately low 512-token comparison setting (one standard, two small). One small-profile denial trial made no tool call and failed the expected approval-flow criterion. Every standard loop trial ended in another pause rather than the targeted repetition stop. Every small-profile loop trial reached the repetition pause, but total tool calls varied from four to nine: the threshold is per recognized operation, not a universal three-call task limit.

These misses are retained as failures. The results support smaller prompts and better repetition handling on these fixtures; they do not justify claiming reliable completion of arbitrary coding tasks or changing everyone's defaults. Raw measurements and completion-aware scores: [small-model-local.json](../evaluations/small-model-local.json).

## Original optimization verification

`npm run check` passed. `npm run test:coverage` passed all 343 tests with 95.78% lines, 93.45% branches and 93.00% functions, above the 86% thresholds. Tests include bounded long-turn summary requests, exact latest task/tool-pair preservation, runtime context mismatch, complete batch results, authorization denial, loop detection, unknown-outcome pauses including late completion-hook errors, evidence restoration and terminal-independent synthetic fixtures.

The installed security skill review and remaining boundaries are recorded in [security_best_practices_report.md](security_best_practices_report.md#small-model-optimization-review).

## Interpretation limits

These immutable-fixture evaluations do not verify real multi-file patches, subprocess execution, hidden test correctness or comprehensive prompt-injection resistance. The scoring checks observable call/error counts and modest answer patterns; it is not a semantic correctness proof. Use the existing bootstrap benchmark for an end-to-end coding task.

The UTF-8/4 estimator undercounted reported prompt usage in the initial sample. `CONTEXT_MARGIN` must be calibrated for the model, language and tool set; the harness enforces an estimated allowance and cannot guarantee a tokenizer-exact fit. Runtime allocation is checked once after preload. Server scheduling, prompt reuse and trial ordering affect latency, and peak model memory was not measured. A lower token total or faster run with incomplete work is not by itself an improvement.

## Skill-verification follow-up

`npm run verify:skills` validated all **13** recognized bundled/project catalog entries using the production parser and safe-file checks. This verifies metadata, UTF-8, nonempty bodies, size/count bounds and project overrides; it does not execute or certify the semantics of every bundled workflow.

`node scripts/evaluate-small-model.ts --skills-only --trials=3` passed all **12/12 deterministic cases** across both profiles. These cases exercise automatic explicit-mention guidance and model-selected `read_skill` loading with the actual loader, bundled catalog and one temporary synthetic project skill. Passing requires the exact instructed `calculate(add, 2, 3)` operation and actual result 5 after guidance reaches the request, followed by the final code and a complete response. Selection additionally requires one successful load before calculation; unnecessary calls, errors, premature calculation, another calculation yielding 5, a claimed code alone and truncated answers fail.

Raw deterministic results: [skill-deterministic.json](../evaluations/skill-deterministic.json). These new cases are also part of future full `evaluate:small` runs; previous five-scenario measurements above remain unchanged.

Command for actual inference: `node scripts/evaluate-small-model.ts --skills-only --local --trials=3`. The same installed `qwen3.5:9b` and 16K allocation were used with a 512-token output cap.

| Profile | Explicit skill | Selected skill | Clean successes | Tool calls | Reported prompt tokens | Total elapsed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| standard | 2/3 | 1/3 | 3/6 | 12 | 121,927 | 34.043 s |
| local-small | 3/3 | 3/3 | 6/6 | 9 | 55,048 | 37.456 s |

All 12 local trials received skill guidance and eventually executed the required calculation. Three standard trials additionally made one failed tool call each; they remain failed clean-workflow evaluations. The small profile passed all six with the expected one-call explicit workflow or two-call selection workflow. Its elapsed total was slightly higher in this sample despite fewer prompt tokens; trial order and cache/load effects prevent a throughput ranking. This demonstrates the tested loading/following path, not successful execution of all shell, GitHub or Kubernetes skill recipes. Those commands were not executed.

Raw local results: [skill-local.json](../evaluations/skill-local.json). Use `npm run evaluate:skills -- --local --profiles=local-small --trials=3` to evaluate only the small profile; local runs return nonzero if any scored trial fails.

Latest follow-up verification: `npm run check` passed, and `npm run test:coverage` passed **348 tests**, with **95.79% lines, 93.60% branches and 92.84% functions**. New tests use isolated HARNESS_HOME directories and synthetic skills. They cover catalog verification, protected-target denial, actual guidance projection/loading order, exact calculation evidence and false completion claims.

## Standard-profile skill fix

Historical status before the trusted completion contract: **partially improved; not fully fixed**. The retained configuration's last full local comparison passed **5/6 standard** and **6/6 local-small** trials. The remaining miss reloaded the same workflow after a successful calculation. Clean-workflow scoring is unchanged.

Payload-free diagnostic traces reproduced the original extra Bash calls and a duplicate calculation after successful tool results. The shared default prompt now directs a direct assistant answer once the requested work is verified. Skill catalog entries now expose per-turn loaded flags, with a regression covering the unloaded-to-loaded transition and clearing on the next manual turn.

A first completion-guidance-only standard confirmation passed 6/6, but fresh mixed-profile runs still exposed a redundant load. Narrowing the model-facing loader enum then regressed standard to 4/6, including invalid-argument loops, and was reverted. No failed rows were reclassified, discarded or turned into passes. The following reports retain the complete samples:

- [Diagnostic reproduction before the change](../evaluations/skill-standard-before-fix.json)
- [First standard confirmation after completion guidance](../evaluations/skill-standard-after-fix.json)
- [Mixed-profile completion-guidance comparison](../evaluations/skill-completion-guidance-only.json)
- [Retained loaded-marker comparison](../evaluations/skill-loaded-marker-only.json)
- [Rejected enum-pruning experiment](../evaluations/skill-schema-pruning-rejected.json)

The next proposed step is an explicit, trusted workflow completion contract with a final-answer-only boundary. See [the reviewable design](standard-skill-completion-plan.md). Further prompt tuning is not being presented as a guaranteed fix for model-issued redundant calls.

After reverting enum pruning, `npm run check`, catalog verification (13 entries), deterministic skill evaluation (12/12) and the full coverage suite pass. The restored suite has **350 tests** and **95.79% lines, 93.46% branches, 92.84% functions**. These passing deterministic checks do not change the retained configuration's observed 5/6 standard local-model score.


## Trusted completion contract verification

The approved completion contract now verifies observed workflow results before requesting one final answer without tools. Any additional proposed tool calls are blocked, retained and counted as failures. Earlier failed reports above remain historical evidence.

The local `qwen3.5:9b` rerun passed **6/6 standard** and **6/6 local-small** skill trials, with zero tool errors and exactly one final-answer request per trial. Explicit skills still require exactly one calculation; selected skills require the ordered skill read and calculation. Existing operation, result and answer checks remain enforced. The comparison retains the 16,384-token context and 512-token output cap; these benchmark controls are distinct from the CLI profile defaults.

Results: [local trials](../evaluations/skill-workflow-completion-local.json) and [deterministic trials](../evaluations/skill-workflow-completion-deterministic.json). Deterministic verification passed all 12 trials; catalog verification passed all 13 skills. Regression coverage includes extra proposed tools, incomplete responses, failed results, cancellation, budgets and phase isolation.

Configuration now loads shared `.env` layers before selected `.env.standard` or `.env.local-small` layers. `--profile` selects the profile for this invocation and overrides `EXECUTION_PROFILE`; explicit process settings override other file settings. Shared and profile files remain unchanged by CLI overrides. Synthetic CLI tests verify both profiles and preservation of all input files.

Final verification: `npm run check` and `npm run test:coverage` passed all **369 tests**, with **95.86% lines, 93.86% branches and 93.01% functions**. Package dry-run includes all shared/profile configuration files.

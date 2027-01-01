# Optimizing agent-lolo for small local models

This implements the practical harness changes proposed in the “Optimize Local LLM Harness” conversation for [lolo8304/agent-lolo](https://github.com/lolo8304/agent-lolo), extending [implementation-roadmap.md](implementation-roadmap.md). A roughly 9 GB model file is not the same as a 9-billion-parameter model. Select an installed model with `MODEL`; do not infer its capabilities from size alone.

The `local-small` profile is opt-in. Existing standard behavior and the selected guard-rail mode are retained. This is an initial configuration to evaluate, not a claim that it is best for every model or machine.

## Quick start

Start the CLI with a run-only selector:

```sh
npm start -- --profile local-small
# Installed command:
agent-lolo --profile local-small
```

Put shared settings and the default selector in `.env` (copy `.env.example` if needed). Profile-specific limits live in `.env.standard` and `.env.local-small`; the proposed small settings have moved into the latter. The loader reads shared home/project settings first and then overlays the selected profile's files. Optional project `.harness/.env` and `.harness/.env.<profile>` files remain supported. Explicit process settings beat file values; --profile beats the profile selector in either environment or shared files. --model/--guard-rails retain their run-only precedence.

New home installations seed all three files from packaged defaults. Existing files are preserved. To customize a profile, use its profile file instead of putting its limits in the shared file; profile values deliberately overwrite shared file values. Standard's blank optional caps disable the extra request/repetition/batch limits. Programmatic Agent callers can continue using explicit options or built-in fallbacks; the CLI performs file loading. The evaluation driver records controlled comparison settings rather than adopting arbitrary local overrides.

Configure the server separately for the intended context length and reload the model. Check `ollama ps`. The small profile uses 16,384 context tokens, 2,048 output tokens and a 1,024-token margin. The harness verifies the loaded `/api/ps` allocation before inference. It does not rewrite Ollama settings or pull a model. See [context configuration](https://docs.ollama.com/context-length) and [runtime metadata](https://docs.ollama.com/api/ps).

## Implemented changes

| Proposal | Implementation | Boundary |
| --- | --- | --- |
| Establish evaluation baseline | `scripts/evaluate-small-model.ts` compares profiles with repeatable immutable tool fixtures, deterministic transports or actual local inference. | Fixture scores do not establish real coding-task quality. Existing bootstrap benchmark remains the end-to-end coding evaluation. |
| Budget requests against model context | `CONTEXT_WINDOW − MAX_OUTPUT_TOKENS − CONTEXT_MARGIN` defines an estimated input allowance. Every final transport request, including summaries and malformed-tool retries, is checked; summary output is also bounded by the configured response reserve. | UTF-8 bytes divided by four is an estimate, not the model tokenizer. The runtime context is verified once per transport, not continuously. |
| Compact long single turns | Oversized turns trigger reduction before inference. Oversized summary input is processed in bounded fragments. The exact latest manual task and latest tool exchange remain present. | If essential instructions, selected tools, task or latest exchange still cannot fit, the harness pauses and retains history. |
| Offer fewer tools | Explicit `TOOL_GROUPS` filters definitions and dispatch together. No classifier or additional routing inference is required. | Group selection is an interface choice, not an authorization boundary or shell sandbox. |
| Reduce command-output noise | Small-profile command results retain JSON status, stdout/stderr head and tail, truncation flag and original character count. Other results keep the existing visible clipping hint. | A clipped middle is unavailable from that result; narrow a subsequent read or deliberately rerun a safe diagnostic. There is no new full-output archive. |
| Detect unproductive repetition | Canonical operation fingerprints count failures, including denials. Recognized unknown outcomes pause immediately. A success clears that operation. At the threshold, remaining calls get error results and the task pauses before another inference. | This detects repeated operations, not semantic equivalence of arbitrary commands, unchanged edits or every planning loop. |
| Preserve execution evidence | A bounded, harness-owned projection lists the latest 16 observed outcomes, tool names/IDs and available Bash exit codes. It is reconstructed from the retained transcript on continuation/resume. | Outcomes are observations, not proof of overall task completion. No model-created task-intent ledger is treated as verified fact. |
| Reduce planning/instruction load | Short additional system guidance; one executed tool call per response by default; existing on-demand skills and project guidance remain. | Project instructions and explicit skill bodies are not silently shortened or discarded. |
| Capability profiles | `standard` and configurable `local-small` presets; explicit model/machine overrides. | Automatic per-model tuning awaits representative measured comparisons. |
| Guided workflows/runtime tuning | Reuse existing TypeScript/debugging/Bash skills; start small-profile experiments with phases off and keep existing shared preload. | No automatic server tuning, quantization changes, model downloads or new workflow engine. |

## Request and transcript behavior

Guidance, skills and execution evidence are projected before context reduction. Reduction changes requests only; complete assistant blocks and one grouped result message remain in retained history. Summary calls use the same budgeted model callback as all other calls. Only complete, smaller summaries are adopted. Failed summaries leave the previous projection and original transcript available.

Single-call mode executes the first call in a model response and returns explicit `is_error` results for every excess call. It never drops tool blocks or silently defers a side effect. The model can inspect those results and request the next operation separately. All approved execution remains sequential, and each individual result is checkpointed before the next operation.

Loop fingerprints ignore Bash timeout changes and tool IDs, resolve default/relative Bash working directories, and canonicalize object key order. Only the simple no-argument `npm test`, `npm run test` and `npm run-script test` spellings share a command identity; arbitrary shell scripts are not normalized. They retain hashes rather than argument payloads. The last 64 operations are tracked per manual turn. A new manual prompt resets the loop counter; compaction does not. Phase workers have independent loop/evidence state and retain shared root budgets and approval policy.

Evidence is data in user-context projections, never new system instructions. It omits command arguments, file contents and diagnostic payloads. `succeeded` means the tool returned successfully; it does not mean a planned test ran or that a patch is correct. Failed, denied, skipped and unknown outcomes remain distinct when available. The exact latest manual requirements remain outside window-aware summaries; older requirements still depend on historical summaries and recent conversation.

## Tool groups and overrides

| Group | Tools |
| --- | --- |
| `inspect` | `list_files`, `read_file`, `git_status`, `git_diff` |
| `edit` | `write_file`, `edit_file`, `replace_line`, `delete_file` |
| `verify` | `bash` |
| `math` | `calculate` |
| `git` | Status, diff, log, add, commit, push |
| `github` | Existing issue and pull-request tools |
| `kubernetes` | Existing context, get, describe, logs, apply, delete tools |
| `all` | All supplied/discovered commands |

Workflow tools (`read_skill`, and `run_phase` when explicitly enabled) are runtime feature tools. To broaden a task, set e.g. `TOOL_GROUPS=inspect,edit,verify,math,git,github` for the next run. The prompt tells the model to request broader configuration when a required tool is absent. Unknown group names fail early. Library callers may supply a tailored `tools` list and use `toolGroups: 'all'` for custom tool names.

Library options: `profile`, `contextWindow`, `contextMargin`, `maxTokens`, `toolGroups`, `maxRepeatedFailures`, `maxToolCallsPerResponse`, `evidence`; existing context, phase and result options still apply. Explicitly supplied context features own their own compaction settings; the final harness input check still applies. New feature hooks are `onTurnStart(prompt, history)` and `pauseReason()`. A pause reason blocks remaining batch execution, preserves all results and pauses before further inference.

## Repeatable evaluation

```sh
# Scripted transports: harness behavior and request-size comparison, no model needed.
npm run evaluate:small -- --trials=3

# Actual installed local model, same immutable fixtures; no shell or file mutations.
MODEL=qwen3.5:9b npm run evaluate:small -- --local --trials=3

# A cheap first comparison, or a single profile.
MODEL=qwen3.5:9b npm run evaluate:small -- --local --scenario=calculate
npm run evaluate:small -- --profiles=local-small --scenario=loop
```

The runner emits JSON to stdout; redirect it to a chosen report file when desired. It does not initialize or write real home state, authenticate, execute arbitrary shell or mutate services. Its `npm test` tool output is an immutable simulated failure, clearly labeled as a fixture. Local mode evaluates model interaction with those fixtures; it does not execute a real test suite. Scenario scoring checks actual tool-error counts as well as answer text, but is deliberately modest and cannot prove semantic answer correctness.

Reports include individual trial results, model/digest/format metadata when available, hardware, commit, working-tree caveat, request/output settings, estimated input volume, reported usage, calls/errors, elapsed time and pause type. Averages can be calculated from the retained per-trial rows. Standard comparison runs use an eight-failure ceiling to bound the loop fixture; the small profile uses three. Both use a 512-token response cap and phases off for comparison. The original five fixtures disable skills; the skill fixtures explicitly enable the production loader. These are benchmark settings, not the shipped profile defaults. Peak model memory is not measured; do not confuse total system memory with model allocation or peak usage.

Retain the same model, server allocation, fixtures and settings when comparing changes. Compare cold/warm runs separately. Use the existing bootstrap benchmark for actual multi-file coding and test execution. Broader invalid-argument, context, interrupted-operation and permission behavior is covered by regression tests; it is not yet a comprehensive model-quality benchmark.

## Verification and remaining experiments

Run `npm run check`, the focused context/profile/progress/transport tests, and `npm run test:coverage`. The regression suite covers single-turn context reduction, bounded summary calls, retained task/tool pairs, incomplete summaries, batch result completeness, denied execution, loop pauses, evidence restoration, tail diagnostics and runtime allocation mismatch. See [optimization-evaluation.md](optimization-evaluation.md) for measured results and limitations.

Next experiments: run representative coding fixtures for multiple trials; compare 8K/16K/32K allocations where supported; compare single-call and bounded batches; compare phases off/on; calibrate the token estimator; tune tool groups per workload. Do not enable concurrent reads without revisiting the repository's explicit sequential-execution contract. OS isolation, credential-store migration and broader roadmap security work are separate projects, not implied by this profile.

## Skill checks

Run `npm run verify:skills` for catalog validation and `npm run evaluate:skills -- --trials=3` for both profiles' skill-loading/workflow fixtures. Add `--local` for actual installed-model trials. These skill cases are also included in new full `evaluate:small` runs; previous five-scenario results remain historical measurements. Skill scenarios keep the real loader enabled, inspect projected guidance and require actual arithmetic tool evidence before a completion code. See [verification details and limits](skills.md#verifying-skills) and the [evaluation report](optimization-evaluation.md).

The standard-profile skill regression was traced to extra Bash calls or duplicate calculations after successful arithmetic. Shared default completion guidance now requests a direct assistant answer when all requested work is verified. Per-turn loaded flags show already-active workflows. Model-facing enum pruning was tested and reverted after it increased invalid calls. Evaluation budgets, exposed tool groups and clean-workflow scoring stay unchanged. Bounded payload-free traces and before/after measurements are retained in the [evaluation report](optimization-evaluation.md#standard-profile-skill-fix).

The approved completion contract is implemented as an explicit application option. The skill driver verifies actual workflow results before requesting a tool-free final answer for either profile, with blocked proposals retained as failures. See [implementation and usage](standard-skill-completion-plan.md).

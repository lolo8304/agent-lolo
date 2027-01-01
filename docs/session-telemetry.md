# Session telemetry (AL-05)

Status: implemented and verified on 1 January 2027. This implements the [AL-05 observability action](pong-react-reliability-action-plan.md#al-05--observability-and-reproducibility).

## View a session

```sh
agent-lolo --list
agent-lolo --telemetry <session-uuid>
```

The report reads local metadata without connecting to Ollama. It shows completed task wall time, exclusive model/tool/approval/checkpoint/context/skills time, reported tokens and unavailable usage, retries, compactions, resolved configuration and selected skills. Its last 50 request rows show lead/phase role, ordinary/summary/final request kind, retry attempt, elapsed time, actual/estimated prompt tokens, output tokens, first-token timing and outcome. Use the JSONL timeline for earlier request rows and exact hashes.

Look for increasing prompt-token counts and model duration across rows, frequent summary requests, repeated skill loads, or growing checkpoint/skills time. Actual usage and estimates are distinct. A failed request may consume tokens without reporting usage; totals then represent only reported usage and are explicitly incomplete. Failed tool operations are distinguished from the successful return of the tool dispatcher.

`TELEMETRY=1` is the CLI default. Set `TELEMETRY=0` to disable recording and source-revision collection for future tasks; it does not delete existing telemetry or disable reports. When recording is disabled, expensive request-size/skill-hash metadata construction is skipped. Library callers opt in by supplying a `HarnessFeature.onTelemetry(event)` observer. Agent/Harness accept an optional `telemetryClock` for deterministic monotonic-clock tests; phase workers inherit the root clock and run correlation.

## Recorded metadata

Version 1 records use a root run ID, a separate scope ID for each lead/phase turn, span/parent IDs, UTC timestamps and monotonic offsets/durations. IDs are generated locally; provider tool-call IDs and model-generated phase titles are not recorded.

| Record | Metadata |
|---|---|
| Span start/end | turn, model, tool, approval, checkpoint, context or skills; correlation, duration and safe outcome/reason codes |
| Model | model identifier, request kind, retry attempt, final estimated input size, message/tool counts, effective output cap, known usage and safe stop reason |
| First token | first generated-token callback latency, recorded when available even before request completion |
| Retry | attempt number; raw provider errors and retry prompts are excluded |
| Compaction | estimated active input before and after a newly accepted smaller projection; reused summaries do not invent another compaction |
| Skill/catalog | catalog count; chosen name, SHA-256 of validated description/body and explicit/model-selected reason; repeated loads remain visible |
| Configuration | resolved nonsecret limits/profile/model/streaming/tool groups/context/phase settings; coarse origin labels; validated harness commit hash and dirty flag when available |
| Truncation | indicates that retention limits were reached; retained data is partial |

Token fields preserve reported input, output, cache-read and cache-creation counts separately. Prompt totals include cached input consistently with the harness budget. `usage: null` means unavailable, including failed transports and injected transports that report no usage. It is never replaced with a fabricated zero. `firstTokenMs: null` means unavailable in regular mode or before a callback. First-token callbacks can represent text, thinking or tool JSON; no content from those blocks enters telemetry.

Source identity is a best-effort startup snapshot of the harness checkout, not the project being edited. Read-only local Git queries have bounded timeouts, optional locks disabled and fsmonitor disabled for status; paths, status listings and Git errors are not stored. Installed packages without a matching checkout use unavailable revision/dirty values. A dirty checkout is not an immutable source snapshot. Benchmark callers can separately supply `telemetryMetadata.fixtureRevision`; absent/null means unavailable, never inferred from the harness commit.

Configuration provenance records safe setting names and origin labels (home/project shared/profile files, environment, CLI, defaults, programmatic phase overrides or model-picker choice), not file contents, arbitrary environment variables or credential values. Programmatic callers can supply known provenance/source metadata; missing provenance remains unavailable. Custom feature hooks may override behavior beyond built-in configuration, so actual request sizes/output caps are also observed at transport dispatch.

## Timing interpretation

Span timings measure client wall time. A succeeded turn means the harness returned normally, not that the requested work passed semantic verification. Model spans cover the model callback, including readiness/preload waiting inside that callback. They do not provide separate Ollama prompt-evaluation/decoding/GPU timing: those metrics are unavailable through the current Messages transport. No timing is inferred from token counts.

Approval timing includes authorization-policy checks and prompt waits. The report also shows observed confirmation-prompt time and active time with those waits subtracted; waits are included in approval totals, not added twice. Nested prompt spans identify actual confirmation waits. Tool timing excludes separately traced authorization and nested worker time. Checkpoint timing covers the in-task history callback, including transcript cloning, serialization, persistence and waiting for queued telemetry flushes. Context and skills timings expose projection/catalog overhead. Other time is unclassified turn overhead. UI time between tasks, startup metadata collection, external writes and an extra completion save outside the task are not included in task spans.

The report subtracts immediate child intervals from parent intervals, merging overlaps. A run_phase span therefore does not add a worker's model time a second time. Tokens are summed from individual request results rather than root/worker cumulative budget counters. Incomplete spans or retained partial traces are flagged; do not treat their timing totals as a complete accounting. A start without an end may represent a running or interrupted operation, not proof of current activity.

## Persistence, privacy and retention

Events are separate from context.json at:

```text
$HARNESS_HOME/sessions/<uuid>/telemetry.jsonl
```

No new session directory or telemetry file is created before the first complete nonempty assistant text response. Early events stay in memory. After session persistence begins, metadata appends through a bounded queue and is flushed at checkpoints/turn completion, including failures and cancellation. Resume appends new run IDs without rewriting old transcripts or inventing past measurements. Telemetry for an unsaved first exchange disappears on process exit, matching deferred session persistence.

Files use the existing owner-only 0700 convention. Append/read paths reject symlinks and hard links. Observer or append failures do not retry tools or replace completed results; the CLI prints a fixed recording-unavailable warning on append failure. Existing state-directory integrity checks remain in force.

Default telemetry excludes prompts, assistant/thinking text, tool arguments/results, skill bodies, arbitrary error strings, source paths, URLs and the ambient environment. Runtime schemas accept only explicit metadata fields and reject unknown payload fields. Model/tool/skill identifiers and numeric execution facts are intentionally retained. Do not add payload logging to troubleshoot metadata failures.

A session has an 8 MiB append allowance and a 256-event pending buffer. At retention limits a truncation marker is written and further recording stops for that file, including after resume. There is no automatic deletion or rewriting of old metrics. Session deletion removes the sidecar under the same existing fresh-confirmation rule. Use one writer per session, as for context checkpoints. A partial trailing line from interruption is ignored and separated from new records on resume; invalid/unsupported records are counted without echoing their contents.

## Regression and verification record

Tests cover deterministic timing and usage, summary/retry/cancellation paths, first tokens, explicit/model-selected skills, privacy, configuration origins, programmatic worker overrides, worker correlation/exclusive accounting, deferred persistence, resume, append failure, private-file checks, retention, partial records, old sessions, CLI reporting and opt-out. An injected-clock check separates confirmation waits from active time, and a lazy-metadata check proves expensive construction is skipped without observers.

| Validation | Result |
|---|---|
| Focused telemetry/harness/configuration/session tests | 59 passed |
| CLI telemetry integration | Enabled recording, disabled recording and offline legacy reporting passed |
| `npm run check` | Passed; no TypeScript errors |
| `npm run verify:skills` | Passed |
| `npm run test:coverage` | 470 passed, 0 failed; approximately 65 seconds |
| Coverage | 96.56% lines, 93.63% branches, 93.99% functions; all exceed 86% |
| Documentation | Links/whitespace validated; agent.md remains below 64 KiB |

The first full run passed 467/468 tests. Its remaining test assumed the model callback had started after a fixed microtask sequence; an explicit readiness signal preserves its early overlapping-turn rejection check and removes that scheduling assumption. Further regressions cover lazy metadata, accurate phase-override provenance and confirmation-wait attribution; the final full run includes all fixes.

Validation used injected transports/clocks and isolated temporary homes/projects. No real Ollama benchmark or production-session instrumentation was replayed. Existing home configuration and saved historical sessions were not edited; only activity from an instrumented process can have these measurements.

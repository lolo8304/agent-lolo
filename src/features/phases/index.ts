import type { HarnessFeature } from '../feature.ts';

/** The lead plans and verifies; only explicit briefs and short notes cross phases. */
export const LEAD = [
  'For a job with several parts, plan the parts, then hand each one to run_phase.',
  'Use phases for substantial, separable work; handle a simple single-step question directly.',
  'Each phase starts with an empty conversation: include its objective, relevant facts and paths, constraints, prior verified findings, and acceptance checks in the brief.',
  'Run dependent phases sequentially. Check each note before the next phase; pass forward only the facts and outputs the next phase needs.',
  'Aggregate the completion notes into the final answer. Never treat a paused, failed, or unverified phase as completed work.',
].join(' ');

/** The worker executes one brief and hands back evidence, not its conversation. */
export const PHASE = [
  'You are doing one phase of a bigger job with an empty conversation.',
  'Work only on the supplied brief, respect its constraints, and verify the result using your tools.',
  'Do not delegate further; run_phase is unavailable. Do not assume you can see the lead or another phase conversation.',
  'End with a note of at most five lines: what you did, what you found (with evidence or verification), and what is left.',
  'Explicitly state failures, uncertainty, blockers, or pending work. Never claim success without evidence.',
].join(' ');

export function phaseFeatures(features: readonly HarnessFeature[], name: string): HarnessFeature[] {
  // Approval features share session policy; stateful context/rendering features fork.
  return features.map(feature => feature.fork?.(name) ?? feature);
}

export function phaseNote(text: string): string {
  const note = text.trim();
  if (!note) return 'The phase ended without a completion note. Treat its outcome as unverified.';
  const lines = note.split(/\r?\n/);
  if (lines.length <= 5 && note.length <= 2000) return note;
  return lines.slice(0, 4).join('\n').slice(0, 1800) + '\n[Note truncated; verify missing details before proceeding.]';
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEAD, PHASE, phaseFeatures, phaseNote } from '../../../src/features/phases/index.ts';
import { createContextFeature } from '../../../src/features/context/index.ts';

test('phase instructions describe planning, self-contained briefs, verification, and bounded handoff notes', () => {
  assert.match(LEAD, /run_phase/);
  assert.match(LEAD, /Check each note/);
  assert.match(LEAD, /empty conversation/);
  assert.match(PHASE, /at most five lines/);
  assert.match(PHASE, /what you did, what you found/);
  assert.match(PHASE, /what is left/);
});

test('forks stateful features and shares approval features', () => {
  const context = createContextFeature();
  const shared = { name: 'guard-rails' };
  const forked = phaseFeatures([context, shared], 'one');
  assert.notEqual(forked[0], context);
  assert.equal(forked[1], shared);
});

test('keeps notes brief and marks missing or truncated notes unverified', () => {
  assert.equal(phaseNote(' short note '), 'short note');
  assert.match(phaseNote(''), /unverified/);
  const manyLines = phaseNote('1\n2\n3\n4\n5\n6');
  assert.equal(manyLines.split('\n').length, 5);
  assert.match(manyLines, /truncated/);
  assert.ok(phaseNote('x'.repeat(4000)).length < 2000);
});

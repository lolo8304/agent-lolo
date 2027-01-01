import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Agent } from '../src/agent.ts';
import readTool from '../src/tools/filesystem/read-file.command.ts';
import editTool from '../src/tools/filesystem/edit-file.command.ts';

const directory = resolve(process.argv[2] ?? '../pong-react');
const path = resolve(directory, 'jest.config.cjs');
const original = await readFile(path, 'utf8');
const output = new URL('../evaluations/edit-escaping.json', import.meta.url);
const report = { model: process.env.MODEL ?? 'qwen3.5:9b', path, trials: [] };
process.chdir(directory);
try {
  for (let trial = 1; trial <= 3; trial++) {
    const calls = [];
    const result = { trial, calls, passed: false };
    report.trials.push(result);
    const agent = new Agent({ model: report.model, skills: false, phases: false,
      tools: [readTool, editTool], contextStrategy: 'none', maxTokens: 4096,
      maxSteps: 8, maxToolRounds: 6, signal: AbortSignal.timeout(360000),
      features: [{ name: 'guidance:agent.md' }, {
        name: 'escaping-evaluation',
        onModelStart(request) {
          for (const message of request.messages) for (const block of Array.isArray(message.content) ? message.content : []) {
            if (block.type === 'tool_result' && typeof block.content === 'string' && block.content.startsWith('File read metadata:')) {
              result.literalSourcePresented = block.content;
            }
          }
        },
        authorizeTool: call => ['read_file', 'edit_file'].includes(call.name) && resolve(call.input.path) === path,
        authorizeFile: access => access.path === path,
        async onToolStart(call) {
          if (call.name === 'edit_file') {
            const content = await readFile(path, 'utf8');
            calls.push({ name: call.name, input: call.input, exactMatch: content.includes(call.input.oldText),
              includesBackslashes: call.input.oldText.includes('\\') });
          } else calls.push({ name: call.name, input: call.input });
          console.log(`Trial ${trial}: ${call.name}`);
        },
        async onToolEnd(call, response) {
          const entry = calls.at(-1);
          if (entry) { entry.error = !!response.is_error; entry.result = response.content; }
          console.log(`Trial ${trial}: ${call.name} ${response.is_error ? 'ERROR' : 'OK'}`);
          await writeFile(output, JSON.stringify(report, null, 2) + '\n');
        },
      }],
    });
    try {
      await agent.runAgent("Read jest.config.cjs and use edit_file to change the preset from ts-jest/presets/js-with-babel-esm to ts-jest/presets/default-esm and replace the babel-jest transform with ts-jest configured with useESM: true and tsconfig: { module: 'ESNext' }. Preserve all existing regex pattern strings, moduleNameMapper, and other settings exactly. For this regression check, make one edit_file call using the complete existing file as oldText so both regex keys are exercised. Do not use any other editing method.");
      const edited = await readFile(path, 'utf8');
      const edits = calls.filter(call => call.name === 'edit_file');
      assert.equal(edits.length, 1, 'must succeed in one edit call');
      assert.ok(edits[0].exactMatch && edits[0].includesBackslashes && !edits[0].error);
      assert.equal(edits[0].input.oldText.trimEnd(), original.trimEnd(), 'oldText must exercise the complete config');
      assert.ok(edited.includes('ts-jest/presets/default-esm') && !edited.includes('babel-jest'));
      for (const line of original.split('\n').filter(line => line.includes('\\'))) {
        const key = line.trim().split(':')[0];
        assert.ok(edited.includes(key), `source regex changed: ${key}`);
      }
      result.passed = true;
    } catch (error) { result.failure = error.message; }
    finally { await writeFile(path, original); }
    console.log(JSON.stringify({ trial, passed: result.passed, failure: result.failure }));
    await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    if (!result.passed) break;
  }
} finally { await writeFile(path, original); }
assert.equal(await readFile(path, 'utf8'), original);
report.originalFileRestored = true;
report.passed = report.trials.length === 3 && report.trials.every(trial => trial.passed);
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
if (report.trials.some(trial => !trial.passed)) process.exitCode = 1;

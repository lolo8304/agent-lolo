import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chalk } from 'chalk';
import { TerminalTextFilter, sanitizeTerminalText, sanitizeTerminalOutput } from '../../../src/features/console/sanitize.ts';

const attacks = [
  '\u001b[2J', '\u001b[H', '\u001b[?1049h', '\u001b[6n',
  '\u001b]52;c;c2VjcmV0\u0007', '\u001b]0;spoofed-title\u001b\\',
  '\u001b]8;;https://evil.invalid\u001b\\', '\u001bPtransfer-payload\u001b\\',
  '\u001b_hidden-payload\u001b\\', '\u009d52;c;hidden\u009c',
  '\u009b2J', '\u001b#8', '\u001b[8m', '\u001b[5m', '\u001b[31m',
];

test('untrusted text strips screen, cursor, clipboard, hyperlinks, titles and hidden/colored text controls', () => {
  for (const attack of attacks) assert.equal(sanitizeTerminalText(`before${attack}after`), 'beforeafter', JSON.stringify(attack));
  assert.equal(sanitizeTerminalText('hello\b\r\0\u007f\u202e\u2066world\n\t'), 'helloworld\n\t');
  assert.equal(sanitizeTerminalText('&#x1b;[2J&#27;]52;c;payload&#7;safe'), 'safe');
  assert.equal(sanitizeTerminalText('entity &#65; retained'), 'entity &#65; retained');
  assert.equal(sanitizeTerminalText('before\u001b]52;c;unterminated'), 'before');
});

test('stream filter removes dangerous controls split across chunk boundaries', () => {
  const input = 'before\u001b]52;c;payload\u001b\\after\u001b[2Jend';
  for (let boundary = 0; boundary <= input.length; boundary++) {
    const filter = new TerminalTextFilter();
    assert.equal(filter.write(input.slice(0, boundary)) + filter.write(input.slice(boundary)), 'beforeafterend');
  }
  const filter = new TerminalTextFilter();
  assert.equal(filter.write('\u001b[12') + filter.write('3') + filter.write('Jvisible'), 'visible');
});

test('rendered output retains supported library styles but drops dangerous sequences', () => {
  const chalk = new Chalk({ level: 3 });
  const rendered = sanitizeTerminalOutput(chalk.red.bold('danger') + '\u001b[2J\u001b]52;c;hidden\u0007');
  assert.match(rendered, /\u001b\[31m/);
  assert.doesNotMatch(rendered, /\[2J|hidden|\]52/);
  assert.equal(sanitizeTerminalOutput(chalk.blue('plain'), false), 'plain');
  assert.match(sanitizeTerminalOutput(chalk.rgb(20, 30, 40)('rgb')), /\u001b\[38;2;20;30;40m/);
  for (const sequence of ['\u001b[8m', '\u001b[5m', '\u001b[38;2;1m', '\u001b[38;3;1m', '\u001b[38;5;999m']) {
    assert.equal(sanitizeTerminalOutput(sequence + 'visible'), 'visible');
  }
  assert.equal(sanitizeTerminalText(sanitizeTerminalOutput(chalk.bgBlue('colored'))), 'colored');
});

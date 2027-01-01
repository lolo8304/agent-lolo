import { Chalk } from 'chalk';
import { sanitizeTerminalOutput, sanitizeTerminalText } from './sanitize.ts';
import { cost } from '../context/usage.ts';
import type { HarnessFeature } from '../feature.ts';
import { markdownToConsole } from './markdown.ts';

export interface ConsoleFeature extends HarnessFeature {
  write(markdown: string): void;
  error(message: string): void;
  warning(message: string): void;
  echoPrompt(prompt: string): void;
}

export function createConsoleFeature(options: {
  write?: (text: string) => void;
  writeError?: (text: string) => void;
  color?: boolean;
  verbose?: number | (() => number);
} = {}): ConsoleFeature {
  const color = options.color ?? Boolean(process.stdout.isTTY && !('NO_COLOR' in process.env));
  const style = new Chalk({ level: color ? 1 : 0 });
  const output = options.write ?? ((text: string) => { process.stdout.write(text); });
  const errorOutput = options.writeError ?? ((text: string) => { process.stderr.write(text); });
  const write = (text: string) => output(sanitizeTerminalOutput(text, color));
  const writeError = (text: string) => errorOutput(sanitizeTerminalOutput(text, color));
  const verbosity = () => typeof options.verbose === 'function' ? options.verbose() : options.verbose ?? 0;
  let spent = 0;
  return {
    name: 'console',
    onContextCompacted(counters) {
      write(`${style.yellow(`context> compressed: ~${counters.tokens} context tokens; task totals: ${counters.steps} model calls, ${counters.toolRounds} tool rounds.`)}\n`);
    },
    onContextAdded(addition) {
      if (verbosity() >= 1) {
        const path = sanitizeTerminalText(addition.path).replace(/[\n\t]/g, ' ');
        write(`${style.yellow(`context> ${addition.change} ${addition.kind === 'guidance' ? 'agent.md' : 'skill'}: ${path}`)}\n`);
      }
    },
    onModelRetry(attempt, maxRetries) {
      writeError(`${style.yellow(`retry> Ollama returned malformed tool-call XML; regenerating response (${attempt}/${maxRetries}). Completed tools are not rerun.`)}\n`);
    },
    fork(_phaseName) {
      const indent = (text: string) => text.split('\n').map((line, index, lines) => index === lines.length - 1 && !line ? '' : `  │ ${line}`).join('\n');
      return createConsoleFeature({
        ...options,
        write: text => write(indent(text)),
        writeError: text => writeError(indent(text)),
      });
    },
    onPhaseStart(name) {
      write(`\n${style.cyan('phase>')} ${markdownToConsole(name, color)}\n`);
    },
    onPhaseEnd(name, _note) {
      if (verbosity() >= 1) write(`${style.dim(`phase> ${sanitizeTerminalText(name)} completed`)}\n`);
    },
    onUsage(usage) {
      const report = cost(usage);
      spent += report.dollars;
      if (verbosity() >= 1) {
        write(`${style.dim(`usage> ${report.prompt} prompt tokens (${report.cached} cached), ${report.output} output; local API cost $${report.dollars.toFixed(6)}; session $${spent.toFixed(6)} (excludes hardware)`)}\n`);
      }
    },
    onToolStart(call) {
      const input = call.input;
      if (input && typeof input === 'object' && 'task_description' in input && typeof input.task_description === 'string') {
        const description = sanitizeTerminalText(input.task_description).replace(/[\r\n\t\u2028\u2029]/g, ' ').trim().slice(0, 120);
        if (description) write(`${style.dim(`tool> ${description}`)}\n`);
      }
      if (verbosity() >= 1) {
        write(`\n${style.yellow(`tool> ${sanitizeTerminalText(call.name)} (${sanitizeTerminalText(call.id)}) input: ${JSON.stringify(call.input)}`)}\n`);
      }
    },
    onToolEnd(call, result) {
      if (verbosity() === 2) {
        write(`${style.blue(`tool> ${sanitizeTerminalText(call.name)} (${sanitizeTerminalText(call.id)}) ${result.is_error ? 'error' : 'result'}: ${JSON.stringify(result.content)}`)}\n`);
      }
    },
    onText(text) {
      write(`\n${style.cyan('agent>')} ${markdownToConsole(text, color)}\n`);
    },
    write(markdown) {
      write(`${markdownToConsole(markdown, color)}\n`);
    },
    echoPrompt(prompt) {
      const flat = sanitizeTerminalText(prompt.replace(/\r\n?/g, '\n')).replace(/[\n\t\u2028\u2029]/g, ' ');
      write(`${style.cyan('input>')} ${flat}\n`);
    },
    warning(message) {
      writeError(`\n${style.bold(style.red(`warning>\n${markdownToConsole(message, false)}`))}\n`);
    },
    error(message) {
      writeError(`\n${style.red('error>')} ${markdownToConsole(message, color)}\n`);
    },
  };
}

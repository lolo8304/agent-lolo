import { randomUUID } from 'node:crypto';
import ansiStyles from 'ansi-styles';

function bidi(code: number): boolean {
  return code === 0x61c || code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
}
function decodeControlEntities(text: string): string {
  return text.replace(/&#(?:x([0-9a-f]{1,8})|([0-9]{1,10}));?/gi, (match, hex, decimal) => {
    const code = Number.parseInt(hex ?? decimal, hex ? 16 : 10);
    return code < 32 || (code >= 0x7f && code <= 0x9f) || bidi(code) ? String.fromCodePoint(code) : match;
  });
}

/** Stateful filtering also removes escape sequences split across process output chunks. */
export class TerminalTextFilter {
  private state: 'text' | 'escape' | 'intermediate' | 'csi' | 'string' | 'string-escape' = 'text';
  private osc = false;

  write(input: string): string {
    let output = '';
    for (const character of decodeControlEntities(input)) {
      const code = character.codePointAt(0)!;
      if (this.state === 'string' || this.state === 'string-escape') {
        if (code === 0x9c || (this.osc && code === 7) || (this.state === 'string-escape' && character === '\\')) this.state = 'text';
        else this.state = code === 0x1b ? 'string-escape' : 'string';
        continue;
      }
      if (code === 0x1b) { this.state = 'escape'; continue; }
      if (this.state === 'escape') {
        if (character === '[') this.state = 'csi';
        else if (']PX^_'.includes(character)) { this.state = 'string'; this.osc = character === ']'; }
        else this.state = code >= 0x20 && code <= 0x2f ? 'intermediate' : 'text';
        continue;
      }
      if (this.state === 'intermediate') { if (code >= 0x30 && code <= 0x7e) this.state = 'text'; continue; }
      if (this.state === 'csi') { if (code >= 0x40 && code <= 0x7e) this.state = 'text'; continue; }
      if (code === 0x9b) { this.state = 'csi'; continue; }
      if ([0x90, 0x98, 0x9d, 0x9e, 0x9f].includes(code)) { this.state = 'string'; this.osc = code === 0x9d; continue; }
      if ((code < 32 && code !== 9 && code !== 10) || (code >= 0x7f && code <= 0x9f) || bidi(code)) continue;
      output += character;
    }
    return output;
  }
}

/** Untrusted text gets no terminal controls; line feeds and tabs are retained. */
export function sanitizeTerminalText(text: string): string {
  return new TerminalTextFilter().write(text);
}

function allowedStyle(parameters: string): boolean {
  const codes = parameters === '' ? [0] : parameters.split(';').map(Number);
  if (codes.length > 32) return false;
  const simple = new Set([0, 1, 2, 3, 4, 9, 22, 23, 24, 29, 39, 49]);
  for (let index = 0; index < codes.length; index++) {
    const code = codes[index];
    if (simple.has(code) || (code >= 30 && code <= 37) || (code >= 40 && code <= 47) || (code >= 90 && code <= 97) || (code >= 100 && code <= 107)) continue;
    if (code !== 38 && code !== 48) return false;
    const mode = codes[++index];
    const components = mode === 2 ? 3 : mode === 5 ? 1 : 0;
    if (!components || index + components >= codes.length) return false;
    for (let count = 0; count < components; count++) {
      const value = codes[++index];
      if (!Number.isInteger(value) || value < 0 || value > 255) return false;
    }
  }
  return true;
}

/** Preserve supported library-generated SGR styles only; never cursor/OSC/hidden-text codes. */
export function sanitizeTerminalOutput(text: string, color = true): string {
  if (!color) return sanitizeTerminalText(text);
  const prefix = `__harness_style_${randomUUID()}_`;
  const styles: string[] = [];
  const protectedStyles = text.replace(/\u001b\[([0-9;]*)m/g, (sequence, parameters) => {
    if (!allowedStyle(parameters)) return '';
    styles.push(sequence);
    return `${prefix}${styles.length - 1}__`;
  });
  const plain = sanitizeTerminalText(protectedStyles);
  let restored = false;
  const result = plain.replace(new RegExp(`${prefix}(\\d+)__`, 'g'), (_match, index) => {
    restored = true;
    return styles[Number(index)];
  });
  // Reset after each styled write so malformed input cannot leave the terminal styled.
  return restored ? result + ansiStyles.reset.close : result;
}

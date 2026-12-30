import ansiEscapes from 'ansi-escapes';
import type { HarnessFeature } from '../feature.ts';

/** Only fixed UI text and library-generated cursor controls reach this writer. */
export function createThinkingFeature(options: { enabled?: boolean; write?: (text: string) => void } = {}): HarnessFeature {
  const enabled = options.enabled ?? Boolean(process.stdout.isTTY);
  const write = options.write ?? ((text: string) => { process.stdout.write(text); });
  let timer: ReturnType<typeof setInterval> | undefined;
  let frame = 0;
  const clear = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = undefined;
    write(ansiEscapes.cursorTo(0) + ansiEscapes.eraseLine);
  };
  return {
    name: 'thinking',
    fork: () => createThinkingFeature(options),
    onModelStart() {
      if (!enabled) return;
      clear();
      frame = 0;
      const draw = () => write(ansiEscapes.cursorTo(0) + ansiEscapes.eraseLine + `thinking${'.'.repeat(1 + frame++ % 3)}`);
      draw();
      timer = setInterval(draw, 250);
      timer.unref();
    },
    onModelFirstToken: clear,
    onModelEnd: clear,
  };
}

/** Keep command status and both ends of diagnostics in valid, bounded JSON. */
export function fitCommandResult(content: string, maxResult: number): string | undefined {
  if (content.length <= maxResult) return undefined;
  let value: Record<string, unknown>;
  try { value = JSON.parse(content); } catch { return undefined; }
  if (!value || typeof value.stdout !== 'string' || typeof value.stderr !== 'string' || !('exitCode' in value)) return undefined;
  const clip = (text: string, size: number) => {
    if (text.length <= size) return text;
    // Array.from avoids splitting surrogate pairs at either end.
    const chars = Array.from(text);
    const half = Math.max(0, Math.floor((size - 20) / 2));
    return half ? chars.slice(0, half).join('') + '\n[cut: middle]\n' + chars.slice(-half).join('') : '[cut]';
  };
  const metadata = {
    ...(value.stage === 'syntax' || value.stage === 'execution' ? { stage: value.stage } : {}),
    ...(typeof value.syntaxValidated === 'boolean' ? { syntaxValidated: value.syntaxValidated } : {}),
    ...(typeof value.status === 'string' ? { status: value.status.slice(0, 32) } : {}),
    ...(typeof value.target === 'string' ? { target: value.target.slice(0, 120) } : {}),
    ...(typeof value.durationMs === 'number' ? { durationMs: value.durationMs } : {}),
  };
  const base = { ...metadata, targetTruncated: false, exitCode: value.exitCode, signal: value.signal ?? null, truncated: true, originalChars: content.length };
  let size = Math.max(0, Math.floor((maxResult - 160) / 2));
  for (;;) {
    const output = JSON.stringify({ ...base, stdout: clip(value.stdout, size), stderr: clip(value.stderr, size) });
    if (output.length <= maxResult) return output;
    if (!size) {
      if (base.target?.length) {
        base.target = base.target.slice(0, Math.floor(base.target.length / 2));
        base.targetTruncated = true;
        continue;
      }
      return undefined;
    }
    size = Math.floor(size / 2);
  }
}

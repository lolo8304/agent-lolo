import { readCredential } from './store.ts';
import { pluginCredential } from './kubernetes.ts';
import { runProcess } from '../../tools/shared/process.ts';

try {
  const spec = JSON.parse(await readCredential(process.argv[2]));
  const credential = await pluginCredential(spec, async (binary, args, options) => {
    // Forward browser/device-flow diagnostics; stdout remains exclusively credential JSON.
    const result = await runProcess(binary, args, { ...options, onStderr: text => { process.stderr.write(text); } });
    return result;
  });
  process.stdout.write(credential);
} catch {
  // Never echo plugin output, which may contain access or refresh tokens.
  process.stderr.write('Kubernetes browser login failed. Check the configured exec plugin.\n');
  process.exitCode = 1;
}

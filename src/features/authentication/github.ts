import { join } from 'node:path';
import { tokenDirectory, secureCredentialFile } from './store.ts';
import { runProcess, type ProcessRunner } from '../../tools/shared/process.ts';

/** gh opens the browser/device flow and writes its token directly to its isolated config. */
export async function githubEnvironment(run: ProcessRunner = runProcess): Promise<NodeJS.ProcessEnv> {
  const directory = await tokenDirectory('github');
  const env: NodeJS.ProcessEnv = { ...process.env, GH_CONFIG_DIR: directory, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1' };
  delete env.GH_DEBUG;
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  delete env.GH_ENTERPRISE_TOKEN;
  delete env.GITHUB_ENTERPRISE_TOKEN;
  const credentials = join(directory, 'hosts.yml');
  try { await secureCredentialFile(credentials); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  try { await run('gh', ['auth', 'status', '--hostname', 'github.com'], { env }); }
  catch {
    // Never capture or return token output; gh manages the browser interaction.
    try {
    await run('gh', ['auth', 'login', '--web', '--hostname', 'github.com', '--git-protocol', 'https', '--insecure-storage'], {
      env, interactive: true, timeoutMs: 300000,
    });
    await run('gh', ['auth', 'status', '--hostname', 'github.com'], { env });
    } catch { throw new Error('GitHub browser authentication failed; run the tool again to retry login'); }
  }
  try {
    await secureCredentialFile(credentials);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return env;
}

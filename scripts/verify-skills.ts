import { verifySkills } from '../src/features/skills/index.ts';
import { sanitizeTerminalText } from '../src/features/console/sanitize.ts';
import { pathToFileURL } from 'node:url';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const skills = await verifySkills();
    console.log(sanitizeTerminalText(JSON.stringify({ kind: 'skill-catalog-verification', passed: true, count: skills.length, skills }, null, 2)));
  } catch (error) {
    console.error(sanitizeTerminalText(JSON.stringify({ kind: 'skill-catalog-verification', passed: false, error: error instanceof Error ? error.message : 'Skill validation failed' })));
    process.exitCode = 1;
  }
}

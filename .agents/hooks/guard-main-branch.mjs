import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const RISKY_PATTERNS = [
  /\bgit\s+push\b[^\n]*\s(--force|-f)\b/i,
  /\bgit\s+push\b[^\n]*\b(main|master)\b/i,
  /\bgit\s+reset\s+--hard\b/i,
];

/**
 * Evaluates a shell CommandLine and decides whether to prompt the user.
 * @param {string} commandLine
 * @returns {{ decision?: 'ask', reason?: string }}
 */
export function evaluateCommand(commandLine) {
  if (typeof commandLine !== 'string' || commandLine.trim().length === 0) {
    return {};
  }

  for (const pattern of RISKY_PATTERNS) {
    if (pattern.test(commandLine)) {
      return {
        decision: 'ask',
        reason:
          'Direct push to main/master or destructive git operation detected. Fantasy Fitness uses feature-branch PRs verified by CI.',
      };
    }
  }

  return {};
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const commandLine = payload?.toolCall?.args?.CommandLine ?? '';
    const result = evaluateCommand(commandLine);
    process.stdout.write(JSON.stringify(result));
  } catch {
    process.stdout.write('{}');
  }
}

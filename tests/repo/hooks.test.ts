import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateCommand } from '../../.agents/hooks/guard-main-branch.mjs';

const HOOK_SCRIPT = resolve(import.meta.dirname, '../../.agents/hooks/guard-main-branch.mjs');

describe('guard-main-branch PreToolUse hook', () => {
  it('allows normal git and test commands', () => {
    expect(evaluateCommand('')).toEqual({});
    expect(evaluateCommand('npm run verify')).toEqual({});
    expect(evaluateCommand('git push -u origin feat/scoring-engine')).toEqual({});
  });

  it('asks for confirmation on direct pushes to main/master or force pushes', () => {
    expect(evaluateCommand('git push origin main').decision).toBe('ask');
    expect(evaluateCommand('git push origin master').decision).toBe('ask');
    expect(evaluateCommand('git push --force origin feat/test').decision).toBe('ask');
    expect(evaluateCommand('git reset --hard HEAD~1').decision).toBe('ask');
  });

  it('handles JSON stdin/stdout protocol and fails open on malformed input', () => {
    const riskyOut = execFileSync('node', [HOOK_SCRIPT], {
      input: JSON.stringify({
        toolCall: { name: 'run_command', args: { CommandLine: 'git push origin main' } },
      }),
      encoding: 'utf8',
    });
    expect(JSON.parse(riskyOut)).toMatchObject({ decision: 'ask' });

    const safeOut = execFileSync('node', [HOOK_SCRIPT], {
      input: JSON.stringify({
        toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } },
      }),
      encoding: 'utf8',
    });
    expect(JSON.parse(safeOut)).toEqual({});

    const malformedOut = execFileSync('node', [HOOK_SCRIPT], {
      input: '{not valid json',
      encoding: 'utf8',
    });
    expect(JSON.parse(malformedOut)).toEqual({});
  });
});

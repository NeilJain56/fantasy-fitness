import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkLayerBoundaries,
  extractImportSpecifiers,
  runArchitectureChecks,
} from '../../scripts/check-architecture.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ff-arch-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('architecture & AI config checks', () => {
  it('passes all repository architecture, skill, and config checks', () => {
    const result = runArchitectureChecks(REPO_ROOT);
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('detects forbidden imports from src/domain to external packages or outer layers', () => {
    const temp = makeTempDir();
    mkdirSync(join(temp, 'src', 'domain'), { recursive: true });
    mkdirSync(join(temp, 'src', 'wearables'), { recursive: true });

    writeFileSync(
      join(temp, 'src', 'domain', 'bad.ts'),
      "import express from 'express';\nimport { x } from '../wearables/catalog.js';\nexport { express, x };\n",
    );

    const errors = checkLayerBoundaries(temp);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('zero external imports');
    expect(errors[1]).toContain('cannot import outside src/domain');
  });

  it('detects forbidden imports between src/wearables, src/server, and src/client', () => {
    const temp = makeTempDir();
    mkdirSync(join(temp, 'src', 'wearables'), { recursive: true });
    mkdirSync(join(temp, 'src', 'server'), { recursive: true });
    mkdirSync(join(temp, 'src', 'client'), { recursive: true });

    writeFileSync(
      join(temp, 'src', 'wearables', 'leak.ts'),
      "import { api } from '../server/api.js';\nimport React from 'react';\nexport { api, React };\n",
    );
    writeFileSync(
      join(temp, 'src', 'client', 'leak.ts'),
      "import admin from 'firebase-admin/firestore';\nexport { admin };\n",
    );
    writeFileSync(
      join(temp, 'src', 'server', 'leak.ts'),
      "import { App } from '../client/App.js';\nexport { App };\n",
    );

    const errors = checkLayerBoundaries(temp);
    expect(errors).toHaveLength(4);
  });

  it('ignores comments when extracting import specifiers', () => {
    const specs = extractImportSpecifiers(`
      // import nope from 'react';
      /* import alsoNope from '../client/App.js'; */
      import type { Foo } from './types.js';
    `);
    expect(specs).toEqual(['./types.js']);
  });
});

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_AGENTS_MD_BYTES = 24_000;
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.mts']);

/**
 * Recursively collects source files inside a directory.
 * @param {string} dir
 * @returns {string[]}
 */
function collectSourceFiles(dir) {
  if (!existsSync(dir)) {
    return [];
  }
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile()) {
      const extStart = entry.name.lastIndexOf('.');
      const ext = extStart >= 0 ? entry.name.slice(extStart) : '';
      if (SOURCE_EXTENSIONS.has(ext)) {
        files.push(fullPath);
      }
    }
  }
  return files;
}

/**
 * Extracts static and dynamic module import specifiers from a JS/TS file.
 * Comments are stripped first so documentation examples do not trigger false positives.
 * @param {string} source
 * @returns {string[]}
 */
export function extractImportSpecifiers(source) {
  const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutComments = withoutBlockComments.replace(/^\s*\/\/.*$/gm, '');
  const specifiers = [];

  const staticRe = /\b(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const match of withoutComments.matchAll(staticRe)) {
    if (match[1]) specifiers.push(match[1]);
  }

  const dynamicRe = /\b(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of withoutComments.matchAll(dynamicRe)) {
    if (match[1]) specifiers.push(match[1]);
  }

  return specifiers;
}

function isInsideDir(targetPath, dirPath) {
  const rel = relative(dirPath, targetPath);
  return rel !== '' && !rel.startsWith('..') && !rel.startsWith('/');
}

/**
 * Enforces strict inward dependency boundaries across src/ layers.
 * @param {string} rootDir
 * @returns {string[]}
 */
export function checkLayerBoundaries(rootDir) {
  const errors = [];
  const srcDir = resolve(rootDir, 'src');
  const domainDir = resolve(srcDir, 'domain');
  const wearablesDir = resolve(srcDir, 'wearables');
  const serverDir = resolve(srcDir, 'server');
  const clientDir = resolve(srcDir, 'client');

  for (const file of collectSourceFiles(domainDir)) {
    const content = readFileSync(file, 'utf8');
    const relFile = relative(rootDir, file);
    for (const spec of extractImportSpecifiers(content)) {
      if (!spec.startsWith('.')) {
        errors.push(`${relFile}: src/domain must have zero external imports (found "${spec}")`);
        continue;
      }
      const resolvedTarget = resolve(dirname(file), spec);
      if (!isInsideDir(resolvedTarget, domainDir)) {
        errors.push(`${relFile}: src/domain cannot import outside src/domain (found "${spec}")`);
      }
    }
  }

  const forbiddenWearablePkgs = ['react', 'react-dom', 'express', 'firebase', 'firebase-admin'];
  for (const file of collectSourceFiles(wearablesDir)) {
    const content = readFileSync(file, 'utf8');
    const relFile = relative(rootDir, file);
    for (const spec of extractImportSpecifiers(content)) {
      if (!spec.startsWith('.')) {
        if (forbiddenWearablePkgs.some((pkg) => spec === pkg || spec.startsWith(`${pkg}/`))) {
          errors.push(`${relFile}: src/wearables cannot import UI/server/cloud package "${spec}"`);
        }
        continue;
      }
      const resolvedTarget = resolve(dirname(file), spec);
      if (!isInsideDir(resolvedTarget, wearablesDir) && !isInsideDir(resolvedTarget, domainDir)) {
        errors.push(
          `${relFile}: src/wearables may only import from src/wearables or src/domain (found "${spec}")`,
        );
      }
    }
  }

  for (const file of collectSourceFiles(serverDir)) {
    const content = readFileSync(file, 'utf8');
    const relFile = relative(rootDir, file);
    for (const spec of extractImportSpecifiers(content)) {
      if (spec === 'react' || spec === 'react-dom' || spec.startsWith('react/')) {
        errors.push(`${relFile}: src/server cannot import React ("${spec}")`);
        continue;
      }
      if (spec.startsWith('.')) {
        const resolvedTarget = resolve(dirname(file), spec);
        if (isInsideDir(resolvedTarget, clientDir)) {
          errors.push(`${relFile}: src/server cannot import from src/client ("${spec}")`);
        }
      }
    }
  }

  for (const file of collectSourceFiles(clientDir)) {
    const content = readFileSync(file, 'utf8');
    const relFile = relative(rootDir, file);
    for (const spec of extractImportSpecifiers(content)) {
      if (spec === 'express' || spec === 'firebase-admin' || spec.startsWith('firebase-admin/')) {
        errors.push(`${relFile}: src/client cannot import backend package "${spec}"`);
        continue;
      }
      if (spec.startsWith('.')) {
        const resolvedTarget = resolve(dirname(file), spec);
        if (isInsideDir(resolvedTarget, serverDir)) {
          errors.push(`${relFile}: src/client cannot import from src/server ("${spec}")`);
        }
      }
    }
  }

  return errors;
}

/**
 * Validates that every skill directory under .agents/skills/ has valid YAML frontmatter.
 * @param {string} rootDir
 * @returns {string[]}
 */
export function checkSkillsFrontmatter(rootDir) {
  const errors = [];
  const skillsDir = resolve(rootDir, '.agents', 'skills');

  if (!existsSync(skillsDir)) {
    return ['.agents/skills directory is missing'];
  }

  const entries = readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  if (entries.length === 0) {
    return ['.agents/skills contains no skills'];
  }

  for (const entry of entries) {
    const skillPath = join(skillsDir, entry.name, 'SKILL.md');
    if (!existsSync(skillPath)) {
      errors.push(`.agents/skills/${entry.name}/SKILL.md is missing`);
      continue;
    }
    const content = readFileSync(skillPath, 'utf8');
    const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch?.[1]) {
      errors.push(`.agents/skills/${entry.name}/SKILL.md is missing YAML frontmatter`);
      continue;
    }
    const frontmatter = fmMatch[1];
    const nameMatch = frontmatter.match(/^name:\s*(.+)$/m);
    const descMatch = frontmatter.match(/^description:\s*(.+)$/m);
    const nameVal = nameMatch?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
    const descVal = descMatch?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';

    if (!nameVal) {
      errors.push(`.agents/skills/${entry.name}/SKILL.md frontmatter is missing "name"`);
    } else if (nameVal !== entry.name) {
      errors.push(
        `.agents/skills/${entry.name}/SKILL.md frontmatter name "${nameVal}" must match directory "${entry.name}"`,
      );
    }

    if (!descVal) {
      errors.push(`.agents/skills/${entry.name}/SKILL.md frontmatter is missing "description"`);
    }
  }

  return errors;
}

/**
 * Validates AGENTS.md size limits and .agents JSON configuration files.
 * @param {string} rootDir
 * @returns {string[]}
 */
export function checkAgentConfigHealth(rootDir) {
  const errors = [];
  const agentsPath = resolve(rootDir, 'AGENTS.md');

  if (!existsSync(agentsPath)) {
    errors.push('AGENTS.md is missing at repository root');
  } else {
    const bytes = statSync(agentsPath).size;
    if (bytes === 0) {
      errors.push('AGENTS.md must not be empty');
    } else if (bytes > MAX_AGENTS_MD_BYTES) {
      errors.push(`AGENTS.md exceeds ${MAX_AGENTS_MD_BYTES} bytes (${bytes} bytes)`);
    }
  }

  const envPath = resolve(rootDir, '.agents', 'environment.json');
  if (!existsSync(envPath)) {
    errors.push('.agents/environment.json is missing');
  } else {
    try {
      const parsed = JSON.parse(readFileSync(envPath, 'utf8'));
      if (typeof parsed?.install !== 'string' || parsed.install.trim().length === 0) {
        errors.push('.agents/environment.json must contain a non-empty "install" command');
      }
    } catch (err) {
      errors.push(`.agents/environment.json is invalid JSON: ${String(err)}`);
    }
  }

  const hooksPath = resolve(rootDir, '.agents', 'hooks.json');
  if (!existsSync(hooksPath)) {
    errors.push('.agents/hooks.json is missing');
  } else {
    try {
      const parsed = JSON.parse(readFileSync(hooksPath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        errors.push('.agents/hooks.json must be a JSON object');
      }
    } catch (err) {
      errors.push(`.agents/hooks.json is invalid JSON: ${String(err)}`);
    }
  }

  return errors;
}

/**
 * Runs all repository architecture and AI-scaffolding checks.
 * @param {string} rootDir
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function runArchitectureChecks(rootDir) {
  const errors = [
    ...checkLayerBoundaries(rootDir),
    ...checkSkillsFrontmatter(rootDir),
    ...checkAgentConfigHealth(rootDir),
  ];
  return { ok: errors.length === 0, errors };
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  const rootDir = process.cwd();
  const result = runArchitectureChecks(rootDir);
  if (!result.ok) {
    console.error('Architecture check failed:');
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log('Architecture & AI config checks passed.');
}

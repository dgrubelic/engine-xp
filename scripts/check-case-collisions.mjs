// Fails when tracked file names clash on a case-insensitive disk (macOS's default):
// - two files in one folder whose names are equal apart from case once a module extension
//   is removed (OwnedDialog.tsx and ownedDialog.ts: an extensionless import of one can
//   resolve to the other on a Mac, while Linux builds fine);
// - two tracked paths (files or folders) that are equal apart from case.
// Component.tsx next to component.css passes: .css is not a module extension.
// Runs first in `npm run lint`. No dependencies:
//   node scripts/check-case-collisions.mjs

import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODULE_EXTENSIONS = ['.d.ts', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

/**
 * Groups items by `key(item)`; returns the groups (as `show(item)` lists) whose items do not
 * all share the same `exact(item)`, i.e. the ones that differ only in case.
 */
function clashes(items, key, exact, show) {
  const groups = new Map();
  for (const item of items) {
    const k = key(item);
    groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  return [...groups.values()]
    .filter((group) => new Set(group.map(exact)).size > 1)
    .map((group) => group.map(show).sort());
}

/** `src/wm/OwnedDialog.tsx` -> `src/wm/OwnedDialog`; null for non-module files. */
function moduleStem(file) {
  const name = file.slice(file.lastIndexOf('/') + 1);
  const ext = MODULE_EXTENSIONS.find((e) => name.endsWith(e) && name.length > e.length);
  return ext ? file.slice(0, -ext.length) : null;
}

// Rule 1: module names in one folder, equal apart from case (extension removed).
const modules = files.map((file) => ({ file, stem: moduleStem(file) })).filter((m) => m.stem);
const moduleClashes = clashes(
  modules,
  (m) => m.stem.toLowerCase(),
  (m) => m.stem,
  (m) => m.file,
);

// Rule 2: whole paths (every file and every folder above it), equal apart from case.
const paths = new Set();
for (const file of files) {
  const parts = file.split('/');
  for (let i = 1; i <= parts.length; i += 1) paths.add(parts.slice(0, i).join('/'));
}
const pathClashes = clashes(
  paths,
  (p) => p.toLowerCase(),
  (p) => p,
  (p) => p,
);

const found = [...moduleClashes, ...pathClashes];
if (found.length > 0) {
  console.error('File names that differ only in case (they clash on a case-insensitive disk):');
  for (const group of found) console.error(`  ${group.join('  <->  ')}`);
  console.error('Rename one of each group so the names differ by more than case.');
  process.exit(1);
}
console.log(`check-case-collisions: ${files.length} tracked files, no case-only name clashes.`);

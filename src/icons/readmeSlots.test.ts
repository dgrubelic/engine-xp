import { describe, expect, test } from 'vitest';
import { DRAWN_ICONS } from '.';
import { slotsOf } from './collection';

/**
 * The "Every slot" list in docs/icons-and-wallpaper.md is the public contract (#106): it must name
 * exactly the slots in `own-folder.json`, in the same order, each with a description, so
 * neither can drift. Read with node:fs (Vitest hands file imports to the bundler).
 */
type Fs = { readFileSync(path: string, encoding: 'utf8'): string };
const node = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: string): unknown; cwd(): string };
  }
).process;
const fs = node.getBuiltinModule('node:fs') as Fs;
const readme = fs.readFileSync(`${node.cwd()}/docs/icons-and-wallpaper.md`, 'utf8');

describe('docs slot list (#106)', () => {
  test('lists every slot of own-folder.json, in order, each with a description', () => {
    const block = /<!-- slots:start -->\n([\s\S]*?)<!-- slots:end -->/.exec(readme)?.[1];
    expect(block).toBeDefined();
    const rows = block!
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => /^- `([a-z0-9-]+)`: (.+)$/.exec(l));
    expect(rows.every(Boolean)).toBe(true);
    expect(rows.map((r) => r![1])).toEqual(Object.keys(slotsOf('icons')));
    // Every slot the app draws is in the contract.
    for (const slot of DRAWN_ICONS) expect(rows.map((r) => r![1])).toContain(slot);
  });
});

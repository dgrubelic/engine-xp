import { describe, expect, test } from 'vitest';
import {
  detectPickPoint,
  kindFolder,
  mappedPath,
  pathAt,
  slotsOf,
  type Kind,
  type PickPoint,
} from './collection';
import data from './own-folder.json';
import listing from './fixtures/windows-ui-assets-21970f4.txt?raw';

/**
 * Pins the mapping to the collection (#68): `fixtures/windows-ui-assets-21970f4.txt` is the
 * recorded file list of github.com/bartekl1/windows-ui-assets at commit 21970f4 (names only).
 * A mapped path that is not in it is a typo or a file the collection does not have.
 */
const [header, ...lines] = listing.split('\n').filter((l) => l.trim() !== '');
const FIXTURE = new Set(lines);
const KINDS = Object.keys(data.kinds) as Kind[];
const mapped = (kind: Kind) =>
  Object.entries(slotsOf(kind)).filter((e): e is [string, string] => e[1] !== null);

/** A fake probe over a set of present names, recording what it was asked. */
function probeOver(present: Iterable<string>) {
  const have = new Set(present);
  const asked: string[][] = [];
  const probe = (names: string[]) => {
    asked.push(names);
    return Promise.resolve(names.filter((n) => have.has(n)).map((name) => ({ name })));
  };
  return { probe, asked };
}

/** The fixture as seen from a pick of the kind's folder (that folder's files, prefix off). */
const fixtureFrom = (kind: Kind) => {
  const prefix = `${kindFolder(kind)}/`;
  return lines.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
};

describe('collection fixture', () => {
  test('the fixture names its repo, commit and date, and holds names only', () => {
    expect(header).toMatch(
      /^# github\.com\/bartekl1\/windows-ui-assets at commit 21970f4\w* \(2026-02-05\)/,
    );
    expect(lines).toHaveLength(258);
    expect(lines.filter((p) => p.startsWith('Icons/Windows XP/ico/'))).toHaveLength(238);
    expect(lines.filter((p) => p.startsWith('Wallpapers/Windows XP/Desktop/'))).toHaveLength(20);
    for (const p of lines) expect(p).toMatch(/^[\w ./-]+\.\w+$/);
  });

  test('every mapped path is a file in the recorded collection listing', () => {
    const missing = KINDS.flatMap((kind) =>
      mapped(kind)
        .filter(([, path]) => !FIXTURE.has(path))
        .map(([slot, path]) => `${kind}.${slot}: ${path}`),
    );
    expect(missing).toEqual([]);
    expect(mapped('icons').length).toBeGreaterThanOrEqual(16);
  });

  test('from a kind-folder pick every mapped path still lands on a listed file', () => {
    for (const kind of KINDS) {
      const inside = new Set(fixtureFrom(kind));
      for (const [slot, path] of mapped(kind)) {
        const short = pathAt(kind, path, kind);
        expect(short, `${kind}.${slot}`).not.toBeNull();
        expect(inside.has(short!), `${kind}.${slot}: ${short}`).toBe(true);
        expect(`${kindFolder(kind)}/${short}`).toBe(path);
        expect(pathAt(kind, path, 'root')).toBe(path);
      }
    }
  });

  test('Chats stays the XP computer with a speech balloon; Start (the flag) maps nothing', () => {
    expect(mappedPath('icons', 'chats')).toBe('Icons/Windows XP/ico/shell32.dll/ICON282_1.ico');
    expect(mappedPath('icons', 'start')).toBeNull();
    expect(kindFolder('icons')).toBe('Icons/Windows XP');
  });
});

describe('pick point', () => {
  test('a pick of the collection root is found by a mapped file under its full path', async () => {
    const { probe, asked } = probeOver(lines);
    expect(await detectPickPoint(probe)).toBe<PickPoint>('root');
    expect(asked).toHaveLength(1); // one probe, known names only
    const names = new Set(asked[0]);
    for (const [, path] of mapped('icons')) expect(names.has(path)).toBe(true);
    for (const name of names) expect(name.includes('..')).toBe(false);
  });

  test('a pick of Icons/Windows XP is found by the same files without that part', async () => {
    const { probe } = probeOver(fixtureFrom('icons'));
    expect(await detectPickPoint(probe)).toBe<PickPoint>('icons');
  });

  test('one mapped file is enough; none means no collection', async () => {
    expect(await detectPickPoint(probeOver(['ico/shell32.dll/ICON4_1.ico']).probe)).toBe('icons');
    expect(
      await detectPickPoint(probeOver(['Icons/Windows XP/ico/shell32.dll/ICON4_1.ico']).probe),
    ).toBe('root');
    expect(await detectPickPoint(probeOver(['folder.png', 'notes.txt']).probe)).toBeNull();
    // A deeper pick (e.g. ico/shell32.dll itself) is not one of the two pick points.
    expect(await detectPickPoint(probeOver(['ICON4_1.ico']).probe)).toBeNull();
  });

  test('another kind is out of reach from a kind-folder pick', () => {
    const path = mappedPath('icons', 'folder')!;
    expect(pathAt('icons', path, null)).toBeNull();
    // A kind's own pick takes off only its own folder part.
    expect(pathAt('icons', 'Wallpapers/Windows XP/Desktop/Bliss.bmp', 'icons')).toBeNull();
  });
});

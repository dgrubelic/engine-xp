import { describe, expect, test } from 'vitest';
import {
  COLLECTION,
  FORMAT,
  PACK_IDS,
  downloadOrder,
  downloadPath,
  downloadPathAt,
  kindFolder,
  mappedPath,
  packFolder,
  packSlots,
  pathAt,
  slotsOf,
  type Kind,
} from './collection';
import data from './own-folder.json';
import listing from './fixtures/windows-ui-assets-21970f4.txt?raw';
import packListing from './fixtures/marchmountain-02.tsv?raw';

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

/**
 * Pins the high-resolution pack's table (#106): `fixtures/marchmountain-02.tsv` is the recorded
 * listing of release 02 (bytes, pixels, path from the pack root; names and sizes only).
 */
const [packHeader, ...packRows] = packListing.split('\n').filter((l) => l.trim() !== '');
const PACK_FILES = new Map(
  packRows.map((row) => {
    const [bytes, pixels, path] = row.split('\t');
    return [path!, { bytes: Number(bytes), pixels: pixels! }];
  }),
);
const PACK = 'marchmountain' as const;
const packMapped = () =>
  Object.entries(packSlots(PACK)).filter((e): e is [string, string] => e[1] !== null);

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

  test('another kind is out of reach from a kind-folder pick', () => {
    const path = mappedPath('icons', 'folder')!;
    expect(pathAt('icons', path, null)).toBeNull();
    expect(pathAt('icons', path, 'wallpapers')).toBeNull();
    // A kind's own pick takes off only its own folder part.
    expect(pathAt('icons', 'Wallpapers/Windows XP/Desktop/Bliss.bmp', 'icons')).toBeNull();
  });
});

describe('high-resolution pack table (#106)', () => {
  test('the fixture names the release and its zip, and holds names and sizes only', () => {
    expect(packHeader).toMatch(
      /^# github\.com\/marchmountain\/-Windows-XP-High-Resolution-Icon-Pack release 02, .*SHA-256 e7a688cdb15cf3d362e87270c564dc77f23ae7eedb545895c52a3cde4bed8fde/,
    );
    expect(PACK_FILES.size).toBe(558);
    for (const [path, { bytes, pixels }] of PACK_FILES) {
      expect(path).not.toMatch(/__MACOSX|\.DS_Store|^\//);
      expect(bytes).toBeGreaterThan(0);
      expect(pixels).toMatch(/^\d+x\d+$/);
    }
  });

  test('every mapped path is a 1024 px PNG of the release, under the 1 MB icon cap', () => {
    expect(PACK_IDS).toEqual([PACK]);
    expect(packFolder(PACK)).toBe('Windows XP Icons');
    for (const [slot, path] of packMapped()) {
      const file = PACK_FILES.get(path);
      expect(file, `${slot}: ${path}`).toBeDefined();
      expect(file!.pixels, path).toBe('1024x1024');
      expect(file!.bytes, path).toBeLessThanOrEqual(1024 * 1024);
      expect(path.startsWith(`${packFolder(PACK)}/`), path).toBe(true);
    }
    // The pack's largest file fits the cap too.
    expect(Math.max(...[...PACK_FILES.values()].map((f) => f.bytes))).toBeLessThanOrEqual(
      1024 * 1024,
    );
  });

  test('the table has every icon slot (no other key) and fills the founder-decided ones', () => {
    expect(Object.keys(packSlots(PACK))).toEqual(Object.keys(slotsOf('icons')));
    expect(packSlots(PACK).chats).toBe('Windows XP Icons/MSN Messenger.png');
    expect(packSlots(PACK).board).toBe('Windows XP Icons/Checklist.png');
    expect(packSlots(PACK)['nav-refresh']).toBe('Windows XP Icons/IE Refresh.png');
    for (const slot of ['start', 'user-picture', 'assistant', 'assistant-figure']) {
      expect(packSlots(PACK)[slot], slot).toBeNull();
    }
    expect(packMapped().length).toBeGreaterThanOrEqual(20);
  });

  test('no Microsoft logo is mapped except MSN Messenger -> chats; reserved files stay free', () => {
    const logos =
      /Windows (Update|Catalog|Messenger|Media|Movie|Journal)|Internet Explorer|^MSN|Microsoft|Activation|Tour XP|WMP|WME|WMS|Media Center|Outlook|Netmeeting|Whistler/;
    const files = packMapped().map(([slot, path]) => [slot, path.replace(/^.*\//, '')] as const);
    expect(files.filter(([, f]) => logos.test(f))).toEqual([['chats', 'MSN Messenger.png']]);
    const used = new Set(files.map(([, f]) => f));
    for (const kept of ['Scheduled Tasks.png', 'New Scheduled Task.png', 'Task Manager.png']) {
      expect(used.has(kept), kept).toBe(false);
    }
  });

  test('a path is read from the pack root or, without its folder part, from Windows XP Icons', () => {
    const back = downloadPath(PACK, 'nav-back')!;
    expect(back).toBe('Windows XP Icons/Back.png');
    expect(downloadPathAt(PACK, back, 'root')).toBe(back);
    expect(downloadPathAt(PACK, back, 'icons')).toBe('Back.png');
    expect(downloadPathAt(PACK, back, null)).toBeNull();
    expect(downloadPathAt(PACK, 'Whistler Icons/Whistler - Back.png', 'icons')).toBeNull();
    expect(downloadPathAt(COLLECTION, mappedPath('icons', 'folder')!, 'icons')).toBe(
      'ico/shell32.dll/ICON4_1.ico',
    );
  });

  test('the pack wins over the collection; the order and the exceptions are data', () => {
    expect(data.order).toEqual([PACK, COLLECTION]);
    expect(data.exceptions).toEqual({});
    expect(downloadOrder('folder')).toEqual([PACK, COLLECTION]);
    expect(downloadPath(COLLECTION, 'folder')).toBe(mappedPath('icons', 'folder'));
  });

  test('the open format: sizes, types and the wallpapers subfolder', () => {
    expect(FORMAT.sizes).toEqual([16, 24, 32, 48]);
    expect(FORMAT.types).toEqual(['svg', 'png', 'ico']);
    expect(FORMAT.wallpapers).toBe('wallpapers');
    expect(FORMAT.wallpaperTypes).toEqual(['jpg', 'jpeg', 'png', 'bmp']);
  });
});

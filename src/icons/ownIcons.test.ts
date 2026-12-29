import { afterEach, describe, expect, test, vi } from 'vitest';
import type { OwnFolderInfo, OwnSource, ownFolder as realOwnFolder } from '../hermes/ownFolder';
import {
  DRAWN_ICONS,
  FALLBACK_ICON,
  LINE_ICONS,
  SHELL_ICONS,
  TOOLBAR_ICONS,
  iconUrl,
  setIconOverride,
} from '.';
import { packSlots, slotsOf } from './collection';
import {
  OWN_SLOTS,
  browserRasterize,
  candidates,
  createOwnIcons,
  mappedFile,
  rasterScale,
  scanFolder,
  slotFileNames,
  type SlotInfo,
} from './ownIcons';
import listing from './fixtures/windows-ui-assets-21970f4.txt?raw';
import packListing from './fixtures/marchmountain-02.tsv?raw';
import {
  bmpFrame,
  corruptPng,
  icoFile,
  readPng,
  solidPng,
  solidSvg,
  testRasterize,
} from './testImages';

const FOLDER_ICO = 'Icons/Windows XP/ico/shell32.dll/ICON4_1.ico';
/** The same file as seen from a pick of `Icons/Windows XP`. */
const SHORT_FOLDER_ICO = 'ico/shell32.dll/ICON4_1.ico';
const OPEN_ICO = 'Icons/Windows XP/ico/shell32.dll/ICON5_1.ico';
const ours = { folder16: iconUrl('folder', 16), folder32: iconUrl('folder', 32) };

const OWN: OwnFolderInfo = { source: 'own', path: '/Users/someone/My icons', at: null };
const COLL: OwnFolderInfo = {
  source: 'windows-ui-assets',
  path: '/Users/someone/windows-ui-assets',
  at: 'root',
};
const PACK: OwnFolderInfo = {
  source: 'marchmountain',
  path: '/Users/someone/Windows XP High Resolution Icon Pack',
  at: 'root',
};

/** A made-up .ico with a 16 and a 32 px frame of one colour. */
function ico(colour: [number, number, number, number]) {
  const frame = (size: number) => ({
    width: size,
    bitCount: 32,
    data: bmpFrame({ size, bpp: 32, pixel: () => colour }),
  });
  return icoFile([frame(16), frame(32)]);
}

type Files = Record<string, Uint8Array | 'too_big' | 'outside'>;

/** Fake folders: source -> (name -> bytes or a probe problem), and what was read. */
function fakeFolders(bySource: Partial<Record<OwnSource, Files>>, infos: OwnFolderInfo[]) {
  let saved = infos;
  const reads: string[] = [];
  const probes: { source: OwnSource; names: string[] }[] = [];
  const api: typeof realOwnFolder = {
    folders: vi.fn(() => Promise.resolve(saved)),
    pick: vi.fn(() => Promise.resolve(saved)),
    reset: vi.fn(() => Promise.resolve(null)),
    remove: vi.fn((source: OwnSource) => {
      saved = saved.filter((f) => f.source !== source);
      return Promise.resolve(saved);
    }),
    probe: vi.fn((source: OwnSource, names: string[]) => {
      probes.push({ source, names });
      const files = bySource[source] ?? {};
      return Promise.resolve(
        names
          .filter((n) => n in files)
          .map((name) => {
            const f = files[name]!;
            return { name, problem: typeof f === 'string' ? f : null };
          }),
      );
    }),
    read: vi.fn((source: OwnSource, name: string) => {
      reads.push(`${source}:${name}`);
      const f = bySource[source]?.[name];
      return f && typeof f !== 'string' ? Promise.resolve(f) : Promise.reject(new Error('no'));
    }),
  };
  return { api, reads, probes };
}

/** One folder (an own set by default). */
const fakeFolder = (files: Files, info: OwnFolderInfo = OWN) =>
  fakeFolders({ [info.source]: files }, [info]);

const colourOf = (url: string) => {
  const b64 = url.replace(/^data:image\/png;base64,/, '');
  const png = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const img = readPng(png);
  return { width: img.width, rgba: [...img.rgba.subarray(4 * 20, 4 * 20 + 4)] };
};

const usedNames = (info: SlotInfo) => ({
  16: info.used[16]?.name ?? null,
  24: info.used[24]?.name ?? null,
  32: info.used[32]?.name ?? null,
});
const slotOf = (slots: SlotInfo[], slot: string) => slots.find((s) => s.slot === slot)!;

afterEach(() => setIconOverride(null));

describe('own icon format (#106)', () => {
  test('the mapping covers every icon we draw, with file names only', () => {
    for (const name of [...LINE_ICONS, ...SHELL_ICONS]) expect(OWN_SLOTS).toContain(name);
    expect(mappedFile('folder')).toBe(FOLDER_ICO);
    expect(mappedFile('nav-back')).toBeNull();
    for (const slot of OWN_SLOTS) {
      const file = mappedFile(slot);
      if (file) expect(file).toMatch(/^Icons\/Windows XP\/ico\/shell32\.dll\/ICON\d+_1\.ico$/);
    }
    expect([...OWN_SLOTS].sort()).toEqual([...DRAWN_ICONS].sort());
    expect(TOOLBAR_ICONS).toContain('nav-refresh');
    expect(Object.keys(slotsOf('icons'))).toContain('nav-refresh');
  });

  test('the one size rule: exact, plain, nearest larger, nearest smaller; svg, png, ico', () => {
    const order = (slot: string, size: number) => [
      ...new Set(slotFileNames(slot, size).map((n) => n.replace(/\.\w+$/, ''))),
    ];
    expect(order('folder', 16)).toEqual([
      'folder-16',
      'folder',
      'folder-24',
      'folder-32',
      'folder-48',
    ]);
    expect(order('folder', 24)).toEqual([
      'folder-24',
      'folder',
      'folder-32',
      'folder-48',
      'folder-16',
    ]);
    expect(order('folder', 32)).toEqual([
      'folder-32',
      'folder',
      'folder-48',
      'folder-24',
      'folder-16',
    ]);
    expect(slotFileNames('go', 24).slice(0, 3)).toEqual(['go-24.svg', 'go-24.png', 'go-24.ico']);
  });

  test('candidates: every folder s slot files first (own set first), then the pack, then the collection', () => {
    const list = candidates('folder', 24, [OWN, PACK, COLL]);
    const files = slotFileNames('folder', 24);
    expect(list.slice(0, files.length)).toEqual(
      files.map((name) => ({ source: 'own', name, origin: 'file' })),
    );
    expect(
      list.slice(files.length, 2 * files.length).every((c) => c.source === 'marchmountain'),
    ).toBe(true);
    expect(list.slice(-2)).toEqual([
      {
        source: 'marchmountain',
        name: 'Windows XP Icons/Folder Closed.png',
        origin: 'marchmountain',
      },
      { source: 'windows-ui-assets', name: FOLDER_ICO, origin: 'windows-ui-assets' },
    ]);
    // Picked at their icons folders: the folder part comes off.
    const short = candidates('folder', 24, [
      { ...PACK, at: 'icons' },
      { ...COLL, at: 'icons' },
    ]).filter((c) => c.origin !== 'file');
    expect(short.map((c) => c.name)).toEqual(['Folder Closed.png', SHORT_FOLDER_ICO]);
    // An own set alone: slot files only.
    expect(candidates('folder', 24, [OWN]).every((c) => c.origin === 'file')).toBe(true);
  });

  test('old slot names still work (#148): clippy.png fills assistant, the new name wins', async () => {
    expect([
      ...new Set(slotFileNames('assistant', 16).map((n) => n.replace(/\.\w+$/, ''))),
    ]).toEqual([
      'assistant-16',
      'assistant',
      'assistant-24',
      'assistant-32',
      'assistant-48',
      'clippy-16',
      'clippy',
      'clippy-24',
      'clippy-32',
      'clippy-48',
    ]);
    const { api } = fakeFolder({
      'clippy.png': solidPng(32, [1, 1, 0, 255]),
      'clippy-figure.png': solidPng(48, [3, 3, 0, 255]),
    });
    const { slots, urls } = await scanFolder(api, [OWN], testRasterize);
    expect(usedNames(slotOf(slots, 'assistant'))).toEqual({
      16: 'clippy.png',
      24: 'clippy.png',
      32: 'clippy.png',
    });
    expect(colourOf(urls.get('assistant-32')!)).toEqual({ width: 32, rgba: [1, 1, 0, 255] });
    // Any file with the new name wins over every old-name file.
    const both = fakeFolder({
      'clippy.png': solidPng(32, [1, 1, 0, 255]),
      'assistant-16.png': solidPng(16, [2, 2, 0, 255]),
    });
    const mixed = await scanFolder(both.api, [OWN], testRasterize);
    expect(usedNames(slotOf(mixed.slots, 'assistant'))).toEqual({
      16: 'assistant-16.png',
      24: 'assistant-16.png',
      32: 'assistant-16.png',
    });
    // The figure under its old name; the announcing pose has no file, so it takes the figure's.
    expect(usedNames(slotOf(slots, 'assistant-figure'))[32]).toBe('clippy-figure.png');
    expect(usedNames(slotOf(slots, 'assistant-figure-announcing'))[32]).toBe('clippy-figure.png');
    // The old names are no slots of their own.
    expect(slots.map((s) => s.slot)).not.toContain('clippy');
    expect(slots.map((s) => s.slot)).not.toContain('clippy-figure');
  });

  test('the announcing pose takes its own file before the figure (#148)', async () => {
    const { api } = fakeFolder({
      'assistant-figure.png': solidPng(48, [4, 4, 0, 255]),
      'assistant-figure-announcing.png': solidPng(48, [5, 5, 0, 255]),
    });
    const { slots } = await scanFolder(api, [OWN], testRasterize);
    expect(usedNames(slotOf(slots, 'assistant-figure-announcing'))[32]).toBe(
      'assistant-figure-announcing.png',
    );
    expect(usedNames(slotOf(slots, 'assistant-figure'))[32]).toBe('assistant-figure.png');
  });

  test('a flat folder with some slot files fills exactly those slots by the size rule; unknown files are never read', async () => {
    const { api, reads, probes } = fakeFolder({
      'folder-16.png': solidPng(16, [1, 0, 0, 255]),
      'folder.ico': ico([2, 0, 0, 255]),
      'notepad.svg': solidSvg([0, 3, 0, 255]),
      'notepad.png': solidPng(32, [0, 4, 0, 255]),
      'nav-back-48.png': solidPng(48, [0, 0, 5, 255]),
      'nav-back-16.ico': ico([0, 0, 6, 255]),
      'go-24.svg': solidSvg([7, 7, 0, 255]),
      'notes.txt': new TextEncoder().encode('never read'),
      'Folder Closed.png': solidPng(32, [9, 9, 9, 255]),
      'folder-64.png': solidPng(64, [9, 9, 9, 255]),
    });
    const { slots, urls } = await scanFolder(api, [OWN], testRasterize);
    // Exact size, then plain: 16 from folder-16.png, 24 and 32 from folder.ico.
    expect(usedNames(slotOf(slots, 'folder'))).toEqual({
      16: 'folder-16.png',
      24: 'folder.ico',
      32: 'folder.ico',
    });
    expect(colourOf(urls.get('folder-24')!)).toEqual({ width: 24, rgba: [2, 0, 0, 255] });
    // svg before png for the same name.
    expect(usedNames(slotOf(slots, 'notepad'))).toEqual({
      16: 'notepad.svg',
      24: 'notepad.svg',
      32: 'notepad.svg',
    });
    expect(colourOf(urls.get('notepad-32')!)).toEqual({ width: 32, rgba: [0, 3, 0, 255] });
    // 16: its own file; 24 and 32: the nearest larger (48), stored at exactly the slot size.
    expect(usedNames(slotOf(slots, 'nav-back'))).toEqual({
      16: 'nav-back-16.ico',
      24: 'nav-back-48.png',
      32: 'nav-back-48.png',
    });
    expect(colourOf(urls.get('nav-back-24')!)).toEqual({ width: 24, rgba: [0, 0, 5, 255] });
    // 24: exact; 16: nearest larger (24); 32: nearest smaller (24).
    expect(usedNames(slotOf(slots, 'go'))).toEqual({
      16: 'go-24.svg',
      24: 'go-24.svg',
      32: 'go-24.svg',
    });
    // Every other slot stays ours.
    const filled = slots.filter((s) => s.used[16] || s.used[24] || s.used[32]).map((s) => s.slot);
    expect(filled.sort()).toEqual(['folder', 'go', 'nav-back', 'notepad']);
    expect(urls.has('chats-16')).toBe(false);
    // Only format names were asked for and read; unknown files never.
    const asked = probes.flatMap((p) => p.names);
    for (const n of ['notes.txt', 'Folder Closed.png', 'folder-64.png']) {
      expect(asked).not.toContain(n);
      expect(reads).not.toContain(`own:${n}`);
    }
    expect(probes).toHaveLength(1);
    expect(new Set(reads).size).toBe(reads.length);
    // The preview says where each came from.
    expect(slotOf(slots, 'folder').used[16]).toMatchObject({ source: 'own', origin: 'file' });
  });

  test('an SVG is only rasterized to a PNG data URL; a broken one falls back', async () => {
    const script = '<script>window.__svgRan = true</script>';
    const seen: string[] = [];
    const { api } = fakeFolder({
      'folder.svg': solidSvg([10, 20, 30, 255], script),
      'about.svg': new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"'),
      'about.png': solidPng(32, [40, 50, 60, 255]),
    });
    const { slots, urls } = await scanFolder(api, [OWN], (bytes, size, type) => {
      seen.push(type ?? 'image/png');
      return testRasterize(bytes, size, type);
    });
    expect(urls.get('folder-16')).toMatch(/^data:image\/png;base64,/);
    expect(seen).toContain('image/svg+xml');
    expect((window as { __svgRan?: boolean }).__svgRan).toBeUndefined();
    expect(document.querySelector('svg script')).toBeNull();
    expect(usedNames(slotOf(slots, 'about'))).toEqual({
      16: 'about.png',
      24: 'about.png',
      32: 'about.png',
    });
    expect(slotOf(slots, 'about').problems).toEqual([
      { name: 'about.svg', source: 'own', problem: 'broken' },
    ]);
  });

  test('a copy of the collection at its exact paths, picked at the root or at Icons/Windows XP, fills every mapped slot', async () => {
    const paths = listing.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('#'));
    const mappedSlots = OWN_SLOTS.filter((s) => mappedFile(s) !== null);
    expect(mappedSlots.length).toBeGreaterThanOrEqual(11);
    const icoFor = (i: number) => ico([i % 256, 100, 50, 255]);
    const tree = (prefix: string, skip: string | null = null) =>
      Object.fromEntries(
        paths
          .map((p, i) => [p, i] as const)
          .filter(([p]) => p.startsWith(prefix) && p !== skip)
          .map(([p, i]) => [
            p.slice(prefix.length),
            p.endsWith('.ico') ? icoFor(i) : solidPng(4, [1, 1, 1, 255]),
          ]),
      );
    for (const [at, prefix] of [
      ['root', ''],
      ['icons', 'Icons/Windows XP/'],
    ] as const) {
      const info = { ...COLL, at };
      const { api, reads } = fakeFolder(tree(prefix), info);
      const result = await scanFolder(api, [info], testRasterize);
      const found = result.slots.filter((s) => s.used[16] && s.used[24] && s.used[32]);
      expect(found.map((s) => s.slot).sort(), at).toEqual([...mappedSlots].sort());
      for (const s of found) {
        expect(`${prefix}${s.used[32]!.name}`).toBe(mappedFile(s.slot));
        expect(s.used[32]!.origin).toBe('windows-ui-assets');
        expect(s.problems).toEqual([]);
      }
      // Nothing is read but the mapped files (no wallpaper, no other icon).
      expect(new Set(reads.map((n) => `${prefix}${n.replace(/^windows-ui-assets:/, '')}`))).toEqual(
        new Set(mappedSlots.map((s) => mappedFile(s))),
      );

      // One mapped file missing: that slot falls back, every other one is unaffected.
      const gone = fakeFolder(tree(prefix, mappedFile('folder')), info);
      const partial = await scanFolder(gone.api, [info], testRasterize);
      expect(slotOf(partial.slots, 'folder').used).toEqual({ 16: null, 24: null, 32: null });
      expect(partial.urls.has('folder-16')).toBe(false);
    }
  });

  test(
    'the unzipped pack, at its root or Windows XP Icons, fills every mapped slot from its 1024 px PNGs',
    { timeout: 20_000 },
    async () => {
      const rows = packListing.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('#'));
      const paths = rows.map((r) => r.split('\t')[2]!);
      const packed = OWN_SLOTS.filter((s) => packSlots('marchmountain')[s]);
      expect(packed.length).toBeGreaterThanOrEqual(20);
      for (const [at, prefix] of [
        ['root', ''],
        ['icons', 'Windows XP Icons/'],
      ] as const) {
        // Generated stand-ins at the pack's paths, bigger than an .ico frame may be (260 px; the
        // real 1024 px files pass the same header check, see ico.test.ts).
        const big = solidPng(260, [9, 1, 2, 255]);
        const tree = Object.fromEntries(
          paths
            .filter((p) => p.startsWith(prefix) && p.endsWith('.png'))
            .map((p) => [p.slice(prefix.length), big]),
        );
        const info = { ...PACK, at };
        const { api, reads } = fakeFolder(tree, info);
        const { slots } = await scanFolder(api, [info], testRasterize);
        const found = slots.filter((s) => s.used[16] && s.used[24] && s.used[32]);
        expect(found.map((s) => s.slot).sort(), at).toEqual([...packed].sort());
        for (const s of found) {
          expect(`${prefix}${s.used[16]!.name}`).toBe(packSlots('marchmountain')[s.slot]);
          expect(s.used[16]!.origin).toBe('marchmountain');
        }
        expect(reads).toHaveLength(packed.length);
        // Chats is MSN Messenger, Board the Checklist.
        expect(`${prefix}${slotOf(slots, 'chats').used[32]!.name}`).toBe(
          'Windows XP Icons/MSN Messenger.png',
        );
        expect(slotOf(slots, 'board').used[32]!.name).toMatch(/Checklist\.png$/);
      }
    },
  );

  test('pack and collection: the pack wins, the collection fills its gaps; a slot file beats both', async () => {
    const { api } = fakeFolders(
      {
        own: { 'my-computer-16.png': solidPng(16, [5, 5, 5, 255]) },
        marchmountain: {
          'Windows XP Icons/Folder Closed.png': solidPng(64, [1, 1, 1, 255]),
          'Windows XP Icons/My Computer.png': solidPng(64, [2, 2, 2, 255]),
        },
        'windows-ui-assets': {
          [FOLDER_ICO]: ico([3, 3, 3, 255]),
          'Icons/Windows XP/ico/shell32.dll/ICON5_1.ico': ico([4, 4, 4, 255]),
        },
      },
      [OWN, PACK, COLL],
    );
    const { slots, urls } = await scanFolder(api, [OWN, PACK, COLL], testRasterize);
    expect(slotOf(slots, 'folder').used[32]).toMatchObject({ origin: 'marchmountain' });
    expect(colourOf(urls.get('folder-32')!).rgba).toEqual([1, 1, 1, 255]);
    // No Folder Opened in this pack copy: the collection's file.
    expect(slotOf(slots, 'folder-open').used[32]).toMatchObject({ origin: 'windows-ui-assets' });
    // Your file wins for every size it serves (16 exact, the others by the size rule).
    expect(slotOf(slots, 'my-computer').used[32]).toMatchObject({
      source: 'own',
      name: 'my-computer-16.png',
    });
  });

  test('broken or refused files fall back per slot and are reported', async () => {
    const { api } = fakeFolders(
      {
        own: {
          'folder-16.png': solidPng(16, [1, 2, 3, 255]),
          'chats.png': 'too_big',
          'file.png': 'outside',
        },
        'windows-ui-assets': {
          [FOLDER_ICO]: new TextEncoder().encode('not an icon'),
          [OPEN_ICO]: new TextEncoder().encode('not an icon either'),
        },
      },
      [OWN, COLL],
    );
    const { slots, urls } = await scanFolder(api, [OWN, COLL], testRasterize);
    // Your 16 px file serves every size (the size rule), so the collection file is not needed.
    const folder = slotOf(slots, 'folder');
    expect(usedNames(folder)).toEqual({
      16: 'folder-16.png',
      24: 'folder-16.png',
      32: 'folder-16.png',
    });
    expect(folder.problems).toEqual([]);
    const open = slotOf(slots, 'folder-open');
    expect(open.used).toEqual({ 16: null, 24: null, 32: null });
    expect(open.problems).toEqual([
      { name: OPEN_ICO, source: 'windows-ui-assets', problem: 'broken' },
    ]);
    expect(slotOf(slots, 'chats').problems).toEqual([
      { name: 'chats.png', source: 'own', problem: 'too_big' },
    ]);
    expect(slotOf(slots, 'file').problems).toEqual([
      { name: 'file.png', source: 'own', problem: 'outside' },
    ]);
    expect(urls.has('chats-32')).toBe(false);
  });

  test('a PNG with a good header but broken image data is broken and falls back', async () => {
    const ourLogOff = iconUrl('log-off');
    const { api } = fakeFolder({
      'log-off.png': corruptPng(32, [10, 20, 30, 255]),
      'folder-16.png': corruptPng(16, [1, 2, 3, 255]),
      'folder.png': solidPng(32, [4, 5, 6, 255]),
    });
    const store = createOwnIcons(api, testRasterize);
    await store.pick();
    const state = store.getState();
    if (state.status !== 'ready') throw new Error(state.status);
    const logOff = slotOf(state.slots, 'log-off');
    expect(logOff.used).toEqual({ 16: null, 24: null, 32: null });
    expect(logOff.problems).toEqual([{ name: 'log-off.png', source: 'own', problem: 'broken' }]);
    expect(iconUrl('log-off')).toBe(ourLogOff);
    const folder = slotOf(state.slots, 'folder');
    expect(usedNames(folder)).toEqual({ 16: 'folder.png', 24: 'folder.png', 32: 'folder.png' });
    expect(colourOf(iconUrl('folder', 16))).toEqual({ width: 16, rgba: [4, 5, 6, 255] });
  });

  test('a frame or file of another size is stored at exactly the slot size', async () => {
    const frame32 = bmpFrame({ size: 32, bpp: 32, pixel: () => [9, 8, 7, 255] });
    const { api } = fakeFolders(
      {
        own: {
          'notepad.png': solidPng(48, [1, 1, 1, 255]),
          'about-16.png': solidPng(16, [2, 2, 2, 255]),
        },
        'windows-ui-assets': {
          [FOLDER_ICO]: icoFile([{ width: 32, bitCount: 32, data: frame32 }]),
        },
      },
      [OWN, COLL],
    );
    const sizes: number[] = [];
    const { urls } = await scanFolder(api, [OWN, COLL], (png, size, type) => {
      sizes.push(size);
      return testRasterize(png, size, type);
    });
    for (const slot of ['folder', 'notepad', 'about']) {
      for (const size of [16, 24, 32]) {
        expect(colourOf(urls.get(`${slot}-${size}`)!).width, `${slot}-${size}`).toBe(size);
      }
    }
    expect(colourOf(urls.get('folder-16')!).rgba).toEqual([9, 8, 7, 255]);
    expect(colourOf(urls.get('about-32')!).rgba).toEqual([2, 2, 2, 255]);
    expect(sizes).toHaveLength(9);
  });
});

describe('own icons store', () => {
  test('choosing a folder feeds iconUrl; Reset returns to our icons', async () => {
    const { api } = fakeFolder({ 'folder.ico': ico([200, 160, 40, 255]) });
    const store = createOwnIcons(api, testRasterize);
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getState().status));

    await store.pick();
    expect(store.getState()).toMatchObject({ status: 'ready', folders: [OWN] });
    expect(seen).toEqual(['loading', 'ready']);
    expect(iconUrl('folder', 16)).toMatch(/^data:image\/png;base64,/);
    expect(iconUrl('folder', 32)).not.toBe(ours.folder32);
    expect(iconUrl('chats', 32)).not.toMatch(/^data:image\/png/);
    expect(iconUrl('no-such-icon', 16)).toBe(iconUrl(FALLBACK_ICON, 16));

    await store.reset();
    expect(api.reset).toHaveBeenCalledOnce();
    expect(store.getState()).toEqual({ status: 'off' });
    expect(iconUrl('folder', 16)).toBe(ours.folder16);
    expect(iconUrl('folder', 32)).toBe(ours.folder32);
  });

  test('start: the saved folders are read; none, or no desktop app, changes nothing', async () => {
    const saved = fakeFolder({ [FOLDER_ICO]: ico([5, 5, 5, 255]) }, COLL);
    const store = createOwnIcons(saved.api, testRasterize);
    await store.load();
    expect(store.getState().status).toBe('ready');
    expect(iconUrl('folder', 32)).toMatch(/^data:image\/png/);

    setIconOverride(null);
    const none = fakeFolders({}, []);
    const empty = createOwnIcons(none.api, testRasterize);
    await empty.load();
    expect(empty.getState()).toEqual({ status: 'off' });
    expect(none.api.probe).not.toHaveBeenCalled();

    const failing = fakeFolders({}, []);
    failing.api.folders = () => Promise.reject(new Error('no desktop'));
    const offline = createOwnIcons(failing.api, testRasterize);
    await expect(offline.load()).resolves.toBeUndefined();
    expect(offline.getState()).toEqual({ status: 'off' });
  });

  test('a folder that cannot be read shows the error and keeps our icons', async () => {
    const { api } = fakeFolder({});
    api.probe = () => Promise.reject(new Error('folder is gone'));
    const store = createOwnIcons(api, testRasterize);
    await store.pick();
    expect(store.getState()).toEqual({
      status: 'error',
      folders: [OWN],
      message: 'folder is gone',
    });
    expect(iconUrl('folder', 16)).toBe(ours.folder16);
  });

  test('a cancelled picker keeps the current choice', async () => {
    const { api } = fakeFolder({ 'folder.png': solidPng(32, [5, 5, 5, 255]) });
    const store = createOwnIcons(api, testRasterize);
    await store.load();
    api.pick = () => Promise.resolve(null);
    await store.pick();
    expect(store.getState().status).toBe('ready');
    expect(iconUrl('folder', 16)).toMatch(/^data:image\/png/);
  });

  test('a Reset during a scan wins over the late scan result', async () => {
    const { api } = fakeFolder({ 'folder.png': solidPng(32, [5, 5, 5, 255]) });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const probe = api.probe;
    api.probe = async (source, names) => {
      await gate;
      return probe(source, names);
    };
    const store = createOwnIcons(api, testRasterize);
    const picking = store.pick();
    await Promise.resolve();
    await store.reset();
    release();
    await picking;
    expect(store.getState()).toEqual({ status: 'off' });
    expect(iconUrl('folder', 16)).toBe(ours.folder16);
  });
});

describe('Remove: one folder only (#106 round 1)', () => {
  test('removing the pack keeps the own set; its slots fall back per slot', async () => {
    const { api } = fakeFolders(
      {
        own: { 'folder.png': solidPng(32, [5, 5, 5, 255]) },
        marchmountain: {
          'Windows XP Icons/Folder Closed.png': solidPng(64, [200, 0, 0, 255]),
          'Windows XP Icons/Back.png': solidPng(64, [0, 0, 200, 255]),
        },
      },
      [OWN, PACK],
    );
    const oursBack = iconUrl('nav-back', 16);
    const store = createOwnIcons(api, testRasterize);
    await store.load();
    expect(iconUrl('nav-back', 16)).toMatch(/^data:image\/png/);
    const ownFolder16 = iconUrl('folder', 16);
    await store.remove('marchmountain');
    expect(api.remove).toHaveBeenCalledWith('marchmountain');
    expect(api.reset).not.toHaveBeenCalled();
    const state = store.getState();
    expect(state.status === 'ready' && state.folders).toEqual([OWN]);
    // The own file still wins; the pack's Back is gone, so Back is ours again.
    expect(iconUrl('folder', 16)).toBe(ownFolder16);
    expect(iconUrl('nav-back', 16)).toBe(oursBack);
    // Removing the last folder is our icons everywhere.
    await store.remove('own');
    expect(store.getState()).toEqual({ status: 'off' });
    expect(iconUrl('folder', 16)).toBe(ours.folder16);
  });
});

describe('the pack table', () => {
  test("file is XP's unknown-file page (Default.png), not the blank Generic Document", () => {
    expect(packSlots('marchmountain').file).toBe('Windows XP Icons/Default.png');
    expect(packListing).toContain('\tWindows XP Icons/Default.png');
  });
});

describe('Retina rasters (#106 round 1)', () => {
  test('rasterScale = min(2, ceil(devicePixelRatio))', () => {
    expect(rasterScale(1)).toBe(1);
    expect(rasterScale(0.5)).toBe(1);
    expect(rasterScale(1.25)).toBe(2);
    expect(rasterScale(2)).toBe(2);
    expect(rasterScale(3)).toBe(2);
    expect(rasterScale(Number.NaN)).toBe(1);
  });

  /**
   * jsdom has no image decoder or canvas: fake both, so the test sees the bitmap size the real
   * rasterizer asks for (the last canvas) and that the file choice is untouched.
   */
  function fakeBrowser(natural: number) {
    const canvases: HTMLCanvasElement[] = [];
    const draws: number[][] = [];
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = create(tag);
      if (tag === 'canvas') {
        const canvas = el as HTMLCanvasElement;
        canvases.push(canvas);
        canvas.getContext = (() => ({
          drawImage: (...args: unknown[]) => draws.push(args.slice(1) as number[]),
          imageSmoothingEnabled: true,
          imageSmoothingQuality: 'low',
        })) as unknown as HTMLCanvasElement['getContext'];
        canvas.toDataURL = () => `data:image/png;base64,${canvas.width}x${canvas.height}`;
      }
      return el;
    });
    // jsdom has no HTMLImageElement.decode at all.
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value: () => Promise.resolve(),
    });
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(natural);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(natural);
    return { canvases, draws };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    delete (HTMLImageElement.prototype as Partial<HTMLImageElement>).decode;
  });

  test('a 1024 px pack PNG: N px at DPR 1, 2N px at DPR 2 (shown at N CSS px)', async () => {
    const png = solidPng(16, [1, 2, 3, 255]);
    for (const [scale, size, px] of [
      [1, 16, 16],
      [1, 32, 32],
      [2, 16, 32],
      [2, 32, 64],
    ] as const) {
      const { canvases } = fakeBrowser(1024);
      const url = await browserRasterize(png, size, 'image/png', scale);
      expect(url).toBe(`data:image/png;base64,${px}x${px}`);
      // Halved step by step down to the last canvas of the target size.
      expect(canvases.at(-1)!.width).toBe(px);
      expect(canvases.slice(0, -1).every((c) => c.width >= 2 * px)).toBe(true);
      vi.restoreAllMocks();
    }
  });

  test('the default scale follows devicePixelRatio', async () => {
    const png = solidPng(16, [1, 2, 3, 255]);
    vi.stubGlobal('devicePixelRatio', 2);
    try {
      fakeBrowser(1024);
      expect(await browserRasterize(png, 32)).toBe('data:image/png;base64,64x64');
      vi.restoreAllMocks();
      vi.stubGlobal('devicePixelRatio', 1);
      fakeBrowser(1024);
      expect(await browserRasterize(png, 32)).toBe('data:image/png;base64,32x32');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('a picture already at the bitmap size is used as is; an SVG is laid out at 2N', async () => {
    const png = solidPng(16, [1, 2, 3, 255]);
    const { canvases } = fakeBrowser(32);
    // 32 px file for a 16 px slot at DPR 2: exactly the bitmap size, no redraw.
    expect(await browserRasterize(png, 16, 'image/png', 2)).toMatch(
      /^data:image\/png;base64,iVBOR/,
    );
    expect(canvases).toHaveLength(0);
    vi.restoreAllMocks();
    const svg = fakeBrowser(0);
    expect(await browserRasterize(solidSvg([18, 52, 86, 255]), 24, 'image/svg+xml', 2)).toBe(
      'data:image/png;base64,48x48',
    );
    expect(svg.draws.at(-1)!.slice(-4)).toEqual([0, 0, 48, 48]);
  });
});

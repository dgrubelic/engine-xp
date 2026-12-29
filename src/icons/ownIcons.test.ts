import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ownFolder as realOwnFolder } from '../hermes/ownFolder';
import {
  DRAWN_ICONS,
  FALLBACK_ICON,
  LINE_ICONS,
  SHELL_ICONS,
  TOOLBAR_ICONS,
  iconUrl,
  setIconOverride,
} from '.';
import { slotsOf } from './collection';
import { OWN_SLOTS, candidates, createOwnIcons, mappedFile, scanFolder } from './ownIcons';
import listing from './fixtures/windows-ui-assets-21970f4.txt?raw';
import { bmpFrame, corruptPng, icoFile, readPng, solidPng, testRasterize } from './testImages';

const FOLDER_ICO = 'Icons/Windows XP/ico/shell32.dll/ICON4_1.ico';
/** The same file as seen from a pick of `Icons/Windows XP`. */
const SHORT_FOLDER_ICO = 'ico/shell32.dll/ICON4_1.ico';
const ours = { folder16: iconUrl('folder', 16), folder32: iconUrl('folder', 32) };

/** A made-up .ico with a 16 and a 32 px frame of one colour. */
function ico(colour: [number, number, number, number]) {
  const frame = (size: number) => ({
    width: size,
    bitCount: 32,
    data: bmpFrame({ size, bpp: 32, pixel: () => colour }),
  });
  return icoFile([frame(16), frame(32)]);
}

/** A fake folder: name -> bytes (or a probe problem). */
function fakeFolder(
  files: Record<string, Uint8Array | 'too_big' | 'outside'>,
  folder: string | null = null,
) {
  const reads: string[] = [];
  const api: typeof realOwnFolder = {
    get: vi.fn(() => Promise.resolve(folder)),
    pick: vi.fn(() => Promise.resolve('/Users/someone/xp-assets')),
    reset: vi.fn(() => Promise.resolve(null)),
    probe: vi.fn((names: string[]) =>
      Promise.resolve(
        names
          .filter((n) => n in files)
          .map((name) => {
            const f = files[name]!;
            return { name, problem: typeof f === 'string' ? f : null };
          }),
      ),
    ),
    read: vi.fn((name: string) => {
      reads.push(name);
      const f = files[name];
      return f && typeof f !== 'string' ? Promise.resolve(f) : Promise.reject(new Error('no'));
    }),
  };
  return { api, reads };
}

const colourOf = (url: string) => {
  const b64 = url.replace(/^data:image\/png;base64,/, '');
  const png = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const img = readPng(png);
  return { width: img.width, rgba: [...img.rgba.subarray(4 * 20, 4 * 20 + 4)] };
};

afterEach(() => setIconOverride(null));

describe('own icon folder', () => {
  test('the mapping covers every icon we draw, with file names only', () => {
    for (const name of [...LINE_ICONS, ...SHELL_ICONS]) expect(OWN_SLOTS).toContain(name);
    expect(mappedFile('folder')).toBe(FOLDER_ICO);
    expect(mappedFile('chats')).toBe('Icons/Windows XP/ico/shell32.dll/ICON282_1.ico');
    expect(mappedFile('nav-back')).toBeNull();
    for (const slot of OWN_SLOTS) {
      const file = mappedFile(slot);
      if (file) expect(file).toMatch(/^Icons\/Windows XP\/ico\/shell32\.dll\/ICON\d+_1\.ico$/);
    }
  });

  test('only slots the app draws today are filled and previewed; the mapping keeps the rest', () => {
    expect([...OWN_SLOTS].sort()).toEqual([...DRAWN_ICONS].sort());
    // #64 draws its toolbar and task pane slots, so they are filled and previewed too.
    for (const slot of ['desktop', 'system-info', 'nav-back', 'views', 'go']) {
      expect(Object.keys(slotsOf('icons'))).toContain(slot);
      expect(OWN_SLOTS).toContain(slot);
    }
  });

  test('nav-refresh (#122): in the lookup and the JSON, no XP file, taken by slot name', () => {
    expect(TOOLBAR_ICONS).toContain('nav-refresh');
    expect(Object.keys(slotsOf('icons'))).toContain('nav-refresh');
    expect(mappedFile('nav-refresh')).toBeNull();
    expect(candidates('nav-refresh', 24, 'root').slice(0, 4)).toEqual([
      'nav-refresh-24.png',
      'nav-refresh-24.ico',
      'nav-refresh.png',
      'nav-refresh.ico',
    ]);
  });

  test('slot files come first, then the XP file as seen from the pick, then other sizes', () => {
    const slotFiles = (slot: string) => ({
      own: [`${slot}-24.png`, `${slot}-24.ico`, `${slot}.png`, `${slot}.ico`],
      others: [`${slot}-32.png`, `${slot}-32.ico`, `${slot}-16.png`, `${slot}-16.ico`],
    });
    const folder = slotFiles('folder');
    expect(candidates('folder', 24, 'root')).toEqual([...folder.own, FOLDER_ICO, ...folder.others]);
    expect(candidates('folder', 24, 'icons')).toEqual([
      ...folder.own,
      SHORT_FOLDER_ICO,
      ...folder.others,
    ]);
    // No collection found: slot files only.
    expect(candidates('folder', 24, null)).toEqual([...folder.own, ...folder.others]);
    // An unmapped slot has slot files only, wherever the pick sits.
    const back = slotFiles('nav-back');
    expect(candidates('nav-back', 24, 'root')).toEqual([...back.own, ...back.others]);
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
    for (const [pick, prefix] of [
      ['root', ''],
      ['icons', 'Icons/Windows XP/'],
    ] as const) {
      const { api, reads } = fakeFolder(tree(prefix));
      const result = await scanFolder(api, testRasterize);
      expect(result.pick).toBe(pick);
      const found = result.slots.filter((s) => s.used[16] && s.used[24] && s.used[32]);
      expect(found.map((s) => s.slot).sort(), pick).toEqual([...mappedSlots].sort());
      for (const s of found) {
        expect(`${prefix}${s.used[32]}`).toBe(mappedFile(s.slot));
        expect(s.problems).toEqual([]);
      }
      // Nothing is read but the mapped files (no wallpaper, no other icon).
      expect(new Set(reads.map((n) => `${prefix}${n}`))).toEqual(
        new Set(mappedSlots.map((s) => mappedFile(s))),
      );

      // One mapped file missing: that slot falls back, every other one is unaffected.
      const gone = fakeFolder(tree(prefix, mappedFile('folder')));
      const partial = await scanFolder(gone.api, testRasterize);
      expect(partial.pick).toBe(pick);
      const folder = partial.slots.find((s) => s.slot === 'folder')!;
      expect(folder.used).toEqual({ 16: null, 24: null, 32: null });
      expect(folder.problems).toEqual([]);
      expect(partial.urls.has('folder-16')).toBe(false);
      expect(
        partial.slots
          .filter((s) => s.used[32])
          .map((s) => s.slot)
          .sort(),
      ).toEqual(mappedSlots.filter((s) => s !== 'folder').sort());
    }
  });

  test('slot files work in an Icons/Windows XP pick too, and win over the XP file', async () => {
    const { api } = fakeFolder({
      [SHORT_FOLDER_ICO]: ico([200, 160, 40, 255]),
      'folder-16.png': solidPng(16, [0, 150, 0, 255]),
    });
    const { pick, slots } = await scanFolder(api, testRasterize);
    expect(pick).toBe('icons');
    expect(slots.find((s) => s.slot === 'folder')!.used).toEqual({
      16: 'folder-16.png',
      24: SHORT_FOLDER_ICO,
      32: SHORT_FOLDER_ICO,
    });
  });

  test('a collection copy fills mapped slots; slot files win; the rest stays ours', async () => {
    const { api, reads } = fakeFolder({
      [FOLDER_ICO]: ico([200, 160, 40, 255]),
      'notepad-16.png': solidPng(16, [0, 150, 0, 255]),
      'my-computer.png': solidPng(32, [0, 0, 200, 255]),
      'Icons/Windows XP/ico/shell32.dll/ICON16_1.ico': ico([9, 9, 9, 255]),
    });
    const { slots, urls } = await scanFolder(api, testRasterize);
    const folder = slots.find((s) => s.slot === 'folder')!;
    expect(folder.used).toEqual({ 16: FOLDER_ICO, 24: FOLDER_ICO, 32: FOLDER_ICO });
    expect(colourOf(urls.get('folder-16')!)).toEqual({ width: 16, rgba: [200, 160, 40, 255] });
    // 24 px takes the 32 px frame, scaled down to exactly 24 px.
    expect(colourOf(urls.get('folder-24')!)).toEqual({ width: 24, rgba: [200, 160, 40, 255] });
    const notepad = slots.find((s) => s.slot === 'notepad')!;
    expect(notepad.used).toEqual({
      16: 'notepad-16.png',
      24: 'notepad-16.png',
      32: 'notepad-16.png',
    });
    const computer = slots.find((s) => s.slot === 'my-computer')!;
    expect(computer.used[32]).toBe('my-computer.png');
    expect(colourOf(urls.get('my-computer-32')!).rgba).toEqual([0, 0, 200, 255]);
    const chats = slots.find((s) => s.slot === 'chats')!;
    expect(chats.used).toEqual({ 16: null, 24: null, 32: null });
    expect(urls.has('chats-32')).toBe(false);
    // Each file is read once, and only files the probe found.
    expect(new Set(reads).size).toBe(reads.length);
    // ICON16 is read once, for system-info (#64), which shares it: My Computer's own slot
    // file already serves every size of my-computer.
    expect(computer.used[16]).toBe('my-computer.png');
    expect(slots.find((s) => s.slot === 'system-info')!.used[16]).toBe(
      'Icons/Windows XP/ico/shell32.dll/ICON16_1.ico',
    );
    expect(reads.sort()).toEqual(
      [
        FOLDER_ICO,
        'notepad-16.png',
        'my-computer.png',
        'Icons/Windows XP/ico/shell32.dll/ICON16_1.ico',
      ].sort(),
    );
  });

  test('broken or refused files fall back per slot and are reported', async () => {
    const { api } = fakeFolder({
      [FOLDER_ICO]: new TextEncoder().encode('not an icon'),
      'folder-16.png': solidPng(16, [1, 2, 3, 255]),
      'chats.png': 'too_big',
      'file.png': 'outside',
    });
    const { slots, urls } = await scanFolder(api, testRasterize);
    const folder = slots.find((s) => s.slot === 'folder')!;
    expect(folder.used).toEqual({ 16: 'folder-16.png', 24: 'folder-16.png', 32: 'folder-16.png' });
    expect(folder.problems).toEqual([{ name: FOLDER_ICO, problem: 'broken' }]);
    expect(slots.find((s) => s.slot === 'chats')!.problems).toEqual([
      { name: 'chats.png', problem: 'too_big' },
    ]);
    expect(slots.find((s) => s.slot === 'file')!.problems).toEqual([
      { name: 'file.png', problem: 'outside' },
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
    const logOff = state.slots.find((s) => s.slot === 'log-off')!;
    expect(logOff.used).toEqual({ 16: null, 24: null, 32: null });
    expect(logOff.problems).toEqual([{ name: 'log-off.png', problem: 'broken' }]);
    expect(iconUrl('log-off')).toBe(ourLogOff);
    // A broken slot file gives way to the next candidate, which is drawn at the slot size.
    const folder = state.slots.find((s) => s.slot === 'folder')!;
    expect(folder.used).toEqual({ 16: 'folder.png', 24: 'folder.png', 32: 'folder.png' });
    expect(folder.problems).toEqual([{ name: 'folder-16.png', problem: 'broken' }]);
    expect(colourOf(iconUrl('folder', 16))).toEqual({ width: 16, rgba: [4, 5, 6, 255] });
  });

  test('a frame or file of another size is stored at exactly the slot size', async () => {
    const frame32 = bmpFrame({ size: 32, bpp: 32, pixel: () => [9, 8, 7, 255] });
    const { api } = fakeFolder({
      [FOLDER_ICO]: icoFile([{ width: 32, bitCount: 32, data: frame32 }]),
      'notepad.png': solidPng(48, [1, 1, 1, 255]),
      'about-16.png': solidPng(16, [2, 2, 2, 255]),
    });
    const sizes: number[] = [];
    const { urls } = await scanFolder(api, (png, size) => {
      sizes.push(size);
      return testRasterize(png, size);
    });
    for (const slot of ['folder', 'notepad', 'about']) {
      for (const size of [16, 24, 32]) {
        expect(colourOf(urls.get(`${slot}-${size}`)!).width, `${slot}-${size}`).toBe(size);
      }
    }
    expect(colourOf(urls.get('folder-16')!).rgba).toEqual([9, 8, 7, 255]);
    expect(colourOf(urls.get('about-32')!).rgba).toEqual([2, 2, 2, 255]);
    // Every chosen image went through the browser step, once per slot and size.
    expect(sizes).toHaveLength(9);
  });

  test('choosing a folder feeds iconUrl; Reset returns to our icons', async () => {
    const { api } = fakeFolder({ [FOLDER_ICO]: ico([200, 160, 40, 255]) });
    const store = createOwnIcons(api, testRasterize);
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getState().status));

    await store.pick();
    expect(store.getState()).toMatchObject({ status: 'ready', folder: '/Users/someone/xp-assets' });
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

  test('start: the saved folder is read; none, or no desktop app, changes nothing', async () => {
    const saved = fakeFolder({ [FOLDER_ICO]: ico([5, 5, 5, 255]) }, '/Users/someone/xp-assets');
    const store = createOwnIcons(saved.api, testRasterize);
    await store.load();
    expect(store.getState().status).toBe('ready');
    expect(iconUrl('folder', 32)).toMatch(/^data:image\/png/);

    setIconOverride(null);
    const none = fakeFolder({});
    const empty = createOwnIcons(none.api, testRasterize);
    await empty.load();
    expect(empty.getState()).toEqual({ status: 'off' });
    expect(none.api.probe).not.toHaveBeenCalled();

    const failing = fakeFolder({});
    failing.api.get = () => Promise.reject(new Error('no desktop'));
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
      folder: '/Users/someone/xp-assets',
      message: 'folder is gone',
    });
    expect(iconUrl('folder', 16)).toBe(ours.folder16);
  });

  test('a cancelled picker keeps the current choice', async () => {
    const { api } = fakeFolder({ [FOLDER_ICO]: ico([5, 5, 5, 255]) }, '/Users/someone/xp-assets');
    const store = createOwnIcons(api, testRasterize);
    await store.load();
    api.pick = () => Promise.resolve(null);
    await store.pick();
    expect(store.getState().status).toBe('ready');
    expect(iconUrl('folder', 16)).toMatch(/^data:image\/png/);
  });

  test('a Reset during a scan wins over the late scan result', async () => {
    const { api } = fakeFolder({ [FOLDER_ICO]: ico([5, 5, 5, 255]) });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const probe = api.probe;
    api.probe = async (names) => {
      await gate;
      return probe(names);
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

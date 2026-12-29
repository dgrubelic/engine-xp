import { describe, expect, it, vi } from 'vitest';
import type { OwnFileFound, OwnSource, ownWallpapers } from '../hermes/ownFolder';
import type { OwnIcons, OwnIconsState } from '../icons/ownIcons';
import { hasFont, shellFont } from './shellFont';
import { bmpHeader, gifHeader, jpegHeader, pngHeader } from './testPictures';
import {
  backgroundOf,
  CACHE_MAX,
  createWallpaper,
  entriesOf,
  listDir,
  MAX_PIXELS,
  parseSaved,
  pictureSize,
  pictureType,
  toPicture,
  withBrowsed,
} from './wallpaper';

const DESKTOP = 'Wallpapers/Windows XP/Desktop';
const BMP = bmpHeader(800, 600);
const JPG = jpegHeader(1024, 768);

/** A fake own-icons store whose state the test sets. */
function fakeIcons(initial: OwnIconsState = { status: 'off' }) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    store: {
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      getState: () => state,
    } as unknown as OwnIcons,
    set(next: OwnIconsState) {
      state = next;
      for (const l of listeners) l();
    },
  };
}

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
}

/**
 * Rust's side of the Browse... picture (`OwnFolder`): `saved` survives a restart, `pending`
 * (Browse... before OK) lives in memory only. `next` = what the file picker returns.
 */
function fakeRust(saved: string | null = null) {
  const rust = {
    saved,
    pending: null as string | null,
    next: 'Holiday.png' as string | null,
    /** Bytes per picture file name (each a distinct size, so tests can tell them apart). */
    bytes: new Map<string, Uint8Array>([
      ['Holiday.png', pngHeader(640, 480)],
      ['Beach.jpg', jpegHeader(320, 200)],
    ]),
    restart() {
      rust.pending = null;
    },
  };
  const read = (name: string | null) => {
    const b = name ? rust.bytes.get(name) : undefined;
    return b ? Promise.resolve(b) : Promise.reject(new Error('not found'));
  };
  /** `listed` = the collection's wallpapers folder; `sub` = each folder's `wallpapers/`. */
  const wallpapers = (
    listed: OwnFileFound[],
    sub: Partial<Record<OwnSource, OwnFileFound[]>> = {},
  ): typeof ownWallpapers => ({
    list: vi.fn((source: OwnSource, dir: string) =>
      Promise.resolve(dir === 'wallpapers' ? (sub[source] ?? []) : listed),
    ),
    picture: vi.fn(() => Promise.resolve(rust.saved)),
    browse: vi.fn(() => {
      if (rust.next) rust.pending = rust.next;
      return Promise.resolve(rust.next);
    }),
    commitPicture: vi.fn(() => {
      if (!rust.pending) return Promise.reject(new Error('no picture was chosen'));
      rust.saved = rust.pending;
      rust.pending = null;
      return Promise.resolve(rust.saved);
    }),
    readPicture: vi.fn((pending = false) => read(pending ? rust.pending : rust.saved)),
  });
  return { rust, wallpapers };
}

/** A decode that reports the size from the header (the real one decodes the data URL). */
const headerDecode = (url: string) => {
  const bytes = Uint8Array.from(atob(url.replace(/^.*?,/, '')), (c) => c.charCodeAt(0));
  return Promise.resolve(pictureSize(bytes));
};

function setup(
  listed: OwnFileFound[],
  picture: string | null = null,
  shared?: { storage: ReturnType<typeof memoryStorage>; fake: ReturnType<typeof fakeRust> },
  sub: Partial<Record<OwnSource, OwnFileFound[]>> = {},
) {
  const icons = fakeIcons();
  const storage = shared?.storage ?? memoryStorage();
  const fake = shared?.fake ?? fakeRust(picture);
  const read = vi.fn((_source: OwnSource, name: string) =>
    name.endsWith('.bmp') ? Promise.resolve(BMP) : Promise.resolve(JPG),
  );
  const wallpapers = fake.wallpapers(listed, sub);
  const paper = createWallpaper({
    icons: icons.store,
    files: { read },
    wallpapers,
    decode: headerDecode,
    storage,
  });
  return { icons, storage, read, wallpapers, paper, fake };
}

/** The width of the picture the desktop shows (each test picture has its own size). */
const shownWidth = (paper: ReturnType<typeof createWallpaper>) => {
  const shown = paper.getState().shown;
  return shown.kind === 'picture' ? shown.picture.width : shown.kind;
};

/** A ready store with the collection picked at `pick` (null = an own set instead). */
const folderReady = (pick: 'root' | 'wallpapers' | 'icons' | null): OwnIconsState => ({
  status: 'ready',
  folders: [
    pick === null
      ? { source: 'own', path: '/Users/someone/My set', at: null }
      : { source: 'windows-ui-assets', path: '/Users/someone/assets', at: pick },
  ],
  slots: [],
});

describe('wallpaper list and choice (#69)', () => {
  it('lists (None) first, then ours, the folder files and the picture by name', () => {
    expect(
      entriesOf(['Tulips.jpg', 'Bliss.bmp', 'Moon flower.jpg'], 'azure.png').map((e) => e.label),
    ).toEqual(['(None)', 'azure', 'Bliss', 'Engine XP', 'Moon flower', 'Tulips']);
  });

  it('finds the wallpapers folder from the pick only (no other folder)', () => {
    expect(listDir('root')).toBe(DESKTOP);
    expect(listDir('wallpapers')).toBe('');
    expect(listDir('icons')).toBeNull();
    expect(listDir(null)).toBeNull();
  });

  it('reads a saved choice strictly', () => {
    expect(parseSaved(null)).toEqual({ source: null, position: 'stretch' });
    expect(parseSaved('{bad')).toEqual({ source: null, position: 'stretch' });
    expect(
      parseSaved(
        JSON.stringify({ v: 1, source: { kind: 'folder', file: 'Azul.jpg' }, position: 'tile' }),
      ),
    ).toEqual({ source: { kind: 'folder', file: 'Azul.jpg' }, position: 'tile' });
    // A path is never a file name.
    expect(
      parseSaved(
        JSON.stringify({ v: 1, source: { kind: 'folder', file: '../x.jpg' }, position: 'x' }),
      ),
    ).toEqual({ source: null, position: 'stretch' });
  });

  it('knows BMP, JPEG, PNG and GIF by their first bytes', () => {
    expect(pictureType(BMP)).toBe('image/bmp');
    expect(pictureType(JPG)).toBe('image/jpeg');
    expect(pictureType(new Uint8Array([0x47, 0x49, 0x46]))).toBe('image/gif');
    expect(pictureType(new Uint8Array([1, 2]))).toBeNull();
  });

  it('reads the size from the header of BMP, JPEG, PNG and GIF', () => {
    expect(pictureSize(bmpHeader(800, 600))).toEqual({ width: 800, height: 600 });
    expect(pictureSize(bmpHeader(800, -600))).toEqual({ width: 800, height: 600 }); // top-down
    expect(pictureSize(jpegHeader(1024, 768))).toEqual({ width: 1024, height: 768 });
    expect(pictureSize(jpegHeader(1024, 768, 0xc2))).toEqual({ width: 1024, height: 768 });
    expect(pictureSize(pngHeader(640, 480))).toEqual({ width: 640, height: 480 });
    expect(pictureSize(gifHeader(320, 200))).toEqual({ width: 320, height: 200 });
    // Cut short, zero, or a JPEG with no frame before its data: no size.
    expect(pictureSize(bmpHeader(800, 600).subarray(0, 20))).toBeNull();
    expect(pictureSize(pngHeader(0, 480))).toBeNull();
    expect(pictureSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeNull();
    expect(pictureSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('refuses a picture claiming over 50 megapixels before decoding it (hamon-cto)', async () => {
    const decode = vi.fn(() => Promise.resolve({ width: 1, height: 1 }));
    for (const bomb of [
      jpegHeader(65535, 65535),
      bmpHeader(10000, -10000),
      pngHeader(8000, 7000),
      gifHeader(65535, 65535),
    ]) {
      expect(await toPicture(bomb, decode)).toBeNull();
    }
    expect(decode).not.toHaveBeenCalled();
    // An 8K screen (33 MP) is fine; so is exactly the limit.
    expect(await toPicture(jpegHeader(7680, 4320), decode)).not.toBeNull();
    expect(await toPicture(pngHeader(MAX_PIXELS / 5000, 5000), decode)).not.toBeNull();
    expect(decode).toHaveBeenCalledTimes(2);
  });

  it('a saved bomb shows ours and "could not be read" at start, never decoding it', async () => {
    const decode = vi.fn(() => Promise.resolve({ width: 1, height: 1 }));
    const icons = fakeIcons();
    const storage = memoryStorage();
    storage.setItem(
      'engine-xp.wallpaper',
      JSON.stringify({ v: 1, source: { kind: 'folder', file: 'Huge.jpg' }, position: 'center' }),
    );
    const { wallpapers } = fakeRust();
    const paper = createWallpaper({
      icons: icons.store,
      files: { read: () => Promise.resolve(jpegHeader(65535, 65535)) },
      wallpapers: wallpapers([{ name: `${DESKTOP}/Huge.jpg`, problem: null }]),
      decode,
      storage,
    });
    paper.start();
    icons.set(folderReady('root'));
    await vi.waitFor(() => expect(paper.getState().broken).toBe('folder:Huge.jpg'));
    expect(paper.getState().shown).toEqual({ kind: 'ours' });
    expect(decode).not.toHaveBeenCalled();
  });

  it('keeps at most a few read pictures as data URLs (hamon-cto nit)', async () => {
    const names = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => `${DESKTOP}/${n}.jpg`);
    const { icons, paper, read } = setup(names.map((name) => ({ name, problem: null })));
    paper.start();
    icons.set(folderReady('root'));
    await vi.waitFor(() => expect(paper.getState().folder.status).toBe('ready'));
    const preview = (f: string) => paper.preview({ kind: 'folder', file: `${f}.jpg` });
    for (const f of ['A', 'B', 'C', 'D', 'E', 'F']) await preview(f);
    expect(read).toHaveBeenCalledTimes(6);
    // The newest CACHE_MAX are kept ...
    await preview('F');
    expect(read).toHaveBeenCalledTimes(6);
    // ... the oldest were dropped and are read again.
    await preview('A');
    expect(read).toHaveBeenCalledTimes(7);
    expect(CACHE_MAX).toBeLessThan(6);
  });

  it('draws Stretch, Center and Tile like XP; ours stays the CSS class', () => {
    const picture = { url: 'data:image/bmp;base64,AA', width: 800, height: 600 };
    const shown = { kind: 'picture' as const, picture };
    expect(backgroundOf(shown, 'stretch').style?.background).toContain('0 0 / 100% 100% no-repeat');
    expect(backgroundOf(shown, 'center').style?.background).toContain(
      'center / 800px 600px no-repeat',
    );
    expect(backgroundOf(shown, 'tile', 0.5).style?.background).toContain(
      '0 0 / 400px 300px repeat',
    );
    expect(backgroundOf({ kind: 'ours' }, 'center')).toEqual({ ours: true, style: undefined });
    expect(backgroundOf({ kind: 'none' }, 'center').style).toEqual({ background: '#004e98' });
  });

  it('with no folder: ours, the default', () => {
    const { paper } = setup([]);
    paper.start();
    expect(paper.getState().current).toEqual({ kind: 'ours' });
    expect(paper.getState().shown).toEqual({ kind: 'ours' });
  });

  it('a folder with Bliss shows Bliss; a choice is remembered; Reset returns to ours', async () => {
    const listed = [
      { name: `${DESKTOP}/Azul.jpg`, problem: null },
      { name: `${DESKTOP}/Bliss.bmp`, problem: null },
      { name: `${DESKTOP}/Big.bmp`, problem: 'too_big' as const },
    ];
    const { icons, paper, read, wallpapers, storage } = setup(listed);
    paper.start();
    icons.set(folderReady('root'));
    await vi.waitFor(() => expect(paper.getState().shown.kind).toBe('picture'));
    expect(wallpapers.list).toHaveBeenCalledWith('windows-ui-assets', DESKTOP);
    expect(paper.getState().current).toEqual({ kind: 'folder', file: 'Bliss.bmp' });
    expect(read).toHaveBeenCalledWith('windows-ui-assets', `${DESKTOP}/Bliss.bmp`);
    // The file with a problem is not offered.
    expect(paper.getState().entries.map((e) => e.label)).toEqual([
      '(None)',
      'Azul',
      'Bliss',
      'Engine XP',
    ]);

    await paper.choose({ kind: 'folder', file: 'Azul.jpg' }, 'center');
    expect(paper.getState().current).toEqual({ kind: 'folder', file: 'Azul.jpg' });
    expect(paper.getState().position).toBe('center');
    expect(JSON.parse(storage.m.get('engine-xp.wallpaper')!)).toEqual({
      v: 1,
      source: { kind: 'folder', file: 'Azul.jpg' },
      position: 'center',
    });

    // Reset: the folder is gone and the choice forgotten: ours.
    icons.set({ status: 'off' });
    await paper.forget({ reset: true });
    await vi.waitFor(() => expect(paper.getState().shown).toEqual({ kind: 'ours' }));
    expect(storage.m.has('engine-xp.wallpaper')).toBe(false);
  });

  it('a pick of the Desktop folder itself reads bare names; an icons-only pick has none', async () => {
    const { icons, paper, read, wallpapers } = setup([{ name: 'Bliss.bmp', problem: null }]);
    paper.start();
    icons.set(folderReady('wallpapers'));
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith('windows-ui-assets', 'Bliss.bmp'));
    expect(wallpapers.list).toHaveBeenCalledWith('windows-ui-assets', '');
    icons.set(folderReady('icons'));
    await vi.waitFor(() => expect(paper.getState().folder).toEqual({ status: 'out_of_reach' }));
    expect(paper.getState().current).toEqual({ kind: 'ours' });
  });

  it('a picked folder s wallpapers subfolder adds its pictures by name and applies them (#106)', async () => {
    const { icons, paper, read, wallpapers, storage } = setup([], null, undefined, {
      own: [
        { name: 'wallpapers/Green hill.jpg', problem: null },
        { name: 'wallpapers/Old.bmp', problem: null },
        { name: 'wallpapers/Huge.png', problem: 'too_big' },
      ],
    });
    paper.start();
    icons.set(folderReady(null));
    await vi.waitFor(() => expect(paper.getState().folder.status).toBe('ready'));
    // Only the subfolder is listed (no collection here), never the folder itself.
    expect(wallpapers.list).toHaveBeenCalledTimes(1);
    expect(wallpapers.list).toHaveBeenCalledWith('own', 'wallpapers');
    expect(paper.getState().entries.map((e) => e.label)).toEqual([
      '(None)',
      'Engine XP',
      'Green hill',
      'Old',
    ]);
    // No Bliss: ours stays the default until the user chooses.
    expect(paper.getState().current).toEqual({ kind: 'ours' });
    const hill = { kind: 'folder' as const, file: 'Green hill.jpg', place: 'own' as const };
    await paper.choose(hill, 'stretch');
    expect(read).toHaveBeenCalledWith('own', 'wallpapers/Green hill.jpg');
    expect(paper.getState().shown.kind).toBe('picture');
    const saved = storage.m.get('engine-xp.wallpaper')!;
    expect((JSON.parse(saved) as { source: unknown }).source).toEqual(hill);
    expect(parseSaved(saved).source).toEqual(hill);
  });

  it('collection and own set together: both lists; the same name stays two entries', async () => {
    const { icons, paper } = setup(
      [{ name: `${DESKTOP}/Bliss.bmp`, problem: null }],
      null,
      undefined,
      {
        own: [{ name: 'wallpapers/Bliss.bmp', problem: null }],
      },
    );
    paper.start();
    icons.set({
      status: 'ready',
      folders: [
        { source: 'own', path: '/Users/someone/My set', at: null },
        { source: 'windows-ui-assets', path: '/Users/someone/assets', at: 'root' },
      ],
      slots: [],
    });
    await vi.waitFor(() => expect(paper.getState().entries).toHaveLength(4));
    expect(
      paper
        .getState()
        .entries.map((e) => e.key)
        .sort(),
    ).toEqual(['none', 'ours', 'folder:Bliss.bmp', 'folder:own:Bliss.bmp'].sort());
    // Bliss preselected is the collection's.
    expect(paper.getState().current).toEqual({ kind: 'folder', file: 'Bliss.bmp' });
  });

  it('a saved place must be a known source', () => {
    const text = (place: string) =>
      JSON.stringify({ v: 1, source: { kind: 'folder', file: 'A.jpg', place }, position: 'tile' });
    expect(parseSaved(text('own')).source).toEqual({ kind: 'folder', file: 'A.jpg', place: 'own' });
    expect(parseSaved(text('../etc')).source).toBeNull();
    expect(
      parseSaved(JSON.stringify({ v: 1, source: { kind: 'picture', file: 'A.jpg', place: 'own' } }))
        .source,
    ).toBeNull();
  });

  describe('Browse... changes nothing until OK/Apply (QA B6/B7)', () => {
    const listed = [{ name: `${DESKTOP}/Bliss.bmp`, problem: null }];

    /** Holiday chosen earlier with Browse... + OK: saved in Rust and in storage. */
    function withHoliday() {
      const shared = { storage: memoryStorage(), fake: fakeRust('Holiday.png') };
      shared.storage.setItem(
        'engine-xp.wallpaper',
        JSON.stringify({
          v: 1,
          source: { kind: 'picture', file: 'Holiday.png' },
          position: 'center',
        }),
      );
      return { ...setup(listed, null, shared), shared };
    }

    /** A fresh app start on the same storage and Rust state. */
    async function restart(shared: Parameters<typeof setup>[2]) {
      shared!.fake.rust.restart();
      const again = setup(listed, null, shared);
      again.paper.start();
      again.icons.set(folderReady('root'));
      await vi.waitFor(() => expect(again.paper.getState().folder.status).toBe('ready'));
      await vi.waitFor(() =>
        expect(again.paper.getState().entries.some((e) => e.source.kind === 'picture')).toBe(
          shared!.fake.rust.saved !== null,
        ),
      );
      await vi.waitFor(() => expect(again.paper.getState().shown.kind).not.toBe('ours'));
      return again;
    }

    async function started(s: ReturnType<typeof withHoliday>) {
      s.paper.start();
      s.icons.set(folderReady('root'));
      await vi.waitFor(() => expect(shownWidth(s.paper)).toBe(640));
      return s;
    }

    it('Cancel in the file picker changes nothing at all', async () => {
      const s = await started(withHoliday());
      const before = s.paper.getState();
      const saved = s.storage.m.get('engine-xp.wallpaper');
      s.fake.rust.next = null;
      expect(await s.paper.browse()).toBeNull();
      expect(s.paper.getState()).toBe(before);
      expect(s.storage.m.get('engine-xp.wallpaper')).toBe(saved);
      expect(s.fake.rust.saved).toBe('Holiday.png');
      const again = await restart(s.shared);
      expect(again.paper.getState().current).toEqual({ kind: 'picture', file: 'Holiday.png' });
      expect(shownWidth(again.paper)).toBe(640);
    });

    it('Browse... then Cancel: desktop, list and saved choice stay, also after a restart', async () => {
      const s = await started(withHoliday());
      const before = s.paper.getState();
      const saved = s.storage.m.get('engine-xp.wallpaper');
      s.fake.rust.next = 'Beach.jpg';
      const browsed = await s.paper.browse();
      expect(browsed).toEqual({ kind: 'browsed', file: 'Beach.jpg' });
      // The dialog previews it (pending read) ...
      expect((await s.paper.preview(browsed!))?.width).toBe(320);
      expect(s.wallpapers.readPicture).toHaveBeenLastCalledWith(true);
      // ... and lists it in its own list only.
      expect(withBrowsed(s.paper.getState().entries, 'Beach.jpg').map((e) => e.label)).toEqual([
        '(None)',
        'Beach',
        'Bliss',
        'Engine XP',
        'Holiday',
      ]);
      // Nothing else moved: same state object (desktop + list), same storage, same Rust save.
      expect(s.paper.getState()).toBe(before);
      expect(shownWidth(s.paper)).toBe(640);
      expect(s.storage.m.get('engine-xp.wallpaper')).toBe(saved);
      expect(s.fake.rust.saved).toBe('Holiday.png');
      expect(s.wallpapers.commitPicture).not.toHaveBeenCalled();
      // Display Properties Cancel = the dialog just closes. After a restart: still Holiday.
      const again = await restart(s.shared);
      expect(again.paper.getState().current).toEqual({ kind: 'picture', file: 'Holiday.png' });
      expect(again.paper.getState().entries.map((e) => e.label)).toContain('Holiday');
      expect(again.paper.getState().entries.map((e) => e.label)).not.toContain('Beach');
      expect(shownWidth(again.paper)).toBe(640);
    });

    it('Browse... then OK: Rust saves it, the desktop shows it, also after a restart', async () => {
      const s = await started(withHoliday());
      s.fake.rust.next = 'Beach.jpg';
      const browsed = await s.paper.browse();
      const chosen = await s.paper.choose(browsed!, 'stretch');
      expect(chosen).toEqual({ kind: 'picture', file: 'Beach.jpg' });
      expect(s.wallpapers.commitPicture).toHaveBeenCalledOnce();
      expect(s.fake.rust.saved).toBe('Beach.jpg');
      expect(s.paper.getState().current).toEqual(chosen);
      expect(shownWidth(s.paper)).toBe(320);
      // One Browse... picture: Beach replaced Holiday.
      expect(s.paper.getState().entries.map((e) => e.label)).toEqual([
        '(None)',
        'Beach',
        'Bliss',
        'Engine XP',
      ]);
      const again = await restart(s.shared);
      expect(again.paper.getState().current).toEqual({ kind: 'picture', file: 'Beach.jpg' });
      expect(shownWidth(again.paper)).toBe(320);
    });

    it('a second pick with the same name is read afresh, not from the old one', async () => {
      const s = await started(withHoliday());
      s.fake.rust.next = 'Holiday.png';
      s.fake.rust.bytes.set('Holiday.png', pngHeader(200, 100));
      const browsed = await s.paper.browse();
      expect((await s.paper.preview(browsed!))?.width).toBe(200);
      // The saved Holiday (cached under its own key) is still what the desktop shows.
      expect(shownWidth(s.paper)).toBe(640);
    });
  });

  it('a picture that does not decode shows ours and says which', async () => {
    const icons = fakeIcons();
    const paper = createWallpaper({
      icons: icons.store,
      files: { read: () => Promise.resolve(BMP) },
      wallpapers: {
        list: () => Promise.resolve([{ name: `${DESKTOP}/Bliss.bmp`, problem: null }]),
        picture: () => Promise.resolve(null),
        browse: () => Promise.resolve(null),
        commitPicture: () => Promise.reject(new Error('x')),
        readPicture: () => Promise.reject(new Error('x')),
      },
      decode: () => Promise.resolve(null),
      storage: memoryStorage(),
    });
    paper.start();
    icons.set(folderReady('root'));
    await vi.waitFor(() => expect(paper.getState().broken).toBe('folder:Bliss.bmp'));
    expect(paper.getState().shown).toEqual({ kind: 'ours' });
  });
});

describe('shell font (#69)', () => {
  it('Tahoma when the Mac has it, else the next of the stack', () => {
    const widths = (installed: string[]) => (font: string) => {
      const family = /'([^']+)'/.exec(font)?.[1];
      return family && installed.includes(family) ? 100 : font.includes('serif') ? 90 : 80;
    };
    expect(shellFont(widths(['Tahoma', 'Verdana']))).toBe('Tahoma');
    expect(shellFont(widths(['Verdana']))).toBe('Verdana');
    expect(shellFont(widths([]))).toBe('sans-serif');
    expect(hasFont('Tahoma', () => null)).toBeNull();
    expect(shellFont(() => null)).toBeNull();
  });
});

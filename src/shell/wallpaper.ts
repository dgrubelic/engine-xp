/**
 * The desktop background (#69): XP's Display Properties > Desktop choice.
 *
 * The list holds (None), our own photo (#97, `wallpaper.jpg` in shell.css), every wallpaper
 * lying directly in the own folder's wallpapers folder (`Wallpapers/Windows XP/Desktop` of the
 * windows-ui-assets collection, listed by Rust; whatever .bmp/.jpg files are there), and the
 * picture chosen with Browse... (path kept in Rust). The choice and the Position are remembered
 * in localStorage (file NAMES only, never the image). With no saved choice (or a saved file that
 * is gone), Bliss is shown when the folder has it, else ours.
 *
 * XP's rule: nothing changes until OK or Apply. A Browse... picture is only `browsed` (pending
 * in Rust, in the dialog's own list) until OK/Apply on it (`choose`), which makes Rust save it
 * as THE `picture`; Cancel just forgets it.
 *
 * Pictures are read through Rust only (`ownFolder.read` for listed names, `readPicture` for
 * the Browse... one), turned into `data:` URLs (the CSP has no `blob:`), checked by a real
 * decode, and never stored anywhere.
 */
import type { CSSProperties } from 'react';
import { ownFolder, ownWallpapers, type OwnFileFound } from '../hermes/ownFolder';
import { kindFolder, mappedPath, type PickPoint } from '../icons/collection';
import { ownIcons as appOwnIcons, type OwnIcons, type OwnIconsState } from '../icons/ownIcons';

export type Position = 'center' | 'tile' | 'stretch';

/** XP's Position list, in XP's order. */
export const POSITIONS: readonly { value: Position; label: string }[] = [
  { value: 'center', label: 'Center' },
  { value: 'tile', label: 'Tile' },
  { value: 'stretch', label: 'Stretch' },
];

export type Source =
  | { kind: 'none' }
  | { kind: 'ours' }
  /** A wallpaper in the own folder, by its file name (`Bliss.bmp`). */
  | { kind: 'folder'; file: string }
  /** The saved Browse... picture, by its file name. */
  | { kind: 'picture'; file: string }
  /** A Browse... picture still waiting for OK/Apply (dialog only, never saved as a choice). */
  | { kind: 'browsed'; file: string };

export interface Entry {
  key: string;
  label: string;
  source: Source;
}

/** A decoded picture: its data URL and size in pixels. */
export interface Picture {
  url: string;
  width: number;
  height: number;
}

export interface WallpaperState {
  /** The Background list, in XP's order ((None) first, then by name). */
  entries: Entry[];
  /** The chosen background (saved, or Bliss/ours when nothing usable is saved). */
  current: Source;
  position: Position;
  /** What the desktop draws: ours (CSS), none (plain colour) or a read picture. */
  shown: { kind: 'ours' } | { kind: 'none' } | { kind: 'picture'; picture: Picture };
  /** The own folder's wallpapers, for Control Panel's preview. */
  folder:
    | { status: 'off' }
    | { status: 'loading' }
    /** The pick is the icons folder: the wallpapers folder is out of reach. */
    | { status: 'out_of_reach' }
    | { status: 'ready'; files: OwnFileFound[]; bliss: string | null };
  /** A picture that could not be read or decoded (its entry key), shown as ours instead. */
  broken: string | null;
}

export const OURS_LABEL = 'Engine XP';
const STORAGE_KEY = 'engine-xp.wallpaper';
/** Most read pictures kept as data URLs (the shown one, the previewed ones around it). */
export const CACHE_MAX = 4;
const NONE: Source = { kind: 'none' };
const OURS: Source = { kind: 'ours' };

export function sourceKey(source: Source): string {
  return source.kind === 'none' || source.kind === 'ours'
    ? source.kind
    : `${source.kind}:${source.file}`;
}

const byLabel = (a: Entry, b: Entry) =>
  a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true });

/** Last part of a name (`Wallpapers/Windows XP/Desktop/Bliss.bmp` -> `Bliss.bmp`). */
export const fileOf = (name: string) => name.replace(/^.*\//, '');
/** XP lists wallpapers by name without the type (`Moon flower`). */
export const labelOf = (file: string) => file.replace(/\.[^.]+$/, '') || file;

/** The list: (None) first, then ours, the folder's usable files and the picture, by name. */
export function entriesOf(files: readonly string[], picture: string | null): Entry[] {
  const named: Entry[] = [
    { key: 'ours', label: OURS_LABEL, source: OURS },
    ...files.map((file) => {
      const source: Source = { kind: 'folder', file };
      return { key: sourceKey(source), label: labelOf(file), source };
    }),
    ...(picture
      ? [
          (() => {
            const source: Source = { kind: 'picture', file: picture };
            return { key: sourceKey(source), label: labelOf(picture), source };
          })(),
        ]
      : []),
  ].sort(byLabel);
  return [{ key: 'none', label: '(None)', source: NONE }, ...named];
}

/** The dialog's list: the store's list plus a pending Browse... picture, by name. */
export function withBrowsed(entries: readonly Entry[], browsed: string | null): Entry[] {
  if (!browsed) return [...entries];
  const source: Source = { kind: 'browsed', file: browsed };
  const [none, ...named] = entries;
  const added = [...named, { key: sourceKey(source), label: labelOf(browsed), source }].sort(
    byLabel,
  );
  return none ? [none, ...added] : added;
}

interface Saved {
  source: Source | null;
  position: Position;
}

function isSource(v: unknown): v is Source {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  if (o.kind === 'none' || o.kind === 'ours') return true;
  return (
    (o.kind === 'folder' || o.kind === 'picture') &&
    typeof o.file === 'string' &&
    o.file.length > 0 &&
    !o.file.includes('/')
  );
}

/** The saved choice; anything unexpected = nothing saved. */
export function parseSaved(text: string | null): Saved {
  const empty: Saved = { source: null, position: 'stretch' };
  if (!text) return empty;
  try {
    const v = JSON.parse(text) as Record<string, unknown>;
    if (v.v !== 1) return empty;
    const position = POSITIONS.some((p) => p.value === v.position)
      ? (v.position as Position)
      : 'stretch';
    return { source: isSource(v.source) ? v.source : null, position };
  } catch {
    return empty;
  }
}

/** The picture type from its first bytes (BMP, JPEG, PNG, GIF), or null. */
export function pictureType(bytes: Uint8Array): string | null {
  const b = (i: number) => bytes[i] ?? -1;
  if (b(0) === 0x42 && b(1) === 0x4d) return 'image/bmp';
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg';
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return 'image/png';
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return 'image/gif';
  return null;
}

export function dataUrl(type: string, bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${type};base64,${btoa(text)}`;
}

/** The browser's real decode of a picture URL: its size, or null when it does not decode. */
export type Decode = (url: string) => Promise<{ width: number; height: number } | null>;

/** `Image.decode()` (rejects broken data in WebKit, unlike `createImageBitmap`, #68 fix 1). */
export async function browserDecode(
  url: string,
): Promise<{ width: number; height: number } | null> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img.naturalWidth > 0 && img.naturalHeight > 0
      ? { width: img.naturalWidth, height: img.naturalHeight }
      : null;
  } catch {
    return null;
  }
}

/**
 * Most pixels a picture may claim before it is decoded (hamon-cto: a small crafted JPEG or RLE
 * BMP can claim 65535 x 65535, many GB once decoded, and the saved choice would crash the web
 * view at every start). 50 MP holds an 8K screen (33 MP) with room.
 */
export const MAX_PIXELS = 50_000_000;

/**
 * Width and height from the picture's header (BMP, JPEG, PNG, GIF), read before any decode;
 * null when the header is missing, cut short or says 0.
 */
export function pictureSize(bytes: Uint8Array): { width: number; height: number } | null {
  const n = bytes.length;
  const u8 = (i: number) => (i < n ? bytes[i]! : -1);
  const le16 = (i: number) => (i + 1 < n ? u8(i) | (u8(i + 1) << 8) : -1);
  const be16 = (i: number) => (i + 1 < n ? (u8(i) << 8) | u8(i + 1) : -1);
  const le32 = (i: number) => (i + 3 < n ? (le16(i) | (le16(i + 2) << 16)) >> 0 : null);
  const be32 = (i: number) => (i + 3 < n ? be16(i) * 0x10000 + be16(i + 2) : null);
  const sized = (width: number | null, height: number | null) =>
    width !== null && height !== null && width > 0 && height > 0 ? { width, height } : null;
  switch (pictureType(bytes)) {
    case 'image/bmp': {
      // BITMAPCOREHEADER (12 bytes) has 16-bit sizes; every later header 32-bit, height may be
      // negative (top-down).
      if (le32(14) === 12) return sized(le16(18), le16(20));
      const h = le32(22);
      return sized(le32(18), h === null ? null : Math.abs(h));
    }
    case 'image/png':
      // Signature (8), IHDR length + type (8), then width and height.
      return sized(be32(16), be32(20));
    case 'image/gif':
      return sized(le16(6), le16(8));
    case 'image/jpeg': {
      // Walk the markers to the first SOFn (C0-CF but not C4 DHT, C8 JPG, CC DAC).
      let i = 2;
      while (i + 3 < n) {
        if (u8(i) !== 0xff) return null;
        const m = u8(i + 1);
        if (m === 0xff) {
          i += 1; // fill byte
          continue;
        }
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
          i += 2; // no length
          continue;
        }
        if (m === 0xd9 || m === 0xda) return null; // end / scan data before any frame
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          return sized(be16(i + 7), be16(i + 5));
        }
        const len = be16(i + 2);
        if (len < 2) return null;
        i += 2 + len;
      }
      return null;
    }
    default:
      return null;
  }
}

/** Bytes -> a decoded Picture, or null (unknown type, broken data, or too many pixels). */
export async function toPicture(bytes: Uint8Array, decode: Decode): Promise<Picture | null> {
  const type = pictureType(bytes);
  if (!type) return null;
  const claimed = pictureSize(bytes);
  if (!claimed || claimed.width * claimed.height > MAX_PIXELS) return null;
  const url = dataUrl(type, bytes);
  const size = await decode(url);
  return size ? { url, ...size } : null;
}

/** The wallpapers folder as seen from the pick ('' = the pick is that folder), or null. */
export function listDir(pick: PickPoint | null): string | null {
  if (pick === 'root') return kindFolder('wallpapers');
  if (pick === 'wallpapers') return '';
  return null;
}

/** The name Rust reads for a listed file, given the pick. */
function nameAt(file: string, pick: PickPoint | null): string | null {
  const dir = listDir(pick);
  if (dir === null) return null;
  return dir ? `${dir}/${file}` : file;
}

/** Bliss's file name from the mapping (`Bliss.bmp`). */
export const BLISS_FILE = fileOf(mappedPath('wallpapers', 'bliss') ?? 'Bliss.bmp');

/** XP's desktop colour, behind every background (and alone for (None)). */
export const DESKTOP_COLOUR = '#004e98';

/**
 * How a background is drawn: `ours` = the `wallpaper-ours` CSS class (with `data-position`),
 * else an inline style. `scale` shrinks Center/Tile pictures for a preview of the screen.
 */
export function backgroundOf(
  shown: WallpaperState['shown'],
  position: Position,
  scale = 1,
): { ours: boolean; style: CSSProperties | undefined } {
  if (shown.kind === 'ours') {
    return {
      ours: true,
      style: scale === 1 ? undefined : ({ '--wallpaper-scale': scale } as CSSProperties),
    };
  }
  if (shown.kind === 'none') return { ours: false, style: { background: DESKTOP_COLOUR } };
  const { url, width, height } = shown.picture;
  const size = `${Math.max(1, width * scale)}px ${Math.max(1, height * scale)}px`;
  const image = `url("${url}")`;
  const layout =
    position === 'stretch'
      ? '0 0 / 100% 100% no-repeat'
      : position === 'center'
        ? `center / ${size} no-repeat`
        : `0 0 / ${size} repeat`;
  return { ours: false, style: { background: `${DESKTOP_COLOUR} ${image} ${layout}` } };
}

type Listener = () => void;

interface Deps {
  icons?: OwnIcons;
  files?: Pick<typeof ownFolder, 'read'>;
  wallpapers?: typeof ownWallpapers;
  decode?: Decode;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export function createWallpaper({
  icons = appOwnIcons,
  files = ownFolder,
  wallpapers = ownWallpapers,
  decode = browserDecode,
  storage = window.localStorage,
}: Deps = {}) {
  const readSaved = () => {
    try {
      return parseSaved(storage.getItem(STORAGE_KEY));
    } catch {
      return parseSaved(null);
    }
  };
  let saved = readSaved();
  let pick: PickPoint | null = null;
  let folderFiles: string[] = [];
  let picture: string | null = null;
  let state: WallpaperState = {
    entries: entriesOf([], null),
    current: OURS,
    position: saved.position,
    shown: { kind: 'ours' },
    folder: { status: 'off' },
    broken: null,
  };
  const listeners = new Set<Listener>();
  /**
   * Read pictures by source key, newest last. Bounded: only keys still in the list (or the
   * pending Browse... one) are kept, and at most CACHE_MAX of them (the shown one always).
   */
  const cache = new Map<string, Promise<Picture | null>>();
  let browsedKey: string | null = null;
  let shownRun = 0;
  let listRun = 0;
  let seenFolder: string | null | undefined;

  function set(next: Partial<WallpaperState>) {
    state = { ...state, ...next };
    for (const l of listeners) l();
  }

  function bliss(): string | null {
    return folderFiles.find((f) => f === BLISS_FILE) ?? null;
  }

  function resolve(entries: Entry[]): Source {
    const keys = new Set(entries.map((e) => e.key));
    if (saved.source && keys.has(sourceKey(saved.source))) return saved.source;
    const b = bliss();
    return b ? { kind: 'folder', file: b } : OURS;
  }

  /** Drops cached pictures no longer in the list, then the oldest beyond CACHE_MAX. */
  function trimCache() {
    const keep = new Set(state.entries.map((e) => e.key));
    if (browsedKey) keep.add(browsedKey);
    const shownKey = sourceKey(state.current);
    for (const key of [...cache.keys()]) if (!keep.has(key)) cache.delete(key);
    for (const key of [...cache.keys()]) {
      if (cache.size <= CACHE_MAX) break;
      if (key !== shownKey) cache.delete(key);
    }
  }

  /** The picture for a source (cached), or null for none/ours or an unreadable file. */
  function load(source: Source): Promise<Picture | null> {
    if (source.kind === 'none' || source.kind === 'ours') return Promise.resolve(null);
    const key = sourceKey(source);
    let got = cache.get(key);
    if (got) {
      // Newest last.
      cache.delete(key);
      cache.set(key, got);
    } else {
      const name = source.kind === 'folder' ? nameAt(source.file, pick) : null;
      const bytes =
        source.kind === 'picture' || source.kind === 'browsed'
          ? wallpapers.readPicture(source.kind === 'browsed')
          : name
            ? files.read(name)
            : Promise.reject(new Error('out of reach'));
      got = bytes.then((b) => toPicture(b, decode)).catch(() => null);
      cache.set(key, got);
      trimCache();
      // A failed read may work later (file added back): don't keep failures.
      void got.then((p) => {
        if (!p && cache.get(key) === got) cache.delete(key);
      });
    }
    return got;
  }

  /** Rebuilds the list and what the desktop shows. */
  async function update() {
    const entries = entriesOf(folderFiles, picture);
    const current = resolve(entries);
    set({ entries, current, position: saved.position });
    trimCache();
    const mine = ++shownRun;
    if (current.kind === 'none' || current.kind === 'ours') {
      set({ shown: { kind: current.kind }, broken: null });
      return;
    }
    const pic = await load(current);
    if (mine !== shownRun) return;
    set(
      pic
        ? { shown: { kind: 'picture', picture: pic }, broken: null }
        : { shown: { kind: 'ours' }, broken: sourceKey(current) },
    );
  }

  async function relist(iconsState: OwnIconsState) {
    const mine = ++listRun;
    cache.clear();
    if (iconsState.status === 'off' || iconsState.status === 'error') {
      pick = null;
      folderFiles = [];
      set({ folder: { status: 'off' } });
      return update();
    }
    if (iconsState.status === 'loading') {
      set({ folder: { status: 'loading' } });
      return;
    }
    pick = iconsState.pick;
    const dir = listDir(pick);
    if (dir === null) {
      folderFiles = [];
      set({ folder: { status: 'out_of_reach' } });
      return update();
    }
    let found: OwnFileFound[] = [];
    try {
      found = await wallpapers.list(dir);
    } catch {
      found = [];
    }
    if (mine !== listRun) return;
    folderFiles = found.filter((f) => f.problem === null).map((f) => fileOf(f.name));
    set({ folder: { status: 'ready', files: found, bliss: bliss() } });
    return update();
  }

  function onIcons() {
    const s = icons.getState();
    const key = s.status === 'ready' ? `${s.folder}|${s.pick}` : s.status;
    if (key === seenFolder) return;
    seenFolder = key;
    void relist(s);
  }

  function save(next: Saved) {
    saved = next;
    try {
      if (next.source === null && next.position === 'stretch') storage.removeItem(STORAGE_KEY);
      else storage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, ...next }));
    } catch {
      // No storage: the choice lasts until the app closes.
    }
  }

  return {
    subscribe: (listener: Listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => state,
    /** Follows the own folder and reads the saved Browse... picture. Returns the stop. */
    start: () => {
      const stop = icons.subscribe(onIcons);
      seenFolder = undefined;
      onIcons();
      wallpapers
        .picture()
        .then((name) => {
          picture = name;
          return update();
        })
        .catch(() => {
          // No desktop app (browser dev, tests): no Browse... picture.
        });
      return () => {
        stop();
      };
    },
    /** The picture for the Display Properties preview (null = none/ours or unreadable). */
    preview: load,
    /**
     * OK/Apply: remember and show. A pending Browse... picture is saved by Rust first (it then
     * replaces the old Browse... picture). Returns the source now chosen.
     */
    choose: async (source: Source, position: Position): Promise<Source> => {
      let chosen = source;
      if (source.kind === 'browsed') {
        const name = await wallpapers.commitPicture();
        const key = sourceKey(source);
        chosen = { kind: 'picture', file: name };
        const read = cache.get(key);
        cache.delete(key);
        cache.delete(sourceKey(chosen));
        if (read && name === source.file) cache.set(sourceKey(chosen), read);
        if (browsedKey === key) browsedKey = null;
        picture = name;
      }
      save({ source: chosen, position });
      await update();
      return chosen;
    },
    /**
     * Browse...: the Mac file picker (Rust). Returns the picked picture as a pending `browsed`
     * source for the dialog's own list, or null when cancelled. Nothing else changes (not the
     * list, not the desktop, not what is saved) until `choose` (OK/Apply). Rejects when the
     * picker or the file failed.
     */
    browse: async (): Promise<Source | null> => {
      const name = await wallpapers.browse();
      if (!name) return null;
      const source: Source = { kind: 'browsed', file: name };
      // A new pick, maybe the same name from another folder: read it afresh.
      if (browsedKey) cache.delete(browsedKey);
      browsedKey = sourceKey(source);
      cache.delete(browsedKey);
      return source;
    },
    /**
     * Back to the default choice (Bliss when the folder has it, else ours): after Reset, and
     * when a new folder is picked (the founder's "Bliss preselected"). `reset`: Rust forgot the
     * Browse... picture too (Control Panel's Reset).
     */
    forget: ({ reset = false }: { reset?: boolean } = {}) => {
      save({ source: null, position: 'stretch' });
      if (reset) {
        picture = null;
        browsedKey = null;
      }
      cache.clear();
      return update();
    },
  };
}

export type Wallpaper = ReturnType<typeof createWallpaper>;

/** The one instance the app uses. */
export const wallpaper = createWallpaper();

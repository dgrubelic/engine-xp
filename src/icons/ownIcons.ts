/**
 * Icons from the user's own folder (#68), fed into the one icon lookup (`iconUrl`) through its
 * one override hook. For every slot and size it tries, in order:
 *
 * 1. `<slot>-<size>.png|.ico` in the picked folder (e.g. `nav-back-16.png`),
 * 2. `<slot>.png|.ico` there,
 * 3. the slot's XP file from the collection lookup (`collection.ts`), as seen from where the
 *    pick sits (collection root or `Icons/Windows XP`),
 * 4. slot files drawn for another size (larger first).
 *
 * The first file that decodes (our header checks, then the browser's real decode) wins, stored
 * at exactly the slot's size; anything missing or broken falls back to our own icon for that
 * slot only, without an error. Nothing is kept but the folder path (in Rust).
 */
import { ownFolder, type OwnFileProblem } from '../hermes/ownFolder';
import { detectPickPoint, mappedPath, pathAt, slotsOf, type PickPoint } from './collection';
import { decodeIco, decodePng, pngDataUrl } from './ico';
import { DRAWN_ICONS, setIconOverride } from '.';

export const OWN_SIZES = [16, 24, 32] as const;
export type OwnSize = (typeof OWN_SIZES)[number];

/**
 * The slots the own folder fills and Control Panel previews: the icon slots the app draws
 * today (`DRAWN_ICONS`), in the mapping's order. Mapped slots nothing draws yet (#64's toolbar)
 * stay in the mapping and appear once their icons join `DRAWN_ICONS`.
 */
export const OWN_SLOTS: readonly string[] = Object.keys(slotsOf('icons')).filter((s) =>
  DRAWN_ICONS.includes(s),
);

/**
 * The browser's step for one chosen image (a PNG): decode it for real and return it as a PNG
 * `data:` URL of exactly `size` px (redrawn when it has another size), or null when it does not
 * decode. Injectable, since jsdom has no image decoder.
 */
export type Rasterize = (png: Uint8Array, size: OwnSize) => Promise<string | null>;

/**
 * The real `Rasterize`: `Image.decode()`, then a canvas at the slot size if needed. Not
 * `createImageBitmap`: WebKit resolves that with a blank bitmap for broken PNG data, while
 * `decode()` rejects it (checked in WebKit, #68 fix 1).
 */
export async function browserRasterize(png: Uint8Array, size: OwnSize): Promise<string | null> {
  try {
    const url = pngDataUrl(png);
    const img = new Image();
    img.src = url;
    await img.decode();
    const { naturalWidth: width, naturalHeight: height } = img;
    if (width < 1 || height < 1) return null;
    if (width === size && height === size) return url;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const scale = Math.min(size / width, size / height);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    // Smooth (area-like) when shrinking; hard pixels when a small frame has to grow.
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, Math.floor((size - w) / 2), Math.floor((size - h) / 2), w, h);
    return canvas.toDataURL('image/png');
  } catch {
    return null; // broken image data: the slot falls back to our icon
  }
}

/** The XP file a slot maps to (path from the collection root), or null. */
export function mappedFile(slot: string): string | null {
  return mappedPath('icons', slot);
}

/**
 * File names to try for one slot and size, best first. `pick` = where the picked folder sits in
 * the collection (`detectPickPoint`); null = no collection there, slot files only.
 */
export function candidates(slot: string, size: OwnSize, pick: PickPoint | null): string[] {
  const kinds = (base: string) => [`${base}.png`, `${base}.ico`];
  const others = [...OWN_SIZES].filter((s) => s !== size).sort((a, b) => b - a);
  const root = mappedFile(slot);
  const mapped = root ? pathAt('icons', root, pick) : null;
  return [
    ...kinds(`${slot}-${size}`),
    ...kinds(slot),
    ...(mapped ? [mapped] : []),
    ...others.flatMap((s) => kinds(`${slot}-${s}`)),
  ];
}

/** What the preview shows per slot. */
export interface SlotInfo {
  slot: string;
  /** Files used, per size (null = our icon). */
  used: Record<OwnSize, string | null>;
  /** Present files that could not be used (`broken` = would not decode). */
  problems: { name: string; problem: OwnFileProblem | 'broken' }[];
}

export type OwnIconsState =
  | { status: 'off' }
  | { status: 'loading'; folder: string }
  /** `pick`: where the folder sits in the collection (null = no collection found there). */
  | { status: 'ready'; folder: string; pick: PickPoint | null; slots: SlotInfo[] }
  /** The folder could not be read at all (gone, no permission): our icons everywhere. */
  | { status: 'error'; folder: string; message: string };

type Urls = ReadonlyMap<string, string>;

/** The chosen frame (or PNG) at exactly `size` px as a data URL, or null when it is broken. */
async function decode(
  name: string,
  bytes: Uint8Array,
  size: OwnSize,
  rasterize: Rasterize,
): Promise<string | null> {
  try {
    const decoded = name.endsWith('.ico') ? decodeIco(bytes, size) : decodePng(bytes);
    return decoded ? await rasterize(decoded.png, size) : null;
  } catch {
    return null; // a decoder bug must never take a view down
  }
}

/**
 * Reads `folder` through `read`/`probe` and resolves every slot. Pure apart from those two and
 * `rasterize`, so tests feed it generated files.
 */
export async function scanFolder(
  files: Pick<typeof ownFolder, 'probe' | 'read'>,
  rasterize: Rasterize = browserRasterize,
): Promise<{ pick: PickPoint | null; slots: SlotInfo[]; urls: Urls }> {
  const pick = await detectPickPoint(files.probe);
  const candidatesOf = (slot: string, size: OwnSize) => candidates(slot, size, pick);
  const names = [
    ...new Set(OWN_SLOTS.flatMap((s) => OWN_SIZES.flatMap((z) => candidatesOf(s, z)))),
  ];
  const found = new Map((await files.probe(names)).map((f) => [f.name, f.problem]));
  const bytes = new Map<string, Promise<Uint8Array | null>>();
  const readOnce = (name: string) => {
    let got = bytes.get(name);
    if (!got) {
      got = files.read(name).catch(() => null);
      bytes.set(name, got);
    }
    return got;
  };

  const urls = new Map<string, string>();
  const slots: SlotInfo[] = [];
  for (const slot of OWN_SLOTS) {
    const info: SlotInfo = { slot, used: { 16: null, 24: null, 32: null }, problems: [] };
    const broken = new Set<string>();
    for (const size of OWN_SIZES) {
      for (const name of candidatesOf(slot, size)) {
        if (!found.has(name) || found.get(name) !== null || broken.has(name)) continue;
        const data = await readOnce(name);
        const url = data ? await decode(name, data, size, rasterize) : null;
        if (url) {
          urls.set(`${slot}-${size}`, url);
          info.used[size] = name;
          break;
        }
        broken.add(name);
      }
    }
    for (const name of new Set(OWN_SIZES.flatMap((z) => candidatesOf(slot, z)))) {
      const problem = found.get(name);
      if (problem) info.problems.push({ name, problem });
      else if (broken.has(name)) info.problems.push({ name, problem: 'broken' });
    }
    slots.push(info);
  }
  return { pick, slots, urls };
}

type Listener = () => void;

/** The app-wide own-icons state; `iconUrl` reads its images through the override hook. */
export function createOwnIcons(
  files: typeof ownFolder = ownFolder,
  rasterize: Rasterize = browserRasterize,
) {
  let state: OwnIconsState = { status: 'off' };
  let run = 0;
  const listeners = new Set<Listener>();

  function set(next: OwnIconsState, urls: Urls | null) {
    setIconOverride(urls && urls.size > 0 ? (name, size) => urls.get(`${name}-${size}`) : null);
    state = next;
    for (const l of listeners) l();
  }

  async function scan(folder: string) {
    const mine = ++run;
    set({ status: 'loading', folder }, null);
    try {
      const { pick, slots, urls } = await scanFolder(files, rasterize);
      if (mine === run) set({ status: 'ready', folder, pick, slots }, urls);
    } catch (e) {
      if (mine === run) {
        const message = e instanceof Error ? e.message : String(e);
        set({ status: 'error', folder, message }, null);
      }
    }
  }

  return {
    subscribe: (listener: Listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => state,
    /** On start: the saved folder, if any. Never throws (no folder = our icons). */
    load: async () => {
      try {
        const folder = await files.get();
        if (folder) await scan(folder);
      } catch {
        // No desktop app (browser dev, tests) or no saved choice: our icons.
      }
    },
    /** The user's click: folder picker, then read it. Rejects on a picker failure. */
    pick: async () => {
      const folder = await files.pick();
      if (folder) await scan(folder);
    },
    /** Read the chosen folder again (files added meanwhile). */
    refresh: async () => {
      if (state.status !== 'off') await scan(state.folder);
    },
    /** Back to our icons. */
    reset: async () => {
      await files.reset();
      run++;
      set({ status: 'off' }, null);
    },
  };
}

export type OwnIcons = ReturnType<typeof createOwnIcons>;

/** The one instance the app uses. */
export const ownIcons = createOwnIcons();

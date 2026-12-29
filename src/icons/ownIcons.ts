/**
 * Icons from the user's own folders (#68, #106), fed into the one icon lookup (`iconUrl`)
 * through its one override hook. For every slot and size it tries, in order:
 *
 * 1. the OPEN FORMAT: files named after the slot in a picked folder (own set first, then the
 *    downloads' folders), by the one size rule: for N px `<slot>-N`, then `<slot>`, then the
 *    nearest larger sized file, then the nearest smaller one; per name `.svg`, `.png`, `.ico`;
 * 2. the known downloads' tables (`collection.ts`): the high-resolution pack, then the
 *    windows-ui-assets collection (the JSON's `order`, with per-slot `exceptions`), each as
 *    seen from where its pick sits (root or icons folder);
 * 3. our own icon.
 *
 * The first file that decodes (our header checks, then the browser's real decode) wins, stored
 * at the slot's size (twice the pixels on a Retina screen, `rasterScale`); anything missing or broken falls back for that slot only, without
 * an error. SVG is only ever drawn as an image (an Image from a data URL, drawn onto a canvas), never put
 * into the page, so a script or link inside one does nothing. Only names are probed: a folder is
 * never listed. Nothing is kept but the folder paths (in Rust).
 */
import {
  ownFolder,
  type OwnFileProblem,
  type OwnFolderInfo,
  type OwnSource,
} from '../hermes/ownFolder';
import {
  FORMAT,
  downloadOrder,
  downloadPath,
  downloadPathAt,
  fallbackSlot,
  slotNames,
  slotsOf,
  type DownloadId,
} from './collection';
import { MAX_PNG_FILE_DIMENSION, decodeIco, decodePng, pngDataUrl } from './ico';
import { DRAWN_ICONS, setIconOverride } from '.';

export const OWN_SIZES = [16, 24, 32] as const;
export type OwnSize = (typeof OWN_SIZES)[number];

/**
 * The slots the own folder fills and Control Panel previews: the icon slots the app draws
 * today (`DRAWN_ICONS`), in the mapping's order. Mapped slots nothing draws yet stay in the
 * mapping and appear once their icons join `DRAWN_ICONS`.
 */
export const OWN_SLOTS: readonly string[] = Object.keys(slotsOf('icons')).filter((s) =>
  DRAWN_ICONS.includes(s),
);

export type ImageType = 'image/png' | 'image/svg+xml';

/**
 * The browser's step for one chosen image (a PNG, or an SVG): decode it for real and return it
 * as a PNG `data:` URL for a `size` px slot (redrawn when it has another size; on a Retina
 * screen at twice the pixels, see `rasterScale`), or null when it does not decode. Injectable,
 * since jsdom has no image decoder.
 */
export type Rasterize = (
  bytes: Uint8Array,
  size: OwnSize,
  type?: ImageType,
) => Promise<string | null>;

function dataUrlOf(bytes: Uint8Array, type: ImageType): string {
  if (type === 'image/png') return pngDataUrl(bytes);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${type};base64,${btoa(text)}`;
}

/**
 * How many device pixels per CSS pixel an own icon is drawn with (#106 round 1): 2 on a Retina
 * screen, else 1 (`min(2, ceil(devicePixelRatio))`). The icon is still shown at its slot size
 * in CSS px (the image's width/height attributes), so a 32 px slot gets a 64 px bitmap at DPR 2 and the
 * high-resolution pack stays sharp. Which file is chosen (the size rule) does not change.
 */
export function rasterScale(dpr: number = globalThis.devicePixelRatio ?? 1): 1 | 2 {
  return Number.isFinite(dpr) && dpr > 1 ? 2 : 1;
}

/**
 * The user's SVG (as a data URL) inside our own `size` px SVG, as a data URL: an SVG without
 * width/height has a 300 x 150 default size in WebKit, so it is laid out in a square of the
 * slot size instead (its viewBox scales to fit). Still an image only: SVG images load no
 * external files and run no scripts.
 */
function svgAt(inner: string, size: number): string {
  const wrapper =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<image width="${size}" height="${size}" href="${inner}" xlink:href="${inner}"/></svg>`;
  return `data:image/svg+xml;base64,${btoa(wrapper)}`;
}

/**
 * The real `Rasterize`: `Image.decode()`, then a canvas of the slot size x `scale` (2 on a
 * Retina screen, `rasterScale`) if needed. Not
 * `createImageBitmap`: WebKit resolves that with a blank bitmap for broken PNG data, while
 * `decode()` rejects it (checked in WebKit, #68 fix 1). Big pictures (the pack's 1024 px) are
 * halved step by step before the last draw, so the small icon stays smooth. An SVG is an
 * Image from a data URL here and nowhere else (never inline DOM): its scripts never run.
 */
export async function browserRasterize(
  bytes: Uint8Array,
  size: OwnSize,
  type: ImageType = 'image/png',
  scale: 1 | 2 = rasterScale(),
): Promise<string | null> {
  try {
    const svg = type === 'image/svg+xml';
    // Device pixels of the bitmap; it is shown at `size` CSS px.
    const px = size * scale;
    const url = svg ? svgAt(dataUrlOf(bytes, type), px) : dataUrlOf(bytes, type);
    const img = new Image();
    img.src = url;
    await img.decode();
    // An SVG without width/height has no natural size: it scales to any size.
    const width = img.naturalWidth || (svg ? px : 0);
    const height = img.naturalHeight || (svg ? px : 0);
    if (width < 1 || height < 1) return null;
    if (!svg && width === px && height === px) return url;
    const fit = Math.min(px / width, px / height);
    let source: CanvasImageSource = img;
    let [sw, sh] = [width, height];
    // Halve while more than twice too big (one big step skips pixels).
    while (!svg && sw > 2 * px && sh > 2 * px) {
      const step = document.createElement('canvas');
      step.width = Math.max(1, Math.round(sw / 2));
      step.height = Math.max(1, Math.round(sh / 2));
      const sctx = step.getContext('2d');
      if (!sctx) break;
      sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(source, 0, 0, step.width, step.height);
      source = step;
      [sw, sh] = [step.width, step.height];
    }
    const canvas = document.createElement('canvas');
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const w = Math.max(1, Math.round(width * fit));
    const h = Math.max(1, Math.round(height * fit));
    // Smooth (area-like) when shrinking; hard pixels when a small frame has to grow.
    ctx.imageSmoothingEnabled = svg || fit < 1;
    ctx.imageSmoothingQuality = 'high';
    const [x, y] = [Math.floor((px - w) / 2), Math.floor((px - h) / 2)];
    ctx.drawImage(source, 0, 0, sw, sh, x, y, w, h);
    return canvas.toDataURL('image/png');
  } catch {
    return null; // broken image data: the slot falls back to our icon
  }
}

/** The windows-ui-assets file a slot maps to (path from the collection root), or null. */
export function mappedFile(slot: string): string | null {
  return downloadPath('windows-ui-assets', slot);
}

/** Where a used file came from: a slot-name file (`file`) or a known download's table. */
export type Origin = 'file' | DownloadId;

/** One file to try: in which folder, under which name, and why. */
export interface Candidate {
  source: OwnSource;
  name: string;
  origin: Origin;
}

/**
 * The slot-name file names for one slot shown at `size`, best first (the one size rule, then
 * per name svg, png, ico): `<slot>-N`, `<slot>`, the nearest larger sized file, then the
 * nearest smaller one; the same for each old name of the slot (#148 aliases), then for the
 * slot it falls back to.
 */
export function slotFileNames(slot: string, size: number): string[] {
  const sizes = [...FORMAT.sizes];
  const larger = sizes.filter((s) => s > size).sort((a, b) => a - b);
  const smaller = sizes.filter((s) => s < size).sort((a, b) => b - a);
  // The slot's own name first, then its old names (#148), then the fallback slot's names.
  const fallback = fallbackSlot(slot);
  const names = [...slotNames(slot), ...(fallback ? slotNames(fallback) : [])];
  const bases = names.flatMap((name) => [
    ...(sizes.includes(size) ? [`${name}-${size}`] : []),
    name,
    ...larger.map((s) => `${name}-${s}`),
    ...smaller.map((s) => `${name}-${s}`),
  ]);
  return bases.flatMap((base) => FORMAT.types.map((ext) => `${base}.${ext}`));
}

/**
 * Files to try for one slot and size, best first, over the picked `folders` (own set first,
 * then the downloads' folders): every folder's slot-name files, then each known download's
 * file (in that download's folder, as seen from where its pick sits).
 */
export function candidates(
  slot: string,
  size: OwnSize,
  folders: readonly Pick<OwnFolderInfo, 'source' | 'at'>[],
): Candidate[] {
  const names = slotFileNames(slot, size);
  const files = folders.flatMap((f) =>
    names.map((name): Candidate => ({ source: f.source, name, origin: 'file' })),
  );
  const packs = downloadOrder(slot).flatMap((download): Candidate[] => {
    const folder = folders.find((f) => f.source === download);
    const path = folder ? downloadPath(download, slot) : null;
    const name = folder && path ? downloadPathAt(download, path, folder.at) : null;
    return name ? [{ source: download, name, origin: download }] : [];
  });
  return [...files, ...packs];
}

/** What the preview shows per slot. */
export interface SlotInfo {
  slot: string;
  /** Files used, per size (null = our icon). */
  used: Record<OwnSize, Candidate | null>;
  /** Present files that could not be used (`broken` = would not decode). */
  problems: { name: string; source: OwnSource; problem: OwnFileProblem | 'broken' }[];
}

export type OwnIconsState =
  | { status: 'off' }
  | { status: 'loading'; folders: OwnFolderInfo[] }
  | { status: 'ready'; folders: OwnFolderInfo[]; slots: SlotInfo[] }
  /** A folder could not be read at all (gone, no permission): our icons everywhere. */
  | { status: 'error'; folders: OwnFolderInfo[]; message: string };

type Urls = ReadonlyMap<string, string>;

/** The chosen frame, PNG or SVG at exactly `size` px as a data URL, or null when broken. */
async function decode(
  name: string,
  bytes: Uint8Array,
  size: OwnSize,
  rasterize: Rasterize,
): Promise<string | null> {
  try {
    const lower = name.toLowerCase();
    if (lower.endsWith('.svg')) return await rasterize(bytes, size, 'image/svg+xml');
    const decoded = lower.endsWith('.ico')
      ? decodeIco(bytes, size)
      : decodePng(bytes, MAX_PNG_FILE_DIMENSION);
    return decoded ? await rasterize(decoded.png, size) : null;
  } catch {
    return null; // a decoder bug must never take a view down
  }
}

const keyOf = (c: Pick<Candidate, 'source' | 'name'>) => `${c.source}\n${c.name}`;

/**
 * Reads the picked `folders` through `read`/`probe` and resolves every slot. Pure apart from
 * those two and `rasterize`, so tests feed it generated files. One probe per folder.
 */
export async function scanFolder(
  files: Pick<typeof ownFolder, 'probe' | 'read'>,
  folders: readonly OwnFolderInfo[],
  rasterize: Rasterize = browserRasterize,
): Promise<{ slots: SlotInfo[]; urls: Urls }> {
  const candidatesOf = (slot: string, size: OwnSize) => candidates(slot, size, folders);
  const all = OWN_SLOTS.flatMap((s) => OWN_SIZES.flatMap((z) => candidatesOf(s, z)));
  const found = new Map<string, OwnFileProblem | null>();
  for (const folder of folders) {
    const names = [...new Set(all.filter((c) => c.source === folder.source).map((c) => c.name))];
    for (const f of await files.probe(folder.source, names)) {
      found.set(keyOf({ source: folder.source, name: f.name }), f.problem);
    }
  }
  const bytes = new Map<string, Promise<Uint8Array | null>>();
  const readOnce = (c: Candidate) => {
    let got = bytes.get(keyOf(c));
    if (!got) {
      got = files.read(c.source, c.name).catch(() => null);
      bytes.set(keyOf(c), got);
    }
    return got;
  };

  const urls = new Map<string, string>();
  const slots: SlotInfo[] = [];
  for (const slot of OWN_SLOTS) {
    const info: SlotInfo = { slot, used: { 16: null, 24: null, 32: null }, problems: [] };
    const broken = new Set<string>();
    for (const size of OWN_SIZES) {
      for (const c of candidatesOf(slot, size)) {
        const key = keyOf(c);
        if (!found.has(key) || found.get(key) !== null || broken.has(key)) continue;
        const data = await readOnce(c);
        const url = data ? await decode(c.name, data, size, rasterize) : null;
        if (url) {
          urls.set(`${slot}-${size}`, url);
          info.used[size] = c;
          break;
        }
        broken.add(key);
      }
    }
    const seen = new Set<string>();
    for (const c of OWN_SIZES.flatMap((z) => candidatesOf(slot, z))) {
      const key = keyOf(c);
      if (seen.has(key)) continue;
      seen.add(key);
      const problem = found.get(key);
      if (problem) info.problems.push({ name: c.name, source: c.source, problem });
      else if (broken.has(key)) {
        info.problems.push({ name: c.name, source: c.source, problem: 'broken' });
      }
    }
    slots.push(info);
  }
  return { slots, urls };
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

  // The scale the icons were drawn at: moving the window to a screen with another pixel ratio
  // (Retina <-> plain) draws them again, so they stay sharp there.
  let scale = rasterScale();
  let watching = false;
  function watchScale() {
    if (watching || typeof globalThis.matchMedia !== 'function') return;
    watching = true;
    const listen = () => {
      const query = globalThis.matchMedia(`(resolution: ${globalThis.devicePixelRatio || 1}dppx)`);
      query.addEventListener(
        'change',
        () => {
          listen();
          if (rasterScale() !== scale && state.status !== 'off') {
            void files
              .folders()
              .then(scan)
              .catch(() => {});
          }
        },
        { once: true },
      );
    };
    listen();
  }

  async function scan(folders: OwnFolderInfo[]) {
    scale = rasterScale();
    const mine = ++run;
    if (folders.length === 0) {
      set({ status: 'off' }, null);
      return;
    }
    set({ status: 'loading', folders }, null);
    try {
      const { slots, urls } = await scanFolder(files, folders, rasterize);
      if (mine === run) set({ status: 'ready', folders, slots }, urls);
    } catch (e) {
      if (mine === run) {
        const message = e instanceof Error ? e.message : String(e);
        set({ status: 'error', folders, message }, null);
      }
    }
  }

  return {
    subscribe: (listener: Listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => state,
    /** On start: the saved folders, if any. Never throws (no folder = our icons). */
    load: async () => {
      watchScale();
      try {
        const folders = await files.folders();
        if (folders.length > 0) await scan(folders);
      } catch {
        // No desktop app (browser dev, tests) or no saved choice: our icons.
      }
    },
    /** The user's click: folder picker, then read the folders. Rejects on a picker failure. */
    pick: async () => {
      const folders = await files.pick();
      if (folders) await scan(folders);
    },
    /** Read the chosen folders again (files added meanwhile). */
    refresh: async () => {
      if (state.status !== 'off') await scan(await files.folders());
    },
    /** Remove: forget only the folder of `source`; the other folders' icons stay, per slot. */
    remove: async (source: OwnSource) => {
      await scan(await files.remove(source));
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

/**
 * The one lookup for the own folders (#68; #69 adds wallpapers; #106 the open format and the
 * known icon pack). Data in `own-folder.json`, which Rust reads too (it reads no other name):
 *
 * - `format`: the open slot-name format (sizes, types, the `wallpapers` subfolder);
 * - `packs`: known icon downloads (the high-resolution pack), slot -> path from its root;
 * - `kinds`: the windows-ui-assets collection, kind -> its folder -> slots -> file;
 * - `order` / `exceptions`: which download wins per slot.
 *
 * The user may pick a download's ROOT or its icons folder (the collection: one kind's folder,
 * e.g. `Icons/Windows XP`). Paths are kept from the root; for a folder pick that folder's part
 * comes off, and the collection's other kinds are out of reach. Rust finds out which by probing
 * known names only (no listing), never above the picked folder, and says so per folder (`at`).
 */
import data from './own-folder.json';

export type Kind = keyof typeof data.kinds;

/** Where the pick sits in a download: its root, or one kind's own folder. */
export type PickPoint = 'root' | Kind;

/** A known icon pack (`packs` in the JSON). */
export type PackId = keyof typeof data.packs;

/** The windows-ui-assets collection (`kinds` in the JSON). */
export const COLLECTION = 'windows-ui-assets';

/** A known download: an icon pack or the collection. */
export type DownloadId = PackId | typeof COLLECTION;

/** The open format (#106): slot-name sizes and types, the wallpapers subfolder. */
export const FORMAT: Readonly<{
  sizes: readonly number[];
  types: readonly string[];
  wallpapers: string;
  wallpaperTypes: readonly string[];
}> = data.format;

const PACKS: Readonly<Record<PackId, { folder: string; slots: Record<string, string | null> }>> =
  data.packs;
const ORDER = data.order as DownloadId[];
const EXCEPTIONS: Readonly<Record<string, DownloadId>> = data.exceptions;

const KINDS: Readonly<Record<Kind, { folder: string; slots: Record<string, string | null> }>> =
  data.kinds;

/** The kind's folder in the collection, from the root (`Icons/Windows XP`). */
export function kindFolder(kind: Kind): string {
  return KINDS[kind].folder;
}

/** The kind's slots with their files from the collection root (null = no fitting file). */
export function slotsOf(kind: Kind): Readonly<Record<string, string | null>> {
  return KINDS[kind].slots;
}

/** The slot's file from the collection root, or null. */
export function mappedPath(kind: Kind, slot: string): string | null {
  return slotsOf(kind)[slot] ?? null;
}

/**
 * The name to read for a root path of `kind`, given where the pick sits; null when that pick
 * can't reach it (another kind's folder, or no collection found).
 */
export function pathAt(kind: Kind, path: string, pick: PickPoint | null): string | null {
  if (pick === 'root') return path;
  const prefix = `${kindFolder(kind)}/`;
  if (pick === kind && path.startsWith(prefix) && path.length > prefix.length) {
    return path.slice(prefix.length);
  }
  return null;
}

/** The known packs, in the JSON's order. */
export const PACK_IDS = Object.keys(PACKS) as PackId[];

/** A pack's icons folder from its root (`Windows XP Icons`). */
export function packFolder(pack: PackId): string {
  return PACKS[pack].folder;
}

/** A pack's slots with their files from the pack root (null = no fitting file). */
export function packSlots(pack: PackId): Readonly<Record<string, string | null>> {
  return PACKS[pack].slots;
}

/** The slot's icon file in a download, as a path from that download's root, or null. */
export function downloadPath(download: DownloadId, slot: string): string | null {
  return download === COLLECTION ? mappedPath('icons', slot) : (packSlots(download)[slot] ?? null);
}

/**
 * The name to read for a download's icon path, given where the pick sits in it (Rust's `at`);
 * null when that pick can't reach it.
 */
export function downloadPathAt(
  download: DownloadId,
  path: string,
  at: PickPoint | null,
): string | null {
  if (download === COLLECTION) return pathAt('icons', path, at);
  if (at === 'root') return path;
  const prefix = `${packFolder(download)}/`;
  return at === 'icons' && path.startsWith(prefix) && path.length > prefix.length
    ? path.slice(prefix.length)
    : null;
}

/** Old slot names (#148: `clippy` -> `assistant`) -> the slot they are read as now. */
const ALIASES: Readonly<Record<string, string>> = data.aliases;
/** Slots that take another slot's files when they have none of their own. */
const FALLBACKS: Readonly<Record<string, string>> = data.fallbacks;

/**
 * The names a slot's files may carry, best first: the slot's own name, then any old name that
 * points to it (for `assistant`: `assistant`, then `clippy`), so a folder made before a rename
 * still works and a file with the new name wins.
 */
export function slotNames(slot: string): string[] {
  return [slot, ...Object.keys(ALIASES).filter((old) => ALIASES[old] === slot)];
}

/** The slot whose files `slot` takes when it has none (`assistant-figure-announcing` ->
 * `assistant-figure`), or null. */
export function fallbackSlot(slot: string): string | null {
  return FALLBACKS[slot] ?? null;
}

/** Which download's file a slot takes first (the JSON's `order`, or the slot's exception). */
export function downloadOrder(slot: string): DownloadId[] {
  const first = EXCEPTIONS[slot];
  return first ? [first, ...ORDER.filter((d) => d !== first)] : [...ORDER];
}

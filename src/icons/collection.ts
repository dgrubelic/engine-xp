/**
 * The one lookup for the own folder (#68; #69 adds wallpapers, later sounds or cursors): kind ->
 * its folder in the windows-ui-assets collection -> slots -> file. Data in `own-folder.json`,
 * which Rust reads too (it reads no other name).
 *
 * The user may pick the collection's ROOT or one kind's folder (e.g. `Icons/Windows XP`). Slot
 * paths are kept from the root; for a kind-folder pick the kind's folder part comes off, and the
 * other kinds are out of reach. Which one was picked is found by probing known names only (no
 * listing), never above the picked folder.
 */
import data from './own-folder.json';

export type Kind = keyof typeof data.kinds;

/** Where the pick sits in the collection: its root, or one kind's own folder. */
export type PickPoint = 'root' | Kind;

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

/** Every mapped file of every kind as seen from `pick`. */
function namesAt(pick: PickPoint): string[] {
  return (Object.keys(KINDS) as Kind[]).flatMap((kind) =>
    Object.values(slotsOf(kind))
      .filter((p): p is string => p !== null)
      .map((p) => pathAt(kind, p, pick))
      .filter((p): p is string => p !== null),
  );
}

/**
 * Where the pick sits: `root` when a mapped file is there under its root path, else the kind
 * whose mapped files are there without the kind's folder part, else null (no collection: only
 * slot-name files work). One probe of known names.
 */
export async function detectPickPoint(
  probe: (names: string[]) => Promise<readonly { name: string }[]>,
): Promise<PickPoint | null> {
  const points: PickPoint[] = ['root', ...(Object.keys(KINDS) as Kind[])];
  const byPoint = new Map(points.map((p) => [p, namesAt(p)]));
  const found = new Set(
    (await probe([...new Set([...byPoint.values()].flat())])).map((f) => f.name),
  );
  return points.find((p) => byPoint.get(p)!.some((name) => found.has(name))) ?? null;
}

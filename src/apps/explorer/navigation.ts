/**
 * Pure navigation helpers of Explorer windows (#64): Back/Forward history, the XP keys and
 * what a typed address means.
 */
import { pathKey } from '../projectFolderView';

/** Back and Forward stacks; the last entry of each is the nearest step. */
export interface History<P> {
  back: P[];
  forward: P[];
}

export function emptyHistory<P>(): History<P> {
  return { back: [], forward: [] };
}

/** A new place: `current` goes onto Back, Forward is cleared (XP). */
export function visit<P>(h: History<P>, current: P): History<P> {
  return { back: [...h.back, current], forward: [] };
}

/**
 * `steps` back (negative) or forward (positive): returns the place to show and the new stacks,
 * or null when there are not that many steps. The places jumped over move to the other stack.
 */
export function step<P>(
  h: History<P>,
  current: P,
  steps: number,
): { place: P; history: History<P> } | null {
  const n = Math.abs(steps);
  const from = steps < 0 ? h.back : h.forward;
  const to = steps < 0 ? h.forward : h.back;
  if (n === 0 || n > from.length) return null;
  const taken = from.slice(from.length - n);
  const place = taken[0] as P;
  const moved = [...to, current, ...taken.slice(1).reverse()];
  return {
    place,
    history:
      steps < 0
        ? { back: from.slice(0, -n), forward: moved }
        : { back: moved, forward: from.slice(0, -n) },
  };
}

export type NavKey = 'back' | 'forward' | 'up' | 'refresh';

/** XP's Explorer keys: Option+← Back, Option+→ Forward, Backspace Up, F5 Refresh. Never while
 * typing in a field. */
export function navKey(e: {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  target: EventTarget | null;
}): NavKey | null {
  const t = e.target instanceof Element ? e.target : null;
  // F5 is a window accelerator with no typing meaning, so it refreshes from the Address
  // box too (XP Explorer, #67). Menus and dialogs still keep it.
  if (
    e.key === 'F5' &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    !t?.closest('[role="menu"], [role="dialog"], [role="alertdialog"]')
  ) {
    return 'refresh';
  }
  // A field (typing) or an open menu / list (its own keys) keeps the key.
  if (
    t?.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]',
    )
  ) {
    return null;
  }
  if (e.ctrlKey || e.metaKey) return null;
  if (e.altKey && !e.shiftKey && e.key === 'ArrowLeft') return 'back';
  if (e.altKey && !e.shiftKey && e.key === 'ArrowRight') return 'forward';
  if (e.altKey || e.shiftKey) return null;
  if (e.key === 'Backspace') return 'up';
  if (e.key === 'F5') return 'refresh';
  return null;
}

export type AddressTarget =
  | { kind: 'project'; key: string }
  | { kind: 'path'; root: string; path: string }
  | { kind: 'my-computer' }
  | { kind: 'desktop' };

/**
 * What a typed address opens: a full path inside one of `roots` (this project's folders), a
 * desktop project by name, or our own places by name. Anything else is null (not found).
 * Paths with `.`/`..` segments are refused, so nothing outside the folders can be reached.
 */
export function resolveAddress(
  text: string,
  projects: { key: string; name: string }[],
  roots: string[],
): AddressTarget | null {
  const typed = text.trim();
  if (typed === '') return null;
  if (typed.startsWith('/')) {
    const parts = typed.split('/').filter((s) => s !== '');
    if (parts.some((s) => s === '.' || s === '..')) return null;
    const path = pathKey(typed);
    const root = roots
      .filter((r) => path === pathKey(r) || path.startsWith(`${pathKey(r)}/`))
      .sort((a, b) => pathKey(b).length - pathKey(a).length)[0];
    return root === undefined ? null : { kind: 'path', root, path };
  }
  const lower = typed.normalize('NFC').toLowerCase();
  const project = projects.find((p) => p.name.normalize('NFC').toLowerCase() === lower);
  if (project) return { kind: 'project', key: project.key };
  if (lower === 'my computer') return { kind: 'my-computer' };
  if (lower === 'desktop') return { kind: 'desktop' };
  return null;
}

/** The error dialog text for an address that is not found (spec part 1, Address band). */
export function notFoundText(text: string): string {
  return `Engine XP cannot find '${text.trim()}'. Check the spelling and try again.`;
}

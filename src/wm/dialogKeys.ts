/**
 * Keyboard rules of XP dialog windows (#138, `AppDefinition.dialog`): Tab and Shift+Tab go
 * round inside the dialog, and system menu ▸ Move moves it with the arrow keys.
 */

const FOCUSABLE =
  'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]:not([contenteditable="false"])';

/** Elements Tab stops on inside `root`, in DOM order (no layout needed, so jsdom agrees). */
export function tabStops(root: Element): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !(el as HTMLButtonElement).disabled &&
      el.closest('[hidden], [inert], fieldset:disabled') === null,
  );
  // A radio group is one stop: its checked radio, or its first one when none is checked.
  return all.filter((el) => {
    if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name) return true;
    const group = all.filter(
      (o): o is HTMLInputElement =>
        o instanceof HTMLInputElement && o.type === 'radio' && o.name === el.name,
    );
    const checked = group.find((o) => o.checked);
    return checked ? checked === el : group[0] === el;
  });
}

/**
 * Where Tab (or Shift+Tab) from `from` goes when it would leave `root`: the first (last) stop,
 * going round. `null` = leave it to the browser (the next stop is inside anyway).
 */
export function wrapTarget(root: Element, from: Element | null, back: boolean): HTMLElement | null {
  const stops = tabStops(root);
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) return null;
  const at = from ? stops.indexOf(from as HTMLElement) : -1;
  if (at === -1) return back ? last : first;
  if (back && at === 0) return last;
  if (!back && at === stops.length - 1) return first;
  return null;
}

/** Pixels per arrow press while moving a window from its system menu. */
export const MOVE_STEP = 8;

/** The move for an arrow key while moving a window by keyboard, or null for other keys. */
export function moveStep(key: string): { dx: number; dy: number } | null {
  switch (key) {
    case 'ArrowLeft':
      return { dx: -MOVE_STEP, dy: 0 };
    case 'ArrowRight':
      return { dx: MOVE_STEP, dy: 0 };
    case 'ArrowUp':
      return { dx: 0, dy: -MOVE_STEP };
    case 'ArrowDown':
      return { dx: 0, dy: MOVE_STEP };
    default:
      return null;
  }
}

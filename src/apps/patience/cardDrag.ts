import { canMove, FOUNDATIONS, type From, type Game, type To } from './klondike';

/**
 * Wingy's Patience (#156): the pure half of moving cards with the mouse, so the rules of a drop
 * are tested without a DOM. `useCardDrag` reads the rectangles from the page and calls these.
 *
 * Cards and piles name themselves with data attributes:
 * - `data-from` on a card that can be picked up: `waste`, `foundation:<f>`, `tableau:<c>:<i>`
 *   (i = index of that card in its column; the run from it to the column's top moves along).
 * - `data-drop` on a pile that takes cards: `foundation:<f>`, `tableau:<c>`.
 */

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface DropTarget {
  to: To;
  /** The area that counts for this pile: its whole stack, before any slack is added. */
  rect: Rect;
}

/** A press needs to move this far (px) before it becomes a drag, so clicks stay clicks. */
export const DRAG_THRESHOLD = 3;

function index(text: string | undefined): number | null {
  if (text === undefined || !/^\d+$/.test(text)) return null;
  return Number(text);
}

/** Reads a `data-from` value; `null` for anything else. */
export function parseFrom(value: string | undefined | null): From | null {
  const [pile, a, b, ...rest] = (value ?? '').split(':');
  if (rest.length > 0) return null;
  if (pile === 'waste' && a === undefined) return { pile: 'waste' };
  const i = index(a);
  if (i === null) return null;
  if (pile === 'foundation' && b === undefined) return { pile: 'foundation', index: i };
  const card = index(b);
  if (pile === 'tableau' && card !== null) return { pile: 'tableau', index: i, card };
  return null;
}

/** Reads a `data-drop` value; `null` for anything else. */
export function parseTo(value: string | undefined | null): To | null {
  const [pile, a, ...rest] = (value ?? '').split(':');
  const i = index(a);
  if (rest.length > 0 || i === null) return null;
  if (pile === 'foundation' || pile === 'tableau') return { pile, index: i };
  return null;
}

/** Area (px²) two rectangles share; 0 when they don't touch. */
export function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

export function inflate(r: Rect, by: number): Rect {
  return { left: r.left - by, top: r.top - by, right: r.right + by, bottom: r.bottom + by };
}

export function moveRect(r: Rect, dx: number, dy: number): Rect {
  return { left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy };
}

/**
 * Where a dropped card lands (the lowest card of the dragged run, at its drop position):
 * - If it touches any pile, only the piles it touches count: the legal one it covers most
 *   wins, and none legal sends it back. So a card lying on an illegal pile never jumps to a
 *   legal pile it doesn't touch.
 * - If it touches no pile (dropped in a gap), each pile counts with `slack` px of extra room
 *   on every side (half the gap between piles), so a near miss at the small card sizes still
 *   lands on the legal pile it is nearest to covering.
 * Nothing legal: `null` (the card goes back).
 */
export function dropTarget(
  game: Game,
  from: From,
  card: Rect,
  targets: readonly DropTarget[],
  slack = 0,
): To | null {
  const touched = targets.filter(({ rect }) => overlap(card, rect) > 0);
  const candidates = touched.length > 0 ? touched : targets;
  const room = touched.length > 0 ? 0 : slack;
  let best: To | null = null;
  let bestArea = 0;
  for (const { to, rect } of candidates) {
    if (!canMove(game, from, to)) continue;
    const area = overlap(card, inflate(rect, room));
    if (area > bestArea) {
      best = to;
      bestArea = area;
    }
  }
  return best;
}

/**
 * Double-click: the foundation this card may go to, or `null`. Only a pile's top card goes
 * (the waste's top, a column's top card); the first foundation that takes it wins.
 */
export function foundationFor(game: Game, from: From): To | null {
  if (from.pile === 'foundation') return null;
  if (from.pile === 'tableau' && from.card !== (game.tableau[from.index]?.length ?? 0) - 1) {
    return null;
  }
  for (let f = 0; f < FOUNDATIONS; f++) {
    const to: To = { pile: 'foundation', index: f };
    if (canMove(game, from, to)) return to;
  }
  return null;
}

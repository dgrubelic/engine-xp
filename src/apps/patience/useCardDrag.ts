import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  DRAG_THRESHOLD,
  dropTarget,
  foundationFor,
  moveRect,
  parseFrom,
  parseTo,
  type DropTarget,
  type Rect,
} from './cardDrag';
import type { From, Game } from './klondike';
import type { PatienceAction } from './patienceState';

/** The class a lifted card carries while it follows the mouse (on top of everything). */
export const LIFTED = 'patience__card--lifted';

interface Drag {
  pointerId: number;
  from: From;
  /** The deal the press was made in: a drop into a newer one (F2 mid-drag) goes nowhere. */
  game: Game;
  startX: number;
  startY: number;
  /** The pressed card and every card above it in its column. */
  cards: HTMLElement[];
  /** Where the pressed card sat when it was lifted; null until the press became a drag. */
  rect: Rect | null;
}

function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

/** A pile's whole stack: the pile's own place plus every card in it. */
function stackRect(pile: Element): Rect {
  let r = rectOf(pile);
  for (const child of pile.children) {
    if (child.classList.contains(LIFTED)) continue;
    const c = rectOf(child);
    r = {
      left: Math.min(r.left, c.left),
      top: Math.min(r.top, c.top),
      right: Math.max(r.right, c.right),
      bottom: Math.max(r.bottom, c.bottom),
    };
  }
  return r;
}

/** The pressed card and the cards above it in the same pile (a column's run). */
function stackFrom(card: HTMLElement, from: From): HTMLElement[] {
  if (from.pile !== 'tableau' || !card.parentElement) return [card];
  return [...card.parentElement.querySelectorAll<HTMLElement>(':scope > [data-from]')].filter(
    (el) => {
      const f = parseFrom(el.dataset.from);
      return f?.pile === 'tableau' && f.card >= from.card;
    },
  );
}

/**
 * Wingy's Patience (#156): drag and drop and double-click on the table, with pointer events
 * (HTML5 drag and drop is unreliable in WKWebView). Listeners are native ones on the table, and
 * the lifted cards move by a CSS transform set straight on their elements, so a drag renders
 * nothing in React until the drop. A legal drop dispatches one `move`; anything else puts the
 * cards straight back, as the XP-era game did. Clicks (stock, turning a card) stay with the
 * buttons: a press only becomes a drag after `DRAG_THRESHOLD` px.
 */
export function useCardDrag(
  tableRef: RefObject<HTMLElement | null>,
  game: Game,
  act: (action: PatienceAction) => void,
) {
  const latest = useRef({ game, act });
  useLayoutEffect(() => {
    latest.current = { game, act };
  });

  useEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    let drag: Drag | null = null;
    // The cards the last two presses hit: a double-click counts only when both hit the same
    // card (not when the first one turned a face-down card up under the pointer).
    let pressed: [Element | null, Element | null] = [null, null];

    const putDown = (d: Drag) => {
      for (const el of d.cards) {
        el.classList.remove(LIFTED);
        el.style.removeProperty('transform');
      }
      table.style.removeProperty('overflow-y');
    };

    const onDown = (e: PointerEvent) => {
      const card =
        e.target instanceof Element ? e.target.closest<HTMLElement>('[data-from]') : null;
      pressed = [pressed[1], card];
      if (e.button !== 0 || drag?.rect) return;
      // A press that never became a drag (released outside the table before the threshold,
      // so its pointerup never reached us) is over: this press replaces it.
      drag = null;
      if (!card || !table.contains(card)) return;
      const from = parseFrom(card.dataset.from);
      if (!from) return;
      // No text selection and no native image drag: in WebKit either one swallows the
      // pointerup. It also keeps focus where it is, so focus stays in the game (F2, Ctrl+Z).
      e.preventDefault();
      if (!table.closest('.patience')?.contains(document.activeElement)) {
        table.focus({ preventScroll: true });
      }
      drag = {
        pointerId: e.pointerId,
        from,
        game: latest.current.game,
        startX: e.clientX,
        startY: e.clientY,
        cards: stackFrom(card, from),
        rect: null,
      };
    };

    const onMove = (e: PointerEvent) => {
      const d = drag;
      if (!d || d.pointerId !== e.pointerId) return;
      // The button went up where we never saw it (outside the table): the press is over. A
      // pending press must never turn into a drag with no button held, and a lifted card must
      // not stay stuck to the pointer.
      if ((e.buttons & 1) === 0) {
        putDown(d);
        drag = null;
        return;
      }
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.rect) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        d.rect = rectOf(d.cards[0]!);
        for (const el of d.cards) el.classList.add(LIFTED);
        // A card moved past the table's edge counts as scrollable overflow: with a scroll bar
        // appearing mid-drag the table would get narrower and lay its piles out again. Until
        // the drop the table can't scroll (if it already scrolls, its bar stays as it is).
        if (table.scrollHeight <= table.clientHeight) table.style.overflowY = 'hidden';
        try {
          // The drag goes on when the pointer leaves the table (fast moves). Only now: with
          // capture, a click's target would be the table, not the card.
          table.setPointerCapture(e.pointerId);
        } catch {
          // A synthetic event: the drag still works while over the table.
        }
      }
      const shift = `translate(${dx}px, ${dy}px)`;
      for (const el of d.cards) el.style.transform = shift;
    };

    const onUp = (e: PointerEvent) => {
      const d = drag;
      if (!d || d.pointerId !== e.pointerId) return;
      drag = null;
      if (table.hasPointerCapture?.(e.pointerId)) table.releasePointerCapture(e.pointerId);
      if (!d.rect) return; // A click: the buttons handle it.
      putDown(d);
      const { game: now, act: dispatch } = latest.current;
      if (now !== d.game) return;
      const card = moveRect(d.rect, e.clientX - d.startX, e.clientY - d.startY);
      const targets: DropTarget[] = [];
      for (const pile of table.querySelectorAll<HTMLElement>('[data-drop]')) {
        const to = parseTo(pile.dataset.drop);
        if (to) targets.push({ to, rect: stackRect(pile) });
      }
      // Half the gap between piles counts as the pile's, so a near miss still lands.
      const slack = (parseFloat(table.style.getPropertyValue('--gap')) || 0) / 2;
      const to = dropTarget(now, d.from, card, targets, slack);
      if (to) dispatch({ type: 'move', from: d.from, to });
    };

    const onCancel = (e: PointerEvent) => {
      if (!drag || drag.pointerId !== e.pointerId) return;
      putDown(drag);
      drag = null;
    };

    // The card comes from the two presses, not from the event's target (the table, when a
    // drag captured the pointer in between).
    const onDoubleClick = () => {
      const card = pressed[1];
      if (!(card instanceof HTMLElement) || pressed[0] !== card || !card.isConnected) return;
      const from = parseFrom(card.dataset.from);
      const { game: now, act: dispatch } = latest.current;
      const to = from && foundationFor(now, from);
      if (from && to) dispatch({ type: 'move', from, to });
    };

    table.addEventListener('pointerdown', onDown);
    table.addEventListener('pointermove', onMove);
    table.addEventListener('pointerup', onUp);
    table.addEventListener('pointercancel', onCancel);
    table.addEventListener('lostpointercapture', onCancel);
    table.addEventListener('dblclick', onDoubleClick);
    // A release or cancel outside the table ends the press there and then (the table's own
    // pointerup has already handled one inside it: it bubbles here after `onUp` cleared `drag`).
    window.addEventListener('pointerup', onCancel);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointerup', onCancel);
      window.removeEventListener('pointercancel', onCancel);
      if (drag) putDown(drag);
      table.removeEventListener('pointerdown', onDown);
      table.removeEventListener('pointermove', onMove);
      table.removeEventListener('pointerup', onUp);
      table.removeEventListener('pointercancel', onCancel);
      table.removeEventListener('lostpointercapture', onCancel);
      table.removeEventListener('dblclick', onDoubleClick);
    };
  }, [tableRef]);
}

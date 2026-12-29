/**
 * XP tooltips (#140): ONE layer for the whole app, mounted once in App. Any element with a
 * `data-tip` attribute gets the XP tooltip (pale yellow box, 1 px black border, black text in
 * the UI font, square corners). We never use `title=`: WebKit would draw its own macOS tooltip
 * on top of ours.
 *
 * Behaviour as XP's comctl32 tooltips (default timings at a 500 ms double-click time):
 * - appears after `TIP_DELAY_MS` of hovering, at the pointer, just below the cursor;
 * - moving to the next tipped element while one shows (or right after) swaps after
 *   `TIP_RESHOW_MS`;
 * - hides after `TIP_HIDE_MS`, on pointer leave, press, key, wheel or scroll; after that the
 *   same element shows no tip again until the pointer has left it;
 * - mouse only (XP shows no tooltip on keyboard focus). Screen readers get the same text from
 *   the element's own name or `aria-description`, so the layer itself is `aria-hidden`.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export const TIP_DELAY_MS = 500;
export const TIP_RESHOW_MS = 100;
export const TIP_HIDE_MS = 5000;
/** XP puts the box under the arrow cursor (its visible part is about 20 px tall). */
export const TIP_BELOW_PX = 20;

interface Shown {
  text: string;
  x: number;
  y: number;
}

function tipped(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest<HTMLElement>('[data-tip]');
  return el && (el.dataset.tip ?? '') !== '' ? el : null;
}

export function TooltipLayer() {
  const [shown, setShown] = useState<Shown | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let over: HTMLElement | null = null; // element under the pointer that has a tip
    let muted: HTMLElement | null = null; // no tip again until the pointer leaves it
    let visible = false;
    let hiddenAt = -Infinity; // when a visible tip last went away by moving on
    let pointer = { x: 0, y: 0 };
    let showTimer: number | undefined;
    let hideTimer: number | undefined;

    const clear = () => {
      window.clearTimeout(showTimer);
      window.clearTimeout(hideTimer);
      showTimer = undefined;
      hideTimer = undefined;
    };
    const hide = (moving: boolean) => {
      clear();
      if (visible && moving) hiddenAt = performance.now();
      visible = false;
      setShown(null);
    };
    const dismiss = () => {
      if (over) muted = over;
      hide(false);
    };
    const schedule = (el: HTMLElement) => {
      const quick = visible || performance.now() - hiddenAt < TIP_RESHOW_MS * 2;
      hide(true);
      showTimer = window.setTimeout(
        () => {
          const text = el.dataset.tip ?? '';
          if (!el.isConnected || text === '' || over !== el) return;
          visible = true;
          setShown({ text, x: pointer.x, y: pointer.y + TIP_BELOW_PX });
          hideTimer = window.setTimeout(dismiss, TIP_HIDE_MS);
        },
        quick ? TIP_RESHOW_MS : TIP_DELAY_MS,
      );
    };

    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      pointer = { x: e.clientX, y: e.clientY };
      const el = tipped(e.target);
      if (el === over) return;
      if (muted && muted !== el) muted = null;
      over = el;
      if (!el) hide(true);
      else if (el !== muted) schedule(el);
    };
    const onMove = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
    };
    const onOut = (e: PointerEvent) => {
      // Pointer left the window (no element under it any more).
      if (e.relatedTarget === null) {
        over = null;
        muted = null;
        hide(false);
      }
    };

    const opts = { capture: true, passive: true } as const;
    document.addEventListener('pointerover', onOver, opts);
    document.addEventListener('pointermove', onMove, opts);
    document.addEventListener('pointerout', onOut, opts);
    document.addEventListener('pointerdown', dismiss, opts);
    document.addEventListener('keydown', dismiss, opts);
    document.addEventListener('wheel', dismiss, opts);
    document.addEventListener('scroll', dismiss, opts);
    window.addEventListener('blur', dismiss);
    return () => {
      clear();
      document.removeEventListener('pointerover', onOver, opts);
      document.removeEventListener('pointermove', onMove, opts);
      document.removeEventListener('pointerout', onOut, opts);
      document.removeEventListener('pointerdown', dismiss, opts);
      document.removeEventListener('keydown', dismiss, opts);
      document.removeEventListener('wheel', dismiss, opts);
      document.removeEventListener('scroll', dismiss, opts);
      window.removeEventListener('blur', dismiss);
    };
  }, []);

  // Keep the whole box on screen: shift left at the right edge, go above the pointer at the
  // bottom edge (as XP does).
  // Written to the element directly: it is measured first, then placed and shown.
  useLayoutEffect(() => {
    const el = box.current;
    if (!shown || !el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(0, Math.min(shown.x, window.innerWidth - width));
    const top =
      shown.y + height > window.innerHeight
        ? Math.max(0, shown.y - TIP_BELOW_PX - height - 2)
        : shown.y;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = 'visible';
  }, [shown]);

  if (!shown) return null;
  return (
    <div
      ref={box}
      className="xp-tooltip"
      aria-hidden="true"
      // Measured hidden at the top-left corner (full width available), then placed.
      style={{ left: 0, top: 0, visibility: 'hidden' }}
    >
      {shown.text}
    </div>
  );
}

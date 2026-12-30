import { useEffect, useRef, type RefObject } from 'react';

/** What Tab can reach in a dialog (disabled controls and tabIndex -1 are skipped). */
const FOCUSABLE =
  'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [role="listbox"]';

/**
 * The modal behaviour of Add agent (#27), for New Project's two dialogs (#61): focus moves to
 * `first` on open and back to the opener on close, Tab and Shift+Tab wrap inside the dialog,
 * Esc = `onCancel` unless `locked` (while Hermes runs), and a press on the backdrop (the
 * dialog's parent) keeps focus in the dialog.
 */
export function useModal(
  ref: RefObject<HTMLElement | null>,
  first: RefObject<HTMLElement | null>,
  onCancel: () => void,
  locked: boolean,
) {
  // Read at close time; the opener is remembered once, on open.
  const firstRef = useRef(first);

  useEffect(() => {
    const back = document.activeElement;
    firstRef.current.current?.focus();
    return () => {
      if (!(back instanceof HTMLElement) || back === document.body || !back.isConnected) return;
      if (!back.matches(':disabled')) {
        back.focus();
        return;
      }
      // The opener is greyed now (Add... once every agent is listed): its dialog's list instead.
      const owner = back.closest('[role="dialog"]');
      const list = owner?.querySelector<HTMLElement>('[role="listbox"]');
      (list ?? owner?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: KeyboardEvent) {
      // Keys inside a dialog opened from this one (Add Agents) belong to that dialog.
      const owner =
        e.target instanceof Element
          ? e.target.closest('[role="dialog"], [role="alertdialog"]')
          : null;
      if (owner && owner !== el) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!locked) onCancel();
      } else if (e.key === 'Tab' && el) {
        const stops = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
          (node) => node.tabIndex >= 0 && node.getAttribute('aria-disabled') !== 'true',
        );
        const head = stops[0];
        const tail = stops[stops.length - 1];
        const at = document.activeElement;
        if (!head || !tail) {
          e.preventDefault();
        } else if (!(at instanceof Node) || !el.contains(at) || at === el) {
          e.preventDefault();
          (e.shiftKey ? tail : head).focus();
        } else if (e.shiftKey && at === head) {
          e.preventDefault();
          tail.focus();
        } else if (!e.shiftKey && at === tail) {
          e.preventDefault();
          head.focus();
        }
      }
    }
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [ref, onCancel, locked]);

  useEffect(() => {
    const backdrop = ref.current?.parentElement;
    if (!backdrop) return;
    function onMouseDown(e: MouseEvent) {
      if (e.target === backdrop) e.preventDefault();
    }
    backdrop.addEventListener('mousedown', onMouseDown);
    return () => backdrop.removeEventListener('mousedown', onMouseDown);
  }, [ref]);
}

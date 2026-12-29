import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';

export interface ContextMenuItem {
  label: string;
  onSelect: () => void;
  /** An on/off entry ("Show in Groups"): shown with a tick when on. */
  checked?: boolean;
}

const ITEM = '[role^="menuitem"]';

interface Props {
  /** Accessible name of the menu. */
  label: string;
  /** Top-left corner, relative to the nearest positioned ancestor. */
  at: { x: number; y: number };
  items: ContextMenuItem[];
  onClose: () => void;
  /** Focused again when Esc closes the menu (e.g. the right-clicked row). */
  returnFocus?: HTMLElement | null;
  /** Left/right arrow inside the menu (a menu bar opens its neighbour). */
  onArrow?: (step: 1 | -1) => void;
}

/**
 * The XP right-click menu (desktop, agent window chats), also the drop-down of Explorer menu
 * bars and ▾ buttons. First item focused on open, arrows
 * move, Esc, Tab or a press elsewhere closes it. Kept inside its positioned ancestor.
 */
export function ContextMenu({ label, at, items, onClose, returnFocus, onArrow }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  // Shift up/left when it would stick out of its container (a click near the bottom edge).
  useLayoutEffect(() => {
    const menu = ref.current;
    const box = menu?.offsetParent;
    if (!menu || !box) return;
    const x = Math.max(0, Math.min(at.x, box.clientWidth - menu.offsetWidth));
    const y = Math.max(0, Math.min(at.y, box.clientHeight - menu.offsetHeight));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
  }, [at]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(ITEM)?.focus();
  }, []);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        returnFocus?.focus();
      } else if (e.key === 'Tab') {
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, returnFocus]);

  function move(e: KeyboardEvent<HTMLDivElement>) {
    if (onArrow && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      onArrow(e.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>(ITEM)];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    all[(at + step + all.length) % all.length]?.focus();
  }

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      className="desktop-menu"
      style={{ left: at.x, top: at.y }}
      onKeyDown={move}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
          aria-checked={item.checked}
          tabIndex={-1}
          className="xp-plain desktop-menu__item"
          onClick={item.onSelect}
        >
          {item.checked && (
            <span className="desktop-menu__check" aria-hidden="true">
              ✓
            </span>
          )}
          {item.label}
        </button>
      ))}
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';

export interface ContextMenuItem {
  label: string;
  onSelect: () => void;
}

interface Props {
  /** Accessible name of the menu. */
  label: string;
  /** Top-left corner, relative to the nearest positioned ancestor. */
  at: { x: number; y: number };
  items: ContextMenuItem[];
  onClose: () => void;
  /** Focused again when Esc closes the menu (e.g. the right-clicked row). */
  returnFocus?: HTMLElement | null;
}

/**
 * The XP right-click menu (desktop, agent window chats). First item focused on open, arrows
 * move, Esc, Tab or a press elsewhere closes it. Kept inside its positioned ancestor.
 */
export function ContextMenu({ label, at, items, onClose, returnFocus }: Props) {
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
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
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
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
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
          role="menuitem"
          tabIndex={-1}
          className="xp-plain desktop-menu__item"
          onClick={item.onSelect}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

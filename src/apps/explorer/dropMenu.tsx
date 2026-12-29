/**
 * Drop-downs of Explorer windows (#50): menu bar menus and "… ▾" buttons, all on the shared
 * `ContextMenu` (#42).
 */
import { useCallback, useRef, useState, type PointerEvent } from 'react';
import { ContextMenu, type ContextMenuItem } from '../../shell/ContextMenu';

/** Where a drop-down opens: under `anchor`, relative to its Explorer window (or the agent
 * window, whose menu bar is the same `MenuBar`, #62). */
function below(anchor: HTMLElement): { x: number; y: number } {
  const box = anchor.closest('.explorer, .agent-window')?.getBoundingClientRect();
  const r = anchor.getBoundingClientRect();
  return { x: r.left - (box?.left ?? 0), y: r.bottom - (box?.top ?? 0) };
}

interface OpenMenu {
  anchor: HTMLElement;
  items: ContextMenuItem[];
}

/**
 * One drop-down at a time: `open(anchor, items)` shows the shared ContextMenu under `anchor`;
 * picking an item closes it first. Put `render()` anywhere inside the window (the menu
 * positions itself against `.explorer`); `onArrow` = ←/→ inside the menu.
 */
export function useDropMenu(label: string) {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const open = useCallback(
    (anchor: HTMLElement, items: ContextMenuItem[]) => setMenu({ anchor, items }),
    [],
  );
  const render = (onArrow?: (step: 1 | -1) => void) =>
    menu && (
      <ContextMenu
        // Another menu (menu bar ←/→) focuses its own first item.
        key={menu.items.map((i) => i.label).join('|')}
        label={label}
        at={below(menu.anchor)}
        items={menu.items.map((item) => ({
          ...item,
          onSelect: () => {
            setMenu(null);
            item.onSelect();
          },
        }))}
        onClose={close}
        returnFocus={menu.anchor}
        onArrow={onArrow}
      />
    );
  return { open, close, anchor: menu?.anchor ?? null, render };
}

/**
 * A press on the button whose menu is open closes it (ContextMenu's outside press) and must
 * not open it again on the click that follows.
 */
export function useToggleGuard(anchor: HTMLElement | null) {
  const wasOpen = useRef(false);
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      wasOpen.current = anchor === e.currentTarget;
    },
    /** True when this click should only close. */
    consume: () => {
      const closing = wasOpen.current;
      wasOpen.current = false;
      return closing;
    },
  };
}

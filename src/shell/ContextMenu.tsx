import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { iconUrl, type IconName } from '../icons';

export interface ContextMenuItem {
  /** Unique key when labels can repeat (a Back menu can list one folder name twice). */
  id?: string;
  label: string;
  /** Not needed for an item with a `submenu` / `loadSubmenu` (choosing it opens the fly-out). */
  onSelect?: () => void;
  /** An on/off entry ("Show in Groups"): shown with a tick when on. */
  checked?: boolean;
  /** With `checked`: one of a group of choices (Icons / List / Details), shown with a dot. */
  radio?: boolean;
  /** Grey text in the right-hand column ("F5"); also `aria-keyshortcuts`. */
  shortcut?: string;
  /** Greyed, can't be chosen (e.g. Restore on a window that is already restored). */
  disabled?: boolean;
  /** The menu's default command, drawn bold as in XP (Close in the system menu). */
  isDefault?: boolean;
  /** XP menu line above this item. */
  separatorBefore?: boolean;
  /** A 16 px icon at the left (Start menu All Programs). */
  icon?: IconName;
  /** A fly-out (▸) opened by hover, click, Enter or →; ← or Esc goes back. */
  submenu?: ContextMenuItem[];
  /** A fly-out read when it opens (from Hermes); null or empty = nothing to show. */
  loadSubmenu?: () => Promise<ContextMenuItem[] | null>;
}

const ITEM = '[role^="menuitem"]';
/** XP's menu show delay: hovering an item with a fly-out opens it after this long. */
export const SUBMENU_DELAY_MS = 300;

/** Items that belong to this menu, not to a fly-out inside it. */
function ownItems(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>(ITEM)].filter(
    (el) => el.closest('[role="menu"]') === menu,
  );
}

/** Up/Down/Home/End over `menu`'s own items; works with focus on the menu itself. */
function moveFocus(menu: HTMLElement, key: string): boolean {
  const all = ownItems(menu);
  if (all.length === 0) return false;
  const at = all.indexOf(document.activeElement as HTMLElement);
  let to: number;
  if (key === 'ArrowDown') to = at < 0 ? 0 : (at + 1) % all.length;
  else if (key === 'ArrowUp') to = at < 0 ? all.length - 1 : (at - 1 + all.length) % all.length;
  else if (key === 'Home') to = 0;
  else if (key === 'End') to = all.length - 1;
  else return false;
  all[to]?.focus();
  return true;
}

/** Focus on open: the first item (keyboard open) or the menu box (mouse open, no highlight). */
function focusOnOpen(menu: HTMLElement | null, focusFirst: boolean) {
  if (focusFirst) menu?.querySelector<HTMLElement>(ITEM)?.focus();
  else menu?.focus();
}

interface ListProps {
  label: string;
  items: ContextMenuItem[];
  menuRef: RefObject<HTMLDivElement | null>;
  className: string;
  style?: CSSProperties;
  id?: string;
  /** Fly-outs: ← / Esc close this list (the owner focuses its parent item again). */
  onBack?: () => void;
  onArrow?: (step: 1 | -1) => void;
}

/**
 * One menu box (a right-click menu or a fly-out). Items with a `submenu` render their own
 * fly-out: hover opens it after `SUBMENU_DELAY_MS`, click opens it at once, → opens it with
 * its first item focused.
 */
export function MenuList({
  label,
  items,
  menuRef,
  className,
  style,
  id,
  onBack,
  onArrow,
}: ListProps) {
  const [open, setOpen] = useState<{ index: number; byKey: boolean } | null>(null);
  const timer = useRef(0);
  const parents = useRef<(HTMLButtonElement | null)[]>([]);
  const [loaded, setLoaded] = useState<Record<number, ContextMenuItem[]>>({});
  const asking = useRef(new Set<number>());

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const hasSub = (item: ContextMenuItem | undefined) =>
    Boolean(item && !item.disabled && (item.submenu || item.loadSubmenu));

  /** Opens entry `index`'s fly-out; a `loadSubmenu` is read once, one read at a time. */
  function openAt(index: number | null, byKey: boolean) {
    setOpen(index === null ? null : { index, byKey });
    const item = index === null ? undefined : items[index];
    if (index === null || !item?.loadSubmenu || loaded[index] || asking.current.has(index)) {
      return;
    }
    asking.current.add(index);
    void item.loadSubmenu().then((list) => {
      asking.current.delete(index);
      if (list && list.length > 0) setLoaded((l) => ({ ...l, [index]: list }));
    });
  }

  function later(index: number | null) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => openAt(index, false), SUBMENU_DELAY_MS);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const menu = e.currentTarget;
    if (moveFocus(menu, e.key)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const index = ownItems(menu).indexOf(document.activeElement as HTMLElement);
    const item = index >= 0 ? items[index] : undefined;
    if (e.key === 'ArrowRight' && hasSub(item)) {
      e.preventDefault();
      e.stopPropagation();
      window.clearTimeout(timer.current);
      openAt(index, true);
      return;
    }
    if (onBack && (e.key === 'ArrowLeft' || e.key === 'Escape')) {
      e.preventDefault();
      e.stopPropagation();
      onBack();
      return;
    }
    if (onArrow && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      onArrow(e.key === 'ArrowRight' ? 1 : -1);
    }
  }

  return (
    <div
      ref={menuRef}
      id={id}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      className={className}
      style={style}
      onKeyDown={onKeyDown}
    >
      {items.map((item, index) => {
        const isSub = Boolean(item.submenu || item.loadSubmenu);
        const sub = item.submenu ?? loaded[index];
        const isOpen = open?.index === index && isSub;
        const role =
          item.checked === undefined
            ? 'menuitem'
            : item.radio
              ? 'menuitemradio'
              : 'menuitemcheckbox';
        const button = (
          <button
            ref={(el) => {
              parents.current[index] = el;
            }}
            type="button"
            role={role}
            aria-checked={item.checked}
            aria-disabled={item.disabled || undefined}
            aria-haspopup={isSub ? 'menu' : undefined}
            aria-expanded={isSub ? isOpen : undefined}
            aria-keyshortcuts={item.shortcut}
            tabIndex={-1}
            className={`xp-plain desktop-menu__item${isSub ? ' desktop-menu__item--sub' : ''}${
              isOpen ? ' desktop-menu__item--open' : ''
            }${item.isDefault ? ' desktop-menu__item--default' : ''}`}
            onPointerEnter={(e) => {
              // Hovering moves the keyboard position too (XP): ↓ goes on from this item.
              e.currentTarget.focus();
              later(hasSub(item) ? index : null);
            }}
            onClick={(e) => {
              if (item.disabled) return;
              if (isSub) {
                window.clearTimeout(timer.current);
                // Enter/Space on a focused item is a click with detail 0: a key open.
                openAt(index, e.detail === 0);
                return;
              }
              item.onSelect?.();
            }}
          >
            {item.checked && (
              <span className="desktop-menu__check" aria-hidden="true">
                {item.radio ? '●' : '✓'}
              </span>
            )}
            {item.icon && (
              <img
                className="desktop-menu__icon"
                src={iconUrl(item.icon, 16)}
                alt=""
                width={16}
                height={16}
              />
            )}
            {item.label}
            {item.shortcut && (
              <span className="desktop-menu__shortcut" aria-hidden="true">
                {item.shortcut}
              </span>
            )}
          </button>
        );
        return (
          <div key={item.id ?? item.label} className="desktop-menu__entry">
            {item.separatorBefore && <div role="separator" className="desktop-menu__sep" />}
            {isSub ? (
              <div className="desktop-menu__sub">
                {button}
                {isOpen && sub && (
                  <Flyout
                    label={item.label}
                    items={sub}
                    focusFirst={open.byKey}
                    keepOpen={() => window.clearTimeout(timer.current)}
                    onBack={() => {
                      setOpen(null);
                      parents.current[index]?.focus();
                    }}
                  />
                )}
              </div>
            ) : (
              button
            )}
          </div>
        );
      })}
    </div>
  );
}

interface FlyoutProps {
  label: string;
  items: ContextMenuItem[];
  focusFirst: boolean;
  /** The pointer reached the fly-out: cancel a pending close from its parent menu. */
  keepOpen: () => void;
  onBack: () => void;
}

/** A fly-out to the right of its parent item; flips left / moves up to stay on the desktop. */
function Flyout({ label, items, focusFirst, keepOpen, onBack }: FlyoutProps) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(focusFirst);

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const screen = menu.closest('.desktop-screen') ?? document.documentElement;
    const bounds = screen.getBoundingClientRect();
    const taskbar = screen.querySelector<HTMLElement>('.taskbar')?.offsetHeight ?? 0;
    const r = menu.getBoundingClientRect();
    if (bounds.width > 0 && r.right > bounds.right) menu.classList.add('desktop-menu--flip');
    const overflow = r.bottom - (bounds.bottom - taskbar);
    if (bounds.height > 0 && overflow > 0) {
      menu.style.top = `${-3 - Math.min(overflow, r.top - bounds.top)}px`;
    }
  }, []);

  useEffect(() => focusOnOpen(ref.current, first.current), []);

  return (
    <div onPointerEnter={keepOpen}>
      <MenuList
        label={label}
        items={items}
        menuRef={ref}
        className="desktop-menu desktop-menu--flyout"
        onBack={onBack}
      />
    </div>
  );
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
  /** Left/right arrow inside the menu (a menu bar opens its neighbour). */
  onArrow?: (step: 1 | -1) => void;
  /**
   * `true` (default): the first item is focused (keyboard open, Shift+F10). `false`: XP's
   * mouse open, nothing highlighted until the pointer or an arrow key moves.
   */
  focusFirst?: boolean;
  /** `at` is the bottom-left corner (a menu opened from the taskbar grows upwards). */
  above?: boolean;
  className?: string;
}

/**
 * The XP right-click menu (desktop, taskbar buttons, agent window chats), also the drop-down
 * of Explorer menu bars and ▾ buttons. Arrows move, → / ← open and close fly-outs, Esc, Tab or
 * a press elsewhere closes it. Kept inside its positioned ancestor.
 */
export function ContextMenu({
  label,
  at,
  items,
  onClose,
  returnFocus,
  onArrow,
  focusFirst = true,
  above = false,
  className,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(focusFirst);

  // Shift up/left when it would stick out of its container (a click near the bottom edge).
  useLayoutEffect(() => {
    const menu = ref.current;
    const box = menu?.offsetParent;
    if (!menu || !box) return;
    const top = above ? at.y - menu.offsetHeight : at.y;
    const x = Math.max(0, Math.min(at.x, box.clientWidth - menu.offsetWidth));
    const y = Math.max(0, Math.min(top, box.clientHeight - menu.offsetHeight));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
  }, [at, above]);

  useEffect(() => focusOnOpen(ref.current, first.current), []);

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

  return (
    <MenuList
      label={label}
      items={items}
      menuRef={ref}
      className={`desktop-menu${className ? ` ${className}` : ''}`}
      style={{ left: at.x, top: at.y }}
      onArrow={onArrow}
    />
  );
}

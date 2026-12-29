/**
 * The Explorer-style window shared by the project folder (#29) and My Computer (#30):
 * menu bar band, Standard Buttons toolbar and Address band (#64), task pane, a list view
 * (Icons / List / Details, with XP "Show in Groups" headers) and the status bar with the
 * connection's Hermes version. Every drop-down is the shared `ContextMenu` (#42).
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { iconUrl, type IconName } from '../../icons';
import { ContextMenu, type ContextMenuItem } from '../../shell/ContextMenu';
import { isDeleteKey } from '../deleteChat/deleteChatContext';
import { useDropMenu, useToggleGuard } from './dropMenu';
import { navKey, type NavKey } from './navigation';
import { Grip } from './Toolbar';
import type { VersionState } from './useHermesVersion';
import { described } from '../../shell/described';

interface ExplorerProps {
  /** XP menu bar (File / Edit / View / Help), above the toolbar. */
  menuBar?: ReactNode;
  /** The `<Toolbar>` band. */
  toolbar: ReactNode;
  /** The `<AddressBar>` band. */
  address: ReactNode;
  /** Left task pane (`<TaskBox>`es). */
  tasks: ReactNode;
  children: ReactNode;
  status: ReactNode;
  /** Option+←/→, Backspace, F5 anywhere in the window (never while typing in a field). */
  onNavKey?: (key: NavKey) => void;
  /** Right-click on the empty list area. */
  bodyMenu?: ContextMenuItem[];
  /** Where the window is (any string that changes with each navigation). */
  place?: string;
  /** After a navigation, the row (`DetailsRow.key`) to focus: the folder we came from. */
  focusRow?: string | null;
}

export function Explorer({
  menuBar,
  toolbar,
  address,
  tasks,
  children,
  status,
  onNavKey,
  bodyMenu,
  place,
  focusRow,
}: ExplorerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const shownPlace = useRef(place);
  const focusPending = useRef(false);

  // A navigation removes the focused row (double-click, Enter, Backspace) or the Address box
  // (it is rebuilt per place), and focus would fall to the page, where Backspace, Option+←/→
  // and F5 reach nothing. XP keeps focus in the list: hold it on the list box now, then on the
  // folder we came from (or the first row) once the new rows are there. Focus that is still
  // on a toolbar button stays there, unless the navigation disabled it (Back at the start):
  // the browser takes focus off a disabled button a moment later.
  useEffect(() => {
    if (shownPlace.current === place) return;
    shownPlace.current = place;
    const root = ref.current;
    const body = bodyRef.current;
    if (!root || !body) return;
    const active = document.activeElement;
    const lost =
      !active ||
      active === document.body ||
      !root.contains(active) ||
      active.matches(':disabled') ||
      active.closest('.explorer__address') !== null;
    if (!lost) return;
    body.focus();
    focusPending.current = true;
  });

  // Runs after every render: the new place's rows may come later (a folder being read).
  useEffect(() => {
    if (!focusPending.current) return;
    const body = bodyRef.current;
    if (!body || document.activeElement !== body) {
      focusPending.current = false;
      return;
    }
    const rows = [...body.querySelectorAll<HTMLElement>('.explorer__row')];
    const target = rows.find((r) => r.dataset.rowKey === focusRow) ?? rows[0];
    if (!target) return;
    focusPending.current = false;
    target.focus();
  });

  // Native listeners: jsx-a11y does not allow key/menu handlers on a plain container.
  useEffect(() => {
    const root = ref.current;
    if (!root || !onNavKey) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const key = navKey(e);
      if (!key || e.defaultPrevented) return;
      e.preventDefault();
      onNavKey(key);
    };
    root.addEventListener('keydown', onKey);
    return () => root.removeEventListener('keydown', onKey);
  }, [onNavKey]);

  useEffect(() => {
    const body = bodyRef.current;
    const root = ref.current;
    if (!body || !root || !bodyMenu) return;
    const onMenu = (e: MouseEvent) => {
      if ((e.target as Element).closest('.explorer__row')) return;
      e.preventDefault();
      const box = root.getBoundingClientRect();
      setMenuAt({ x: e.clientX - box.left, y: e.clientY - box.top });
    };
    body.addEventListener('contextmenu', onMenu);
    return () => body.removeEventListener('contextmenu', onMenu);
  }, [bodyMenu]);

  return (
    <div className="explorer" ref={ref}>
      {menuBar}
      {toolbar}
      {address}
      <div className="explorer__main">
        <div className="explorer__tasks">{tasks}</div>
        {/* tabIndex -1: holds the focus between two places (see above), never a Tab stop. */}
        <div className="explorer__body" ref={bodyRef} tabIndex={-1}>
          {children}
        </div>
      </div>
      {status}
      {menuAt && bodyMenu && (
        <ContextMenu
          label="Folder"
          at={menuAt}
          items={closingFirst(bodyMenu, closeMenu)}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}

function closingFirst(items: ContextMenuItem[], close: () => void): ContextMenuItem[] {
  return items.map((item) => ({
    ...item,
    submenu: item.submenu && closingFirst(item.submenu, close),
    loadSubmenu:
      item.loadSubmenu &&
      (async () => {
        const list = await item.loadSubmenu?.();
        return list ? closingFirst(list, close) : null;
      }),
    onSelect:
      item.onSelect &&
      (() => {
        close();
        item.onSelect?.();
      }),
  }));
}

export interface MenuSpec {
  label: string;
  items: ContextMenuItem[];
}

/**
 * XP menu bar, drawn as a band with a grip. Keyboard: one Tab stop; ←/→ move between menus
 * (and switch the open one), Enter, Space or ↓ open, ↑/↓ inside, Esc closes back to the
 * menu's name. Menus without entries are left out.
 */
export function MenuBar({ menus }: { menus: MenuSpec[] }) {
  const shown = menus.filter((m) => m.items.length > 0);
  const [current, setCurrent] = useState(0);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const menu = useDropMenu(shown[openIndex ?? 0]?.label ?? 'Menu');
  const guard = useToggleGuard(menu.anchor);

  function wrap(i: number) {
    return (i + shown.length) % shown.length;
  }

  /** The bar's menu names, found from any of them. */
  function namesBeside(el: Element | null): HTMLElement[] {
    const bar = el?.closest('[role="menubar"]');
    return bar ? [...bar.querySelectorAll<HTMLElement>(':scope > [role="menuitem"]')] : [];
  }

  function openAt(i: number, from: Element | null) {
    const at = wrap(i);
    const button = namesBeside(from)[at];
    const spec = shown[at];
    if (!button || !spec) return;
    setCurrent(at);
    setOpenIndex(at);
    menu.open(button, spec.items);
  }

  function keyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = wrap(i + (e.key === 'ArrowRight' ? 1 : -1));
      setCurrent(next);
      namesBeside(e.currentTarget)[next]?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      openAt(i, e.currentTarget);
    }
  }

  // The menu closed (pick, Esc, outside press): nothing open any more.
  const open = menu.anchor === null ? null : openIndex;

  return (
    <div className="explorer__menubar xp-band xp-band--menu" role="menubar" aria-label="Menu bar">
      <Grip />
      {shown.map((m, i) => (
        <button
          key={m.label}
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open === i}
          tabIndex={i === current ? 0 : -1}
          className={`xp-plain explorer__menubar-item${open === i ? ' explorer__menubar-item--open' : ''}`}
          onPointerDown={guard.onPointerDown}
          onClick={(e) => {
            if (guard.consume()) return;
            if (open === i) menu.close();
            else openAt(i, e.currentTarget);
          }}
          // XP: with a menu open, pointing at another name switches to it; closed, hover opens nothing.
          onPointerEnter={(e) => {
            if (open !== null && open !== i) openAt(i, e.currentTarget);
          }}
          onKeyDown={(e) => keyDown(e, i)}
        >
          {m.label}
        </button>
      ))}
      {menu.render((step) => {
        if (open !== null) openAt(open + step, menu.anchor);
      })}
    </div>
  );
}

/** One box of the task pane ("Project tasks", "Details", ...). XP's round chevron button at
 * the right of the header collapses the box with a slide (A-4, #65). */
export function TaskBox({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  return (
    <section
      className={`explorer__task-box${open ? '' : ' explorer__task-box--closed'}`}
      aria-label={title}
    >
      <h2 className="explorer__task-title">
        <span className="explorer__task-name">{title}</span>
        <button
          type="button"
          className="xp-plain explorer__task-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={open ? `Hide ${title}` : `Show ${title}`}
          data-tip={open ? 'Hide' : 'Show'}
          onClick={() => setOpen((o) => !o)}
        />
      </h2>
      <div className="explorer__task-slide" id={bodyId} inert={!open}>
        <div className="explorer__task-body">{children}</div>
      </div>
    </section>
  );
}

/** XP's diagonal size grip at the right end of a status bar. Drawing only: the window
 * manager's own bottom-right resize handle lies over it (A-8, #65). */
export function SizeGrip() {
  return <span className="xp-size-grip" aria-hidden="true" />;
}

interface TaskLinkProps {
  icon: IconName;
  children: ReactNode;
  onClick: (button: HTMLButtonElement) => void;
  disabled?: boolean;
  title?: string;
  /** Opens a menu (Start a new chat here). */
  menu?: boolean;
}

/** A task pane item: 16 px icon and a plain verb phrase (spec "Where our own actions go"). */
export function TaskLink({ icon, children, onClick, disabled, title, menu }: TaskLinkProps) {
  return (
    <button
      type="button"
      className="xp-plain explorer__task"
      aria-haspopup={menu ? 'menu' : undefined}
      disabled={disabled}
      data-tip={title}
      {...described(title)}
      onClick={(e) => onClick(e.currentTarget)}
    >
      <img src={iconUrl(icon, 16)} alt="" width={16} height={16} draggable={false} />
      <span>{children}</span>
    </button>
  );
}

interface StatusBarProps {
  /** Joined with " · "; empty ones are left out. */
  parts: (string | null | false | undefined)[];
  /** From the window's one `useConnectionInfo` / `useHermesVersion`. */
  version: VersionState;
}

/** Every Explorer window's status bar: item count, "Also called" names, Hermes version. */
export function ExplorerStatusBar({ parts, version }: StatusBarProps) {
  const text =
    version.status === 'known'
      ? version.version
      : version.status === 'asking'
        ? 'Hermes version: asking…'
        : 'Hermes version: not known';
  return (
    <div className="explorer__status xp-statusbar">
      <p className="explorer__status-main" role="status">
        {parts.filter(Boolean).join(' · ')}
      </p>
      <p
        className="explorer__status-version"
        data-tip="hermes --version"
        {...described('hermes --version')}
      >
        {text}
      </p>
      <SizeGrip />
    </div>
  );
}

export interface DetailsRow {
  key: string;
  icon: IconName;
  name: string;
  /** The other columns, in order. */
  cells: string[];
  /** Tooltip; defaults to the name. */
  title?: string;
  /** Greyed (still listed). */
  dim?: boolean;
  /** Without groups, rows with a value come first, highest first (chats: last active). */
  order?: number | null;
  /** A folder: listed before the other rows in every arrangement and without groups (XP). */
  folder?: boolean;
  /** Double-click or Enter. */
  open: () => void;
  /** Right-click, Shift+F10 or the context-menu key: this row's menu (chats, #131); `el` is the
   * row element (a dialog opened from the menu returns focus there). */
  menu?: (el: HTMLElement) => ContextMenuItem[];
  /** The Delete key on the row (chats: Confirm Chat Delete, #131). A row with it is a chat row
   * (`data-chat-row`): after a delete, focus moves to its neighbour. */
  onDelete?: (el: HTMLElement) => void;
}

export interface DetailsGroup {
  key: string;
  /** No title: rows without a group header (a plain folder listing). */
  title?: string;
  /** After the title, e.g. "3 chats". */
  note?: string;
  rows: DetailsRow[];
}

/** XP's Views (#64): Thumbnails and Tiles are left out (spec part 1). */
export type ViewMode = 'icons' | 'list' | 'details';

interface DetailsProps {
  /** Unique per window (header ids). */
  id: string;
  /** Name first, then one per `DetailsRow.cells` entry (the CSS grid has four columns). */
  columns: string[];
  groups: DetailsGroup[];
  /** Shown when there are no rows. */
  empty?: string;
  /** The selected row (reported on click or focus). */
  onSelect?: (row: DetailsRow) => void;
  /** Default Details. */
  view?: ViewMode;
}

/** XP list view with "Show in Groups": click or focus selects, double-click or Enter opens.
 * Icons = 32 px icons with the name under them; List = 16 px icon + name in columns that flow
 * top to bottom; Details = one row per item with columns. */
export function DetailsView({
  id,
  columns,
  groups,
  empty,
  onSelect,
  view = 'details',
}: DetailsProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null);
  const closeRowMenu = useCallback(() => setRowMenu(null), []);
  const rows = groups.reduce((n, g) => n + g.rows.length, 0);

  /** A row's menu at the pointer, or under the row (keyboard), inside `.explorer`. */
  function openRowMenu(row: DetailsRow, el: HTMLElement, point?: { x: number; y: number }) {
    const box = el.closest('.explorer')?.getBoundingClientRect();
    if (!box || !row.menu) return;
    const rect = el.getBoundingClientRect();
    const x = (point?.x ?? rect.left + 24) - box.left;
    const y = (point?.y ?? rect.bottom) - box.top;
    setRowMenu({ label: row.name, items: row.menu(el), at: { x, y }, el });
  }

  const details = view === 'details';
  return (
    <div className={`explorer__details explorer__details--${view}`}>
      {details && (
        <div className="explorer__cols" aria-hidden="true">
          {columns.map((c) => (
            <span key={c} className="explorer__col">
              {c}
            </span>
          ))}
        </div>
      )}
      {rows === 0 && empty && <p className="explorer__empty">{empty}</p>}
      {groups.map((g) => {
        const headId = `${id}-g-${g.key}`;
        const list = (
          <ul
            aria-labelledby={g.title ? headId : undefined}
            aria-label={g.title ? undefined : 'Items'}
          >
            {g.rows.map((row) => {
              const key = `${g.key}/${row.key}`;
              const select = () => {
                setSelected(key);
                onSelect?.(row);
              };
              const cls = [
                'xp-plain',
                'explorer__row',
                selected === key ? 'explorer__row--selected' : '',
                row.dim ? 'explorer__row--dim' : '',
              ].join(' ');
              const size = view === 'icons' ? 32 : 16;
              return (
                <li key={row.key}>
                  <button
                    type="button"
                    className={cls.trim()}
                    data-row-key={row.key}
                    data-chat-row={row.onDelete ? '' : undefined}
                    data-tip={row.title ?? row.name}
                    {...described(row.title)}
                    onClick={select}
                    onFocus={select}
                    onDoubleClick={row.open}
                    onContextMenu={(e) => {
                      if (!row.menu) return;
                      e.preventDefault();
                      select();
                      // A context menu from the keyboard has no pointer position.
                      const fromKeys = e.clientX === 0 && e.clientY === 0;
                      openRowMenu(
                        row,
                        e.currentTarget,
                        fromKeys ? undefined : { x: e.clientX, y: e.clientY },
                      );
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        row.open();
                      } else if (row.onDelete && isDeleteKey(e)) {
                        e.preventDefault();
                        row.onDelete(e.currentTarget);
                      } else if (
                        row.menu &&
                        (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))
                      ) {
                        e.preventDefault();
                        openRowMenu(row, e.currentTarget);
                      }
                    }}
                  >
                    <span className="explorer__name">
                      <img
                        src={iconUrl(row.icon, size)}
                        alt=""
                        width={size}
                        height={size}
                        draggable={false}
                      />
                      <span className="explorer__name-text">{row.name}</span>
                    </span>
                    {details &&
                      row.cells.map((c, i) => (
                        // Positional cells; the leading space keeps the button's name readable.
                        <span key={i}> {c}</span>
                      ))}
                  </button>
                </li>
              );
            })}
          </ul>
        );
        if (!g.title) return <div key={g.key}>{list}</div>;
        return (
          <section key={g.key} className="explorer__group" aria-labelledby={headId}>
            {/* XP group header (A-5, #65): the name only (the status bar counts), over a
                fading line. `note` stays as the tooltip. */}
            <h2
              className="explorer__group-title"
              id={headId}
              data-tip={g.note}
              {...described(g.note)}
            >
              {g.title}
            </h2>
            {list}
          </section>
        );
      })}
      {rowMenu && (
        <ContextMenu
          label={rowMenu.label}
          at={rowMenu.at}
          returnFocus={rowMenu.el}
          items={closingFirst(rowMenu.items, closeRowMenu)}
          onClose={closeRowMenu}
        />
      )}
    </div>
  );
}

interface RowMenu {
  label: string;
  items: ContextMenuItem[];
  at: { x: number; y: number };
  el: HTMLElement;
}

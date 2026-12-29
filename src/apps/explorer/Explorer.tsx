/**
 * The Explorer-style window shared by the project folder (#29) and My Computer (#30):
 * menu bar (optional), toolbar, address bar, task pane, a details view with XP "Show in
 * Groups" headers and the status bar with the connection's Hermes version. Every drop-down
 * (menu bar, ▾ buttons) is the shared `ContextMenu` (#42).
 */
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { iconUrl, type IconName } from '../../icons';
import type { ContextMenuItem } from '../../shell/ContextMenu';
import { useDropMenu, useToggleGuard } from './dropMenu';
import type { VersionState } from './useHermesVersion';

interface ExplorerProps {
  /** XP menu bar (File / Edit / View / Help), above the toolbar. */
  menuBar?: ReactNode;
  toolbar: ReactNode;
  /** Address bar text, e.g. "Desktop ▸ bakery-site". */
  address: string;
  /** Left task pane (`<TaskBox>`es). */
  tasks: ReactNode;
  children: ReactNode;
  status: ReactNode;
}

export function Explorer({ menuBar, toolbar, address, tasks, children, status }: ExplorerProps) {
  return (
    <div className="explorer">
      {menuBar}
      <div className="explorer__toolbar">{toolbar}</div>
      <p className="explorer__address">
        <span className="explorer__address-label">Address</span>
        <span className="explorer__address-text">{address}</span>
      </p>
      <div className="explorer__main">
        <div className="explorer__tasks">{tasks}</div>
        <div className="explorer__body">{children}</div>
      </div>
      {status}
    </div>
  );
}

interface DropButtonProps {
  /** Button text, e.g. "Views: Details ▾". */
  children: ReactNode;
  /** Accessible name of the menu. */
  menuLabel: string;
  /** The entries; or `load` when they come from Hermes on open (null = do not open). */
  items?: ContextMenuItem[];
  load?: () => Promise<ContextMenuItem[] | null>;
  disabled?: boolean;
}

/** Toolbar "… ▾" button: click, Enter, Space or ↓ opens its menu under it. */
export function DropButton({ children, menuLabel, items, load, disabled }: DropButtonProps) {
  const menu = useDropMenu(menuLabel);
  const guard = useToggleGuard(menu.anchor);
  const isOpen = menu.anchor !== null;
  // One `load` at a time: a double click while Hermes answers must not ask twice.
  const loading = useRef(false);

  async function show(button: HTMLElement) {
    if (!load) {
      if (items && items.length > 0) menu.open(button, items);
      return;
    }
    if (loading.current) return;
    loading.current = true;
    try {
      const list = await load();
      if (list && list.length > 0) menu.open(button, list);
    } finally {
      loading.current = false;
    }
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        disabled={disabled}
        onPointerDown={guard.onPointerDown}
        onClick={(e) => {
          if (guard.consume()) return;
          if (isOpen) menu.close();
          else void show(e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown') return;
          e.preventDefault();
          void show(e.currentTarget);
        }}
      >
        {children}
      </button>
      {menu.render()}
    </>
  );
}

export interface MenuSpec {
  label: string;
  items: ContextMenuItem[];
}

/**
 * XP menu bar. Keyboard: one Tab stop; ←/→ move between menus (and switch the open one),
 * Enter, Space or ↓ open, ↑/↓ inside, Esc closes back to the menu's name. Menus without
 * entries are left out.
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
    <div className="explorer__menubar" role="menubar" aria-label="Menu bar">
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

/** One box of the task pane ("Project tasks", "Details", ...). */
export function TaskBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="explorer__task-box" aria-label={title}>
      <h2 className="explorer__task-title">{title}</h2>
      <div className="explorer__task-body">{children}</div>
    </section>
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
    <div className="explorer__status">
      <p className="explorer__status-main" role="status">
        {parts.filter(Boolean).join(' · ')}
      </p>
      <p className="explorer__status-version" title="hermes --version">
        {text}
      </p>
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
  /** Double-click or Enter. */
  open: () => void;
}

export interface DetailsGroup {
  key: string;
  /** No title: rows without a group header (a plain folder listing). */
  title?: string;
  /** After the title, e.g. "3 chats". */
  note?: string;
  rows: DetailsRow[];
}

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
}

/** XP details view with "Show in Groups": click or focus selects, double-click or Enter opens. */
export function DetailsView({ id, columns, groups, empty, onSelect }: DetailsProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const rows = groups.reduce((n, g) => n + g.rows.length, 0);
  return (
    <div className="explorer__details">
      <div className="explorer__cols" aria-hidden="true">
        {columns.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </div>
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
              return (
                <li key={row.key}>
                  <button
                    type="button"
                    className={cls.trim()}
                    title={row.title ?? row.name}
                    onClick={select}
                    onFocus={select}
                    onDoubleClick={row.open}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        row.open();
                      }
                    }}
                  >
                    <span className="explorer__name">
                      <img src={iconUrl(row.icon, 16)} alt="" width={16} height={16} />
                      <span className="explorer__name-text">{row.name}</span>
                    </span>
                    {row.cells.map((c, i) => (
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
            <h2 className="explorer__group-title" id={headId}>
              {g.title}
              {g.note && <span className="explorer__group-note"> · {g.note}</span>}
            </h2>
            {list}
          </section>
        );
      })}
    </div>
  );
}

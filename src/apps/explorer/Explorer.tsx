/**
 * The Explorer-style window shared by the project folder (#29) and later My Computer (#30):
 * toolbar, address bar, task pane, a details view with XP "Show in Groups" headers and the
 * status bar with the connection's Hermes version.
 */
import { useState, type ReactNode } from 'react';
import { iconUrl, type IconName } from '../../icons';
import { useHermesVersion } from './useHermesVersion';

interface ExplorerProps {
  toolbar: ReactNode;
  /** Address bar text, e.g. "Desktop ▸ bakery-site". */
  address: string;
  /** Left task pane (`<TaskBox>`es). */
  tasks: ReactNode;
  children: ReactNode;
  status: ReactNode;
}

export function Explorer({ toolbar, address, tasks, children, status }: ExplorerProps) {
  return (
    <div className="explorer">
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
  connectionId: string;
}

/** Every Explorer window's status bar: item count, "Also called" names, Hermes version. */
export function ExplorerStatusBar({ parts, connectionId }: StatusBarProps) {
  const version = useHermesVersion(connectionId);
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

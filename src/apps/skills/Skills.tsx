import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { hermes, THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { iconUrl } from '../../icons';
import type { AppProps } from '../types';
import { AddSkills } from './AddSkills';
import { SkillProperties } from './SkillProperties';
import { createSkillLists, type SkillLists } from './skillLists';
import {
  agentsAtoZ,
  failedText,
  findStatus,
  isEssential,
  isOffEverywhere,
  matchesFind,
  mergeLists,
  nextIndex,
  rowName,
  rowStatus,
  SORT_LABELS,
  SORTS,
  sortSkills,
  sourceWord,
  type SkillRow,
  type SortBy,
} from './skillsModel';
import './skills.css';

/** App id; Control Panel's "Skills" category opens it. */
export const SKILLS_APP = 'skills';

/** XP's own words while Add or Remove Programs read its list. */
export const WAIT_TEXT = 'Please wait while the list is being populated...';

/** Rows moved by Page Up / Page Down. */
const PAGE = 8;

/** The left bar's pages (#198), top to bottom, as XP's Add or Remove Programs had them. */
type SkillsPage = 'change' | 'add';
const PAGES: readonly SkillsPage[] = ['change', 'add'];
const PAGE_ICONS: Record<SkillsPage, string> = { change: 'skills', add: 'skills-add' };
const PAGE_LABELS: Record<SkillsPage, ReactNode> = {
  change: 'Change or Remove Skills',
  add: (
    <>
      Add <u>N</u>ew Skills
    </>
  ),
};

/**
 * Skills (#196, one list since #208): the skills of every agent in one list, in the form of XP's
 * Add or Remove Programs > Change or Remove Programs. Find (XP Help and Support Center's Index
 * box: narrows on every key), Sort by, the list. A row is a skill name from one source with
 * "On for N of M" (M = the agents whose list Hermes gave); the selected row opens as in XP ARP
 * (blue, the full description, nothing else).
 *
 * Every agent's `skills list` is read in parallel as the window opens (`skillLists`, one store
 * per window, kept while it is open). The list shows only once every read has finished or
 * failed; agents Hermes could not list are named in one line above it with Try Again, so a
 * missing agent never looks like a complete list. All failed = the XP error box as well.
 * `lists` is for tests.
 */
export function Skills({ windowId, lists: given }: AppProps & { lists?: SkillLists }) {
  const showError = useShowError();
  const [lists] = useState(() => given ?? createSkillLists(THIS_MAC));
  useSyncExternalStore(lists.subscribe, lists.version);
  const [profiles, setProfiles] = useState<string[] | null>(null);
  const [profilesFailed, setProfilesFailed] = useState(false);
  const [sort, setSort] = useState<SortBy>('name');
  const [query, setQuery] = useState('');
  /** The open row's key (name + source). */
  const [open, setOpen] = useState<string | null>(null);
  const [cursor, setCursor] = useState(-1);
  /** Properties (#204) while open: the row as it was opened (its current version is looked up
   * by key, so a re-read after Apply shows). */
  const [properties, setProperties] = useState<SkillRow | null>(null);
  /** Add New Skills' Properties for its open result (Option+P / Option+Enter from anywhere). */
  const addPropertiesRef = useRef<(() => void) | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const sortRef = useRef<HTMLSelectElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const [page, setPage] = useState<SkillsPage>('change');
  /** The left-bar page with the bar's one Tab stop (moves with ↑/↓ before Enter opens it). */
  const [barFocus, setBarFocus] = useState<SkillsPage>('change');
  const barRefs = useRef<Partial<Record<SkillsPage, HTMLButtonElement | null>>>({});
  const findId = useId();
  const sortId = useId();
  const rowId = (i: number) => `${windowId}-skill-${i}`;

  /** Reads these agents' lists (the ones already read are kept). When every read failed,
   * Hermes's text of the first failure goes to the XP error box. */
  const readAll = useCallback(
    async (agents: readonly string[], again: boolean) => {
      const settled = await Promise.allSettled(agents.map((p) => lists.load(p, { again })));
      const first = settled.find((s) => s.status === 'rejected');
      if (first && settled.every((s) => s.status === 'rejected')) showError(first.reason);
    },
    [lists, showError],
  );

  // The agents Hermes lists as the window opens (no other source), then every agent's list.
  useEffect(() => {
    let live = true;
    hermes.profileList(THIS_MAC).then(
      (found) => {
        if (!live) return;
        const names = agentsAtoZ(found.map((p) => p.name));
        setProfiles(names);
        void readAll(names, false);
      },
      (e: unknown) => {
        if (!live) return;
        setProfilesFailed(true);
        showError(e);
      },
    );
    return () => {
      live = false;
    };
  }, [readAll, showError]);

  const agents = profiles ?? [];
  const states = agents.map((agent) => ({ agent, state: lists.get(agent) }));
  // Settled = every read has finished or failed; until then the list waits (no rows filling
  // in one by one).
  const settled =
    profiles !== null &&
    states.every(({ state }) => state !== undefined && state.status !== 'loading');
  const failed = settled ? states.filter(({ state }) => state?.status === 'error') : [];
  const read = settled
    ? states.flatMap(({ agent, state }) =>
        state?.status === 'ready' ? [{ agent, skills: state.skills }] : [],
      )
    : [];
  const ready = settled && read.length > 0;
  const merged = ready ? mergeLists(read) : [];
  const sorted = sortSkills(merged, sort);
  const skills = sorted.filter((s) => matchesFind(s, query));

  // Keep the row under the cursor in view (the list scrolls; one Tab stop).
  useEffect(() => {
    if (cursor < 0) return;
    document.getElementById(rowId(cursor))?.scrollIntoView?.({ block: 'nearest' });
    // rowId only depends on windowId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, open]);

  /** The cursor follows the open row to its place in a new order or filter (-1 when hidden). */
  function follow(rows: SkillRow[]) {
    setCursor(open === null ? -1 : rows.findIndex((s) => s.key === open));
  }

  function pickSort(by: SortBy) {
    setSort(by);
    follow(sortSkills(merged, by).filter((s) => matchesFind(s, query)));
  }

  function find(text: string) {
    setQuery(text);
    follow(sorted.filter((s) => matchesFind(s, text)));
  }

  function onFindKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Escape' || query === '') return;
    e.preventDefault();
    e.stopPropagation();
    find('');
  }

  function openAt(i: number) {
    const skill = skills[i];
    if (!skill) return;
    setCursor(i);
    setOpen(skill.key);
  }

  /** Properties of row `i` (opens that row first, as XP selects before it shows Properties). */
  function showProperties(i: number) {
    const skill = skills[i];
    if (!skill) return;
    openAt(i);
    setProperties(skill);
  }

  function onListKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      showProperties(Math.max(0, cursor));
      return;
    }
    if (e.key === ' ') {
      e.preventDefault();
      openAt(Math.max(0, cursor));
      return;
    }
    const to = nextIndex(e.key, cursor, skills.length, PAGE);
    if (to === null) return;
    e.preventDefault();
    openAt(to); // as in XP: moving the selection opens that row
  }

  function onListClick(e: MouseEvent<HTMLDivElement>) {
    const row = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-row]') : null;
    if (row) openAt(Number(row.dataset.row));
  }

  // Double-click on a row = Properties (not on the row's own button).
  function onListDoubleClick(e: MouseEvent<HTMLDivElement>) {
    if (!(e.target instanceof Element) || e.target.closest('button')) return;
    const row = e.target.closest<HTMLElement>('[data-row]');
    if (!row) return;
    // The list keeps the focus, so it gets it back when Properties closes (WebKit doesn't focus
    // on a click by itself in every case).
    listRef.current?.focus();
    showProperties(Number(row.dataset.row));
  }

  function showPage(to: SkillsPage) {
    setPage(to);
    setBarFocus(to);
  }

  // Access keys, shown underlined as in XP: Option+N Add New Skills (left bar); on Change or
  // Remove Option+F Find and Option+O Sort by; on Add New Option+O "Search for:" and Option+A
  // Search (an access key on a button presses it, as in XP).
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    // Option+P (the open row's Properties button) and Option+Enter (XP's Properties key).
    if (e.code === 'KeyP' || e.key === 'Enter') {
      e.preventDefault();
      if (page === 'add') {
        addPropertiesRef.current?.();
      } else {
        const at = skills.findIndex((s) => s.key === open);
        if (at >= 0) showProperties(at);
      }
      return;
    }
    if (e.code === 'KeyN') {
      e.preventDefault();
      showPage('add');
      barRefs.current.add?.focus();
      return;
    }
    const change = page === 'change';
    if (!change && e.code === 'KeyA') {
      e.preventDefault();
      searchButtonRef.current?.click();
      return;
    }
    const to =
      change && e.code === 'KeyF'
        ? findRef.current
        : e.code === 'KeyO'
          ? change
            ? sortRef.current
            : searchRef.current
          : null;
    if (!to) return;
    e.preventDefault();
    to.focus();
  }

  // Left bar: one Tab stop; ↑/↓ move the focus between the two pages, Enter/Space (the
  // buttons' own keys) or a click open one, as in XP's Add or Remove Programs.
  function onBarKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const at = PAGES.indexOf(barFocus);
    const to =
      PAGES[e.key === 'ArrowDown' ? Math.min(PAGES.length - 1, at + 1) : Math.max(0, at - 1)];
    if (!to) return;
    setBarFocus(to);
    barRefs.current[to]?.focus();
  }

  const waiting = !profilesFailed && !settled;
  // The row with the focus rectangle. Before any row is chosen it is row 0, as in XP: tabbing
  // in shows where the list is without opening anything; the first ↓ or Space then opens row 0.
  const focusRow = ready && skills.length > 0 ? Math.max(0, cursor) : -1;
  const noMatch = ready && sorted.length > 0 && skills.length === 0;

  const tabId = (p: SkillsPage) => `${windowId}-page-${p}`;
  const panelId = `${windowId}-page`;

  return (
    // The keydown here only serves the access keys of the controls inside it.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="skills" onKeyDown={onKey}>
      <div
        className="skills__bar"
        role="tablist"
        aria-orientation="vertical"
        aria-label="Skills pages"
        onBlur={(e) => {
          // Tabbing back in lands on the page that is open.
          if (!e.currentTarget.contains(e.relatedTarget)) setBarFocus(page);
        }}
      >
        {PAGES.map((p) => (
          <button
            key={p}
            id={tabId(p)}
            ref={(el) => {
              barRefs.current[p] = el;
            }}
            type="button"
            role="tab"
            aria-selected={page === p}
            aria-current={page === p ? 'page' : undefined}
            aria-controls={panelId}
            tabIndex={barFocus === p ? 0 : -1}
            className={`xp-plain skills__tab${page === p ? ' skills__tab--current' : ''}`}
            onFocus={() => setBarFocus(p)}
            onKeyDown={onBarKey}
            onClick={() => showPage(p)}
          >
            <img src={iconUrl(PAGE_ICONS[p], 32)} alt="" width={32} height={32} />
            <span className="skills__tab-label">{PAGE_LABELS[p]}</span>
          </button>
        ))}
      </div>
      <div className="skills__content" role="tabpanel" id={panelId} aria-labelledby={tabId(page)}>
        {page === 'change' && (
          <div className="skills__top">
            <label htmlFor={findId}>
              <u>F</u>ind:
            </label>
            <input
              id={findId}
              ref={findRef}
              type="text"
              className="skills__find"
              value={query}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => find(e.target.value)}
              onKeyDown={onFindKey}
            />
            <span className="skills__space" />
            <label htmlFor={sortId}>
              S<u>o</u>rt by:
            </label>
            <select
              id={sortId}
              ref={sortRef}
              className="skills__sort"
              value={sort}
              onChange={(e) => pickSort(e.target.value as SortBy)}
            >
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
        )}
        <AddSkills
          windowId={windowId}
          shown={page === 'add'}
          profiles={agents}
          lists={lists}
          boxRef={searchRef}
          buttonRef={searchButtonRef}
          propertiesRef={addPropertiesRef}
        />
        {page === 'change' && (
          <>
            <p className="visually-hidden" role="status">
              {ready ? findStatus(skills.length, query) : ''}
            </p>
            {failed.length > 0 && (
              <div className="skills__failed" role="alert">
                <p>{failedText(failed.map((f) => f.agent))}</p>
                <button
                  type="button"
                  className="skills__button"
                  onClick={() =>
                    void readAll(
                      failed.map((f) => f.agent),
                      true,
                    )
                  }
                >
                  Try Again
                </button>
              </div>
            )}
            <div
              ref={listRef}
              className={`skills__list skills__list--installed${waiting ? ' skills__list--wait' : ''}`}
              role="listbox"
              aria-label="Skills"
              aria-busy={waiting}
              tabIndex={0}
              aria-activedescendant={focusRow >= 0 ? rowId(focusRow) : undefined}
              onKeyDown={onListKey}
              onClick={onListClick}
              onDoubleClick={onListDoubleClick}
            >
              {waiting && <p className="skills__note">{WAIT_TEXT}</p>}
              {profilesFailed && <p className="skills__note">Hermes could not list your agents.</p>}
              {noMatch && (
                <p className="skills__note skills__note--nothing">
                  No skills match &ldquo;{query.trim()}&rdquo;.
                </p>
              )}
              {skills.map((skill, i) => (
                <SkillListRow
                  key={skill.key}
                  id={rowId(i)}
                  index={i}
                  row={skill}
                  open={skill.key === open}
                  cursor={i === focusRow}
                  onProperties={(button) => {
                    // WebKit doesn't focus a clicked button: focus it, so Properties gives the
                    // focus back to it when it closes.
                    button.focus();
                    showProperties(i);
                  }}
                />
              ))}
            </div>
          </>
        )}
        {properties && (
          <SkillProperties
            of={{
              kind: 'installed',
              row: merged.find((r) => r.key === properties.key) ?? properties,
            }}
            agents={agents}
            lists={lists}
            onClose={() => setProperties(null)}
          />
        )}
      </div>
    </div>
  );
}

/** One row: icon, name (with its source when the name comes from two sources), "On for N of
 * M" on the right, the description under the name: cut at 2 lines, full in the open row, with
 * Properties at its bottom right (#204; XP ARP's buttons sat inside the open row). */
function SkillListRow({
  id,
  index,
  row,
  open,
  cursor,
  onProperties,
}: {
  id: string;
  index: number;
  row: SkillRow;
  open: boolean;
  cursor: boolean;
  onProperties: (button: HTMLButtonElement) => void;
}) {
  const status = rowStatus(row);
  const descId = `${id}-desc`;
  return (
    <div
      id={id}
      data-row={index}
      role="option"
      aria-selected={open}
      aria-label={rowName(row)}
      aria-describedby={open && row.description ? descId : undefined}
      className={[
        'skills__row',
        open && 'skills__row--open',
        cursor && 'skills__row--cursor',
        isOffEverywhere(row) && 'skills__row--off',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <img
        className="skills__icon"
        src={iconUrl(isEssential(row) ? 'skill-essential' : 'skill', 16)}
        alt=""
        width={16}
        height={16}
      />
      <span className="skills__name">
        {row.name}
        {row.showSource && (
          <>
            {' '}
            <span className="skills__src">({sourceWord(row.source)})</span>
          </>
        )}
      </span>
      <span className="skills__kv">
        <span className="skills__k">{status.label}</span>
        <span className="skills__v">{status.value}</span>
      </span>
      {row.description && (
        <span className="skills__preview" id={descId}>
          {row.description}
        </span>
      )}
      {open && (
        <div className="skills__act skills__act--end">
          <button
            type="button"
            className="skills__button"
            aria-keyshortcuts="Alt+P"
            onClick={(e) => onProperties(e.currentTarget)}
          >
            <u>P</u>roperties
          </button>
        </div>
      )}
    </div>
  );
}

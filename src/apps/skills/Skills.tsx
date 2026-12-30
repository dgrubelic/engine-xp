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
import { skillUninstall } from '../../hermes/skills';
import { iconUrl } from '../../icons';
import { DialogOwner } from '../../wm/OwnedDialog';
import { ConfirmDeleteDialog } from '../deleteChat/ConfirmDeleteDialog';
import { isDeleteKey } from '../deleteChat/deleteChatContext';
import type { AppProps } from '../types';
import { AddSkills } from './AddSkills';
import { RemoveFailedDialog } from './RemoveFailedDialog';
import { removeMessage, type RemoveResult } from './removeModel';
import { SkillProperties } from './SkillProperties';
import { createSkillLists, type SkillLists } from './skillLists';
import {
  agentsAtoZ,
  canRemove,
  failedText,
  findStatus,
  isEssential,
  isOffEverywhere,
  matchesFind,
  mergeLists,
  nextIndex,
  removeQuestion,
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

/** Title of the Yes/No box before Remove (#200). */
export const REMOVE_TITLE = 'Confirm Skill Removal';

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

/** Remove (#200) while it runs: the Yes/No box, Hermes at work, or the per-agent results. */
type Removal =
  | { state: 'confirm'; row: SkillRow; from: HTMLElement | null }
  | { state: 'running'; row: SkillRow }
  | { state: 'failed'; row: SkillRow; results: RemoveResult[] };

/**
 * Skills (#196, one list since #208): the skills of every agent in one list, in the form of XP's
 * Add or Remove Programs > Change or Remove Programs. Find (XP Help and Support Center's Index
 * box: narrows on every key), Sort by, the list. A row is a skill name from one source with
 * "On for N of M" (M = the agents whose list Hermes gave); the selected row opens as in XP ARP
 * (blue, the full description, Properties and, on hub skills, Remove...).
 *
 * Every agent's `skills list` is read in parallel as the window opens (`skillLists`, one store
 * per window, kept while it is open). The list shows only once every read has finished or
 * failed; agents Hermes could not list are named in one line above it with Try Again, so a
 * missing agent never looks like a complete list. All failed = the XP error box as well.
 * `lists` is for tests.
 *
 * The list is a plain list of rows (#200): the open row holds real buttons, which may not sit
 * inside a listbox option (axe nested-interactive), so each row takes the focus itself (one Tab
 * stop, arrows move it) and Tab goes on to the open row's buttons.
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
  const [removal, setRemoval] = useState<Removal | null>(null);
  /** Add New Skills' Properties for its open result (Option+P / Option+Enter from anywhere). */
  const addPropertiesRef = useRef<(() => void) | null>(null);
  /** The scroll box around the list: holds the focus while the list waits (Try Again). */
  const boxRef = useRef<HTMLDivElement>(null);
  const tryAgainRef = useRef<HTMLButtonElement>(null);
  /** Set by Try Again and after Remove: once the list has settled (and no dialog is open), the
   * focus goes to the row under the cursor, or to Try Again if agents still failed. */
  const focusAfterRef = useRef(false);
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

  /** Reads these agents' lists (the ones already read are kept). When every agent of the
   * window (`all`, not only the ones read now) has failed, Hermes's text of the first failure
   * goes to the XP error box. */
  const readAll = useCallback(
    async (agents: readonly string[], again: boolean, all: readonly string[]) => {
      const settled = await Promise.allSettled(agents.map((p) => lists.load(p, { again })));
      const first = settled.find((s) => s.status === 'rejected');
      if (first && all.every((p) => lists.get(p)?.status === 'error')) showError(first.reason);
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
        void readAll(names, false, names);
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
  /** The rows as the lists stand now, in the chosen order and filter. */
  const rowsNow = (by: SortBy = sort, text: string = query) => {
    const read = agents.flatMap((agent) => {
      const state = lists.get(agent);
      return state?.status === 'ready' ? [{ agent, skills: state.skills }] : [];
    });
    return read.length > 0
      ? sortSkills(mergeLists(read), by).filter((s) => matchesFind(s, text))
      : [];
  };
  const ready = settled && states.some(({ state }) => state?.status === 'ready');
  const merged = ready ? rowsNow('name', '') : [];
  const sorted = sortSkills(merged, sort);
  const skills = sorted.filter((s) => matchesFind(s, query));

  // Keep the row under the cursor in view (the list scrolls; one Tab stop).
  useEffect(() => {
    if (cursor < 0) return;
    document.getElementById(rowId(cursor))?.scrollIntoView?.({ block: 'nearest' });
    // rowId only depends on windowId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, open]);

  const waiting = !profilesFailed && !settled;
  // The row with the Tab stop. Before any row is chosen it is row 0, as in XP: tabbing in shows
  // where the list is without opening anything; the first ↓ or Space then opens row 0.
  const focusRow =
    ready && skills.length > 0 ? Math.max(0, Math.min(cursor, skills.length - 1)) : -1;

  // After Try Again or Remove: the focus back into the list once it has settled.
  useEffect(() => {
    if (!focusAfterRef.current || !settled || removal !== null || properties !== null) return;
    focusAfterRef.current = false;
    if (failed.length > 0) tryAgainRef.current?.focus();
    else if (focusRow >= 0) document.getElementById(rowId(focusRow))?.focus();
  });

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

  /** Opens row `i`; `focus` moves the focus onto it (keys and clicks in the list). */
  function openAt(i: number, focus = false) {
    const skill = skills[i];
    if (!skill) return;
    setCursor(i);
    setOpen(skill.key);
    // Same rows in this render, so the element for `i` is already there.
    if (focus) document.getElementById(rowId(i))?.focus();
  }

  /** Properties of row `i` (opens that row first, as XP selects before it shows Properties). */
  function showProperties(i: number) {
    const skill = skills[i];
    if (!skill) return;
    openAt(i);
    setProperties(skill);
  }

  /** Remove... on row `i` (#200): hub-skill rows only; the Yes/No box first. `from` gets the
   * focus back after No (the Remove... button, or the row for Delete / Alt+R). */
  function askRemove(i: number, from: HTMLElement | null) {
    const skill = skills[i];
    if (!skill || !canRemove(skill) || removal !== null) return;
    openAt(i);
    setRemoval({ state: 'confirm', row: skill, from });
  }

  /**
   * Yes: `skills uninstall` for every agent that has this hub skill, one after another
   * (Remove is complete: no per-agent choice; an agent's own skill of that name from another
   * source is another row and is never asked). Then the agents it ran for are read again. All
   * removed = the box just closes and the focus goes to the next row; any failure = the
   * per-agent result list, and the row (still there) keeps the focus.
   */
  async function remove(row: SkillRow) {
    setRemoval({ state: 'running', row });
    const at = skills.findIndex((s) => s.key === row.key);
    const next = skills[at + 1]?.key ?? skills[at - 1]?.key ?? null;
    const results: RemoveResult[] = [];
    for (const { agent } of row.copies) {
      try {
        results.push({
          agent,
          state: 'removed',
          message: await skillUninstall(THIS_MAC, agent, row.name),
        });
      } catch (e) {
        results.push({ agent, state: 'failed', message: removeMessage(e) });
      }
    }
    await Promise.allSettled(row.copies.map((c) => lists.load(c.agent, { again: true })));
    const now = rowsNow();
    const stays = now.some((s) => s.key === row.key);
    const focusKey = stays ? row.key : next;
    const to = now.findIndex((s) => s.key === focusKey);
    setOpen(to >= 0 ? focusKey : null);
    setCursor(to);
    focusAfterRef.current = true;
    setRemoval(
      results.some((r) => r.state === 'failed') ? { state: 'failed', row, results } : null,
    );
  }

  function tryAgain() {
    // The line (and this button) goes while the list waits: the focus stays in the list box.
    boxRef.current?.focus();
    focusAfterRef.current = true;
    void readAll(
      failed.map((f) => f.agent),
      true,
      agents,
    );
  }

  function rowOf(e: { target: EventTarget }): HTMLElement | null {
    return e.target instanceof Element ? e.target.closest<HTMLElement>('[data-row]') : null;
  }

  function onListKey(e: KeyboardEvent<HTMLDivElement>) {
    const row = rowOf(e);
    if (!row || e.target !== row) return; // the open row's buttons keep their own keys
    const at = Number(row.dataset.row);
    if (isDeleteKey(e)) {
      e.preventDefault();
      askRemove(at, row);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      showProperties(at);
      return;
    }
    if (e.key === ' ') {
      e.preventDefault();
      openAt(at);
      return;
    }
    const to = nextIndex(e.key, cursor, skills.length, PAGE);
    if (to === null) return;
    e.preventDefault();
    openAt(to, true); // as in XP: moving the selection opens that row
  }

  function onListClick(e: MouseEvent<HTMLDivElement>) {
    if (e.target instanceof Element && e.target.closest('button')) return;
    const row = rowOf(e);
    if (row) openAt(Number(row.dataset.row), true);
  }

  // Double-click on a row = Properties (not on the row's own buttons).
  function onListDoubleClick(e: MouseEvent<HTMLDivElement>) {
    if (!(e.target instanceof Element) || e.target.closest('button')) return;
    const row = rowOf(e);
    if (!row) return;
    // The row keeps the focus, so it gets it back when Properties closes (WebKit doesn't focus
    // on a click by itself in every case).
    row.focus();
    showProperties(Number(row.dataset.row));
  }

  function showPage(to: SkillsPage) {
    setPage(to);
    setBarFocus(to);
  }

  // Access keys, shown underlined as in XP: Option+N Add New Skills (left bar); on Change or
  // Remove Option+F Find, Option+O Sort by, Option+P Properties and Option+R Remove... of the
  // open row; on Add New Option+O "Search for:" and Option+A Search (an access key on a button
  // presses it, as in XP).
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
    if (change && e.code === 'KeyR') {
      e.preventDefault();
      const at = skills.findIndex((s) => s.key === open);
      if (at >= 0) askRemove(at, document.getElementById(rowId(at)));
      return;
    }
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

  const noMatch = ready && sorted.length > 0 && skills.length === 0;
  const removing = removal?.state === 'running' ? removal.row.key : null;

  const tabId = (p: SkillsPage) => `${windowId}-page-${p}`;
  const panelId = `${windowId}-page`;

  return (
    // The keydown here only serves the access keys of the controls inside it.
    // Properties and the other boxes are owned dialogs on the desktop layer (#214).
    <DialogOwner windowId={windowId} layerClass="skills skills-dialogs">
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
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
                    ref={tryAgainRef}
                    type="button"
                    className="skills__button"
                    onClick={tryAgain}
                  >
                    Try Again
                  </button>
                </div>
              )}
              <div
                ref={boxRef}
                className={`skills__list skills__list--installed${waiting ? ' skills__list--wait' : ''}`}
                tabIndex={-1}
              >
                {waiting && <p className="skills__note">{WAIT_TEXT}</p>}
                {profilesFailed && (
                  <p className="skills__note">Hermes could not list your agents.</p>
                )}
                {noMatch && (
                  <p className="skills__note skills__note--nothing">
                    No skills match &ldquo;{query.trim()}&rdquo;.
                  </p>
                )}
                {/* Keys and clicks of the rows (each row takes the focus) are handled here once. */}
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
                <div
                  className="skills__rows"
                  role="list"
                  aria-label="Skills"
                  aria-busy={waiting}
                  onKeyDown={onListKey}
                  onClick={onListClick}
                  onDoubleClick={onListDoubleClick}
                >
                  {skills.map((skill, i) => (
                    <SkillListRow
                      key={skill.key}
                      id={rowId(i)}
                      index={i}
                      row={skill}
                      open={skill.key === open}
                      stop={i === focusRow}
                      busy={skill.key === removing}
                      onProperties={(button) => {
                        // WebKit doesn't focus a clicked button: focus it, so Properties gives the
                        // focus back to it when it closes.
                        button.focus();
                        showProperties(i);
                      }}
                      onRemove={(button) => {
                        button.focus();
                        askRemove(i, button);
                      }}
                    />
                  ))}
                </div>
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
          {removal?.state === 'confirm' && (
            <ConfirmDeleteDialog
              title={REMOVE_TITLE}
              icon="question"
              lines={[removeQuestion(removal.row)]}
              returnTo={removal.from}
              onYes={() => void remove(removal.row)}
              onNo={() => setRemoval(null)}
            />
          )}
          {removal?.state === 'failed' && (
            <RemoveFailedDialog
              name={removal.row.name}
              results={removal.results}
              onClose={() => setRemoval(null)}
            />
          )}
        </div>
      </div>
    </DialogOwner>
  );
}

/** One row: icon, name (with its source when the name comes from two sources), "On for N of
 * M" on the right, the description under the name: cut at 2 lines, full in the open row, with
 * Properties and, on a hub skill, Remove... at its bottom right (XP ARP's buttons sat inside
 * the open row). The row is a list item that takes the focus (`stop` = its Tab stop); its
 * buttons are real buttons next to its text, never inside an option. */
function SkillListRow({
  id,
  index,
  row,
  open,
  stop,
  busy,
  onProperties,
  onRemove,
}: {
  id: string;
  index: number;
  row: SkillRow;
  open: boolean;
  stop: boolean;
  busy: boolean;
  onProperties: (button: HTMLButtonElement) => void;
  onRemove: (button: HTMLButtonElement) => void;
}) {
  const status = rowStatus(row);
  const descId = `${id}-desc`;
  return (
    <div
      id={id}
      data-row={index}
      role="listitem"
      // A list row that takes the focus itself (arrows move it, Enter = Properties), so its
      // buttons can live in it; keys are handled once on the list.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={stop ? 0 : -1}
      aria-current={open || undefined}
      aria-label={rowName(row)}
      aria-describedby={open && row.description ? descId : undefined}
      className={[
        'skills__row',
        open && 'skills__row--open',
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
          {canRemove(row) && (
            <button
              type="button"
              className={`skills__button${busy ? ' skills__button--busy' : ''}`}
              aria-keyshortcuts="Alt+R"
              aria-disabled={busy || undefined}
              onClick={(e) => {
                if (!busy) onRemove(e.currentTarget);
              }}
            >
              <u>R</u>emove...
            </button>
          )}
        </div>
      )}
    </div>
  );
}

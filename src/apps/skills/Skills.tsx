import {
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
import { setSkillEnabled, type Skill } from '../../hermes/skills';
import { iconUrl } from '../../icons';
import { described } from '../../shell/described';
import type { AppProps } from '../types';
import { AddSkills } from './AddSkills';
import { createSkillLists, type SkillLists } from './skillLists';
import {
  agentsAtoZ,
  alsoOn,
  alsoOnText,
  canSwitch,
  findStatus,
  isEssential,
  matchesFind,
  nextIndex,
  rowName,
  SORT_LABELS,
  SORTS,
  sortSkills,
  sourceWord,
  statusWord,
  trustWord,
  type AlsoOn,
  type SortBy,
} from './skillsModel';
import './skills.css';

/** App id; Control Panel's "Skills" category opens it. */
export const SKILLS_APP = 'skills';

/** XP's own words while Add or Remove Programs read its list. */
export const WAIT_TEXT = 'Please wait while the list is being populated...';

/** Under the list (round-1 facts, section 3): what a switch changes in running agents. */
export const NEW_CHATS_NOTE =
  'Changes apply to new chats. Chats already open keep their current skills.';

/** Under "No skills match": where new skills are (plain text, not a button; designer frame a). */
export const NO_MATCH_HINT = 'To look for new skills, click Add New Skills.';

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
 * Skills (#196, #197): which skills an agent has, in the form of XP's Add or Remove Programs >
 * Change or Remove Programs (designer frame a, without the left bar: one page so far). The
 * agent picker, Find (XP Help and Support Center's Index box: narrows on every key), Sort by,
 * the list, and one open row with the full description, the facts, "Also on" (other agents
 * with a skill of that name) and Turn Off / Turn On. The lists live in `skillLists`, one store
 * per window: the picked agent's first, then every other agent's in the background, kept while
 * the window is open. `lists` is for tests.
 */
export function Skills({ windowId, lists: given }: AppProps & { lists?: SkillLists }) {
  const showError = useShowError();
  const [lists] = useState(() => given ?? createSkillLists(THIS_MAC));
  useSyncExternalStore(lists.subscribe, lists.version);
  const [profiles, setProfiles] = useState<string[] | null>(null);
  const [profilesFailed, setProfilesFailed] = useState(false);
  const [agent, setAgent] = useState<string | null>(null);
  const [sort, setSort] = useState<SortBy>('name');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [cursor, setCursor] = useState(-1);
  /** `<agent>/<skill>` while its Turn Off / Turn On runs (one at a time). */
  const [switching, setSwitching] = useState<string | null>(null);
  const agentRef = useRef<HTMLSelectElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const sortRef = useRef<HTMLSelectElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const [page, setPage] = useState<SkillsPage>('change');
  /** The left-bar page with the bar's one Tab stop (moves with ↑/↓ before Enter opens it). */
  const [barFocus, setBarFocus] = useState<SkillsPage>('change');
  const barRefs = useRef<Partial<Record<SkillsPage, HTMLButtonElement | null>>>({});
  const agentId = useId();
  const findId = useId();
  const sortId = useId();
  const rowId = (i: number) => `${windowId}-skill-${i}`;

  // The agents Hermes lists as the window opens; no other source. A to Z, the first one shown.
  useEffect(() => {
    let live = true;
    hermes.profileList(THIS_MAC).then(
      (found) => {
        if (!live) return;
        const names = agentsAtoZ(found.map((p) => p.name));
        setProfiles(names);
        setAgent(names[0] ?? null);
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
  }, [showError]);

  // The picked agent's list: read once per window, kept while it is open.
  useEffect(() => {
    if (agent === null) return;
    lists.load(agent).catch((e: unknown) => showError(e));
  }, [agent, lists, showError]);

  const state = agent === null ? undefined : lists.get(agent);
  const firstDone = state !== undefined && state.status !== 'loading';

  // "Also on": once the picked agent's list is in, every other agent's list in parallel, in
  // the background (the window stays usable). Failures stay in the store and show in the
  // open row's "Also on" line, not as one error box per agent.
  useEffect(() => {
    if (!profiles || !firstDone) return;
    for (const p of profiles) if (p !== agent) lists.load(p).catch(() => undefined);
  }, [profiles, firstDone, agent, lists]);

  const sorted = state?.status === 'ready' ? sortSkills(state.skills, sort) : [];
  const skills = sorted.filter((s) => matchesFind(s, query));
  const others = (profiles ?? []).filter((p) => p !== agent);

  // Keep the row under the cursor in view (the list scrolls; one Tab stop).
  useEffect(() => {
    if (cursor < 0) return;
    document.getElementById(rowId(cursor))?.scrollIntoView?.({ block: 'nearest' });
    // rowId only depends on windowId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, open]);

  function pickAgent(name: string) {
    setAgent(name);
    setOpen(null);
    setCursor(-1);
  }

  /** The cursor follows the open row to its place in a new order or filter (-1 when hidden). */
  function follow(rows: Skill[]) {
    setCursor(open === null ? -1 : rows.findIndex((s) => s.name === open));
  }

  function pickSort(by: SortBy) {
    setSort(by);
    const rows = state?.status === 'ready' ? sortSkills(state.skills, by) : [];
    follow(rows.filter((s) => matchesFind(s, query)));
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
    setOpen(skill.name);
  }

  function onListKey(e: KeyboardEvent<HTMLDivElement>) {
    // Keys on the open row's button are the button's own (Enter/Space press it).
    if (e.target !== e.currentTarget) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter' || e.key === ' ') {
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

  /** Turn Off / Turn On: only this agent's global list changes, then only its list is re-read
   * (the row stays open and keeps the focus on its button). Hermes's text on any failure. */
  async function switchSkill(skill: Skill) {
    if (agent === null || switching !== null) return;
    const profile = agent;
    setSwitching(`${profile}/${skill.name}`);
    try {
      await setSkillEnabled(THIS_MAC, profile, skill.name, skill.status === 'disabled');
      await lists.load(profile, { again: true });
    } catch (e) {
      showError(e);
    } finally {
      setSwitching(null);
    }
  }

  function showPage(to: SkillsPage) {
    setPage(to);
    setBarFocus(to);
  }

  // Access keys, shown underlined as in XP: Option+N Add New Skills (left bar), Option+S agent
  // picker; on Change or Remove Option+F Find and Option+O Sort by; on Add New Option+O
  // "Search for:" and Option+A Search (an access key on a button presses it, as in XP).
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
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
      e.code === 'KeyS'
        ? agentRef.current
        : change && e.code === 'KeyF'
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

  const waiting =
    (profiles === null && !profilesFailed) || state === undefined || state.status === 'loading';
  const ready = state?.status === 'ready';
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
        <div className="skills__top">
          <label htmlFor={agentId}>
            <u>S</u>kills for agent:
          </label>
          {profiles && agent !== null ? (
            <select
              id={agentId}
              ref={agentRef}
              className="skills__agent"
              value={agent}
              onChange={(e) => pickAgent(e.target.value)}
            >
              {profiles.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          ) : (
            <span className="skills__agent skills__agent--none" />
          )}
          {page === 'change' && (
            <>
              <label htmlFor={findId} className="skills__find-label">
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
            </>
          )}
        </div>
        <AddSkills
          windowId={windowId}
          shown={page === 'add'}
          agent={agent}
          profiles={profiles ?? []}
          lists={lists}
          boxRef={searchRef}
          buttonRef={searchButtonRef}
        />
        {page === 'change' && (
          <>
            <p className="visually-hidden" role="status">
              {ready ? findStatus(skills.length, query) : ''}
            </p>

            <div
              className={`skills__list${waiting ? ' skills__list--wait' : ''}`}
              role="listbox"
              aria-label={agent ? `Skills for ${agent}` : 'Skills'}
              aria-busy={waiting}
              tabIndex={0}
              aria-activedescendant={focusRow >= 0 ? rowId(focusRow) : undefined}
              onKeyDown={onListKey}
              onClick={onListClick}
            >
              {waiting && !profilesFailed && <p className="skills__note">{WAIT_TEXT}</p>}
              {profilesFailed && <p className="skills__note">Hermes could not list your agents.</p>}
              {state?.status === 'error' && (
                <p className="skills__note">Hermes could not list the skills of {agent}.</p>
              )}
              {ready && sorted.length === 0 && (
                <p className="skills__note">{agent} has no skills installed.</p>
              )}
              {noMatch && (
                <p className="skills__note">
                  No skills match &ldquo;{query.trim()}&rdquo;.
                  <br />
                  <span className="skills__k">{NO_MATCH_HINT}</span>
                </p>
              )}
              {ready &&
                agent !== null &&
                skills.map((skill, i) => (
                  <SkillRow
                    key={skill.name}
                    id={rowId(i)}
                    index={i}
                    skill={skill}
                    agent={agent}
                    open={skill.name === open}
                    cursor={i === focusRow}
                    also={skill.name === open ? alsoOn(skill.name, others, lists.get) : null}
                    busy={switching !== null}
                    onSwitch={(s) => void switchSkill(s)}
                  />
                ))}
            </div>
            <p className="skills__foot">{NEW_CHATS_NOTE}</p>
          </>
        )}
      </div>
    </div>
  );
}

function SkillRow({
  id,
  index,
  skill,
  agent,
  open,
  cursor,
  also,
  busy,
  onSwitch,
}: {
  id: string;
  index: number;
  skill: Skill;
  agent: string;
  open: boolean;
  cursor: boolean;
  also: AlsoOn | null;
  busy: boolean;
  onSwitch: (skill: Skill) => void;
}) {
  const word = statusWord(skill);
  const off = word === 'Off' || word === 'Revoked';
  const essential = isEssential(skill);
  const switchable = canSwitch(skill);
  const action = skill.status === 'disabled' ? 'Turn On' : 'Turn Off';
  const detailsId = `${id}-details`;
  const factsId = `${id}-facts`;
  return (
    <div
      id={id}
      data-row={index}
      role="option"
      aria-selected={open}
      aria-label={rowName(skill)}
      aria-describedby={open ? `${detailsId} ${factsId}` : undefined}
      className={[
        'skills__row',
        open && 'skills__row--open',
        cursor && 'skills__row--cursor',
        off && 'skills__row--off',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <img
        className="skills__icon"
        src={iconUrl(essential ? 'skill-essential' : 'skill', 16)}
        alt=""
        width={16}
        height={16}
      />
      <span className="skills__name">{skill.name}</span>
      {!open && (
        <span className="skills__kv">
          <span className="skills__k">Status</span>
          <span className="skills__v">{word}</span>
        </span>
      )}
      {!open && skill.description && <span className="skills__preview">{skill.description}</span>}
      {open && (
        // One label column (grey, right-aligned) and one value column (left-aligned): Status
        // first, then the facts; a fact Hermes doesn't have (no category) is left out.
        <dl className="skills__side" id={factsId}>
          <dt className="skills__k">Status</dt>
          <dd className="skills__v">{word}</dd>
          {skill.category && (
            <>
              <dt>Category</dt>
              <dd>{skill.category}</dd>
            </>
          )}
          <dt>Source</dt>
          <dd>{sourceWord(skill.source)}</dd>
          <dt>Trust</dt>
          <dd>{trustWord(skill.trust)}</dd>
        </dl>
      )}
      {open && (
        <div className="skills__full" id={detailsId}>
          {skill.description && <p className="skills__desc">{skill.description}</p>}
          {skill.note && <p className="skills__desc">{skill.note}</p>}
          {also && <AlsoOnLine name={skill.name} also={also} />}
          {essential && (
            <p className="skills__desc">
              Hermes keeps this skill on for every agent. It can&rsquo;t be turned off.
            </p>
          )}
        </div>
      )}
      {open && switchable && (
        // XP's sentence on the left, the button at the bottom right of the open row.
        <div className="skills__act">
          <p className="skills__how">
            To turn this skill {action === 'Turn On' ? 'on' : 'off'} for {agent}, click {action}.
          </p>
          <button
            type="button"
            className={`skills__button${busy ? ' skills__button--busy' : ''}`}
            aria-label={`${action} ${skill.name} for ${agent}`}
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) onSwitch(skill);
            }}
          >
            {action}
          </button>
        </div>
      )}
    </div>
  );
}

/** "Also on: coder, writer and 4 more" (other agents with a skill of this name; left out when
 * there are none), "Also on: checking…" while their lists are read. */
function AlsoOnLine({ name, also }: { name: string; also: AlsoOn }) {
  if (also.state === 'known' && also.agents.length === 0 && also.failed.length === 0) return null;
  const tip = `Other agents with a skill named ${name}`;
  return (
    <p className="skills__desc skills__also" data-tip={tip} {...described(tip)}>
      <span className="skills__k">Also on:</span>{' '}
      {also.state === 'checking' ? (
        'checking…'
      ) : (
        <>
          {alsoOnText(also.agents)}
          {also.failed.length > 0 && (
            <span className="skills__k">
              {also.agents.length > 0 ? ' ' : ''}(could not check {also.failed.join(', ')})
            </span>
          )}
        </>
      )}
    </p>
  );
}

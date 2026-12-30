import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { hermes, THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import type { Skill } from '../../hermes/skills';
import { iconUrl } from '../../icons';
import type { AppProps } from '../types';
import { createSkillLists, type SkillLists } from './skillLists';
import {
  agentsAtoZ,
  isEssential,
  nextIndex,
  rowName,
  SORT_LABELS,
  SORTS,
  sortSkills,
  sourceWord,
  statusWord,
  trustWord,
  type SortBy,
} from './skillsModel';
import './skills.css';

/** App id; Control Panel's "Skills" category opens it. */
export const SKILLS_APP = 'skills';

/** XP's own words while Add or Remove Programs read its list. */
export const WAIT_TEXT = 'Please wait while the list is being populated...';

/** Rows moved by Page Up / Page Down. */
const PAGE = 8;

/**
 * Skills (#196): which skills an agent has, in the form of XP's Add or Remove Programs >
 * Change or Remove Programs (designer frame a, without the left bar: one page so far). Read
 * only: the agent picker, Sort by, the list, and one open row with the full description,
 * Category, Source and Trust. On/off, Find and "Also on" come in #197 (same files; the lists
 * live in `skillLists`, one store per window). `lists` is for tests.
 */
export function Skills({ windowId, lists: given }: AppProps & { lists?: SkillLists }) {
  const showError = useShowError();
  const [lists] = useState(() => given ?? createSkillLists(THIS_MAC));
  useSyncExternalStore(lists.subscribe, lists.version);
  const [profiles, setProfiles] = useState<string[] | null>(null);
  const [profilesFailed, setProfilesFailed] = useState(false);
  const [agent, setAgent] = useState<string | null>(null);
  const [sort, setSort] = useState<SortBy>('name');
  const [open, setOpen] = useState<string | null>(null);
  const [cursor, setCursor] = useState(-1);
  const agentRef = useRef<HTMLSelectElement>(null);
  const sortRef = useRef<HTMLSelectElement>(null);
  const agentId = useId();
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
  const skills = state?.status === 'ready' ? sortSkills(state.skills, sort) : [];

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

  function pickSort(by: SortBy) {
    setSort(by);
    // The open row stays open; the cursor follows it to its new place.
    const sorted = state?.status === 'ready' ? sortSkills(state.skills, by) : [];
    setCursor(open === null ? -1 : sorted.findIndex((s) => s.name === open));
  }

  function openAt(i: number) {
    const skill = skills[i];
    if (!skill) return;
    setCursor(i);
    setOpen(skill.name);
  }

  function onListKey(e: KeyboardEvent<HTMLDivElement>) {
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

  // Access keys, shown underlined as in XP: Option+S agent picker, Option+O Sort by.
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const to = e.code === 'KeyS' ? agentRef.current : e.code === 'KeyO' ? sortRef.current : null;
    if (!to) return;
    e.preventDefault();
    to.focus();
  }

  const waiting =
    (profiles === null && !profilesFailed) || state === undefined || state.status === 'loading';
  const ready = state?.status === 'ready';
  // The row with the focus rectangle. Before any row is chosen it is row 0, as in XP: tabbing
  // in shows where the list is without opening anything; the first ↓ or Space then opens row 0.
  const focusRow = ready && skills.length > 0 ? Math.max(0, cursor) : -1;

  return (
    // The keydown here only serves the access keys of the controls inside it.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="skills" onKeyDown={onKey}>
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
        {ready && skills.length === 0 && (
          <p className="skills__note">{agent} has no skills installed.</p>
        )}
        {ready &&
          skills.map((skill, i) => (
            <SkillRow
              key={skill.name}
              id={rowId(i)}
              index={i}
              skill={skill}
              open={skill.name === open}
              cursor={i === focusRow}
            />
          ))}
      </div>
    </div>
  );
}

function SkillRow({
  id,
  index,
  skill,
  open,
  cursor,
}: {
  id: string;
  index: number;
  skill: Skill;
  open: boolean;
  cursor: boolean;
}) {
  const word = statusWord(skill);
  const off = word === 'Off' || word === 'Revoked';
  const essential = isEssential(skill);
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
          {essential && (
            <p className="skills__desc">
              Hermes keeps this skill on for every agent. It can&rsquo;t be turned off.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

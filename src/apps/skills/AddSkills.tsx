import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import { THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { NoticeError } from '../../hermes/errorText';
import {
  SEARCH_TEXT_MAX,
  skillsSearch,
  type HubSkill,
  type InstallCheck,
} from '../../hermes/skills';
import { iconUrl } from '../../icons';
import { described } from '../../shell/described';
import { agentRows, checkAgent } from './installModel';
import { BlockedDialog, InstallSkillDialog } from './InstallSkillDialog';
import { SkillProperties } from './SkillProperties';
import type { SkillLists } from './skillLists';
import {
  alsoOn,
  alsoOnText,
  foundText,
  hubRowName,
  nextIndex,
  searchStatus,
  sourceWord,
  trustWord,
  type AlsoOn,
  type HubSearch,
} from './skillsModel';

export const SEARCHING_TEXT = 'Searching the skills hub...';
export const NOTHING_HINT = 'Try a single word, for example pdf or word.';

/** Rows moved by Page Up / Page Down. */
const PAGE = 8;

/**
 * Add New Skills (#198): XP Add or Remove Programs > Add New Programs (designer frame b).
 * "Search for:" + Search (Enter in the box runs it), then Hermes's results in its order: name,
 * Trust, a 2-line preview; the open row has the full text, Trust / Source / From and "Installed
 * on:" (every agent with a skill of that name, from the window's lists). Hermes's failure: its
 * text in the XP error box, the list keeps what it showed. The open row's Add opens the install
 * check (#199, `InstallSkillDialog`); a block from Hermes opens the XP error box
 * (`BlockedDialog`). No sentence on top (#208: nothing that explains the obvious).
 *
 * Stays mounted while the other page shows (`shown`), so a search and its open row survive a
 * page switch. The hub is the same for every agent, so the search runs with `-p` set to the
 * first agent A to Z (#208: no agent picker).
 */
export function AddSkills({
  windowId,
  shown,
  profiles,
  lists,
  boxRef,
  buttonRef,
  propertiesRef,
}: {
  windowId: string;
  shown: boolean;
  /** Every agent, A to Z. */
  profiles: readonly string[];
  lists: SkillLists;
  /** The "Search for:" box and the Search button: the window's access keys (Option+O,
   * Option+A) reach them from anywhere in the window. */
  boxRef: RefObject<HTMLInputElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
  /** Set here to "Properties of the open result" for the window's Option+P / Option+Enter. */
  propertiesRef?: RefObject<(() => void) | null>;
}) {
  const showError = useShowError();
  const [text, setText] = useState('');
  const [search, setSearch] = useState<HubSearch>({ state: 'idle' });
  const [open, setOpen] = useState<number | null>(null);
  const [cursor, setCursor] = useState(-1);
  /** The install check while it is open, or Hermes's block. */
  const [adding, setAdding] = useState<
    | { state: 'check'; hit: HubSkill; checkFor: string }
    | { state: 'blocked'; hit: HubSkill; check: Extract<InstallCheck, { outcome: 'blocked' }> }
    | null
  >(null);
  const [preparing, setPreparing] = useState(false);
  /** Properties (#204) of a result while open: General only, the first 50 lines. */
  const [properties, setProperties] = useState<HubSkill | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const boxId = useId();
  const rowId = (i: number) => `${windowId}-hub-${i}`;
  const busy = search.state === 'searching';
  const agent = profiles[0] ?? null;

  useEffect(() => {
    if (cursor < 0) return;
    document.getElementById(rowId(cursor))?.scrollIntoView?.({ block: 'nearest' });
    // rowId only depends on windowId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, open]);

  /** Search: the text as typed (trimmed) is ONE argument to Hermes. Blank text or a search
   * already running does nothing. On a failure the list keeps what it showed. */
  async function run() {
    const query = text.trim();
    if (busy || query === '' || agent === null) return;
    const before = search;
    setSearch({ state: 'searching', text: query });
    try {
      const hits = await skillsSearch(THIS_MAC, agent, query);
      setSearch({ state: 'done', text: query, hits });
      setOpen(null);
      setCursor(-1);
    } catch (e) {
      setSearch(before);
      showError(e);
    }
  }

  function onBoxKey(e: KeyboardEvent<HTMLInputElement>) {
    // Enter in the box = Search, the page's default button while the box has the focus.
    if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    void run();
  }

  const hits = search.state === 'done' ? search.hits : [];

  function openAt(i: number) {
    if (!hits[i]) return;
    setCursor(i);
    setOpen(i);
  }

  /** Properties of result `i` (opens that row first). */
  function showProperties(i: number) {
    const hit = hits[i];
    if (!hit || adding !== null) return;
    openAt(i);
    setProperties(hit);
  }

  // The window's Option+P / Option+Enter: Properties of the open result.
  useEffect(() => {
    if (!propertiesRef) return;
    propertiesRef.current = () => {
      if (open !== null) showProperties(open);
    };
    return () => {
      propertiesRef.current = null;
    };
  });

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
    const to = nextIndex(e.key, cursor, hits.length, PAGE);
    if (to === null) return;
    e.preventDefault();
    openAt(to); // as in XP: moving the selection opens that row
  }

  function onListClick(e: MouseEvent<HTMLDivElement>) {
    const row = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-row]') : null;
    if (row) openAt(Number(row.dataset.row));
  }

  // Double-click on a result = Properties (not on the row's own buttons).
  function onListDoubleClick(e: MouseEvent<HTMLDivElement>) {
    if (!(e.target instanceof Element) || e.target.closest('button')) return;
    const row = e.target.closest<HTMLElement>('[data-row]');
    if (!row) return;
    listRef.current?.focus();
    showProperties(Number(row.dataset.row));
  }

  const focusRow = hits.length > 0 ? Math.max(0, cursor) : -1;

  /** Add: the consent run goes to the first agent that may get the skill (A to Z), so every
   * agent's list must be settled first (the window reads them all as it opens). */
  async function add(hit: HubSkill) {
    if (profiles.length === 0 || adding !== null || preparing) return;
    setPreparing(true);
    try {
      await Promise.allSettled(profiles.map((p) => lists.load(p)));
    } finally {
      setPreparing(false);
    }
    const checkFor = checkAgent(agentRows(hit, profiles, lists.get));
    if (checkFor === null) {
      showError(
        new NoticeError(
          `No agent can get ${hit.name}: each one already has a skill with that name, or Hermes could not list its skills.`,
        ),
      );
      return;
    }
    setAdding({ state: 'check', hit, checkFor });
  }

  return (
    <div className="skills__add" hidden={!shown}>
      <div className="skills__top">
        <label htmlFor={boxId}>
          Search f<u>o</u>r:
        </label>
        <input
          id={boxId}
          ref={boxRef}
          type="text"
          className="skills__search"
          value={text}
          maxLength={SEARCH_TEXT_MAX}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onBoxKey}
        />
        <button
          ref={buttonRef}
          type="button"
          className={`skills__button${busy ? ' skills__button--busy' : ''}`}
          aria-disabled={busy || undefined}
          onClick={() => void run()}
        >
          Se<u>a</u>rch
        </button>
      </div>
      <p className="skills__count">
        {search.state === 'done' && hits.length > 0 ? foundText(hits.length, search.text) : ''}
      </p>
      <p className="visually-hidden" role="status">
        {searchStatus(search)}
      </p>
      <div
        ref={listRef}
        className={`skills__list${busy ? ' skills__list--wait' : ''}`}
        role="listbox"
        aria-label="Skills found"
        aria-busy={busy}
        tabIndex={0}
        aria-activedescendant={focusRow >= 0 ? rowId(focusRow) : undefined}
        onKeyDown={onListKey}
        onClick={onListClick}
        onDoubleClick={onListDoubleClick}
      >
        {busy && (
          <p className="skills__note">
            <Hourglass /> {SEARCHING_TEXT}
          </p>
        )}
        {search.state === 'done' && hits.length === 0 && (
          <p className="skills__note skills__note--nothing">
            No skills found for &ldquo;{search.text}&rdquo;.
            <br />
            <span className="skills__k">{NOTHING_HINT}</span>
          </p>
        )}
        {!busy &&
          hits.map((hit, i) => (
            <HubRow
              key={hit.identifier}
              id={rowId(i)}
              index={i}
              hit={hit}
              open={i === open}
              cursor={i === focusRow}
              installed={i === open ? alsoOn(hit.name, profiles, lists.get) : null}
              busy={adding !== null || preparing}
              onAdd={(h) => void add(h)}
              onProperties={(button) => {
                // WebKit doesn't focus a clicked button; Properties returns the focus here.
                button.focus();
                showProperties(i);
              }}
            />
          ))}
      </div>
      {properties && (
        <SkillProperties
          of={{ kind: 'registry', hit: properties }}
          agents={profiles}
          lists={lists}
          onClose={() => setProperties(null)}
        />
      )}
      {adding?.state === 'check' && (
        <InstallSkillDialog
          hit={adding.hit}
          agents={profiles}
          checkFor={adding.checkFor}
          lists={lists}
          onBlocked={(check) => setAdding({ state: 'blocked', hit: adding.hit, check })}
          onFailed={(e) => {
            setAdding(null);
            showError(e);
          }}
          onClose={() => setAdding(null)}
        />
      )}
      {adding?.state === 'blocked' && (
        <BlockedDialog hit={adding.hit} check={adding.check} onClose={() => setAdding(null)} />
      )}
    </div>
  );
}

/** Hermes's identifier with a line-break chance after each "/" (<wbr>, no text added), so a long
 * one wraps between its parts rather than mid-word. */
function breakAfterSlashes(identifier: string) {
  const parts = identifier.split('/');
  return parts.map((part, i) => (
    // Parts can repeat ("skills/skills"), so the position is the key.
    <Fragment key={i}>
      {part}
      {i < parts.length - 1 && (
        <>
          /<wbr />
        </>
      )}
    </Fragment>
  ));
}

function HubRow({
  id,
  index,
  hit,
  open,
  cursor,
  installed,
  busy,
  onAdd,
  onProperties,
}: {
  id: string;
  index: number;
  hit: HubSkill;
  open: boolean;
  cursor: boolean;
  installed: AlsoOn | null;
  busy: boolean;
  onAdd: (hit: HubSkill) => void;
  onProperties: (button: HTMLButtonElement) => void;
}) {
  const detailsId = `${id}-details`;
  const factsId = `${id}-facts`;
  return (
    <div
      id={id}
      data-row={index}
      role="option"
      aria-selected={open}
      aria-label={hubRowName(hit)}
      aria-describedby={open ? `${detailsId} ${factsId}` : undefined}
      className={['skills__row', open && 'skills__row--open', cursor && 'skills__row--cursor']
        .filter(Boolean)
        .join(' ')}
    >
      <img className="skills__icon" src={iconUrl('skill', 16)} alt="" width={16} height={16} />
      <span className="skills__name">{hit.name}</span>
      {!open && (
        <span className="skills__kv">
          <span className="skills__k">Trust</span>
          <span className="skills__v skills__trust">
            <span>{trustWord(hit.trust)}</span>
          </span>
        </span>
      )}
      {!open && hit.description && <span className="skills__preview">{hit.description}</span>}
      {open && (
        // Trust first (where the closed row shows it), then Source and From: Hermes's
        // identifier as it prints it, the name `skills install` takes.
        <dl className="skills__side" id={factsId}>
          <dt className="skills__k">Trust</dt>
          <dd className="skills__v">{trustWord(hit.trust)}</dd>
          <dt>Source</dt>
          <dd>{sourceWord(hit.source)}</dd>
          <dt>From</dt>
          <dd className="skills__from">{breakAfterSlashes(hit.identifier)}</dd>
        </dl>
      )}
      {open && (
        <div className="skills__full" id={detailsId}>
          {hit.description && <p className="skills__desc">{hit.description}</p>}
          {installed && <InstalledOnLine name={hit.name} installed={installed} />}
        </div>
      )}
      {open && (
        // Add at the bottom right of the open row, where XP put Change/Remove. No sentence
        // beside it that only repeats the button (founder rule 2026-12-30).
        <div className="skills__act skills__act--end">
          <button
            type="button"
            className="skills__button"
            aria-keyshortcuts="Alt+P"
            onClick={(e) => onProperties(e.currentTarget)}
          >
            <u>P</u>roperties
          </button>
          <button
            type="button"
            className={`skills__button${busy ? ' skills__button--busy' : ''}`}
            aria-label={`Add ${hit.name} from ${hit.identifier}`}
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) onAdd(hit);
            }}
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}

/** "Installed on: coder and writer" (agents with a skill of this name; left out when none),
 * "Installed on: checking…" while their lists are read. */
function InstalledOnLine({ name, installed }: { name: string; installed: AlsoOn }) {
  if (installed.state === 'known' && installed.agents.length === 0 && installed.failed.length === 0)
    return null;
  const tip = `Agents with a skill named ${name}`;
  return (
    <p className="skills__desc skills__also" data-tip={tip} {...described(tip)}>
      <span className="skills__k">Installed on:</span>{' '}
      {installed.state === 'checking' ? (
        'checking…'
      ) : (
        <>
          {alsoOnText(installed.agents)}
          {installed.failed.length > 0 && (
            <span className="skills__k">
              {installed.agents.length > 0 ? ' ' : ''}(could not check {installed.failed.join(', ')}
              )
            </span>
          )}
        </>
      )}
    </p>
  );
}

/** XP's hourglass next to "Searching the skills hub..." (our own drawing). */
function Hourglass() {
  return (
    <svg
      className="skills__hourglass"
      width="14"
      height="16"
      viewBox="0 0 14 16"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M2 1h10M2 15h10M3 1c0 5 4 5 4 7S3 11 3 15M11 1c0 5-4 5-4 7s4 3 4 7"
        fill="none"
        stroke="#000"
      />
      <path d="M4.5 13.5h5l-2.5-3z" fill="#d6b04c" />
    </svg>
  );
}

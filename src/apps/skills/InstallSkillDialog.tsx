import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { THIS_MAC } from '../../hermes/bridge';
import { ReportError } from '../../hermes/errorText';
import {
  skillsInstall,
  skillsInstallCheck,
  type HubSkill,
  type InstallCheck,
} from '../../hermes/skills';
import { iconUrl } from '../../icons';
import { useModal } from '../newProject/useModal';
import {
  agentRows,
  canTick,
  failureMessage,
  NO_FORCE_LINE,
  offersForce,
  progressText,
  resultText,
  rowNote,
  verdictOf,
  type AgentResult,
} from './installModel';
import type { SkillLists } from './skillLists';
import { sourceWord, trustWord } from './skillsModel';

type Ready = Extract<InstallCheck, { outcome: 'ready' }>;
type Blocked = Extract<InstallCheck, { outcome: 'blocked' }>;

/** While Hermes runs the one consent run. */
export const CHECKING_TEXT = 'Hermes is checking this skill...';

type Phase =
  | { state: 'checking' }
  | { state: 'ready'; check: Ready }
  | { state: 'installing'; check: Ready; results: AgentResult[] }
  | { state: 'done'; check: Ready; results: AgentResult[] };

interface Props {
  hit: HubSkill;
  /** Every agent, A to Z. */
  agents: readonly string[];
  /** The agent the consent run is made for (the first that may get it, A to Z). */
  checkFor: string;
  lists: SkillLists;
  /** Agents ticked at the start (#204: the agents ticked in Properties > Agents); Add New
   * Skills starts with none. Only rows that can be ticked keep the tick. */
  initialTicked?: readonly string[];
  /** Install ran and installed for at least one agent (#204: Properties closes after OK). */
  onInstalled?: () => void;
  /** Hermes blocked it: the window shows the XP error box instead. */
  onBlocked: (check: Blocked) => void;
  /** The consent run failed, or Hermes said `checkFor` has it already: shown by the window. */
  onFailed: (error: unknown) => void;
  onClose: () => void;
}

/**
 * The install check (#199), held against XP SP2's "File Download - Security Warning" (designer
 * frame c): bold question, Name / From / Trust, Hermes's scan in a group box, "Install for:" as
 * a Windows Components style checkbox list, Install / Cancel bottom right, Hermes's disclaimer
 * in the bottom band. Focus starts on Cancel, Esc = Cancel.
 *
 * Opening it runs ONE consent run (`skills install` without `--yes`, stdin closed: Hermes scans
 * and installs nothing). Install then runs `skills install --yes` once per ticked agent, one
 * after another, and the rows show each agent's result; the lists of the agents it ran for are
 * read again. Nothing is rolled back. The window never forces an install.
 */
export function InstallSkillDialog({
  hit,
  agents,
  checkFor,
  lists,
  initialTicked,
  onInstalled,
  onBlocked,
  onFailed,
  onClose,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const boxRefs = useRef(new Map<string, HTMLInputElement | null>());
  const [phase, setPhase] = useState<Phase>({ state: 'checking' });
  const rows = agentRows(hit, agents, lists.get);
  // From Add New Skills nothing is ticked at the start: Install is the risky step, so the user
  // picks the agents. From Properties the agents the user ticked there come ticked.
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(initialTicked));
  const [listFocus, setListFocus] = useState<string | null>(null);
  const titleId = useId();
  const questionId = useId();
  const statusId = useId();
  const idBase = useId();
  const installing = phase.state === 'installing';

  useModal(ref, cancelRef, onClose, installing);

  // The one consent run, as the dialog opens.
  useEffect(() => {
    let live = true;
    skillsInstallCheck(THIS_MAC, checkFor, hit.identifier).then(
      (check) => {
        if (!live) return;
        if (check.outcome === 'ready') setPhase({ state: 'ready', check });
        else if (check.outcome === 'blocked') onBlocked(check);
        else {
          // Hermes says this agent has it after all: read its list again and say so.
          lists.load(checkFor, { again: true }).catch(() => undefined);
          onFailed(
            new ReportError({
              summary: `${checkFor} already has ${hit.name}.`,
              hermes: check.message,
            }),
          );
        }
      },
      (e: unknown) => live && onFailed(e),
    );
    return () => {
      live = false;
    };
    // One run per dialog: the props it reads are fixed for its life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const free = rows.filter(canTick);
  const chosen = free.filter((r) => ticked.has(r.agent)).map((r) => r.agent);
  const canInstall = phase.state === 'ready' && chosen.length > 0;
  const results = phase.state === 'installing' || phase.state === 'done' ? phase.results : null;
  const locked = phase.state !== 'ready' && phase.state !== 'checking';

  async function install() {
    if (phase.state !== 'ready' || chosen.length === 0) return;
    const check = phase.check;
    let now: AgentResult[] = chosen.map((agent) => ({ agent, state: 'waiting' }));
    const put = (i: number, r: AgentResult) => {
      now = now.map((x, j) => (j === i ? r : x));
      setPhase({ state: 'installing', check, results: now });
    };
    setPhase({ state: 'installing', check, results: now });
    for (const [i, agent] of chosen.entries()) {
      put(i, { agent, state: 'installing' });
      try {
        const r = await skillsInstall(THIS_MAC, agent, hit.identifier);
        put(
          i,
          r.outcome === 'installed'
            ? { agent, state: 'installed' }
            : { agent, state: 'already', message: r.message },
        );
      } catch (e) {
        put(i, { agent, state: 'failed', message: failureMessage(e) });
      }
    }
    setPhase({ state: 'done', check, results: now });
    if (now.some((r) => r.state === 'installed')) onInstalled?.();
    // Every agent Install ran for may have changed: read their lists again (background).
    for (const agent of chosen) lists.load(agent, { again: true }).catch(() => undefined);
  }

  // Alt+I (the underlined I, always shown, as in New Project) = Install. Option+I on a Mac types
  // no character here (`code`, not `key`). Alt+letters stop here: the Skills window's own access
  // keys behind the dialog must not act.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !e.code.startsWith('Key')) return;
      e.stopPropagation();
      if (e.code === 'KeyI') {
        e.preventDefault();
        void install();
      }
    }
    el.addEventListener('keydown', onKeyDown);
    return () => {
      el.removeEventListener('keydown', onKeyDown);
    };
  });

  // After Install the focus goes to Close (the one button left), as XP's progress dialogs did.
  useEffect(() => {
    if (phase.state === 'done') cancelRef.current?.focus();
  }, [phase.state]);

  // The list is ONE Tab stop: ↑/↓ move between the rows that can be ticked, Space ticks (the
  // checkbox's own key). Greyed rows are skipped but stay in the list and are read out.
  const stop = listFocus && free.some((r) => r.agent === listFocus) ? listFocus : free[0]?.agent;
  function onListKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const at = free.findIndex((r) => r.agent === stop);
    const to =
      free[e.key === 'ArrowDown' ? Math.min(free.length - 1, at + 1) : Math.max(0, at - 1)];
    if (!to) return;
    setListFocus(to.agent);
    boxRefs.current.get(to.agent)?.focus();
  }

  const check = phase.state === 'checking' ? null : phase.check;
  const verdict = check ? verdictOf(check) : null;
  const resultOf = (agent: string) => results?.find((r) => r.agent === agent) ?? null;

  return (
    <div className="skills__modal">
      <div
        ref={ref}
        className="window skill-install"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={questionId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            Add New Skills - Security Warning
          </div>
          <div className="title-bar-controls">
            <button
              type="button"
              aria-label="Close"
              tabIndex={-1}
              disabled={installing}
              onClick={onClose}
            />
          </div>
        </div>
        <div className="window-body skill-install__body">
          <div className="skill-install__main">
            <p className="skill-install__question" id={questionId}>
              Do you want to install this skill?
            </p>
            <div className="skill-install__file">
              <img src={iconUrl('skill', 32)} alt="" width={32} height={32} />
              <dl>
                <dt>Name:</dt>
                <dd>{hit.name}</dd>
                <dt>From:</dt>
                <dd>{hit.identifier}</dd>
                <dt>Trust:</dt>
                <dd>
                  {trustWord(hit.trust)} ({sourceWord(hit.source)})
                </dd>
              </dl>
            </div>

            <fieldset className="skill-install__group">
              <legend>Security scan by Hermes</legend>
              {check === null ? (
                <p className="skill-install__wait" role="status">
                  {CHECKING_TEXT}
                </p>
              ) : (
                <>
                  <p className="skill-install__verdict">
                    Verdict:{' '}
                    <span className={`skill-install__badge skill-install__badge--${verdict}`}>
                      {verdict}
                    </span>
                  </p>
                  <pre
                    className="skill-install__report"
                    tabIndex={-1}
                    aria-label="Hermes's scan report"
                  >
                    {check.report.join('\n')}
                  </pre>
                </>
              )}
            </fieldset>

            <fieldset className="skill-install__group">
              <legend>Install for</legend>
              <div className="skill-install__agents">
                {rows.map((row) => {
                  const id = `${idBase}-${row.agent}`;
                  const result = resultOf(row.agent);
                  const greyed = !canTick(row) || locked;
                  const checked =
                    row.state === 'installed' || (canTick(row) && ticked.has(row.agent));
                  const note = result ? resultText(result) : rowNote(row, hit.name);
                  return (
                    <div
                      key={row.agent}
                      className={`skill-install__agent${greyed ? ' skill-install__agent--off' : ''}`}
                    >
                      <input
                        ref={(el) => {
                          boxRefs.current.set(row.agent, el);
                        }}
                        id={id}
                        type="checkbox"
                        checked={checked}
                        disabled={greyed}
                        tabIndex={row.agent === stop ? 0 : -1}
                        onFocus={() => setListFocus(row.agent)}
                        onKeyDown={onListKey}
                        onChange={(e) => {
                          const on = e.target.checked;
                          setTicked((t) => {
                            const next = new Set(t);
                            if (on) next.add(row.agent);
                            else next.delete(row.agent);
                            return next;
                          });
                        }}
                      />
                      <label htmlFor={id}>
                        {result ? `${row.agent}:` : row.agent}
                        {note && (
                          <>
                            {' '}
                            <span
                              className={`skill-install__note${result?.state === 'failed' ? ' skill-install__note--failed' : ''}`}
                            >
                              {note}
                            </span>
                          </>
                        )}
                      </label>
                    </div>
                  );
                })}
              </div>
            </fieldset>
          </div>

          <div className="skill-install__buttons">
            <p className="skill-install__progress" id={statusId} role="status">
              {results ? (phase.state === 'done' ? 'Done.' : progressText(results)) : ''}
            </p>
            {phase.state !== 'done' && (
              <button
                type="button"
                className={canInstall ? undefined : 'skill-install__button--off'}
                aria-disabled={!canInstall || undefined}
                aria-keyshortcuts="Alt+I"
                onClick={() => void install()}
              >
                <u>I</u>nstall
              </button>
            )}
            <button
              ref={cancelRef}
              type="button"
              className={installing ? 'skill-install__button--off' : undefined}
              aria-disabled={installing || undefined}
              onClick={() => {
                if (!installing) onClose();
              }}
            >
              {phase.state === 'done' ? 'Close' : 'Cancel'}
            </button>
          </div>
        </div>
        {check && (
          <div className="skill-install__band">
            <img src={iconUrl('warning', 32)} alt="" width={32} height={32} />
            <div aria-label={check.disclaimerTitle} role="note">
              {check.disclaimer.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Hermes blocked the install (designer frame d, left): an XP error box, red X, our bold line,
 * the verdict, Hermes's findings, Hermes's sentence as is, OK only. Where the sentence offers
 * `--force`, one line of ours says the window doesn't.
 */
export function BlockedDialog({
  hit,
  check,
  onClose,
}: {
  hit: HubSkill;
  check: Blocked;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();
  useModal(ref, okRef, onClose, false);
  const verdict = verdictOf(check);
  return (
    <div className="skills__modal">
      <div
        ref={ref}
        className="window skill-blocked"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            Add New Skills
          </div>
          <div className="title-bar-controls">
            <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} />
          </div>
        </div>
        <div className="window-body skill-blocked__body">
          <img src={iconUrl('error', 32)} alt="" width={32} height={32} />
          <div id={textId} className="skill-blocked__text">
            <p className="skill-blocked__lead">Hermes did not install &ldquo;{hit.name}&rdquo;.</p>
            {verdict && (
              <p className="skill-install__verdict">
                Verdict:{' '}
                <span className={`skill-install__badge skill-install__badge--${verdict}`}>
                  {verdict}
                </span>
              </p>
            )}
            <pre className="skill-install__report">{check.report.join('\n')}</pre>
            <p className="skill-blocked__hermes">{check.message}</p>
            {offersForce(check.message) && <p className="skill-blocked__note">{NO_FORCE_LINE}</p>}
          </div>
          <div className="skill-blocked__buttons">
            <button ref={okRef} type="button" onClick={onClose}>
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

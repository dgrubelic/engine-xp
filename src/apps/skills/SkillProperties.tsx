import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { ReportError } from '../../hermes/errorText';
import {
  setSkillEnabled,
  skillIdentifier,
  skillInspect,
  skillText,
  type HubSkill,
  type InstallCheck,
  type SkillText,
} from '../../hermes/skills';
import { iconUrl } from '../../icons';
import { OwnedDialog, type OwnedResize } from '../../wm/OwnedDialog';
import { useModal } from '../newProject/useModal';
import { failureMessage } from './installModel';
import { BlockedDialog, InstallSkillDialog } from './InstallSkillDialog';
import {
  agentTicks,
  canTick,
  CUT_NOTE,
  failedChangeText,
  FIRST_50_NOTE,
  hasAgentsTab,
  hasChanges,
  linesText,
  NO_TEXT,
  tickChanges,
  tickedNow,
  tickNote,
  type AgentTick,
} from './propertiesModel';
import type { SkillLists } from './skillLists';
import { categoryWord, isEssential, sourceWord, trustWord, type SkillRow } from './skillsModel';

/** What Properties shows: an installed skill (a row of the one list) or an Add New Skills
 * result (a registry skill). */
export type PropertiesOf =
  { kind: 'installed'; row: SkillRow } | { kind: 'registry'; hit: HubSkill };

type Tab = 'general' | 'agents';

type TextState = { state: 'loading' } | { state: 'none' } | ({ state: 'shown' } & SkillText);

type Installing =
  | { state: 'check'; hit: HubSkill; agents: string[]; closeAfter: boolean }
  | { state: 'blocked'; hit: HubSkill; check: Extract<InstallCheck, { outcome: 'blocked' }> };

/** Resizable as XP's Open dialog (#214): opens at the #204 size, which is also the smallest;
 * then at the last size until the app quits. */
const PROPERTIES_SIZE: OwnedResize = {
  min: { width: 420, height: 440 },
  start: { width: 420, height: 440 },
  remember: 'skill-properties',
};

interface Props {
  of: PropertiesOf;
  /** Every agent, A to Z. */
  agents: readonly string[];
  lists: SkillLists;
  onClose: () => void;
}

/**
 * A skill's Properties (#204), held against XP file Properties > Security tab (designer v7
 * picture 2 and notes "Properties"): General (icon + name, Category / Source / Trust, the
 * skill's text) and, for installed skills other than hermes-agent, Agents (one tick box per
 * agent, A to Z; ticked = the agent can use it). OK / Cancel / Apply; nothing is written before
 * OK or Apply, and Apply is greyed until a tick changed. hermes-agent and registry skills show
 * General only, with OK only.
 *
 * The text is read when the dialog opens and nowhere else: an installed skill's whole SKILL.md
 * through the bridge's one file read (from the first agent A to Z that has it), a registry
 * skill's first 50 lines through `hermes skills inspect`. It is put in a read-only text box as
 * its value (plain text, never HTML or Markdown).
 *
 * OK / Apply: untick = `skills.disabled` off for that agent, tick = on again, one agent at a
 * time; then only the changed agents' lists are read again. A tick on an agent without the
 * (hub) skill opens the #199 install check with those agents ticked; its Cancel returns here
 * with the ticks kept. Failures: Hermes's words per agent in the XP error box, the dialog stays.
 */
export function SkillProperties({ of, agents, lists, onClose }: Props) {
  const showError = useShowError();
  const ref = useRef<HTMLDivElement>(null);
  const generalRef = useRef<HTMLButtonElement>(null);
  const agentsTabRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const boxRefs = useRef(new Map<string, HTMLInputElement | null>());
  const [tab, setTab] = useState<Tab>('general');
  const [text, setText] = useState<TextState>({ state: 'loading' });
  /** Ticks the user changed (agent -> ticked), until a write makes them Hermes's state. */
  const [wanted, setWanted] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [listFocus, setListFocus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState<Installing | null>(null);
  const installedRef = useRef(false);
  const id = useId();

  const name = of.kind === 'installed' ? of.row.name : of.hit.name;
  const row = of.kind === 'installed' ? of.row : null;
  const withAgents = row !== null && hasAgentsTab(row);
  const ticks = row && withAgents ? agentTicks(row, agents, lists.get) : [];
  const changes = tickChanges(ticks, wanted);
  const dirty = hasChanges(changes);
  const shown = withAgents ? tab : 'general';

  useModal(ref, generalRef, onClose, busy);

  // The text, read once as the dialog opens (on demand only; nothing is kept after it closes).
  useEffect(() => {
    let live = true;
    const read =
      of.kind === 'installed'
        ? of.row.copies[0]
          ? skillText(THIS_MAC, of.row.copies[0].agent, of.row.name, of.row.source)
          : Promise.resolve(null)
        : agents[0]
          ? skillInspect(THIS_MAC, agents[0], of.hit.identifier)
          : Promise.resolve(null);
    read.then(
      (got) => live && setText(got ? { state: 'shown', ...got } : { state: 'none' }),
      (e: unknown) => {
        if (!live) return;
        setText({ state: 'none' });
        showError(e);
      },
    );
    return () => {
      live = false;
    };
    // One read per dialog: what it reads is fixed for its life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function isTicked(tick: AgentTick) {
    return wanted.get(tick.agent) ?? tickedNow(tick);
  }

  function setTick(agent: string, on: boolean) {
    setWanted((now) => new Map(now).set(agent, on));
  }

  /** OK (`close`) or Apply: writes the changed ticks one agent at a time, re-reads only those
   * agents, then opens the install check for newly ticked agents without the skill. */
  async function apply(close: boolean) {
    if (busy || installing) return;
    if (!row || !dirty) {
      if (close) onClose();
      return;
    }
    setBusy(true);
    const failures: string[] = [];
    const done: string[] = [];
    const switches = ticks.filter(
      (t) => changes.turnOn.includes(t.agent) || changes.turnOff.includes(t.agent),
    );
    for (const { agent } of switches) {
      try {
        await setSkillEnabled(THIS_MAC, agent, row.name, changes.turnOn.includes(agent));
        done.push(agent);
      } catch (e) {
        failures.push(`${agent}: ${failureMessage(e)}`);
      }
    }
    // Only the agents a write ran for are read again (a failed one may have changed too).
    await Promise.allSettled(switches.map((t) => lists.load(t.agent, { again: true })));
    setWanted((now) => {
      const next = new Map(now);
      for (const agent of done) next.delete(agent);
      return next;
    });
    let identifier: string | null = null;
    if (changes.install.length > 0) {
      const from = row.copies[0]?.agent;
      try {
        identifier = from ? await skillIdentifier(THIS_MAC, from, row.name, row.source) : null;
        if (identifier === null) {
          failures.push(
            `${changes.install.join(', ')}: Hermes has no hub record of ${row.name}, so it can't be installed from here.`,
          );
        }
      } catch (e) {
        failures.push(`${changes.install.join(', ')}: ${failureMessage(e)}`);
      }
    }
    setBusy(false);
    if (failures.length > 0) {
      showError(
        new ReportError({ summary: failedChangeText(row.name), hermes: failures.join('\n') }),
      );
    }
    if (identifier !== null) {
      installedRef.current = false;
      setInstalling({
        state: 'check',
        hit: {
          name: row.name,
          identifier,
          source: row.source,
          trust: row.trust,
          description: row.description ?? '',
        },
        agents: changes.install,
        closeAfter: close && failures.length === 0,
      });
      return;
    }
    if (close && failures.length === 0) onClose();
  }

  function endInstall(closeAfter: boolean, installFor: readonly string[]) {
    setInstalling(null);
    if (!installedRef.current) return; // Cancel: back here, the ticks kept
    setWanted((now) => {
      const next = new Map(now);
      for (const agent of installFor) next.delete(agent);
      return next;
    });
    if (closeAfter) onClose();
  }

  // Keys of an XP property sheet: Ctrl+Tab / Ctrl+Shift+Tab switch tabs (caught before the
  // modal's own Tab wrap), Alt+A Apply, Alt+G the agents, Alt+I the text, Enter = OK (the
  // default button) from anywhere in the dialog (tabs, ticks, the read-only text box) except
  // on a push button, which presses itself. Alt+letters stop here: the Skills window's own
  // access keys behind the dialog must not act.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      // Keys in the install check opened from here belong to it (it sits inside this frame
      // when drawn in place).
      const owner =
        e.target instanceof Element
          ? e.target.closest('[role="dialog"], [role="alertdialog"]')
          : null;
      if (owner && owner !== el) return;
      if (e.key === 'Tab' && e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (withAgents) switchTab(shown === 'general' ? 'agents' : 'general');
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code.startsWith('Key')) {
        e.stopPropagation();
        if (e.shiftKey) return;
        if (e.code === 'KeyA' && withAgents) {
          e.preventDefault();
          if (dirty) void apply(false);
        } else if (e.code === 'KeyG' && withAgents) {
          e.preventDefault();
          switchTab('agents', false);
          window.setTimeout(() => focusList(), 0);
        } else if (e.code === 'KeyI') {
          e.preventDefault();
          switchTab('general', false);
          window.setTimeout(() => textRef.current?.focus(), 0);
        }
        return;
      }
      if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const t = e.target;
        if (t instanceof HTMLButtonElement && t.getAttribute('role') !== 'tab') return;
        e.preventDefault();
        void apply(true);
      }
    }
    el.addEventListener('keydown', onKeyDown, true);
    return () => {
      el.removeEventListener('keydown', onKeyDown, true);
    };
  });

  function switchTab(to: Tab, focus = true) {
    setTab(to);
    if (focus) (to === 'general' ? generalRef : agentsTabRef).current?.focus();
  }

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (!withAgents || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const to =
        e.key === 'Home'
          ? 'general'
          : e.key === 'End'
            ? 'agents'
            : shown === 'general'
              ? 'agents'
              : 'general';
      switchTab(to);
    }
  }

  // The agents list is ONE Tab stop: ↑/↓ move between the rows that can be ticked, Space ticks
  // (the box's own key). Greyed rows are skipped but stay in the list and are read out.
  const free = ticks.filter(canTick);
  const stop = listFocus && free.some((t) => t.agent === listFocus) ? listFocus : free[0]?.agent;
  function focusList() {
    if (stop) boxRefs.current.get(stop)?.focus();
  }
  function onListKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const at = free.findIndex((t) => t.agent === stop);
    const to =
      free[e.key === 'ArrowDown' ? Math.min(free.length - 1, at + 1) : Math.max(0, at - 1)];
    if (!to) return;
    setListFocus(to.agent);
    boxRefs.current.get(to.agent)?.focus();
  }

  const titleId = `${id}-title`;
  const tabId = (t: Tab) => `${id}-tab-${t}`;
  const panelId = `${id}-panel`;
  const blocked = busy || installing !== null;

  return (
    <OwnedDialog
      frameRef={ref}
      resize={PROPERTIES_SIZE}
      className={`window skill-props${busy ? ' skill-props--busy' : ''}`}
      role="dialog"
      aria-modal="true"
      // A click on a blank spot (face, title bar, empty tab area) focuses the frame, not the
      // Skills window behind, so Esc and Enter keep working (#200).
      tabIndex={-1}
      aria-labelledby={titleId}
    >
      <div className="title-bar wm-window__bar">
        <div className="title-bar-text" id={titleId}>
          {name} Properties
        </div>
        <div className="title-bar-controls">
          <button
            type="button"
            aria-label="Close"
            tabIndex={-1}
            disabled={busy}
            onClick={onClose}
          />
        </div>
      </div>
      <div className="window-body skill-props__body">
        {/* XP.css draws tabs only for `menu[role=tablist]`. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role */}
        <menu role="tablist" aria-label={`${name} Properties`} className="skill-props__tabs">
          <TabButton
            id={tabId('general')}
            tabRef={generalRef}
            selected={shown === 'general'}
            controls={panelId}
            onSelect={() => switchTab('general')}
            onKeyDown={onTabKey}
          >
            General
          </TabButton>
          {withAgents && (
            <TabButton
              id={tabId('agents')}
              tabRef={agentsTabRef}
              selected={shown === 'agents'}
              controls={panelId}
              onSelect={() => switchTab('agents')}
              onKeyDown={onTabKey}
            >
              Agents
            </TabButton>
          )}
        </menu>
        <div
          role="tabpanel"
          id={panelId}
          aria-labelledby={tabId(shown)}
          className="skill-props__panel"
        >
          {shown === 'general' ? (
            <General of={of} text={text} textRef={textRef} textId={`${id}-text`} />
          ) : (
            <div className="skill-props__agents-tab">
              <div className="skill-props__line">
                <span id={`${id}-agents`}>
                  A<u>g</u>ents:
                </span>
                <span>Takes effect in new chats.</span>
              </div>
              <div
                className="skill-props__agents"
                role="group"
                aria-labelledby={`${id}-agents`}
                aria-keyshortcuts="Alt+G"
              >
                {ticks.map((tick) => {
                  const boxId = `${id}-agent-${tick.agent}`;
                  // Greyed only when it can't be ticked; while a write runs the boxes keep
                  // the focus (a disabled box would drop it) and ignore changes.
                  const greyed = !canTick(tick);
                  const note = tickNote(tick);
                  return (
                    <div
                      key={tick.agent}
                      className={`skill-props__agent${canTick(tick) ? '' : ' skill-props__agent--off'}`}
                    >
                      <input
                        ref={(el) => {
                          boxRefs.current.set(tick.agent, el);
                        }}
                        id={boxId}
                        type="checkbox"
                        checked={canTick(tick) && isTicked(tick)}
                        disabled={greyed}
                        tabIndex={tick.agent === stop ? 0 : -1}
                        onFocus={() => setListFocus(tick.agent)}
                        onKeyDown={onListKey}
                        onChange={(e) => {
                          if (!blocked) setTick(tick.agent, e.target.checked);
                        }}
                      />
                      <label htmlFor={boxId}>
                        <img
                          src={iconUrl('agent', 16)}
                          alt=""
                          width={16}
                          height={16}
                          className="skill-props__agent-icon"
                        />
                        {tick.agent}
                        {note && (
                          <>
                            {' '}
                            <span className="skill-props__note">{note}</span>
                          </>
                        )}
                      </label>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div className="skill-props__buttons">
          <button
            type="button"
            className={blocked ? 'skill-install__button--off' : undefined}
            aria-disabled={blocked || undefined}
            onClick={() => void apply(true)}
          >
            OK
          </button>
          {withAgents && (
            <>
              <button
                type="button"
                className={busy ? 'skill-install__button--off' : undefined}
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (!busy) onClose();
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className={!dirty || blocked ? 'skill-install__button--off' : undefined}
                aria-disabled={!dirty || blocked || undefined}
                aria-keyshortcuts="Alt+A"
                onClick={() => {
                  if (dirty) void apply(false);
                }}
              >
                <u>A</u>pply
              </button>
            </>
          )}
        </div>
      </div>
      {/* Owned by Properties: centred over it (also after a move), Properties greyed meanwhile. */}
      {installing?.state === 'check' && (
        <InstallSkillDialog
          hit={installing.hit}
          agents={agents}
          checkFor={installing.agents[0] ?? ''}
          lists={lists}
          initialTicked={installing.agents}
          onInstalled={() => {
            installedRef.current = true;
          }}
          onBlocked={(check) => setInstalling({ state: 'blocked', hit: installing.hit, check })}
          onFailed={(e) => {
            setInstalling(null);
            showError(e);
          }}
          onClose={() => endInstall(installing.closeAfter, installing.agents)}
        />
      )}
      {installing?.state === 'blocked' && (
        <BlockedDialog
          hit={installing.hit}
          check={installing.check}
          onClose={() => setInstalling(null)}
        />
      )}
    </OwnedDialog>
  );
}

function TabButton({
  id,
  tabRef,
  selected,
  controls,
  onSelect,
  onKeyDown,
  children,
}: {
  id: string;
  tabRef: RefObject<HTMLButtonElement | null>;
  selected: boolean;
  controls: string;
  onSelect: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      ref={tabRef}
      type="button"
      role="tab"
      id={id}
      aria-selected={selected}
      aria-controls={controls}
      tabIndex={selected ? 0 : -1}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      {children}
    </button>
  );
}

/** General: icon + name, the facts Hermes gives (a missing one is left out), the text. */
function General({
  of,
  text,
  textRef,
  textId,
}: {
  of: PropertiesOf;
  text: TextState;
  textRef: RefObject<HTMLTextAreaElement | null>;
  textId: string;
}) {
  const name = of.kind === 'installed' ? of.row.name : of.hit.name;
  const facts: [string, string][] =
    of.kind === 'installed'
      ? [
          ...(of.row.category
            ? ([['Category:', categoryWord(of.row.category)]] as [string, string][])
            : []),
          ['Source:', sourceWord(of.row.source)],
          ...(of.row.trust ? ([['Trust:', trustWord(of.row.trust)]] as [string, string][]) : []),
          ...(isEssential(of.row)
            ? ([['On for:', 'all agents (always on)']] as [string, string][])
            : []),
        ]
      : [
          ['Source:', sourceWord(of.hit.source)],
          ['Trust:', trustWord(of.hit.trust)],
          ['From:', of.hit.identifier],
        ];
  const note =
    text.state !== 'shown'
      ? null
      : of.kind === 'registry'
        ? FIRST_50_NOTE
        : text.cut
          ? CUT_NOTE
          : null;
  return (
    <div className="skill-props__general">
      <div className="skill-props__head">
        <img
          src={iconUrl(
            of.kind === 'installed' && isEssential(of.row) ? 'skill-essential' : 'skill',
            32,
          )}
          alt=""
          width={32}
          height={32}
        />
        <span className="skill-props__name">{name}</span>
      </div>
      <dl className="skill-props__facts">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {text.state === 'shown' ? (
        <div className="skill-props__text">
          <div className="skill-props__line">
            <label htmlFor={textId}>
              <u>I</u>nstructions (SKILL.md):
            </label>
            {of.kind === 'installed' && !text.cut && <span>{linesText(text.text)}</span>}
          </div>
          {/* The text is the box's value: plain text, never parsed as HTML or Markdown. */}
          <textarea
            id={textId}
            ref={textRef}
            className="skill-props__box"
            readOnly
            spellCheck={false}
            value={text.text}
            aria-keyshortcuts="Alt+I"
          />
          {note && (
            <p className="skill-props__notice" role="note">
              {note}
            </p>
          )}
        </div>
      ) : (
        <p className="skill-props__none" role="status">
          {text.state === 'loading' ? 'Please wait...' : NO_TEXT}
        </p>
      )}
    </div>
  );
}

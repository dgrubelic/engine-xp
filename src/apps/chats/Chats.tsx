import { homeDir } from '@tauri-apps/api/path';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
} from 'react';
import { acpAgent } from '../../hermes/acp';
import { hermes, THIS_MAC, type Profile } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { HermesGate } from '../../hermes/HermesGate';
import { iconUrl } from '../../icons';
import { useWindowManager } from '../../wm/context';
import type { AppProps } from '../types';
import { ContextMenu } from '../../shell/ContextMenu';
import { showOnBoard } from '../board/boardLinks';
import { openChatWindow } from '../chat/openChatWindow';
import { MenuBar, SizeGrip } from '../explorer/Explorer';
import { contactMenuItems } from './contactMenu';
import { AddAgentDialog } from './AddAgentDialog';
import { PauseAllDialog } from './PauseAllDialog';
import { usePause } from './usePause';
import {
  boardStatus,
  contactsOf,
  sectionsOf,
  type Contact,
  type ContactStatus,
  type NeedsYouItem,
} from './contacts';
import { BOARD_SOURCE_TEXT, BOARD_SOURCE_TIP } from './useBoard';
import { useNeedsYou } from './useNeedsYou';
import { described } from '../../shell/described';

/** The Chats app: the contact list of every Hermes profile, behind the Hermes check. */
export function Chats({ windowId }: AppProps) {
  return (
    <HermesGate>
      <ContactList windowId={windowId} />
    </HermesGate>
  );
}

interface Snapshot {
  profiles: Profile[];
  version: string;
  where: string;
}

type Loaded = { ok: true; snapshot: Snapshot } | { ok: false; error: unknown };

/** What the list shows: the profile list, Hermes's version and the connection's name. */
async function load(connectionId: string): Promise<Loaded> {
  try {
    const [profiles, version, connections] = await Promise.all([
      hermes.profileList(connectionId),
      hermes.version(connectionId),
      hermes.connections(),
    ]);
    const where = connections.find((c) => c.id === connectionId)?.name ?? connectionId;
    return { ok: true, snapshot: { profiles, version, where } };
  } catch (error) {
    return { ok: false, error };
  }
}

function ContactList({ windowId }: { windowId: string }) {
  const showError = useShowError();
  const { openApp, dispatch } = useWindowManager();
  const rootRef = useRef<HTMLDivElement>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<ContactStatus>>(new Set());
  const [adding, setAdding] = useState(false);
  const [confirmPause, setConfirmPause] = useState(false);
  const pause = usePause(THIS_MAC, showError);
  const pauseRef = useRef<HTMLButtonElement>(null);
  const resumeRef = useRef<HTMLButtonElement>(null);
  // After a pause or resume (WCAG 2.4.3), focus goes to the button that is there once it
  // ends: Resume while the paused bar shows, else Pause all…. The clicked one is gone/disabled.
  const focusAfterPause = useRef(false);
  useEffect(() => {
    if (pause.busy || !focusAfterPause.current) return;
    focusAfterPause.current = false;
    (pause.paused !== null ? resumeRef : pauseRef).current?.focus();
  }, [pause.busy, pause.paused]);
  // The shared board read and everything waiting (also what Wingy shows, #31).
  const { board, approvals, items: needsYou, goToChat, showTask } = useNeedsYou(showError);
  // Agents with an approval waiting in an open chat window.
  const waiting = useMemo(() => new Set(approvals.map((a) => a.target.profile)), [approvals]);

  const apply = useCallback(
    (result: Loaded) => {
      // A failed refresh keeps the last list on screen; Hermes's text goes to the dialog.
      if (result.ok) setSnapshot(result.snapshot);
      else showError(result.error);
      setBusy(false);
    },
    [showError],
  );

  useEffect(() => {
    let live = true;
    void load(THIS_MAC).then((result) => {
      if (live) apply(result);
    });
    return () => {
      live = false;
    };
  }, [apply]);

  async function refresh() {
    setBusy(true);
    pause.reread();
    apply(await load(THIS_MAC));
  }

  // F5 anywhere in the window refreshes, as Actions › Refresh does (F-3, #65). The ref keeps
  // the listener on the latest `refresh` without re-adding it each render.
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F5' || e.defaultPrevented) return;
      e.preventDefault();
      void refreshRef.current();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, []);

  // A contact's right-click menu (#94, `contactMenu.ts`); opens inside `.chats`.
  const [contactMenu, setContactMenu] = useState<{
    profile: Profile;
    at: { x: number; y: number };
    row: HTMLElement;
  } | null>(null);
  const closeContactMenu = useCallback(() => setContactMenu(null), []);
  function openContactMenu(profile: Profile, row: HTMLElement, point?: { x: number; y: number }) {
    const box = rootRef.current?.getBoundingClientRect();
    if (!box) return;
    const rect = row.getBoundingClientRect();
    setSelected(profile.name);
    setContactMenu({
      profile,
      row,
      at: { x: (point?.x ?? rect.left + 24) - box.left, y: (point?.y ?? rect.bottom) - box.top },
    });
  }

  function openAgent(profile: Profile) {
    openApp('agent', {
      title: profile.name,
      key: `${THIS_MAC}/${profile.name}`,
      params: { profile: profile.name, model: profile.model },
    });
  }

  /** "New Chat with <agent>" (#96): the agent window's New chat with no project, the same
   * ACP `session/new` in the home folder, then the chat's window. */
  async function newChat(profile: string) {
    try {
      const cwd = await homeDir();
      const id = await acpAgent(THIS_MAC, profile).newSession(cwd);
      openChatWindow(openApp, {
        profile,
        sessionId: id,
        title: 'New chat',
        cwd,
        place: 'No project',
        fresh: true,
      });
    } catch (e) {
      showError(e);
    }
  }

  function toggle(status: ContactStatus) {
    setCollapsed((old) => {
      const next = new Set(old);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  }

  const profiles = snapshot?.profiles ?? [];
  // Before the first board answer only approvals count; everyone else is Online.
  const statusOf = boardStatus(board ?? [], waiting);
  const sections = sectionsOf(contactsOf(profiles, statusOf));
  const count = snapshot?.profiles.length ?? 0;
  // How much waits for the user (#83): box items, else contacts in Needs you. While it is 0
  // the whole Needs you group (heading + box) is not shown.
  const needsContacts = sections.find((s) => s.status === 'needs_you')?.contacts.length ?? 0;
  const waitingCount = needsYou.length > 0 ? needsYou.length : needsContacts;
  const shown = waitingCount > 0 ? sections : sections.filter((s) => s.status !== 'needs_you');
  const waitingText = useWaitingAnnouncement(waitingCount);
  // If focus was inside the group when it goes, it moves to the list, never to the page.
  const listRef = useRef<HTMLDivElement>(null);
  // The last element focused inside the group. Browsers differ on firing blur when a focused
  // element is removed, so this checks "removed and nothing focused" instead.
  const focusedInNeeds = useRef<Element | null>(null);
  // Focus left the group (#85): forget it, so the group going later moves no focus. Checked a
  // tick later, so a blur fired by the element's own removal (the group going) does not count:
  // the layout effect below has handled that by then, and the element is no longer connected.
  const leftNeeds = (e: FocusEvent<HTMLElement>) => {
    const group = e.currentTarget;
    const from = e.target;
    setTimeout(() => {
      if (focusedInNeeds.current !== from || !from.isConnected) return;
      if (group.contains(document.activeElement)) return;
      focusedInNeeds.current = null;
    }, 0);
  };
  useLayoutEffect(() => {
    const last = focusedInNeeds.current;
    if (waitingCount > 0 || last === null) return;
    focusedInNeeds.current = null;
    if (last.isConnected) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const list = listRef.current;
    (list?.querySelector<HTMLElement>('.chats__contact') ?? list)?.focus();
  }, [waitingCount]);

  return (
    <div className="chats" ref={rootRef}>
      {/* Messenger's menu bar (F-1, #65). */}
      <MenuBar
        menus={[
          {
            label: 'File',
            items: [
              { label: 'Add an agent…', disabled: !snapshot, onSelect: () => setAdding(true) },
              {
                label: 'Close',
                separatorBefore: true,
                onSelect: () => dispatch({ type: 'close', id: windowId }),
              },
            ],
          },
          {
            label: 'Actions',
            items: [
              {
                label: 'Pause all agents…',
                disabled: pause.busy || pause.paused !== null,
                onSelect: () => setConfirmPause(true),
              },
              {
                label: 'Refresh',
                shortcut: 'F5',
                separatorBefore: true,
                disabled: busy,
                onSelect: () => void refresh(),
              },
            ],
          },
          {
            label: 'Help',
            items: [{ label: 'About Engine XP', onSelect: () => openApp('about') }],
          },
        ]}
      />
      {/* Messenger's header: who/where and the connection state (F-3, #65). */}
      <div className="chats__head">
        <img src={iconUrl('my-computer', 32)} alt="" width={32} height={32} />
        <div className="chats__where">
          {snapshot ? (
            <>
              <p
                className="chats__version"
                data-tip={`${snapshot.where} · ${snapshot.version}`}
                {...described(snapshot.version)}
              >
                {snapshot.where} (Connected)
              </p>
              <p className="chats__count">
                {count} {count === 1 ? 'agent' : 'agents'}
              </p>
            </>
          ) : (
            <p className="chats__version">{busy ? 'Asking Hermes…' : 'No answer from Hermes'}</p>
          )}
        </div>
      </div>
      <p className="chats__busy" role="status">
        {busy && snapshot ? 'Refreshing…' : ''}
      </p>
      {pause.paused !== null && (
        <div className="chats__paused" role="status">
          <div className="chats__paused-text">
            <p>
              <strong>Hermes is paused.</strong> New work waits until you resume. Work already
              running finishes.
            </p>
            <p className="chats__paused-source">{pause.paused}</p>
          </div>
          <button
            type="button"
            ref={resumeRef}
            disabled={pause.busy}
            onClick={() => {
              focusAfterPause.current = true;
              pause.resume();
            }}
          >
            Resume
          </button>
        </div>
      )}

      <p className="visually-hidden" role="status">
        {waitingText}
      </p>

      <div className="chats__list" ref={listRef} tabIndex={-1}>
        {shown.map((section) => {
          const open = !collapsed.has(section.status);
          const headId = `${windowId}-${section.status}`;
          const isNeeds = section.status === 'needs_you';
          const items = isNeeds ? needsYou : null;
          // Needs you counts what waits (box items, else contacts): the number the status line
          // announces, not the contacts above a longer box (#96).
          const total = isNeeds ? waitingCount : section.contacts.length;
          return (
            <section
              key={section.status}
              className={`chats__section chats__section--${section.status}`}
              aria-labelledby={headId}
              onFocus={isNeeds ? (e) => (focusedInNeeds.current = e.target) : undefined}
              onBlur={isNeeds ? leftNeeds : undefined}
            >
              <h2 className="chats__section-title" id={headId}>
                <button
                  type="button"
                  className="xp-plain chats__toggle"
                  aria-expanded={open}
                  onClick={() => toggle(section.status)}
                >
                  <span aria-hidden="true">{open ? '▼' : '▶'}</span> {section.title} ({total})
                </button>
              </h2>
              {open && items && (
                <NeedsYouBox items={items} onGoToChat={goToChat} onShowTask={showTask} />
              )}
              {open && section.contacts.length > 0 && (
                <ul className="chats__contacts" aria-labelledby={headId}>
                  {section.contacts.map((contact) => (
                    <ContactRow
                      key={contact.profile.name}
                      contact={contact}
                      icon={section.icon}
                      selected={selected === contact.profile.name}
                      onSelect={() => setSelected(contact.profile.name)}
                      onOpen={() => openAgent(contact.profile)}
                      onMenu={(row, point) => openContactMenu(contact.profile, row, point)}
                    />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      {/* Messenger 4.7's "I want to…" box (F-2, #65): link-style tasks with 16 px icons. */}
      <section className="chats__want" aria-labelledby={`${windowId}-want`}>
        <h2 className="chats__want-title" id={`${windowId}-want`}>
          I want to…
        </h2>
        <button
          type="button"
          className="xp-plain chats__task"
          disabled={!snapshot}
          onClick={() => setAdding(true)}
        >
          <img src={iconUrl('agent', 16)} alt="" width={16} height={16} draggable={false} />
          <span>Add an agent</span>
        </button>
        <button
          type="button"
          className="xp-plain chats__task"
          ref={pauseRef}
          disabled={pause.busy || pause.paused !== null}
          onClick={() => setConfirmPause(true)}
        >
          <img src={iconUrl('power', 16)} alt="" width={16} height={16} draggable={false} />
          <span>Pause all agents…</span>
        </button>
      </section>
      <div className="chats__statusbar xp-statusbar">
        <p className="chats__source" data-tip={BOARD_SOURCE_TIP} {...described(BOARD_SOURCE_TIP)}>
          {BOARD_SOURCE_TEXT}
        </p>
        {snapshot && (
          <p
            className="chats__status-version"
            data-tip="hermes --version"
            {...described('hermes --version')}
          >
            {snapshot.version}
          </p>
        )}
        <SizeGrip />
      </div>
      {contactMenu && (
        <ContextMenu
          label={contactMenu.profile.name}
          at={contactMenu.at}
          returnFocus={contactMenu.row}
          onClose={closeContactMenu}
          items={contactMenuItems(contactMenu.profile.name, board, {
            openAgent: () => openAgent(contactMenu.profile),
            newChat: () => void newChat(contactMenu.profile.name),
            showTasks: () =>
              showOnBoard(openApp, { kind: 'agent', agent: contactMenu.profile.name }),
            showTask: (task) => showOnBoard(openApp, { kind: 'task', task }),
          }).map((item) => ({
            ...item,
            onSelect: () => {
              setContactMenu(null);
              item.onSelect?.();
            },
          }))}
        />
      )}
      {confirmPause && (
        <PauseAllDialog
          onClose={() => setConfirmPause(false)}
          onConfirm={() => {
            setConfirmPause(false);
            focusAfterPause.current = true;
            pause.pause();
          }}
        />
      )}
      {adding && snapshot && (
        <AddAgentDialog
          connectionId={THIS_MAC}
          profiles={snapshot.profiles}
          onClose={() => setAdding(false)}
          onCreated={(name) => {
            setAdding(false);
            setSelected(name);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

interface RowProps {
  contact: Contact;
  icon: Parameters<typeof iconUrl>[0];
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  /** Right-click (at the pointer) or Shift+F10 / the context-menu key (under the row). */
  onMenu: (row: HTMLElement, point?: { x: number; y: number }) => void;
}

/** One contact: click or focus selects, double-click or Enter opens the agent window,
 * right-click or Shift+F10 opens its menu (#94). */
function ContactRow({ contact, icon, selected, onSelect, onOpen, onMenu }: RowProps) {
  return (
    <li>
      <button
        type="button"
        className={`xp-plain chats__contact${selected ? ' chats__contact--selected' : ''}`}
        onClick={onSelect}
        onFocus={onSelect}
        onDoubleClick={onOpen}
        onContextMenu={(e) => {
          e.preventDefault();
          // A context menu from the keyboard has no pointer position: open under the row.
          const fromKeys = e.clientX === 0 && e.clientY === 0;
          onMenu(e.currentTarget, fromKeys ? undefined : { x: e.clientX, y: e.clientY });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onOpen();
          } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault();
            onMenu(e.currentTarget);
          }
        }}
      >
        <img src={iconUrl(icon, 32)} alt="" width={32} height={32} />
        <span className="chats__contact-text">
          <span className="chats__name">{contact.profile.name}</span>{' '}
          {contact.detail !== '' && <span className="chats__detail">{contact.detail}</span>}
        </span>
      </button>
    </li>
  );
}

/** What the always-present status line says about Needs you (#83): "1 item needs you" /
 * "N items need you" when the count goes up, "Nothing is waiting" when it drops to 0.
 * Nothing on the first load with 0, nothing when the count only goes down. */
function useWaitingAnnouncement(count: number): string {
  const [text, setText] = useState('');
  const last = useRef(0);
  useEffect(() => {
    const before = last.current;
    last.current = count;
    if (count > before) setText(count === 1 ? '1 item needs you' : `${count} items need you`);
    else if (count === 0 && before > 0) setText('Nothing is waiting');
  }, [count]);
  return text;
}

/** The box on top of the list: everything waiting for the user (open approvals, then
 * blocked tasks). An approval's item only leads to its chat, a blocked task's item to Board
 * ("Show task", #95); neither answers anything. */
function NeedsYouBox({
  items,
  onGoToChat,
  onShowTask,
}: {
  items: readonly NeedsYouItem[];
  onGoToChat: (chatKey: string) => void;
  onShowTask: (taskId: string) => void;
}) {
  // Contacts in Needs you without a box item: the group shows, the box does not.
  if (items.length === 0) return null;
  return (
    <ul className="chats__needs">
      {items.map((item) => (
        <li key={item.id} className="chats__need">
          <span className="chats__need-text">
            <span className="chats__name">
              {item.profile} · {item.title}
            </span>{' '}
            <span className="chats__detail">{item.detail}</span>
          </span>
          {item.chatKey !== undefined && (
            <button
              type="button"
              className="chats__go"
              aria-label={`Go to chat: ${item.chat ?? item.detail}`}
              onClick={() => onGoToChat(item.chatKey ?? '')}
            >
              Go to chat
            </button>
          )}
          {item.taskId !== undefined && (
            <button
              type="button"
              className="chats__go"
              aria-label={`Show task: ${item.detail}`}
              onClick={() => onShowTask(item.taskId ?? '')}
            >
              Show task
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

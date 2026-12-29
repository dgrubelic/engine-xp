import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { hermes, THIS_MAC, type Profile } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { HermesGate } from '../../hermes/HermesGate';
import { iconUrl } from '../../icons';
import { useWindowManager } from '../../wm/context';
import { openApprovals, subscribePendingApprovals } from '../chat/openChats';
import { CHAT_APP } from '../chat/openChatWindow';
import type { AppProps } from '../types';
import { AddAgentDialog } from './AddAgentDialog';
import { PauseAllDialog } from './PauseAllDialog';
import { usePause } from './usePause';
import {
  approvalItems,
  blockedItems,
  boardStatus,
  contactsOf,
  sectionsOf,
  type Contact,
  type ContactStatus,
  type NeedsYouItem,
} from './contacts';
import { BOARD_SOURCE_TEXT, useBoard } from './useBoard';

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
  const { openApp, state: wm, dispatch } = useWindowManager();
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
  const board = useBoard(THIS_MAC, showError);
  const approvals = useSyncExternalStore(subscribePendingApprovals, openApprovals);
  // Approvals of this connection waiting in an open chat window, and their agents.
  const ours = useMemo(
    () => approvals.filter((a) => a.target.connectionId === THIS_MAC),
    [approvals],
  );
  const waiting = useMemo(() => new Set(ours.map((a) => a.target.profile)), [ours]);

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

  function openAgent(profile: Profile) {
    openApp('agent', {
      title: profile.name,
      key: `${THIS_MAC}/${profile.name}`,
      params: { profile: profile.name, model: profile.model },
    });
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
  const chatWindows = wm.windows.filter((w) => w.appId === CHAT_APP);
  const needsYou: readonly NeedsYouItem[] = [
    ...approvalItems(
      ours.map((a) => {
        const chatKey = `${THIS_MAC}/${a.target.profile}/${a.target.sessionId}`;
        const chat = chatWindows.find((w) => w.key === chatKey)?.title ?? 'a chat';
        return { id: a.id, profile: a.target.profile, asks: a.asks, chatKey, chat };
      }),
    ),
    ...(board ? blockedItems(board, profiles) : []),
  ];

  function goToChat(chatKey: string) {
    const win = chatWindows.find((w) => w.key === chatKey);
    if (win) dispatch({ type: 'focus', id: win.id });
  }
  const count = snapshot?.profiles.length ?? 0;

  return (
    <div className="chats">
      <div className="chats__head">
        <img src={iconUrl('my-computer', 32)} alt="" width={32} height={32} />
        <div className="chats__where">
          {snapshot ? (
            <>
              <p className="chats__version" title={`${snapshot.where} · ${snapshot.version}`}>
                {snapshot.where} · {snapshot.version}
              </p>
              <p className="chats__count">
                connected · {count} {count === 1 ? 'agent' : 'agents'}
              </p>
            </>
          ) : (
            <p className="chats__version">{busy ? 'Asking Hermes…' : 'No answer from Hermes'}</p>
          )}
        </div>
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          Refresh
        </button>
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

      <div className="chats__list">
        {sections.map((section) => {
          const open = !collapsed.has(section.status);
          const headId = `${windowId}-${section.status}`;
          const items = section.status === 'needs_you' ? needsYou : null;
          const total = section.contacts.length;
          return (
            <section
              key={section.status}
              className={`chats__section chats__section--${section.status}`}
              aria-labelledby={headId}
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
              {open && items && <NeedsYouBox items={items} onGoToChat={goToChat} />}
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
                    />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      <div className="chats__foot">
        <p className="chats__source">{BOARD_SOURCE_TEXT}</p>
        <button type="button" disabled={!snapshot} onClick={() => setAdding(true)}>
          + Add an agent
        </button>
        <button
          type="button"
          ref={pauseRef}
          disabled={pause.busy || pause.paused !== null}
          onClick={() => setConfirmPause(true)}
        >
          Pause all…
        </button>
      </div>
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
}

/** One contact: click or focus selects, double-click or Enter opens the agent window. */
function ContactRow({ contact, icon, selected, onSelect, onOpen }: RowProps) {
  return (
    <li>
      <button
        type="button"
        className={`xp-plain chats__contact${selected ? ' chats__contact--selected' : ''}`}
        onClick={onSelect}
        onFocus={onSelect}
        onDoubleClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onOpen();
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

/** The box on top of the list: everything waiting for the user (open approvals, then
 * blocked tasks). An approval's item only leads to its chat; it never answers anything. */
function NeedsYouBox({
  items,
  onGoToChat,
}: {
  items: readonly NeedsYouItem[];
  onGoToChat: (chatKey: string) => void;
}) {
  if (items.length === 0) {
    return <p className="chats__needs chats__needs--empty">Nothing is waiting for you.</p>;
  }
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
              aria-label={`Go to chat: ${item.detail}`}
              onClick={() => onGoToChat(item.chatKey ?? '')}
            >
              Go to chat
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

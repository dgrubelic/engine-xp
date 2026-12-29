import { homeDir } from '@tauri-apps/api/path';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { acpAgent } from '../../hermes/acp';
import { hermes, THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { pinChat, renameChat, type Chat } from '../../hermes/projects';
import { useProjects } from '../../hermes/projectsContext';
import { iconUrl } from '../../icons';
import { ContextMenu, type ContextMenuItem } from '../../shell/ContextMenu';
import { useWindowManager } from '../../wm/context';
import { showOnBoard } from '../board/boardLinks';
import { openChatWindow } from '../chat/openChatWindow';
import { openTaskCount, workingOn } from '../chats/contactMenu';
import { taskKey } from '../chats/contacts';
import { useBoardPeek } from '../chats/useBoard';
import { isDeleteKey, useDeleteChat } from '../deleteChat/deleteChatContext';
import { MenuBar, SizeGrip } from '../explorer/Explorer';
import { Toolbar, ToolbarButton } from '../explorer/Toolbar';
import type { AppProps } from '../types';
import { ChangeModelDialog } from './ChangeModelDialog';
import {
  ALL,
  filterOptions,
  groupsOf,
  lastActiveText,
  newChatTargets,
  resumeNote,
  sameFilter,
  type ProjectFilter,
} from './agentChats';
import { described } from '../../shell/described';

/** Where a chat row's right-click menu opens, inside `.agent-window`. */
interface RowMenu {
  chat: Chat;
  at: { x: number; y: number };
  row: HTMLElement;
}

/**
 * One agent's window (#22, wireframe 04), opened from a Chats contact: its chats grouped by
 * Hermes project with a project filter and New chat; Pin, Rename and Delete (#131) sit in a
 * chat's right-click menu (#42). Never a chat pane: a chat opens in its own window. The projects snapshot is the
 * desktop's shared one (#28), which also reports Hermes's failures.
 */
export function AgentWindow({ windowId, params }: AppProps) {
  const profile = params.profile ?? '';
  const showError = useShowError();
  const { openApp } = useWindowManager();
  const askDelete = useDeleteChat();
  const { snapshot, status, refresh } = useProjects();
  const busy = status === 'idle' || status === 'loading';
  const [filter, setFilter] = useState<ProjectFilter>(ALL);
  const [selected, setSelected] = useState<string | null>(null);
  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null);
  const [renaming, setRenaming] = useState<Chat | null>(null);
  const [changingModel, setChangingModel] = useState(false);
  // The profile list's model, until Change model sets another (#62).
  const [model, setModel] = useState(params.model ?? '');
  // A restored window (#82) has no model param (never saved, it may have changed since):
  // Hermes's profile list now says which. Unknown or unreadable: no model shown.
  const askModel = params.model === undefined;
  useEffect(() => {
    if (!askModel) return;
    let live = true;
    hermes.profileList(THIS_MAC).then(
      (list) => {
        const now = list.find((p) => p.name === profile)?.model ?? '';
        // A Change model made meanwhile wins: it is newer than this answer.
        if (live) setModel((old) => old || now);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [askModel, profile]);
  const [notice, setNotice] = useState<string | null>(null);
  const closeChangeModel = useCallback(() => setChangingModel(false), []);
  const windowRef = useRef<HTMLDivElement>(null);
  const closeRowMenu = useCallback(() => setRowMenu(null), []);
  // "Working on" (#94): the agent's running board task, from the shared board read (Wingy
  // keeps it going on the desktop); never a read of its own.
  const board = useBoardPeek(THIS_MAC);
  const working = workingOn(board, profile);
  const taskCount = openTaskCount(board, profile);

  /** Opens a chat's menu at a point on screen, or under its row (keyboard). */
  function openRowMenu(chat: Chat, row: HTMLElement, point?: { x: number; y: number }) {
    const box = windowRef.current?.getBoundingClientRect();
    if (!box) return;
    const rect = row.getBoundingClientRect();
    const x = (point?.x ?? rect.left + 24) - box.left;
    const y = (point?.y ?? rect.bottom) - box.top;
    setSelected(chat.id);
    setRowMenu({ chat, at: { x, y }, row });
  }

  // F5 = Refresh (#64, XP's View › Refresh), never while typing (Rename, the Show list).
  useEffect(() => {
    const root = windowRef.current;
    if (!root) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'F5' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if ((e.target as Element).closest('input, textarea, select, [role="menu"]')) return;
      e.preventDefault();
      void refresh();
    };
    root.addEventListener('keydown', onKey);
    return () => root.removeEventListener('keydown', onKey);
  }, [refresh]);

  /** An existing chat: its window replays it with `session/load`. */
  function openChat(chat: Chat) {
    const place = snapshot?.folders.find((f) => f.key === chat.folder)?.name ?? 'No project';
    openChatWindow(openApp, {
      profile,
      sessionId: chat.id,
      title: chat.title ?? 'Untitled chat',
      cwd: chat.cwd,
      place,
      source: chat.source,
    });
  }

  /** ACP `session/new` in a project's primary folder, or the home folder for No project. */
  async function newChat(target: { cwd: string; label: string } | null) {
    try {
      const folder = target?.cwd ?? (await homeDir());
      const id = await acpAgent(THIS_MAC, profile).newSession(folder);
      openChatWindow(openApp, {
        profile,
        sessionId: id,
        title: 'New chat',
        cwd: folder,
        place: target?.label ?? 'No project',
        fresh: true,
      });
    } catch (e) {
      showError(e);
    }
  }

  async function act(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (e) {
      showError(e);
    }
    await refresh();
  }

  const chats = snapshot?.chats.filter((c) => c.profile === profile) ?? [];
  const current = chats.find((c) => c.id === selected) ?? null;
  // The selected chat's resume reason, so keyboard users get it too (not only on hover).
  const currentNote = current ? resumeNote(current) : null;
  const menuChat = rowMenu ? (chats.find((c) => c.id === rowMenu.chat.id) ?? rowMenu.chat) : null;
  const groups = snapshot ? groupsOf(snapshot, profile, filter) : [];
  const options = snapshot ? filterOptions(snapshot, profile) : [];
  const targets = snapshot ? newChatTargets(snapshot, profile) : [];
  const shown = groups.reduce((n, g) => n + g.chats.length, 0);
  // One line in the status bar (CSS ellipsis); the tooltip carries the full text.
  const statusText =
    busy && snapshot
      ? 'Refreshing…'
      : (currentNote ??
        notice ??
        `${shown} ${shown === 1 ? 'chat' : 'chats'} · double-click a chat to open it in its own window`);
  const filterId = `${windowId}-filter`;
  const newChatItems: ContextMenuItem[] = [
    { label: 'New chat (no project)', onSelect: () => void newChat(null) },
    ...targets.map((t) => ({ label: `New chat in ${t.label}`, onSelect: () => void newChat(t) })),
  ];

  return (
    <div className="agent-window" ref={windowRef}>
      <MenuBar
        menus={[
          {
            label: 'File',
            items: [{ label: 'Change model…', onSelect: () => setChangingModel(true) }],
          },
          {
            label: 'View',
            items: [
              { label: 'Refresh', shortcut: 'F5', disabled: busy, onSelect: () => void refresh() },
            ],
          },
        ]}
      />
      <div className="agent-window__head">
        <img src={iconUrl('agent', 32)} alt="" width={32} height={32} />
        <div>
          <p className="agent-window__name">{profile}</p>
          <p className="agent-window__detail">
            {model && model !== '—' ? `${model} · ` : ''}Hermes profile &ldquo;
            {profile}&rdquo;
          </p>
          {working && (
            <p className="agent-window__working">
              Working on: <b>{working.title}</b> · board task {working.id}
              <br />
              <button
                type="button"
                className="xp-plain agent-window__link"
                onClick={() => showOnBoard(openApp, { kind: 'task', task: taskKey(working) })}
              >
                Show task
              </button>{' '}
              ·{' '}
              <button
                type="button"
                className="xp-plain agent-window__link"
                onClick={() => showOnBoard(openApp, { kind: 'agent', agent: profile })}
              >
                {`All ${profile}'s tasks (${taskCount})`}
              </button>
            </p>
          )}
        </div>
      </div>

      {changingModel && (
        <ChangeModelDialog
          connectionId={THIS_MAC}
          profile={profile}
          onClose={closeChangeModel}
          onChanged={(choice) => {
            setChangingModel(false);
            setModel(choice.model);
            setNotice(`New chats use ${choice.model}. Chats already open keep their model.`);
          }}
        />
      )}

      <div className="agent-window__bar">
        <Toolbar label="Standard Buttons">
          <ToolbarButton
            icon="new-chat"
            label="New chat"
            showLabel
            tooltip="New chat (no project)"
            disabled={!snapshot}
            onClick={() => void newChat(null)}
            split={newChatItems}
          />
          {/* Inside the band, at its right end (spec: every band is one full-width strip). */}
          <span className="agent-window__filter">
            <label htmlFor={filterId}>Show</label>
            <select
              id={filterId}
              value={options.findIndex((o) => sameFilter(o.filter, filter))}
              onChange={(e) => setFilter(options[Number(e.target.value)]?.filter ?? ALL)}
              disabled={!snapshot}
            >
              {options.map((o, i) => (
                <option key={o.label} value={i}>
                  {i === 0 ? o.label : `${o.label} (${o.count})`}
                </option>
              ))}
            </select>
          </span>
        </Toolbar>
      </div>

      {renaming && (
        <RenameForm
          chat={renaming}
          onCancel={() => setRenaming(null)}
          onSave={(title) => {
            setRenaming(null);
            void act(() => renameChat(THIS_MAC, renaming, title));
          }}
        />
      )}

      <div className="agent-window__list">
        <div className="agent-window__cols" aria-hidden="true">
          <span>Name</span>
          <span>Last active</span>
          <span>Started in</span>
        </div>
        {!snapshot && <p className="agent-window__empty">{busy ? 'Asking Hermes…' : ''}</p>}
        {groups.map((g) => {
          const headId = `${windowId}-g-${g.key}`;
          return (
            <section key={g.key} className="agent-window__group" aria-labelledby={headId}>
              {/* Explorer "Show in Groups" header (A-5, #67): the name only; the chat count
                  is the tooltip, as in the Explorer groups. */}
              <h2
                className="agent-window__group-title"
                id={headId}
                data-tip={`${g.chats.length} ${g.chats.length === 1 ? 'chat' : 'chats'}`}
                {...described(`${g.chats.length} ${g.chats.length === 1 ? 'chat' : 'chats'}`)}
              >
                {g.title}
                {g.path && <span className="agent-window__path"> {g.path}</span>}
              </h2>
              <ul aria-labelledby={headId}>
                {g.chats.map((chat) => (
                  <ChatRow
                    key={chat.id}
                    chat={chat}
                    selected={selected === chat.id}
                    onSelect={() => setSelected(chat.id)}
                    onOpen={() => openChat(chat)}
                    onMenu={(row, point) => openRowMenu(chat, row, point)}
                    onDelete={askDelete ? (row) => askDelete(chat, row) : undefined}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      {rowMenu && menuChat && (
        <ContextMenu
          label={menuChat.title ?? 'Untitled chat'}
          at={rowMenu.at}
          returnFocus={rowMenu.row}
          onClose={closeRowMenu}
          items={[
            {
              label: menuChat.pinned ? 'Unpin' : 'Pin',
              onSelect: () => {
                setRowMenu(null);
                void act(() => pinChat(THIS_MAC, menuChat, !menuChat.pinned));
              },
            },
            {
              label: 'Rename…',
              onSelect: () => {
                setRowMenu(null);
                setRenaming(menuChat);
              },
            },
            // XP's file menu: Delete next to Rename, after a line (#131). Never deletes by itself.
            ...(askDelete
              ? [
                  {
                    label: 'Delete',
                    separatorBefore: true,
                    onSelect: () => {
                      setRowMenu(null);
                      askDelete(menuChat, rowMenu.row);
                    },
                  },
                ]
              : []),
          ]}
        />
      )}

      {/* Full-width status bar with the size grip (H-1 part 2 / A-8, #65). */}
      <div className="agent-window__statusbar xp-statusbar">
        <p className="agent-window__status" role="status" data-tip={statusText}>
          {statusText}
        </p>
        <SizeGrip />
      </div>
    </div>
  );
}

interface RowProps {
  chat: Chat;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  /** Right-click (at the pointer) or Shift+F10 / the context-menu key (under the row). */
  onMenu: (row: HTMLElement, point?: { x: number; y: number }) => void;
  /** The Delete key (#131): opens Confirm Chat Delete; focus comes back to `row`. */
  onDelete?: (row: HTMLElement) => void;
}

/** One chat: click or focus selects, double-click or Enter opens its chat window, right-click
 * or Shift+F10 opens its Pin/Rename menu. Chats Hermes was not seen to resume are greyed with
 * the reason as tooltip, never hidden. */
function ChatRow({ chat, selected, onSelect, onOpen, onMenu, onDelete }: RowProps) {
  const note = resumeNote(chat);
  const title = chat.title ?? 'Untitled chat';
  const cls = [
    'xp-plain',
    'agent-window__chat',
    selected ? 'agent-window__chat--selected' : '',
    note ? 'agent-window__chat--unchecked' : '',
  ].join(' ');
  return (
    <li>
      <button
        type="button"
        className={cls.trim()}
        data-chat-row=""
        data-tip={note ? `${title}\n${note}` : title}
        {...described(note)}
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
          } else if (onDelete && isDeleteKey(e)) {
            e.preventDefault();
            onDelete(e.currentTarget);
          } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
            // Handled here: browsers differ on whether these keys send a contextmenu event.
            e.preventDefault();
            onMenu(e.currentTarget);
          }
        }}
      >
        <span className="agent-window__chat-name">
          <img src={iconUrl('chat', 16)} alt="" width={16} height={16} />
          <span className="agent-window__chat-title">{title}</span>
          {chat.pinned && <span className="agent-window__pin"> (pinned)</span>}
        </span>{' '}
        <span>{lastActiveText(chat.lastActive)}</span> <span>{chat.source ?? ''}</span>
      </button>
    </li>
  );
}

function RenameForm({
  chat,
  onCancel,
  onSave,
}: {
  chat: Chat;
  onCancel: () => void;
  onSave: (title: string) => void;
}) {
  const [title, setTitle] = useState(chat.title ?? '');
  function submit(e: FormEvent) {
    e.preventDefault();
    if (title.trim() !== '') onSave(title.trim());
  }
  return (
    <form className="agent-window__rename" onSubmit={submit}>
      <label>
        New title{' '}
        <input
          value={title}
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel();
          }}
        />
      </label>
      <button type="submit" disabled={title.trim() === ''}>
        OK
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

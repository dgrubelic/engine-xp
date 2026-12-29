import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { acpAgent } from '../hermes/acp';
import { THIS_MAC } from '../hermes/bridge';
import { useShowError } from '../hermes/errorContext';
import { listFiles, openPath, type FileEntry } from '../hermes/files';
import type { Chat, ProjectFolder as Folder } from '../hermes/projects';
import { useProjects } from '../hermes/projectsContext';
import { useWindowManager } from '../wm/context';
import { lastActiveText, resumeNote } from './agent/agentChats';
import { openChatWindow } from './chat/openChatWindow';
import {
  DetailsView,
  Explorer,
  ExplorerStatusBar,
  TaskBox,
  type DetailsGroup,
} from './explorer/Explorer';
import {
  alsoCalledText,
  chatGroups,
  countText,
  fileKind,
  folderRoots,
  heldBy,
  newChatAgents,
  parentWithin,
  partsBelow,
  type NewChatAgent,
} from './projectFolderView';
import type { AppProps } from './types';

const COLUMNS = ['Name', 'Agent', 'Last active', 'Started in'];

/** Where the window is: the top level (chats + the project's folders) or one real folder. */
type Place = null | { root: string; path: string };

/** Last path segment ("/w/bakery-site" -> "bakery-site"). */
function baseName(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() || path;
}

/**
 * One project folder (#29, wireframe 02), `params.folder` = `ProjectFolder.key`: an Explorer
 * window with the project's chats grouped by agent (every agent with chats there) and the
 * project's real folders. Double-click a chat = its chat window; a folder = browse into it
 * here; a file = macOS `open` (no viewers of ours).
 */
export function ProjectFolder({ windowId, params }: AppProps) {
  const { snapshot, status, refresh } = useProjects();
  const showError = useShowError();
  const { openApp } = useWindowManager();
  const [place, setPlace] = useState<Place>(null);
  const [back, setBack] = useState<Place[]>([]);
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const folder = snapshot?.folders.find((f) => f.key === params.folder);

  // Read Hermes again on open (the store shares a refresh already running).
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The listing of the folder the window is in.
  useEffect(() => {
    if (!place) return;
    let live = true;
    listFiles(THIS_MAC, params.folder ?? '', place.path).then(
      (list) => {
        if (live) setEntries(list);
      },
      (error: unknown) => {
        if (live) showError(error);
      },
    );
    return () => {
      live = false;
    };
  }, [place, params.folder, showError]);

  if (!folder) {
    return (
      <p className="project-folder">
        {snapshot || status === 'error' ? 'This project is no longer in Hermes.' : 'Asking Hermes…'}
      </p>
    );
  }

  function go(next: Place) {
    setBack((b) => [...b, place]);
    setEntries(null);
    setPlace(next);
  }

  function goBack() {
    const prev = back[back.length - 1];
    if (prev === undefined) return;
    setBack((b) => b.slice(0, -1));
    setEntries(null);
    setPlace(prev);
  }

  function goUp() {
    if (!place) return;
    const parent = parentWithin(place.root, place.path);
    go(parent === null ? null : { root: place.root, path: parent });
  }

  function open(path: string) {
    openPath(THIS_MAC, folder?.key ?? '', path).catch(showError);
  }

  function openChat(chat: Chat, f: Folder) {
    openChatWindow(openApp, {
      profile: chat.profile,
      sessionId: chat.id,
      title: chat.title ?? 'Untitled chat',
      cwd: chat.cwd,
      place: f.name,
      source: chat.source,
    });
  }

  /** ACP `session/new` in the agent's project folder, then the new chat's window. */
  async function newChat(agent: NewChatAgent, f: Folder) {
    setMenuOpen(false);
    try {
      const id = await acpAgent(THIS_MAC, agent.profile).newSession(agent.cwd);
      openChatWindow(openApp, {
        profile: agent.profile,
        sessionId: id,
        title: 'New chat',
        cwd: agent.cwd,
        place: f.name,
        fresh: true,
      });
    } catch (e) {
      showError(e);
    }
  }

  const roots = folderRoots(folder);
  const groups = snapshot ? chatGroups(snapshot, folder.key) : [];
  const chatCount = groups.reduce((n, g) => n + g.chats.length, 0);
  const agents = newChatAgents(folder);
  const name = folder.sameName && folder.path ? `${folder.name} (${folder.path})` : folder.name;
  const address = ['Desktop', name, ...(place ? [baseName(place.root)] : [])]
    .concat(place ? partsBelow(place.root, place.path) : [])
    .join(' ▸ ');

  const top: DetailsGroup[] = [
    ...groups.map((g) => ({
      key: `agent-${g.profile}`,
      title: g.profile,
      note: countText(g.chats.length, 'chat', 'chats'),
      rows: g.chats.map((chat) => {
        const title = chat.title ?? 'Untitled chat';
        const note = resumeNote(chat);
        return {
          key: chat.id,
          icon: 'chat' as const,
          name: title,
          cells: [chat.profile, lastActiveText(chat.lastActive), chat.source ?? ''],
          title: note ? `${title}\n${note}` : title,
          dim: note !== null,
          open: () => openChat(chat, folder),
        };
      }),
    })),
    {
      key: 'files',
      title: 'Files in this project',
      note: "the project's real folders",
      rows: roots.map((r) => ({
        key: r.path,
        icon: 'folder' as const,
        name: baseName(r.path),
        cells: ['—', '', r.primary ? 'folder (primary)' : 'folder'],
        title: r.path,
        open: () => go({ root: r.path, path: r.path }),
      })),
    },
  ];

  const listing: DetailsGroup[] = [
    {
      key: 'listing',
      rows: (entries ?? []).map((e) => ({
        key: e.path,
        icon: e.isDir ? ('folder' as const) : ('file' as const),
        name: e.name,
        cells: ['—', lastActiveText(e.modified), fileKind(e)],
        title: e.path,
        open: () => (e.isDir && place ? go({ root: place.root, path: e.path }) : open(e.path)),
      })),
    },
  ];

  const alsoCalled = alsoCalledText(folder);
  const counts = place
    ? entries && countText(entries.length, 'item', 'items')
    : `${countText(chatCount, 'chat', 'chats')}, ${countText(roots.length, 'folder', 'folders')}`;

  return (
    <Explorer
      toolbar={
        <>
          <button type="button" disabled={back.length === 0} onClick={goBack}>
            ◀ Back
          </button>
          <button type="button" disabled={!place} onClick={goUp}>
            ▲ Up
          </button>
          <NewChatMenu
            agents={agents}
            open={menuOpen}
            onToggle={setMenuOpen}
            onPick={(a) => void newChat(a, folder)}
          />
          <button type="button" disabled={status === 'loading'} onClick={() => void refresh()}>
            Refresh
          </button>
        </>
      }
      address={address}
      tasks={
        <>
          <TaskBox title="Project tasks">
            <button
              type="button"
              className="xp-plain explorer__task"
              disabled={agents.length === 0}
              onClick={() => setMenuOpen(true)}
            >
              + New chat here… <span className="explorer__task-hint">(pick an agent)</span>
            </button>
            <button
              type="button"
              className="xp-plain explorer__task"
              disabled={roots.length === 0}
              onClick={() => open(place?.path ?? roots[0]?.path ?? '')}
            >
              Show in Finder
            </button>
          </TaskBox>
          <TaskBox title="Details">
            <p className="explorer__detail-name">{folder.name}</p>
            {roots.map((r) => (
              <p key={r.path} className="explorer__detail-path">
                {r.path}
              </p>
            ))}
            <p className="explorer__detail-held">Held by: {heldBy(folder).join(', ')}</p>
          </TaskBox>
        </>
      }
      status={<ExplorerStatusBar connectionId={THIS_MAC} parts={[counts, alsoCalled]} />}
    >
      {place ? (
        <DetailsView
          id={`${windowId}-files`}
          columns={COLUMNS}
          groups={listing}
          empty={entries ? 'This folder is empty.' : 'Reading the folder…'}
        />
      ) : (
        <DetailsView id={windowId} columns={COLUMNS} groups={top} />
      )}
    </Explorer>
  );
}

interface MenuProps {
  agents: NewChatAgent[];
  open: boolean;
  onToggle: (open: boolean) => void;
  onPick: (agent: NewChatAgent) => void;
}

/** "+ New chat here ▾": one item per agent holding the project (its primary folder). */
function NewChatMenu({ agents, open, onToggle, onPick }: MenuProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    function outside(e: MouseEvent) {
      if (!boxRef.current?.contains(e.target as Node)) onToggle(false);
    }
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open, onToggle]);

  function keyDown(e: KeyboardEvent<HTMLUListElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onToggle(false);
      buttonRef.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    items[(at + step + items.length) % items.length]?.focus();
  }

  return (
    <div className="explorer__menu-box" ref={boxRef}>
      <button
        type="button"
        ref={buttonRef}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={agents.length === 0}
        onClick={() => onToggle(!open)}
      >
        + New chat here ▾
      </button>
      {open && (
        <ul
          className="explorer__menu"
          role="menu"
          aria-label="New chat here"
          ref={menuRef}
          onKeyDown={keyDown}
          // WebKit does not focus a clicked button: keep focus in the menu.
          onMouseDown={(e) => e.preventDefault()}
          onBlur={(e) => {
            if (!boxRef.current?.contains(e.relatedTarget)) onToggle(false);
          }}
        >
          {agents.map((a) => (
            <li role="none" key={a.profile}>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="xp-plain"
                title={a.cwd}
                onClick={() => onPick(a)}
              >
                New chat with {a.profile}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

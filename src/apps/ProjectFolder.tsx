import { useEffect, useMemo, useState } from 'react';
import { acpAgent } from '../hermes/acp';
import { THIS_MAC } from '../hermes/bridge';
import { useShowError } from '../hermes/errorContext';
import { NoticeError } from '../hermes/errorText';
import { listFiles, openPath, type FileEntry } from '../hermes/files';
import type { Chat, ProjectFolder as Folder } from '../hermes/projects';
import { useProjects } from '../hermes/projectsContext';
import type { ContextMenuItem } from '../shell/ContextMenu';
import { useWindowManager } from '../wm/context';
import { lastActiveText } from './agent/agentChats';
import { showOnBoard } from './board/boardLinks';
import { isOpen, type BoardItem } from './board/boardModel';
import { useTaskPlaces } from './board/useTaskPlaces';
import { useBoardPeek, useBoardsPeek } from './chats/useBoard';
import { openChatWindow } from './chat/openChatWindow';
import { useExplorerView } from './explorer/explorerView';
import { AddressBar, type AddressEntry } from './explorer/AddressBar';
import {
  DetailsView,
  Explorer,
  ExplorerStatusBar,
  MenuBar,
  TaskBox,
  TaskLink,
  type DetailsGroup,
} from './explorer/Explorer';
import { useDropMenu } from './explorer/dropMenu';
import {
  emptyHistory,
  notFoundText,
  resolveAddress,
  step,
  visit,
  type History,
  type NavKey,
} from './explorer/navigation';
import { OtherPlaces } from './explorer/OtherPlaces';
import { usePlaces } from './explorer/places';
import { Toolbar, ToolbarButton, ToolbarSeparator } from './explorer/Toolbar';
import { useHermesVersion } from './explorer/useHermesVersion';
import {
  arrangeItems,
  arrangeRows,
  viewItems,
  viewMenu,
  type ArrangeBy,
  type ViewMenuOptions,
} from './explorer/viewMenu';
import {
  agentChatGroups,
  alsoCalledText,
  chatGroups,
  countText,
  fileKind,
  folderRoots,
  heldBy,
  newChatAgents,
  parentWithin,
  partsBelow,
  pathKey,
  withoutGroups,
  type NewChatAgent,
} from './projectFolderView';
import { newProjectItems, useNewProject, withSeparator } from './newProject/newProjectContext';
import type { AppProps } from './types';
import { useDeleteChat } from './deleteChat/deleteChatContext';

const COLUMNS = ['Name', 'Agent', 'Last active', 'Started in'];

/** Title of a file error dialog when there is no file name (#50 item 3). */
const NEUTRAL_TITLE = 'Chats';

/** The most places a Back/Forward menu lists (XP: 9). */
const HISTORY_MENU = 9;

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
 * here; a file = macOS `open` (no viewers of ours). Toolbar, Address band and menus as XP's
 * (#64): our own actions sit in the File/View menus and the task pane.
 */
export function ProjectFolder({ windowId, params }: AppProps) {
  const { snapshot, status, refresh } = useProjects();
  const showError = useShowError();
  const { openApp, dispatch } = useWindowManager();
  const askDelete = useDeleteChat();
  const places = usePlaces();
  const version = useHermesVersion(THIS_MAC);
  const [place, setPlace] = useState<Place>(null);
  const [history, setHistory] = useState<History<Place>>(emptyHistory);
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  // The place left by the last navigation: its row gets the focus in the new place (Up, Back).
  const [cameFrom, setCameFrom] = useState<string | null>(null);
  // Bumped after a typed file path opened the file: the Address box shows this place again.
  const [addressReset, setAddressReset] = useState(0);
  const [grouped, setGrouped] = useState(true);
  const [view, setView] = useExplorerView();
  const [arrange, setArrange] = useState<ArrangeBy>('active');
  const taskMenu = useDropMenu('Start a new chat here');
  const newProject = useNewProject();
  const folder = snapshot?.folders.find((f) => f.key === params.folder);
  // "View board tasks (N)" (#94): open board tasks placed in this folder, by the Board's own
  // rule (#91), from the shared board read (Wingy keeps it going); never a read of its own.
  const board = useBoardPeek(THIS_MAC);
  // Every board's tasks; a bound board's tasks count as its project (#128).
  const boards = useBoardsPeek(THIS_MAC)?.boards;
  const openTasks = useMemo(() => ((board ?? []) as BoardItem[]).filter((t) => isOpen(t)), [board]);
  const taskPlaces = useTaskPlaces(
    snapshot,
    openTasks,
    (e) => showError(e, { title: 'Board' }),
    boards,
  );
  const boardCount = [...(taskPlaces?.values() ?? [])].filter(
    (p) => p.folder !== null && p.folder === params.folder,
  ).length;

  // Read Hermes again on open (the store shares a refresh already running).
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The listing of the folder the window is in. Its errors are macOS text, not Hermes's.
  // `entries` is cleared by each navigation, so a null listing is read (again).
  useEffect(() => {
    if (!place || entries !== null) return;
    let live = true;
    listFiles(THIS_MAC, params.folder ?? '', place.path).then(
      (list) => {
        if (live) setEntries(list);
      },
      (error: unknown) => {
        if (live) showError(error, { title: baseName(place.path) || NEUTRAL_TITLE });
      },
    );
    return () => {
      live = false;
    };
  }, [place, entries, params.folder, showError]);

  if (!folder) {
    return (
      <p className="project-folder">
        {snapshot || status === 'error' ? 'This project is no longer in Hermes.' : 'Asking Hermes…'}
      </p>
    );
  }
  const here: Folder = folder;

  function show(next: Place) {
    setEntries(null);
    setCameFrom(place?.path ?? null);
    setPlace(next);
  }

  function go(next: Place) {
    setHistory((h) => visit(h, place));
    show(next);
  }

  /** Back (negative) or Forward (positive) by `steps`. */
  function jump(steps: number) {
    const done = step(history, place, steps);
    if (!done) return;
    setHistory(done.history);
    show(done.place);
  }

  function goUp() {
    if (!place) return;
    const parent = parentWithin(place.root, place.path);
    go(parent === null ? null : { root: place.root, path: parent });
  }

  function reload() {
    if (place) setEntries(null);
    void refresh();
  }

  function open(path: string) {
    openPath(THIS_MAC, here.key, path).catch((error: unknown) =>
      showError(error, { title: baseName(path) || NEUTRAL_TITLE }),
    );
  }

  function copyPath(path: string) {
    navigator.clipboard
      .writeText(path)
      .catch((error: unknown) => showError(error, { title: NEUTRAL_TITLE }));
  }

  function openChat(chat: Chat) {
    openChatWindow(openApp, {
      profile: chat.profile,
      sessionId: chat.id,
      title: chat.title ?? 'Untitled chat',
      cwd: chat.cwd,
      place: here.name,
      source: chat.source,
    });
  }

  /** ACP `session/new` in the agent's project folder, then the new chat's window. */
  async function newChat(agent: NewChatAgent) {
    try {
      const id = await acpAgent(THIS_MAC, agent.profile).newSession(agent.cwd);
      openChatWindow(openApp, {
        profile: agent.profile,
        sessionId: id,
        title: 'New chat',
        cwd: agent.cwd,
        place: here.name,
        fresh: true,
      });
    } catch (e) {
      showError(e);
    }
  }

  function viewBoardTasks() {
    showOnBoard(openApp, { kind: 'project', folder: here.key });
  }
  const boardTasksItem: ContextMenuItem[] =
    boardCount > 0
      ? [{ label: 'Board tasks', separatorBefore: true, onSelect: viewBoardTasks }]
      : [];

  const roots = folderRoots(here);
  const groups = snapshot ? chatGroups(snapshot, here.key) : [];
  const chatCount = groups.reduce((n, g) => n + g.chats.length, 0);
  const agents = newChatAgents(here);
  const name = here.sameName && here.path ? `${here.name} (${here.path})` : here.name;
  const finderPath = place?.path ?? roots[0]?.path ?? null;
  const placeName = (p: Place) => (p ? baseName(p.path) : name);

  const back = history.back.length > 0 ? () => jump(-1) : null;
  const forward = history.forward.length > 0 ? () => jump(1) : null;
  const up = place ? goUp : null;

  /** Back/Forward ▾: the current place (ticked), then up to 9 places, nearest first. */
  function historyMenu(list: Place[], sign: -1 | 1): ContextMenuItem[] {
    const near = [...list].reverse().slice(0, HISTORY_MENU);
    return [
      { id: 'here', label: placeName(place), radio: true, checked: true, onSelect: () => {} },
      ...near.map((p, i) => ({
        id: String(i + 1),
        label: placeName(p),
        radio: true,
        checked: false,
        onSelect: () => jump(sign * (i + 1)),
      })),
    ];
  }

  const chatWith: ContextMenuItem[] = agents.map((a) => ({
    label: `Chat with ${a.profile}`,
    onSelect: () => void newChat(a),
  }));
  const menuOptions: ViewMenuOptions = {
    view,
    setView,
    arrange,
    setArrange,
    grouped: place ? null : grouped,
    setGrouped,
    back,
    forward,
    up,
    refresh: reload,
  };
  // File › New ▸: Project (#61, as on the desktop), then the agents.
  const project = newProjectItems(newProject);
  const newItems = [...project, ...withSeparator(chatWith, project.length > 0)];
  const newMenu: ContextMenuItem[] =
    newItems.length > 0 ? [{ label: 'New', submenu: newItems }] : [];

  function onNavKey(key: NavKey) {
    if (key === 'back') back?.();
    else if (key === 'forward') forward?.();
    else if (key === 'up') up?.();
    else reload();
  }

  /** Enter or Go in the Address band: a path inside this project's folders, or a desktop
   * project by name; anything else is not found. */
  function goTo(typed: string) {
    const target = resolveAddress(
      typed,
      snapshot?.folders ?? [],
      roots.map((r) => r.path),
    );
    if (!target) {
      showError(new NoticeError(notFoundText(typed)), { title: 'Engine XP' });
    } else if (target.kind === 'path') {
      if (pathKey(target.path) === pathKey(target.root))
        go({ root: target.root, path: target.root });
      else void goToPath(typed, target.root, target.path);
    } else if (target.kind === 'project') {
      if (target.key === here.key) go(null);
      else {
        const other = snapshot?.folders.find((f) => f.key === target.key);
        if (other) places.openProject(other);
      }
    } else if (target.kind === 'my-computer') places.openMyComputer();
    else places.showDesktop();
  }

  /** A typed path below a root: read its parent folder (the same listing call a
   * double-click makes) to learn what it is. A folder is browsed into, a file is opened as a
   * double-click on it would, and a name that is not there is not found. Never lists a file. */
  async function goToPath(typed: string, root: string, path: string) {
    const parent = parentWithin(root, path) ?? root;
    let list: FileEntry[];
    try {
      list = await listFiles(THIS_MAC, params.folder ?? '', parent);
    } catch (error) {
      showError(error, { title: baseName(parent) || NEUTRAL_TITLE });
      return;
    }
    const entry = list.find((e) => pathKey(e.path) === pathKey(path));
    if (!entry) showError(new NoticeError(notFoundText(typed)), { title: 'Engine XP' });
    else if (entry.isDir) go({ root, path: entry.path });
    else {
      open(entry.path);
      setAddressReset((n) => n + 1);
    }
  }

  const tree: AddressEntry[] = [
    { key: 'desktop', label: 'Desktop', icon: 'desktop', depth: 0, pick: places.showDesktop },
    {
      key: 'my-computer',
      label: 'My Computer',
      icon: 'my-computer',
      depth: 1,
      pick: places.openMyComputer,
    },
    ...(snapshot?.folders ?? []).flatMap((f): AddressEntry[] => {
      const mine = f.key === here.key;
      const entry: AddressEntry = {
        key: `p/${f.key}`,
        label: f.sameName && f.path ? `${f.name} (${f.path})` : f.name,
        icon: 'folder',
        depth: 1,
        current: mine && !place,
        pick: () => (mine ? place && go(null) : places.openProject(f)),
      };
      if (!mine || !place) return [entry];
      const below = partsBelow(place.root, place.path);
      const chain = [
        place.root,
        ...below.map((_, i) => `${place.root}/${below.slice(0, i + 1).join('/')}`),
      ];
      return [
        entry,
        ...chain.map((path, i) => ({
          key: `f/${path}`,
          label: baseName(path),
          title: path,
          icon: 'folder' as const,
          depth: 2 + i,
          current: i === chain.length - 1,
          pick: () => {
            if (i !== chain.length - 1) go({ root: place.root, path });
          },
        })),
      ];
    }),
  ];

  const top: DetailsGroup[] = [
    ...agentChatGroups(groups, openChat, askDelete),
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

  const alsoCalled = alsoCalledText(here);
  const counts = place
    ? entries && countText(entries.length, 'item', 'items')
    : `${countText(chatCount, 'chat', 'chats')}, ${countText(roots.length, 'folder', 'folders')}`;

  const menuBar = (
    <MenuBar
      menus={[
        {
          label: 'File',
          items: [
            ...newMenu,
            ...(finderPath
              ? [
                  {
                    label: 'Show in Finder',
                    separatorBefore: newMenu.length > 0,
                    onSelect: () => open(finderPath),
                  },
                ]
              : []),
            {
              label: 'Close',
              separatorBefore: true,
              onSelect: () => dispatch({ type: 'close', id: windowId }),
            },
          ],
        },
        {
          label: 'Edit',
          items: finderPath
            ? [{ label: 'Copy folder path', onSelect: () => copyPath(finderPath) }]
            : [],
        },
        { label: 'View', items: [...viewMenu(menuOptions), ...boardTasksItem] },
        {
          label: 'Help',
          items: [{ label: 'About Engine XP', onSelect: () => openApp('about') }],
        },
      ]}
    />
  );

  const bodyMenu: ContextMenuItem[] = [
    { label: 'View', submenu: viewItems(view, setView) },
    { label: 'Arrange Icons by', submenu: arrangeItems(menuOptions) },
    { label: 'Refresh', separatorBefore: true, onSelect: reload },
    ...newMenu.map((m) => ({ ...m, separatorBefore: true })),
  ];

  const prevName =
    history.back.length > 0 ? placeName(history.back[history.back.length - 1] ?? null) : null;
  const nextName =
    history.forward.length > 0
      ? placeName(history.forward[history.forward.length - 1] ?? null)
      : null;

  const toolbar = (
    <Toolbar label="Standard Buttons">
      <ToolbarButton
        icon="nav-back"
        label="Back"
        showLabel
        tooltip={prevName ? `Back to ${prevName}` : 'Back'}
        disabled={!back}
        onClick={() => back?.()}
        split={historyMenu(history.back, -1)}
      />
      <ToolbarButton
        icon="nav-forward"
        label="Forward"
        tooltip={nextName ? `Forward to ${nextName}` : 'Forward'}
        disabled={!forward}
        onClick={() => forward?.()}
        split={historyMenu(history.forward, 1)}
      />
      <ToolbarButton
        icon="nav-up"
        label="Up"
        tooltip="Up one level"
        disabled={!up}
        onClick={goUp}
      />
      {/* XP's Refresh button (IE6 look, #122): never greyed, same as View › Refresh / F5. */}
      <ToolbarButton icon="nav-refresh" label="Refresh" tooltip="Refresh" onClick={reload} />
      <ToolbarSeparator />
      <ToolbarButton icon="views" label="Views" tooltip="Views" menu={viewItems(view, setView)} />
    </Toolbar>
  );

  const shownGroups = place ? listing : grouped ? top : withoutGroups(top);

  return (
    <Explorer
      menuBar={menuBar}
      toolbar={toolbar}
      address={
        <AddressBar
          key={place?.path ?? ''}
          resetKey={addressReset}
          icon="folder"
          text={place ? place.path : name}
          entries={tree}
          onGo={goTo}
        />
      }
      onNavKey={onNavKey}
      bodyMenu={bodyMenu}
      place={place?.path ?? ''}
      focusRow={cameFrom}
      tasks={
        <>
          <TaskBox title="Project tasks">
            <TaskLink
              icon="new-chat"
              menu
              disabled={agents.length === 0}
              onClick={(button) => taskMenu.open(button, chatWith)}
            >
              Start a new chat here
            </TaskLink>
            <TaskLink
              icon="show-in-finder"
              disabled={finderPath === null}
              onClick={() => finderPath && open(finderPath)}
            >
              Show in Finder
            </TaskLink>
            {boardCount > 0 && (
              <TaskLink icon="board" onClick={viewBoardTasks}>
                View board tasks ({boardCount})
              </TaskLink>
            )}
          </TaskBox>
          <OtherPlaces from="project" />
          <TaskBox title="Details">
            <p className="explorer__detail-name">{here.name}</p>
            {roots.map((r) => (
              <p key={r.path} className="explorer__detail-path">
                {r.path}
              </p>
            ))}
            <p className="explorer__detail-held">Held by: {heldBy(here).join(', ')}</p>
          </TaskBox>
          {taskMenu.render()}
        </>
      }
      status={<ExplorerStatusBar version={version} parts={[counts, alsoCalled]} />}
    >
      <DetailsView
        key={place ? 'files' : 'top'}
        id={place ? `${windowId}-files` : windowId}
        columns={COLUMNS}
        view={view}
        groups={arrangeRows(shownGroups, arrange)}
        empty={place ? (entries ? 'This folder is empty.' : 'Reading the folder…') : undefined}
      />
    </Explorer>
  );
}

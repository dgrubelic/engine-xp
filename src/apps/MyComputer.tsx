import { homeDir } from '@tauri-apps/api/path';
import { useEffect, useState } from 'react';
import { acpAgent } from '../hermes/acp';
import { hermes, THIS_MAC } from '../hermes/bridge';
import { useShowError } from '../hermes/errorContext';
import { NoticeError } from '../hermes/errorText';
import type { Chat } from '../hermes/projects';
import { useProjects } from '../hermes/projectsContext';
import type { ContextMenuItem } from '../shell/ContextMenu';
import { useWindowManager } from '../wm/context';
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
} from './explorer/Explorer';
import { notFoundText, resolveAddress, type NavKey } from './explorer/navigation';
import { OtherPlaces } from './explorer/OtherPlaces';
import { usePlaces } from './explorer/places';
import { SystemProperties } from './explorer/SystemProperties';
import { Toolbar, ToolbarButton, ToolbarSeparator } from './explorer/Toolbar';
import { newProjectItems, useNewProject, withSeparator } from './newProject/newProjectContext';
import { useConnectionInfo, versionState } from './explorer/useHermesVersion';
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
  chatGroups,
  countText,
  projectGroup,
  withoutGroups,
} from './projectFolderView';
import type { AppProps } from './types';
import { useDeleteChat } from './deleteChat/deleteChatContext';

/** App id of My Computer (#30); the Start menu's Places entry opens it by this id. */
export const MY_COMPUTER_APP = 'my-computer';

const COLUMNS = ['Name', 'Agent', 'Last active', 'Started in'];

/**
 * My Computer (#30, wireframe 06): the project folder's Explorer window. First the desktop's
 * project folders (#104, group "Projects", like XP's drives and folders first), then Hermes's
 * own "No project" bucket (#21 placement, `Chat.folder === null`), grouped by agent. File ›
 * Properties and View system information open the connection's System Properties (Hermes
 * version, hermes path, connection name), from the same one connection read as the status
 * bar (#50 item 6). File › New ▸ starts a chat with any agent in the home folder (Hermes's
 * "No project"). Same toolbar as the project folder (#64): Back/Forward/Up stay greyed here,
 * as My Computer is a top level with no history of its own.
 */
export function MyComputer({ windowId }: AppProps) {
  const { snapshot, status, refresh } = useProjects();
  const { openApp, dispatch } = useWindowManager();
  const askDelete = useDeleteChat();
  const places = usePlaces();
  const showError = useShowError();
  const connection = useConnectionInfo(THIS_MAC);
  const [properties, setProperties] = useState(false);
  const [grouped, setGrouped] = useState(true);
  const [view, setView] = useExplorerView();
  const [arrange, setArrange] = useState<ArrangeBy>('active');
  const newProject = useNewProject();

  // Read Hermes again on open (the store shares a refresh already running).
  useEffect(() => {
    void refresh();
  }, [refresh]);

  function openChat(chat: Chat) {
    openChatWindow(openApp, {
      profile: chat.profile,
      sessionId: chat.id,
      title: chat.title ?? 'Untitled chat',
      cwd: chat.cwd,
      place: 'No project',
      source: chat.source,
    });
  }

  /** Properties: the shared connection read; ask again only if it failed. */
  function showProperties() {
    const { info } = connection;
    if (info.status === 'done' && (info.connection === null || info.version === null)) {
      connection.retry();
    }
    setProperties(true);
  }

  /** ACP `session/new` in the home folder, then the new chat's window. */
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

  function goTo(typed: string) {
    const target = resolveAddress(typed, snapshot?.folders ?? [], []);
    if (!target || target.kind === 'path') {
      showError(new NoticeError(notFoundText(typed)), { title: 'Engine XP' });
    } else if (target.kind === 'project') {
      const folder = snapshot?.folders.find((f) => f.key === target.key);
      if (folder) places.openProject(folder);
    } else if (target.kind === 'desktop') places.showDesktop();
  }

  function onNavKey(key: NavKey) {
    if (key === 'refresh') void refresh();
  }

  const groups = snapshot ? chatGroups(snapshot, null) : [];
  const count = groups.reduce((n, g) => n + g.chats.length, 0);
  const counts = snapshot
    ? `${countText(snapshot.folders.length, 'project', 'projects')}, ${countText(count, 'chat', 'chats')} in Hermes's “No project”`
    : status === 'error'
      ? 'No answer from Hermes'
      : 'Asking Hermes…';
  // The desktop's project folders first (#104), then the "No project" chats by agent.
  const projects = snapshot ? projectGroup(snapshot, places.openProject) : null;
  const rows = [...(projects ? [projects] : []), ...agentChatGroups(groups, openChat, askDelete)];

  /** File › New ▸: the agents, from Hermes when it opens (every profile, also ones without
   * chats). */
  async function chatWith(): Promise<ContextMenuItem[] | null> {
    try {
      const profiles = await hermes.profileList(THIS_MAC);
      return profiles.map((p) => ({
        label: `Chat with ${p.name}`,
        onSelect: () => void newChat(p.name),
      }));
    } catch (e) {
      showError(e);
      return null;
    }
  }
  /** File › New ▸: Project (#61, as on the desktop), then the agents. */
  async function newItems(): Promise<ContextMenuItem[] | null> {
    const chats = await chatWith();
    const project = newProjectItems(newProject);
    if (!chats) return project.length > 0 ? project : null;
    return [...project, ...withSeparator(chats, project.length > 0)];
  }
  const newMenu: ContextMenuItem[] = [{ label: 'New', loadSubmenu: newItems }];
  const menuOptions: ViewMenuOptions = {
    view,
    setView,
    arrange,
    setArrange,
    grouped,
    setGrouped,
    back: null,
    forward: null,
    up: null,
    refresh: () => void refresh(),
  };

  const tree: AddressEntry[] = [
    { key: 'desktop', label: 'Desktop', icon: 'desktop', depth: 0, pick: places.showDesktop },
    {
      key: 'my-computer',
      label: 'My Computer',
      icon: 'my-computer',
      depth: 1,
      current: true,
      pick: () => {},
    },
    ...(snapshot?.folders ?? []).map((f) => ({
      key: `p/${f.key}`,
      label: f.sameName && f.path ? `${f.name} (${f.path})` : f.name,
      icon: 'folder' as const,
      depth: 1,
      pick: () => places.openProject(f),
    })),
  ];

  return (
    <div className="my-computer">
      <Explorer
        menuBar={
          <MenuBar
            menus={[
              {
                label: 'File',
                items: [
                  ...newMenu,
                  {
                    label: 'Properties',
                    separatorBefore: true,
                    onSelect: showProperties,
                  },
                  {
                    label: 'Close',
                    separatorBefore: true,
                    onSelect: () => dispatch({ type: 'close', id: windowId }),
                  },
                ],
              },
              { label: 'View', items: viewMenu(menuOptions) },
              {
                label: 'Help',
                items: [{ label: 'About Engine XP', onSelect: () => openApp('about') }],
              },
            ]}
          />
        }
        toolbar={
          <Toolbar label="Standard Buttons">
            {/* The ▾ parts stay (greyed) so the toolbar is as wide as in a project folder. */}
            <ToolbarButton
              icon="nav-back"
              label="Back"
              showLabel
              tooltip="Back"
              disabled
              split={[]}
            />
            <ToolbarButton
              icon="nav-forward"
              label="Forward"
              tooltip="Forward"
              disabled
              split={[]}
            />
            <ToolbarButton icon="nav-up" label="Up" tooltip="Up one level" disabled />
            {/* XP's Refresh button (#122): never greyed, same as View › Refresh / F5. */}
            <ToolbarButton
              icon="nav-refresh"
              label="Refresh"
              tooltip="Refresh"
              onClick={() => void refresh()}
            />
            <ToolbarSeparator />
            <ToolbarButton
              icon="views"
              label="Views"
              tooltip="Views"
              menu={viewItems(view, setView)}
            />
          </Toolbar>
        }
        address={<AddressBar icon="my-computer" text="My Computer" entries={tree} onGo={goTo} />}
        onNavKey={onNavKey}
        bodyMenu={[
          { label: 'View', submenu: viewItems(view, setView) },
          { label: 'Arrange Icons by', submenu: arrangeItems(menuOptions) },
          { label: 'Refresh', separatorBefore: true, onSelect: () => void refresh() },
          ...newMenu.map((m) => ({ ...m, separatorBefore: true })),
          { label: 'Properties', separatorBefore: true, onSelect: showProperties },
        ]}
        tasks={
          <>
            <TaskBox title="System tasks">
              <TaskLink icon="system-info" onClick={showProperties}>
                View system information
              </TaskLink>
            </TaskBox>
            <OtherPlaces from="my-computer" />
            {/* XP's Details box (A-10, #65). */}
            <TaskBox title="Details">
              <p className="explorer__detail-name">My Computer</p>
              <p className="explorer__detail-path">System Folder</p>
            </TaskBox>
          </>
        }
        status={
          <ExplorerStatusBar
            version={versionState(connection.info)}
            parts={[
              counts,
              snapshot &&
                'archived, hidden and automated (cron, board) chats left out, as in hermes sessions list',
            ]}
          />
        }
      >
        <DetailsView
          id={windowId}
          columns={COLUMNS}
          view={view}
          groups={arrangeRows(grouped ? rows : withoutGroups(rows), arrange)}
          empty={snapshot ? 'No chats outside a project.' : undefined}
        />
      </Explorer>
      {properties && (
        <SystemProperties info={connection.info} onClose={() => setProperties(false)} />
      )}
    </div>
  );
}

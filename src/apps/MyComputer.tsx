import { homeDir } from '@tauri-apps/api/path';
import { useEffect, useState } from 'react';
import { acpAgent } from '../hermes/acp';
import { hermes, THIS_MAC } from '../hermes/bridge';
import { useShowError } from '../hermes/errorContext';
import type { Chat } from '../hermes/projects';
import { useProjects } from '../hermes/projectsContext';
import type { ContextMenuItem } from '../shell/ContextMenu';
import { useWindowManager } from '../wm/context';
import { openChatWindow } from './chat/openChatWindow';
import {
  DetailsView,
  DropButton,
  Explorer,
  ExplorerStatusBar,
  MenuBar,
  TaskBox,
} from './explorer/Explorer';
import { SystemProperties } from './explorer/SystemProperties';
import { newProjectItems, useNewProject } from './newProject/newProjectContext';
import { useConnectionInfo, versionState } from './explorer/useHermesVersion';
import {
  agentChatGroups,
  chatGroups,
  countText,
  myComputerAddress,
  withoutGroups,
} from './projectFolderView';
import type { AppProps } from './types';

/** App id of My Computer (#30); the Start menu's Places entry opens it by this id. */
export const MY_COMPUTER_APP = 'my-computer';

const COLUMNS = ['Name', 'Agent', 'Last active', 'Started in'];

/**
 * My Computer (#30, wireframe 06): the project folder's Explorer window, fed by Hermes's own
 * "No project" bucket (#21 placement, `Chat.folder === null`), grouped by agent, with the
 * connection's Hermes version in the address and status bar. Properties = the connection's
 * System Properties (Hermes version, hermes path, connection name), from the same one
 * connection read as the status bar (#50 item 6). "+ New chat" starts a chat with any agent
 * in the home folder (Hermes's "No project").
 */
export function MyComputer({ windowId }: AppProps) {
  const { snapshot, status, refresh } = useProjects();
  const { openApp } = useWindowManager();
  const showError = useShowError();
  const connection = useConnectionInfo(THIS_MAC);
  const [properties, setProperties] = useState(false);
  const [grouped, setGrouped] = useState(true);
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

  /** The agents, from Hermes when the menu opens (every profile, also ones without chats). */
  async function agentItems(): Promise<ContextMenuItem[] | null> {
    try {
      const profiles = await hermes.profileList(THIS_MAC);
      return profiles.map((p) => ({
        label: `New chat with ${p.name}`,
        onSelect: () => void newChat(p.name),
      }));
    } catch (e) {
      showError(e);
      return null;
    }
  }

  const groups = snapshot ? chatGroups(snapshot, null) : [];
  const count = groups.reduce((n, g) => n + g.chats.length, 0);
  const counts = snapshot
    ? `${countText(count, 'chat', 'chats')} in Hermes's “No project”`
    : status === 'error'
      ? 'No answer from Hermes'
      : 'Asking Hermes…';
  const rows = agentChatGroups(groups, openChat);

  return (
    <div className="my-computer">
      <Explorer
        // File > New Project (#61). Until the XP menu bar of #64 lands, the smallest entry.
        menuBar={
          <MenuBar
            menus={[{ label: 'File', items: newProjectItems(newProject, 'New Project...') }]}
          />
        }
        toolbar={
          <>
            <DropButton
              menuLabel="Views"
              items={[
                {
                  label: 'Show in Groups',
                  checked: grouped,
                  onSelect: () => setGrouped((g) => !g),
                },
              ]}
            >
              Views: Details ▾
            </DropButton>
            <DropButton menuLabel="New chat" load={agentItems}>
              + New chat ▾
            </DropButton>
            <button type="button" disabled={status === 'loading'} onClick={() => void refresh()}>
              Refresh
            </button>
            <button type="button" onClick={showProperties}>
              Properties
            </button>
          </>
        }
        address={myComputerAddress(connection.info.version)}
        tasks={
          <TaskBox title="System tasks">
            <button type="button" className="xp-plain explorer__task" onClick={showProperties}>
              View system information
            </button>
          </TaskBox>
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
          groups={grouped ? rows : withoutGroups(rows)}
          empty={snapshot ? 'No chats outside a project.' : undefined}
        />
      </Explorer>
      {properties && (
        <SystemProperties info={connection.info} onClose={() => setProperties(false)} />
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { THIS_MAC } from '../hermes/bridge';
import type { Chat } from '../hermes/projects';
import { useProjects } from '../hermes/projectsContext';
import { useWindowManager } from '../wm/context';
import { openChatWindow } from './chat/openChatWindow';
import { DetailsView, Explorer, ExplorerStatusBar, TaskBox } from './explorer/Explorer';
import { SystemProperties } from './explorer/SystemProperties';
import { agentChatGroups, chatGroups, countText } from './projectFolderView';
import type { AppProps } from './types';

/** App id of My Computer (#30); the Start menu's Places entry opens it by this id. */
export const MY_COMPUTER_APP = 'my-computer';

const COLUMNS = ['Name', 'Agent', 'Last active', 'Started in'];

/**
 * My Computer (#30, wireframe 06): the project folder's Explorer window, fed by Hermes's own
 * "No project" bucket (#21 placement, `Chat.folder === null`), grouped by agent, with the
 * connection's Hermes version in the status bar. Properties = the connection's System
 * Properties (Hermes version, hermes path, connection name).
 */
export function MyComputer({ windowId }: AppProps) {
  const { snapshot, status, refresh } = useProjects();
  const { openApp } = useWindowManager();
  const [properties, setProperties] = useState(false);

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

  const groups = snapshot ? chatGroups(snapshot, null) : [];
  const count = groups.reduce((n, g) => n + g.chats.length, 0);
  const counts = snapshot
    ? `${countText(count, 'chat', 'chats')} in Hermes's “No project”`
    : status === 'error'
      ? 'No answer from Hermes'
      : 'Asking Hermes…';

  return (
    <div className="my-computer">
      <Explorer
        toolbar={
          <>
            <button type="button" disabled={status === 'loading'} onClick={() => void refresh()}>
              Refresh
            </button>
            <button type="button" onClick={() => setProperties(true)}>
              Properties
            </button>
          </>
        }
        address="My Computer"
        tasks={
          <TaskBox title="System tasks">
            <button
              type="button"
              className="xp-plain explorer__task"
              onClick={() => setProperties(true)}
            >
              View system information
            </button>
          </TaskBox>
        }
        status={
          <ExplorerStatusBar
            connectionId={THIS_MAC}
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
          groups={agentChatGroups(groups, openChat)}
          empty={snapshot ? 'No chats outside a project.' : undefined}
        />
      </Explorer>
      {properties && (
        <SystemProperties connectionId={THIS_MAC} onClose={() => setProperties(false)} />
      )}
    </div>
  );
}

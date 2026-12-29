/** The one shared way a board chat opens (#94 fix 1). Made-up chats and folders only. */
import { describe, expect, it, vi } from 'vitest';
import type { ChatExport, TaskPlacement } from '../../hermes/board';
import type { ProjectsSnapshot } from '../../hermes/projects';
import type { OpenOptions } from '../../wm/context';
import { openBoardChat, watchOnly, type BoardChatToOpen } from './openBoardChat';
import { RUN_CHAT_APP } from './runChatModel';

const SNAPSHOT: Pick<ProjectsSnapshot, 'folders'> = {
  folders: [
    {
      key: '/w/site',
      name: 'bakery-site',
      path: '/w/site',
      alsoCalled: [],
      sameName: false,
      projects: [],
    },
  ],
};

const chat = (cwd: string | null): ChatExport => ({
  title: 'Draft the menu page',
  cwd,
  endedAt: 1,
  messages: [],
});

const RUN: BoardChatToOpen = {
  profile: 'coder',
  sessionId: 'local-run-one',
  task: 't_00aa',
  taskStatus: 'done',
  run: 1,
  title: 'Menu page',
};

function setup(exported: ChatExport) {
  const opened: { appId: string; options?: OpenOptions }[] = [];
  const read = vi.fn(() => Promise.resolve(exported));
  const place = vi.fn(
    (_s: unknown, tasks: readonly { id: string; workspace_path: string | null }[]) =>
      Promise.resolve(
        tasks.map((t): TaskPlacement => ({
          taskId: t.id,
          folder: t.workspace_path?.startsWith('/w/site') ? '/w/site' : null,
          profile: null,
          projectId: null,
          placedBy: 'workingFolder',
          path: t.workspace_path,
        })),
      ),
  );
  const openApp = (appId: string, options?: OpenOptions) => opened.push({ appId, options });
  return { opened, read, place, openApp };
}

describe('openBoardChat', () => {
  it('a done task: the normal chat window with exactly the exported cwd and its place', async () => {
    const s = setup(chat('/w/site/menu'));
    const where = await openBoardChat(RUN, {
      openApp: s.openApp,
      snapshot: SNAPSHOT,
      read: s.read,
      place: s.place,
    });
    expect(where).toBe('chat');
    expect(s.read).toHaveBeenCalledWith('this-mac', 'coder', 'local-run-one');
    expect(s.opened).toHaveLength(1);
    expect(s.opened[0]?.appId).toBe('chat');
    expect(s.opened[0]?.options?.params).toMatchObject({
      cwd: '/w/site/menu',
      place: 'bakery-site',
      source: 'kanban',
      task: 't_00aa',
    });
  });

  it('a cwd outside every project: "No project", still that cwd (never the home folder)', async () => {
    const s = setup(chat('/tmp/kanban/t_00aa'));
    await openBoardChat(RUN, {
      openApp: s.openApp,
      snapshot: SNAPSHOT,
      read: s.read,
      place: s.place,
    });
    expect(s.opened[0]?.options?.params).toMatchObject({
      cwd: '/tmp/kanban/t_00aa',
      place: 'No project',
    });
  });

  it('no cwd stored (null or blank): the read-only viewer, no chat window, no guess', async () => {
    for (const cwd of [null, '', '  ']) {
      const s = setup(chat(cwd));
      const where = await openBoardChat(RUN, {
        openApp: s.openApp,
        snapshot: SNAPSHOT,
        read: s.read,
        place: s.place,
      });
      expect(where).toBe('viewer');
      expect(s.opened.map((o) => o.appId)).toEqual([RUN_CHAT_APP]);
      expect(s.place).not.toHaveBeenCalled();
    }
  });

  it('a task that is not done: every run chat opens in the viewer, ended runs too, without a read', async () => {
    for (const taskStatus of ['running', 'blocked', 'ready', 'todo', null]) {
      const s = setup(chat('/w/site'));
      const where = await openBoardChat(
        { ...RUN, taskStatus },
        { openApp: s.openApp, snapshot: SNAPSHOT, read: s.read, place: s.place },
      );
      expect(where).toBe('viewer');
      expect(s.read).not.toHaveBeenCalled();
      expect(s.opened[0]?.options?.params).toMatchObject({ sessionId: 'local-run-one', run: '1' });
    }
  });

  it('watch-only is per task; "created in" (run 0) is never watch-only because of the task', () => {
    expect(watchOnly({ run: 2, taskStatus: 'running' })).toBe(true);
    expect(watchOnly({ run: 2, taskStatus: 'done' })).toBe(false);
    expect(watchOnly({ run: 0, taskStatus: 'running' })).toBe(false);
  });

  it('uses the chat the caller already read (the viewer) instead of reading again', async () => {
    const s = setup(chat('/elsewhere'));
    await openBoardChat(RUN, {
      openApp: s.openApp,
      snapshot: SNAPSHOT,
      chat: chat('/w/site'),
      read: s.read,
      place: s.place,
    });
    expect(s.read).not.toHaveBeenCalled();
    expect(s.opened[0]?.options?.params).toMatchObject({ cwd: '/w/site', place: 'bakery-site' });
  });
});

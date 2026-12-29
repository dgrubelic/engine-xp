/**
 * #94 links outside the Board window: the agent window's "Working on" line, a project folder's
 * "View board tasks (N)" and View ▸ Board tasks, and the run viewer once its run ends. Made-up
 * agents, tasks and folders only.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatExport, KanbanTask, TaskPlacement } from '../../hermes/board';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { THIS_MAC } from '../../hermes/bridge';
import { useBoard } from '../chats/useBoard';
import { projectFolderWindow, PROJECT_FOLDER_APP } from '../projectFolderWindow';
import { apps } from '../registry';
import { resetBoardAsk } from './boardLinks';
import { task } from './fixtures/bigBoard';
import { RUN_CHAT_APP, runChatWindow } from './runChatModel';
import { onDefault, ONE_BOARD } from '../../test/boards';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

afterEach(async () => {
  cleanup();
  await tick();
  clearMocks();
  resetBoardAsk();
  delete desktop.isTauri;
});

const SNAPSHOT: ProjectsSnapshot = {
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
  chats: [],
  errors: [],
};

const RUNNING = task(1, {
  title: 'Check deploy script',
  status: 'running',
  assignee: 'coder',
  workspace_path: '/w/site',
});
const BOARD: KanbanTask[] = [
  RUNNING,
  task(2, {
    title: 'Resize the menu photos',
    status: 'ready',
    assignee: 'coder',
    workspace_path: '/w/site',
  }),
  task(3, { title: 'Old one', status: 'done', assignee: 'coder', workspace_path: '/w/site' }),
  task(4, { title: 'Backups', status: 'todo', assignee: 'ops' }),
];

const CHAT: ChatExport = {
  title: 'Check deploy script',
  cwd: '/w/site/sub',
  endedAt: null,
  messages: [
    {
      role: 'user',
      content: 'Work the task',
      toolCalls: [],
      toolName: null,
      toolCallId: null,
      timestamp: 1,
    },
  ],
};

interface Fake {
  calls: { cmd: string; args: Record<string, unknown> }[];
  board: KanbanTask[];
}

function fakeBridge(): Fake {
  const fake: Fake = { calls: [], board: BOARD };
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    fake.calls.push({ cmd, args: a });
    switch (cmd) {
      case 'kanban_boards':
        return ONE_BOARD;
      case 'kanban_list':
        return fake.board;
      case 'projects':
        return SNAPSHOT;
      case 'profile_list':
        return [{ name: 'coder', model: '—', gateway: 'stopped', active: true }];
      case 'connections':
        return [
          { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
        ];
      case 'hermes_version':
        return 'Hermes Agent v1.1.0';
      case 'project_files':
        return [];
      case 'session_export':
        return CHAT;
      case 'board_places':
        // Stand-in for the Rust rule: the folder the working folder is in.
        return (a.tasks as { id: string; workspace_path: string | null }[]).map(
          (t): TaskPlacement => ({
            taskId: t.id,
            folder:
              SNAPSHOT.folders.find(
                (f) => t.workspace_path === f.key || t.workspace_path?.startsWith(`${f.key}/`),
              )?.key ?? null,
            profile: null,
            projectId: null,
            placedBy: t.workspace_path ? 'workingFolder' : null,
            path: t.workspace_path,
          }),
        );
      default:
        return null;
    }
  });
  return fake;
}

let wm: ReturnType<typeof useWindowManager> | null = null;
/** Opens one window and keeps the window manager at hand. */
function Open({
  appId,
  options,
}: {
  appId: string;
  options: Parameters<ReturnType<typeof useWindowManager>['openApp']>[1];
}) {
  const api = useWindowManager();
  useEffect(() => {
    wm = api;
  });
  useEffect(() => api.openApp(appId, options), [api.openApp]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** The shared board read, as Wingy keeps it going on the desktop. */
function Wingy() {
  useBoard(THIS_MAC, () => {});
  return null;
}

async function renderWith(appId: string, options: Parameters<typeof Open>[0]['options']) {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <Wingy />
          <Open appId={appId} options={options} />
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
  for (let i = 0; i < 8; i += 1) await tick();
}

const boardWindows = () => wm?.state.windows.filter((w) => w.appId === 'board') ?? [];

describe('agent window "Working on" (#94)', () => {
  it('shows the running task with Show task · All coder’s tasks (N), each opening the Board', async () => {
    fakeBridge();
    await renderWith('agent', {
      title: 'coder',
      key: 'this-mac/coder',
      params: { profile: 'coder' },
    });
    const win = screen.getAllByRole('region', { name: 'coder' })[0] as HTMLElement;
    const line = win.querySelector('.agent-window__working') as HTMLElement;
    expect(line.textContent).toContain(
      `Working on: Check deploy script · board task ${RUNNING.id}`,
    );
    // Open tasks only (done is hidden on the Board too).
    fireEvent.click(within(line).getByRole('button', { name: "All coder's tasks (2)" }));
    expect(await screen.findByRole('region', { name: 'coder - Board' })).toBeTruthy();
    fireEvent.click(within(line).getByRole('button', { name: 'Show task' }));
    await waitFor(() =>
      expect(document.querySelector('.board__row--selected')?.getAttribute('data-task')).toBe(
        onDefault(RUNNING.id),
      ),
    );
    expect(boardWindows()).toHaveLength(1);
  });

  it('no running task: no Working on line', async () => {
    const fake = fakeBridge();
    fake.board = BOARD.filter((t) => t.status !== 'running');
    await renderWith('agent', {
      title: 'coder',
      key: 'this-mac/coder',
      params: { profile: 'coder' },
    });
    expect(document.querySelector('.agent-window__working')).toBeNull();
  });
});

describe('project folder ↔ Board (#94)', () => {
  it('"View board tasks (N)" in the task pane and View ▸ Board Tasks open the Board on that project', async () => {
    fakeBridge();
    await renderWith(
      PROJECT_FOLDER_APP,
      projectFolderWindow({ key: '/w/site', name: 'bakery-site' }),
    );
    const win = screen.getAllByRole('region', { name: 'bakery-site' })[0] as HTMLElement;
    const link = await within(win).findByRole('button', { name: 'View board tasks (2)' });
    fireEvent.click(link);
    expect(await screen.findByRole('region', { name: 'bakery-site - Board' })).toBeTruthy();
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project:' }).value).toBe(
      '/w/site',
    );
    // The same from the View menu.
    fireEvent.click(within(win).getByRole('menuitem', { name: 'View' }));
    const view = screen.getByRole('menu', { name: 'View' });
    const item = [...view.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
      (el) => el.textContent === 'Board Tasks',
    );
    expect(item).toBeTruthy();
    fireEvent.click(item as HTMLElement);
    await tick();
    expect(boardWindows()).toHaveLength(1);
  });

  it('a folder without open board tasks shows neither', async () => {
    const fake = fakeBridge();
    fake.board = [BOARD[3] as KanbanTask];
    await renderWith(
      PROJECT_FOLDER_APP,
      projectFolderWindow({ key: '/w/site', name: 'bakery-site' }),
    );
    const win = screen.getAllByRole('region', { name: 'bakery-site' })[0] as HTMLElement;
    expect(within(win).queryByRole('button', { name: /View board tasks/ })).toBeNull();
    fireEvent.click(within(win).getByRole('menuitem', { name: 'View' }));
    expect(screen.getByRole('menu', { name: 'View' }).textContent).not.toContain('Board Tasks');
  });
});

describe('run viewer (#94)', () => {
  const open = runChatWindow({
    profile: 'coder',
    sessionId: 'local-run-one',
    task: onDefault(RUNNING.id),
    run: 1,
    title: 'Check deploy script',
  });

  it('reads the chat again on each board tick while running; never any ACP call', async () => {
    const fake = fakeBridge();
    await renderWith(RUN_CHAT_APP, open);
    const exports = () => fake.calls.filter((c) => c.cmd === 'session_export').length;
    expect(exports()).toBeGreaterThanOrEqual(1);
    const before = exports();
    // F5 = read now.
    fireEvent.keyDown(document.querySelector('.board-run') as HTMLElement, { key: 'F5' });
    for (let i = 0; i < 3; i += 1) await tick();
    expect(exports()).toBe(before + 1);
    expect(fake.calls.filter((c) => c.cmd.startsWith('acp_'))).toEqual([]);
  });

  it('a run that stopped while the task is not done (blocked) stays watch-only', async () => {
    const fake = fakeBridge();
    fake.board = [{ ...RUNNING, status: 'blocked' }];
    await renderWith(RUN_CHAT_APP, open);
    const box = document.querySelector('.board-run') as HTMLElement;
    expect(within(box).getByRole<HTMLTextAreaElement>('textbox').disabled).toBe(true);
    expect(within(box).queryByRole('button', { name: 'Open chat' })).toBeNull();
    expect(box.querySelector('.board-run__why')?.textContent).toContain('blocked, not done');
  });

  it('once the task is done: "Open chat" goes the Board\'s way, with the stored cwd and its Project', async () => {
    const fake = fakeBridge();
    fake.board = [{ ...RUNNING, status: 'done' }];
    await renderWith(RUN_CHAT_APP, open);
    const box = document.querySelector('.board-run') as HTMLElement;
    expect(within(box).queryByRole('textbox')).toBeNull();
    expect(box.textContent).toContain('This task is done: its chat can be opened and continued.');
    expect(within(box).getByRole('status').textContent).toBe('the task is done');
    fireEvent.click(within(box).getByRole('button', { name: 'Open chat' }));
    for (let i = 0; i < 4; i += 1) await tick();
    const chat = wm?.state.windows.find((w) => w.appId === 'chat');
    expect(chat?.key).toBe(`${THIS_MAC}/coder/local-run-one`);
    // Same folder and Project line as the Board's "Open chat ▾" (one shared function): the
    // chat's own stored cwd, placed by `board_places`, never a home fallback.
    expect(chat?.params).toMatchObject({
      cwd: '/w/site/sub',
      place: 'bakery-site',
      source: 'kanban',
      task: onDefault(RUNNING.id),
    });
    const placed = fake.calls.filter((c) => c.cmd === 'board_places').at(-1)?.args.tasks;
    expect(placed).toEqual([
      expect.objectContaining({ workspace_kind: 'dir', workspace_path: '/w/site/sub' }),
    ]);
    expect(fake.calls.some((c) => c.cmd === 'acp_prompt')).toBe(false);
  });
});

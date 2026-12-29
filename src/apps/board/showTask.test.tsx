/**
 * "Show task" (#95): the Needs-you box in Chats and Wingy open the one Board window on Needs
 * you with that task selected and its block reason in the reading pane. Made-up data only.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KanbanTask, TaskDetail } from '../../hermes/board';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { AssistantAgent } from '../assistant/AssistantAgent';
import { assistant } from '../assistant/assistantStore';
import { apps } from '../registry';
import { BOARD_APP } from './boardLinks';
import { task } from './fixtures/bigBoard';
import { blockedEvent, detail } from './fixtures/taskDetail';
import { SHOW_DELAY_MS } from './paneModel';
import { showTaskRequests } from './showTask';
import { onDefault, ONE_BOARD } from '../../test/boards';

vi.mock('../../hermes/notify', () => ({
  askNotifyPermission: () => Promise.resolve(true),
  appInBackground: () => false,
  notify: () => Promise.resolve(),
}));

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));
const settle = async () => {
  await act(() => new Promise((r) => setTimeout(r, SHOW_DELAY_MS + 20)));
  for (let i = 0; i < 4; i += 1) await tick();
};

const BLOCKED_1 = task(1, {
  title: 'Compare 3 till systems',
  status: 'blocked',
  assignee: 'researcher',
});
const BLOCKED_2 = task(2, {
  title: 'Publish the winter menu',
  status: 'blocked',
  assignee: 'writer',
});
const RUNNING = task(3, { title: 'Check deploy script', status: 'running', assignee: 'coder' });
const BOARD: KanbanTask[] = [BLOCKED_1, BLOCKED_2, RUNNING];

const SHOWS: Record<string, TaskDetail> = {
  [BLOCKED_1.id]: detail(BLOCKED_1, {
    events: [blockedEvent(1, 'Monthly price or card fees: which matters more?', 'needs_input')],
  }),
  [BLOCKED_2.id]: detail(BLOCKED_2, {
    events: [blockedEvent(1, 'Is the photo of the soup fine to use?', 'needs_input')],
  }),
  [RUNNING.id]: detail(RUNNING),
};

/** Commands a read-only Board and its jumps must never send. */
const FORBIDDEN =
  /kanban_(stats|comment|unblock|block|assign|reassign|reclaim|archive|create|complete|edit)/;

function fakeBridge() {
  const calls: string[] = [];
  desktop.isTauri = true;
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      calls.push(cmd);
      switch (cmd) {
        case 'profile_list':
          return ['researcher', 'writer', 'coder'].map((name) => ({
            name,
            model: 'm',
            gateway: 'stopped',
            active: false,
          }));
        case 'kanban_boards':
          return ONE_BOARD;
        case 'kanban_list':
          return BOARD;
        case 'kanban_runs':
          return [];
        case 'kanban_show':
          return SHOWS[a.taskId as string] ?? null;
        case 'hermes_version':
          return 'Hermes Agent v1.1.0';
        case 'connections':
          return [
            { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
          ];
        case 'projects':
          return { folders: [], chats: [], errors: [] };
        case 'board_places':
          return (a.tasks as { id: string }[]).map((t) => ({
            taskId: t.id,
            folder: null,
            profile: null,
            projectId: null,
            placedBy: null,
            path: null,
          }));
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
  return calls;
}

/** The WM's openApp, for opening a window later in a test. */
let openApp: ((appId: string) => void) | null = null;

function Open({ appIds }: { appIds: string[] }) {
  const wm = useWindowManager();
  useEffect(() => {
    openApp = wm.openApp;
  });
  useEffect(() => {
    for (const id of appIds) wm.openApp(id);
    // Opened once, like a user would.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

async function renderDesktop(appIds: string[]) {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <Open appIds={appIds} />
          <AssistantAgent />
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
  for (let i = 0; i < 8; i += 1) await tick();
}

const boardWindows = () => screen.queryAllByRole('region', { name: / - Board$/ });
const boardWindow = () => {
  const all = boardWindows();
  expect(all).toHaveLength(1);
  return all[0] as HTMLElement;
};
const selectedRow = () => document.querySelector<HTMLElement>('.board__row--selected');
const pane = () => screen.getByRole('region', { name: 'Reading pane' });

/** Board shows `t` the way a jump must leave it. */
function expectShown(t: KanbanTask, reason: string) {
  const win = boardWindow();
  expect(win.getAttribute('aria-label')).toBe('Needs you - Board');
  expect(win.classList.contains('wm-window--inactive')).toBe(false);
  expect(
    within(win)
      .getByRole('treeitem', { name: /^Needs you/ })
      .getAttribute('aria-selected'),
  ).toBe('true');
  expect(selectedRow()?.dataset.task).toBe(onDefault(t.id));
  expect(within(pane()).getByRole('heading', { level: 2 }).textContent).toBe(t.title);
  expect(within(pane()).getByRole('group', { name: 'Block reason' }).textContent).toContain(reason);
  expect(document.activeElement).toBe(pane());
  expect(pane().scrollTop).toBe(0);
}

beforeEach(() => {
  localStorage.clear();
  assistant.reset();
  showTaskRequests.reset();
});

afterEach(async () => {
  cleanup();
  await tick();
  clearMocks();
  delete desktop.isTauri;
});

describe('Show task (#95)', () => {
  it('from the Needs-you box: opens Board on the task, block reason in view, keyboard-reachable', async () => {
    const calls = fakeBridge();
    await renderDesktop(['chats']);
    expect(boardWindows()).toHaveLength(0);
    const box = document.querySelector('.chats__needs') as HTMLElement;
    const show = within(box).getByRole('button', { name: 'Show task: Publish the winter menu' });
    // A real button (Tab stop, Enter/Space) with a name that says which task.
    expect(show.tagName).toBe('BUTTON');
    expect(show.textContent).toBe('Show task');
    fireEvent.click(show);
    for (let i = 0; i < 6; i += 1) await tick();
    await settle();
    expectShown(BLOCKED_2, 'Is the photo of the soup fine to use?');
    expect(calls.filter((c) => FORBIDDEN.test(c))).toEqual([]);
    // The request was taken: a later Board open (e.g. Start menu) does not jump again.
    expect(showTaskRequests.get()).toBeNull();
  });

  it("from Wingy's balloon: opens Board on that task and the balloon goes", async () => {
    fakeBridge();
    await renderDesktop([]);
    const balloon = await screen.findByRole('status', { name: 'Wingy says' });
    expect(within(balloon).getByText("Agent 'researcher': board task blocked.")).toBeTruthy();
    fireEvent.click(
      within(balloon).getByRole('button', { name: 'Show task: “Compare 3 till systems”' }),
    );
    for (let i = 0; i < 6; i += 1) await tick();
    await settle();
    expectShown(BLOCKED_1, 'Monthly price or card fees: which matters more?');
    // The next balloon (the other blocked task) is the one on screen now.
    expect(screen.queryByText("Agent 'researcher': board task blocked.")).toBeNull();
  });

  it('Board already open: focus and select there, no second Board window', async () => {
    fakeBridge();
    await renderDesktop([BOARD_APP]);
    await settle();
    // The user looks at another folder with another task selected.
    fireEvent.click(within(boardWindow()).getByRole('treeitem', { name: /^running/ }));
    await tick();
    fireEvent.click(
      document.querySelector(`[data-task="${onDefault(RUNNING.id)}"]`) as HTMLElement,
    );
    await settle();
    expect(boardWindow().getAttribute('aria-label')).toBe('running - Board');

    // Chats opens in front of Board; Show task brings Board back.
    act(() => openApp?.('chats'));
    for (let i = 0; i < 8; i += 1) await tick();
    expect(boardWindow().classList.contains('wm-window--inactive')).toBe(true);
    const box = document.querySelector('.chats__needs') as HTMLElement;
    fireEvent.click(
      within(box).getByRole('button', { name: 'Show task: Publish the winter menu' }),
    );
    for (let i = 0; i < 6; i += 1) await tick();
    await settle();
    expectShown(BLOCKED_2, 'Is the photo of the soup fine to use?');
    // Back returns to the folder that was open before the jump.
    fireEvent.click(within(boardWindow()).getByRole('button', { name: 'Back' }));
    await tick();
    expect(boardWindow().getAttribute('aria-label')).toBe('running - Board');
  });
});

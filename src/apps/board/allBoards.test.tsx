/**
 * The Board with every Hermes board (#128): Board: drop-down, Filter Applied, Board column,
 * line 2, Group By ▸ Board, the reading pane's Board: line, show with the task's own board,
 * the same id on two boards, a bound board's tasks in its project, and the single-board user.
 * Made-up boards, projects and tasks only.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { KanbanTask, TaskPlacement } from '../../hermes/board';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { boardJson, NEVER_PATH, ONE_BOARD, type BoardJson } from '../../test/boards';
import { useWindowManager, type WindowManagerApi } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { apps } from '../registry';
import { BOARD_APP, resetBoardAsk, showOnBoard } from './boardLinks';
import { task } from './fixtures/bigBoard';
import { detail } from './fixtures/taskDetail';
import { SHOW_DELAY_MS } from './paneModel';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));
const settle = async () => {
  await act(() => new Promise((r) => setTimeout(r, SHOW_DELAY_MS + 20)));
  for (let i = 0; i < 4; i += 1) await tick();
};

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

/** default (current) and lab (bound to bakery-site's project p_site in profile pm). The
 * archived board is left out by Hermes itself (no `--all`), so it never shows here. */
const TWO_BOARDS: BoardJson[] = [
  boardJson('default', { is_current: true }),
  boardJson('lab', { name: 'Home lab', project_id: 'p_site', project_profile: 'pm' }),
];

// The SAME id, t_00000001, on both boards: two different tasks.
const ON_DEFAULT: KanbanTask[] = [
  task(1, { title: 'Default: pick a till', status: 'blocked', assignee: 'researcher' }),
  task(2, { title: 'Default: deploy', status: 'running', assignee: 'coder' }),
];
const ON_LAB: KanbanTask[] = [
  task(1, { title: 'Lab: rotate logs', status: 'blocked', assignee: 'ops' }),
  task(3, { title: 'Lab: check backup', status: 'ready', assignee: 'ops' }),
];

interface Fake {
  calls: { cmd: string; args: Record<string, unknown> }[];
}

function fakeBridge(boards: BoardJson[] = TWO_BOARDS): Fake {
  const fake: Fake = { calls: [] };
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    fake.calls.push({ cmd, args: a });
    switch (cmd) {
      case 'kanban_boards':
        return boards;
      case 'kanban_list':
        return a.board === 'lab' ? ON_LAB : ON_DEFAULT;
      case 'kanban_show': {
        const list = a.board === 'lab' ? ON_LAB : ON_DEFAULT;
        const t = list.find((x) => x.id === a.taskId);
        return t ? detail(t) : Promise.reject(new Error('no such task'));
      }
      case 'connections':
        return [
          { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
        ];
      case 'hermes_version':
        return 'Hermes Agent v1.1.0';
      case 'projects':
        return SNAPSHOT;
      case 'board_places': {
        // The real rule is in Rust (tested there): here a board binding places the task in
        // bakery-site, everything else is No project.
        const tasks = a.tasks as {
          id: string;
          project_id: string | null;
          board_project_id: string | null;
        }[];
        return tasks.map((t): TaskPlacement =>
          t.project_id === null && t.board_project_id
            ? {
                taskId: t.id,
                folder: '/w/site',
                profile: 'pm',
                projectId: t.board_project_id,
                placedBy: 'board',
                path: null,
              }
            : {
                taskId: t.id,
                folder: null,
                profile: null,
                projectId: null,
                placedBy: null,
                path: null,
              },
        );
      }
      default:
        return null;
    }
  });
  return fake;
}

let wm: WindowManagerApi | null = null;
function OpenBoard() {
  const api = useWindowManager();
  useEffect(() => {
    wm = api;
  });
  useEffect(() => api.openApp(BOARD_APP), [api]);
  return null;
}

async function renderBoard() {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <OpenBoard />
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
  for (let i = 0; i < 10; i += 1) await tick();
}

const rows = () => [...document.querySelectorAll<HTMLElement>('.board__row')];
const titles = () =>
  rows().map((r) => r.querySelector('.board__title, .board__cell--title')?.textContent);
const tree = () => screen.getByRole('tree', { name: 'Folders' });
const folder = (name: RegExp | string) => within(tree()).getByRole('treeitem', { name });
const pane = () => screen.getByRole('region', { name: 'Reading pane' });
const boardBox = () => screen.queryByRole<HTMLSelectElement>('combobox', { name: 'Board:' });
const field = (label: string) => {
  const dt = [...pane().querySelectorAll('dt')].find((d) => d.textContent === label);
  return dt?.nextElementSibling?.textContent ?? null;
};

async function viewMenu(path: string[]) {
  fireEvent.click(screen.getByRole('menuitem', { name: 'View' }));
  for (const name of path.slice(0, -1)) {
    const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((el) =>
      el.textContent?.startsWith(name),
    );
    fireEvent.click(item as HTMLElement);
    await tick();
  }
  const last = path.at(-1) ?? '';
  return [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].filter(
    (el) => el.textContent === last,
  );
}

describe('Board with every Hermes board (#128)', () => {
  it('Needs you covers every board: the same id on two boards is two rows, each with its board', async () => {
    fakeBridge();
    await renderBoard();
    expect(folder(/^Needs you/).textContent).toBe('Needs you (2)');
    expect(titles()).toEqual(['Default: pick a till', 'Lab: rotate logs']);
    expect(rows().map((r) => r.dataset.task)).toEqual(['default/t_00000001', 'lab/t_00000001']);
    // Line 2: agent · status · board · project (the bound board's task sits in its project).
    expect(rows().map((r) => r.querySelector('.board__line2')?.textContent)).toEqual([
      'researcher · blocked · Default · No project',
      'ops · blocked · Home lab · bakery-site',
    ]);
  });

  it('Board: All boards, then each board by name in Hermes order, beside Project:', async () => {
    fakeBridge();
    await renderBoard();
    const box = boardBox() as HTMLSelectElement;
    expect([...box.options].map((o) => o.textContent)).toEqual([
      'All boards',
      'Default',
      'Home lab',
    ]);
    expect(box.value).toBe('*');
    // Right of Project:, in the same fields band.
    const labels = [...document.querySelectorAll('.board__fields .board__field > span')].map(
      (s) => s.textContent,
    );
    expect(labels).toEqual(['Project:', 'Board:', 'Look for:']);
  });

  it('picking a board reads it now, filters list and counts: Filter Applied until Show all boards', async () => {
    const fake = fakeBridge();
    await renderBoard();
    const before = fake.calls.filter(
      (c) => c.cmd === 'kanban_list' && c.args.board === 'lab',
    ).length;
    fireEvent.change(boardBox() as HTMLSelectElement, { target: { value: 'lab' } });
    for (let i = 0; i < 4; i += 1) await tick();
    expect(fake.calls.filter((c) => c.cmd === 'kanban_list' && c.args.board === 'lab').length).toBe(
      before + 1,
    );
    expect(titles()).toEqual(['Lab: rotate logs']);
    expect(folder(/^Needs you/).textContent).toBe('Needs you (1)');
    expect(folder(/^ready/).textContent).toBe('ready (1)');
    const banner = document.querySelector('.board__banner') as HTMLElement;
    expect(within(banner).getByText('Filter Applied')).toBeTruthy();
    expect(document.querySelector('.board__status-filter')?.textContent).toBe('Filter Applied');
    // Board + Project combine: bakery-site holds only the lab task.
    fireEvent.change(screen.getByRole('combobox', { name: 'Project:' }), {
      target: { value: '-' },
    });
    await tick();
    expect(titles()).toEqual([]);
    expect(within(banner).getByRole('button', { name: 'Show all projects' })).toBeTruthy();
    fireEvent.click(within(banner).getByRole('button', { name: 'Show all projects' }));
    await tick();
    // Picking a By project folder does not change the Board filter.
    fireEvent.click(folder(/^bakery-site/));
    await tick();
    expect((boardBox() as HTMLSelectElement).value).toBe('lab');
    fireEvent.click(within(banner).getByRole('button', { name: 'Show all boards' }));
    await tick();
    expect((boardBox() as HTMLSelectElement).value).toBe('*');
    expect(within(banner).queryByRole('button', { name: 'Show all boards' })).toBeNull();
    // Focus moved to the box the link reset, not to the page (#96).
    expect(document.activeElement).toBe(boardBox());
  });

  it('opening a task on another board shows it with its own --board; Board: line in the pane', async () => {
    const fake = fakeBridge();
    await renderBoard();
    fireEvent.click(rows()[1] as HTMLElement);
    await settle();
    const shows = fake.calls.filter((c) => c.cmd === 'kanban_show');
    expect(shows.map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', board: 'lab', taskId: 't_00000001' },
    ]);
    expect(within(pane()).getByRole('heading', { level: 2 }).textContent).toBe('Lab: rotate logs');
    expect(field('Board:')).toBe('Home lab');
    expect(field('Project:')).toBe('bakery-site (the board is bound to this project)');
  });

  it('a link to a task lands on that board when another board has the same id', async () => {
    fakeBridge();
    await renderBoard();
    act(() => showOnBoard(wm?.openApp ?? (() => {}), { kind: 'task', task: 'lab/t_00000001' }));
    await settle();
    expect(document.querySelector('.board__row--selected')?.getAttribute('data-task')).toBe(
      'lab/t_00000001',
    );
    expect(within(pane()).getByRole('heading', { level: 2 }).textContent).toBe('Lab: rotate logs');
    act(() => showOnBoard(wm?.openApp ?? (() => {}), { kind: 'task', task: 'default/t_00000001' }));
    await settle();
    expect(within(pane()).getByRole('heading', { level: 2 }).textContent).toBe(
      'Default: pick a till',
    );
  });

  it('wide table: a Board column left of Project; Group By ▸ Board groups in Hermes order', async () => {
    fakeBridge();
    await renderBoard();
    (await viewMenu(['Reading Pane', 'Off']))[0]?.click();
    await tick();
    const cols = [...document.querySelectorAll('.board__cols > span')].map((s) => s.textContent);
    expect(cols).toEqual(['Title', 'Agent', 'Status', 'Board', 'Project', 'Created', 'Completed']);
    expect(rows()[1]?.querySelectorAll('.board__cell')[3]?.textContent?.trim()).toBe('Home lab');
    const [board] = await viewMenu(['Group By', 'Board']);
    expect(board).toBeTruthy();
    fireEvent.click(board as HTMLElement);
    await tick();
    expect([...document.querySelectorAll('.board__group-head')].map((h) => h.textContent)).toEqual([
      '−Board: Default (1 item)',
      '−Board: Home lab (1 item)',
    ]);
  });

  it('no IPC call ever mentions db_path or default_workdir, and none is a write verb', async () => {
    const fake = fakeBridge();
    await renderBoard();
    fireEvent.click(rows()[1] as HTMLElement);
    await settle();
    expect(JSON.stringify(fake.calls)).not.toContain(NEVER_PATH);
    expect(fake.calls.some((c) => /switch|create|comment|block|assign|archive/.test(c.cmd))).toBe(
      false,
    );
  });
});

describe('single-board user (#128)', () => {
  it('no Board: box, no column, no line-2 name, no Group By entry; only the pane Board: line', async () => {
    fakeBridge(ONE_BOARD);
    await renderBoard();
    expect(boardBox()).toBeNull();
    expect(rows()[0]?.querySelector('.board__line2')?.textContent).toBe(
      'researcher · blocked · No project',
    );
    fireEvent.click(rows()[0] as HTMLElement);
    await settle();
    expect(field('Board:')).toBe('Default');
    (await viewMenu(['Reading Pane', 'Off']))[0]?.click();
    await tick();
    const cols = [...document.querySelectorAll('.board__cols > span')].map((s) => s.textContent);
    expect(cols).toEqual(['Title', 'Agent', 'Status', 'Project', 'Created', 'Completed']);
    expect(await viewMenu(['Group By', 'Board'])).toHaveLength(0);
    expect(
      [...document.querySelectorAll('[role="menuitemradio"]')]
        .map((el) => el.textContent?.replace('●', ''))
        .filter((t) => ['Status', 'Agent', 'Project', 'Board', 'None'].includes(t ?? '')),
    ).toEqual(['Status', 'Agent', 'Project', 'None']);
  });
});

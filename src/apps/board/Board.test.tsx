import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatExport, KanbanTask, TaskDetail, TaskPlacement } from '../../hermes/board';
import { THIS_MAC } from '../../hermes/bridge';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { BOARD_POLL_MS, useBoard } from '../chats/useBoard';
import { apps } from '../registry';
import { BOARD_APP, resetBoardAsk, showOnBoard } from './boardLinks';
import { bigBoard, task } from './fixtures/bigBoard';
import { admitted, blockedEvent, detail, run } from './fixtures/taskDetail';
import { SHOW_DELAY_MS } from './paneModel';
import { onDefault, ONE_BOARD } from '../../test/boards';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

afterEach(async () => {
  cleanup();
  await tick();
  clearMocks();
  vi.useRealTimers();
  delete desktop.isTauri;
});

// Made-up projects, agents and titles only.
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
    {
      key: '/w/lab',
      name: 'home-lab',
      path: '/w/lab',
      alsoCalled: [],
      sameName: false,
      projects: [],
    },
  ],
  // The chat a task was made in (#94: "Chat it was created in"), in its creator's profile.
  chats: [
    {
      profile: 'pm',
      id: 'local-creator-chat',
      title: 'Plan the bakery site',
      source: 'cli',
      cwd: '/w/site',
      gitRepoRoot: null,
      lastActive: 1_798_540_000,
      startedAt: 1_798_540_000,
      pinned: false,
      projectId: null,
      folder: '/w/site',
      compressed: false,
    },
  ],
  errors: [],
};

/** What `sessions export --session-id` answers per chat id (#94's run viewer). */
const EXPORTS: Record<string, ChatExport> = {};

const BOARD: KanbanTask[] = [
  task(1, {
    title: 'Compare 3 till systems',
    status: 'blocked',
    assignee: 'researcher',
    workspace_path: '/w/site',
  }),
  task(2, {
    title: 'Publish the winter menu',
    status: 'blocked',
    assignee: 'writer',
    workspace_path: '/w/site',
  }),
  task(3, {
    title: 'Check deploy script',
    status: 'running',
    assignee: 'coder',
    workspace_path: '/w/site',
  }),
  task(4, {
    title: 'Check last night backup',
    status: 'running',
    assignee: 'coder',
    workspace_path: '/w/lab',
  }),
  task(5, { title: 'Resize the menu photos', status: 'ready', assignee: 'coder' }),
  task(6, {
    title: 'Old finished task',
    status: 'done',
    assignee: 'coder',
    completed_at: 1_700_000_000,
  }),
];
const ARCHIVED = task(7, { title: 'Archived long ago', status: 'archived', assignee: 'ops' });

/** Commands a read-only Board must never send (kanban write verbs, stats). */
const FORBIDDEN =
  /kanban_(stats|comment|unblock|block|assign|reassign|reclaim|archive|create|complete|edit)/;

interface Fake {
  calls: { cmd: string; args: Record<string, unknown> }[];
}

/** What `kanban show` answers per task id: a detail, a rejection (Hermes's failure), or a
 * promise that answers when the test says (a slow Hermes). */
type Shows = Record<string, TaskDetail | { reject: unknown } | { wait: Promise<TaskDetail> }>;

function fakeBridge(board: KanbanTask[] = BOARD, shows: Shows = {}): Fake {
  const fake: Fake = { calls: [] };
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    fake.calls.push({ cmd, args: a });
    switch (cmd) {
      case 'kanban_boards':
        return ONE_BOARD;
      case 'kanban_list':
        return a.archived === true ? [...board, ARCHIVED] : board;
      case 'hermes_version':
        return 'Hermes Agent v1.1.0';
      case 'connections':
        return [
          { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
        ];
      case 'projects':
        return SNAPSHOT;
      case 'board_places': {
        // The real rule lives in Rust (#91); here: a project_id = bakery-site, else
        // workspace_path = the folder key.
        const tasks = a.tasks as {
          id: string;
          project_id: string | null;
          workspace_path: string | null;
        }[];
        return tasks.map((t): TaskPlacement =>
          t.project_id
            ? {
                taskId: t.id,
                folder: '/w/site',
                profile: 'coder',
                projectId: t.project_id,
                placedBy: 'projectId',
                path: null,
              }
            : {
                taskId: t.id,
                folder: t.workspace_path,
                profile: null,
                projectId: null,
                placedBy: t.workspace_path ? 'workingFolder' : null,
                path: t.workspace_path,
              },
        );
      }
      case 'session_export':
        return EXPORTS[a.sessionId as string] ?? Promise.reject(new Error('no such chat'));
      case 'kanban_show': {
        const answer = shows[a.taskId as string];
        if (answer && 'reject' in answer) return Promise.reject(answer.reject as Error);
        if (answer && 'wait' in answer) return answer.wait;
        return answer ?? null;
      }
      default:
        return null;
    }
  });
  return fake;
}

const reads = (f: Fake) => f.calls.filter((c) => c.cmd === 'kanban_list');

function OpenBoard() {
  const { openApp } = useWindowManager();
  useEffect(() => openApp(BOARD_APP), [openApp]);
  return null;
}

/** Another reader of the shared board, like the Chats contact list or Wingy. */
function OtherReader() {
  useBoard(THIS_MAC, () => {});
  return null;
}

async function renderBoard(extra?: React.ReactNode) {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <OpenBoard />
          {extra}
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
  for (let i = 0; i < 6; i += 1) await tick();
}

const tree = () => screen.getByRole('tree', { name: 'Folders' });
const folder = (name: RegExp | string) => within(tree()).getByRole('treeitem', { name });
const rows = () => [...document.querySelectorAll<HTMLElement>('.board__row')];
const rowTitles = () =>
  rows().map((r) => r.querySelector('.board__title, .board__cell--title')?.textContent);
const status = () => document.querySelector('.board__status')?.textContent ?? '';

async function viewMenu(item: string) {
  fireEvent.click(screen.getByRole('menuitem', { name: 'View' }));
  const menu = screen.getByRole('menu', { name: 'View' });
  const entry = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
    (el) => el.closest('[role="menu"]') === menu && el.textContent?.includes(item),
  );
  if (!entry) throw new Error(`no View item ${item}`);
  fireEvent.click(entry);
  for (let i = 0; i < 4; i += 1) await tick();
}

describe('Board window', () => {
  it('opens on Needs you: Hermes blocked tasks only, selected folder, title', async () => {
    fakeBridge();
    await renderBoard();
    expect(folder(/^Needs you/).getAttribute('aria-selected')).toBe('true');
    expect(folder(/^Needs you/).textContent).toBe('Needs you (2)');
    expect(rowTitles()).toEqual(['Compare 3 till systems', 'Publish the winter menu']);
    expect(screen.getByRole('region', { name: 'Needs you - Board' })).toBeTruthy();
    // Line 2: agent · status · project (project last).
    expect(rows()[0]?.querySelector('.board__line2')?.textContent).toBe(
      'researcher · blocked · bakery-site',
    );
  });

  it('folder list shows By status, By agent and By project with counts from the read', async () => {
    fakeBridge();
    await renderBoard();
    expect(folder('running (2)')).toBeTruthy();
    expect(folder('ready (1)')).toBeTruthy();
    expect(folder('coder (3)')).toBeTruthy();
    expect(folder('bakery-site (3)')).toBeTruthy();
    expect(folder('home-lab (1)')).toBeTruthy();
    expect(folder('No project (1)')).toBeTruthy();
    // Done is always in the list, after the open statuses, with its count (#126).
    expect(folder('done (1)')).toBeTruthy();
    const statuses = [...tree().querySelectorAll('[aria-level="2"]')]
      .map((el) => el.querySelector('.board__tree-name')?.textContent)
      .slice(0, 8);
    expect(statuses).toEqual([
      'triage',
      'todo',
      'scheduled',
      'ready',
      'running',
      'blocked',
      'review',
      'done',
    ]);
  });

  it('reads the shared store: one kanban list for every reader, no second poll, no stats', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fake = fakeBridge();
    await renderBoard(<OtherReader />);
    // The other reader's first read, plus at most one more: the Board window opening reads
    // every board at once (#128). Every read names its board.
    const first = reads(fake).length;
    expect(first).toBeGreaterThanOrEqual(1);
    expect(first).toBeLessThanOrEqual(2);
    await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS));
    expect(reads(fake)).toHaveLength(first + 1);
    expect(reads(fake).every((c) => c.args.board === 'default')).toBe(true);
    expect(fake.calls.some((c) => FORBIDDEN.test(c.cmd))).toBe(false);
    expect(fake.calls.filter((c) => c.cmd === 'kanban_show')).toHaveLength(0);
  });

  it("menu bar and bands are Explorer's, names unchanged, no native tooltips (#140)", async () => {
    fakeBridge();
    await renderBoard();
    const root = document.querySelector('.board') as HTMLElement;
    const bar = screen.getByRole('toolbar', { name: 'Advanced' });
    // The shared Standard Buttons band, and our fields in a second band of the same height.
    expect(bar.className).toBe('explorer__toolbar xp-band xp-band--std');
    const fields = root.querySelector('.board__fields') as HTMLElement;
    expect(fields.classList.contains('xp-band--std')).toBe(true);
    expect(fields.querySelector('.xp-grip')).not.toBeNull();
    expect(root.querySelector('.board__bar, .board__bar-sep')).toBeNull();
    expect(within(fields).getByRole('combobox', { name: 'Project:' })).toBeTruthy();
    expect(within(fields).getByRole('searchbox', { name: 'Look for:' })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: 'Refresh' })).toBeTruthy();
    expect(screen.getByRole('menubar', { name: 'Menu bar' })).toBeTruthy();
    expect(root.querySelectorAll('[title]')).toHaveLength(0);
  });

  it('Refresh after Back on the band, never greyed; it and F5 read the board now (#122)', async () => {
    const fake = fakeBridge();
    await renderBoard();
    const bar = screen.getByRole('toolbar', { name: 'Advanced' });
    const buttons = [...bar.querySelectorAll<HTMLButtonElement>('[data-tb-stop]')];
    expect(
      buttons.map((b) => `${b.getAttribute('aria-label') ?? b.textContent}:${b.disabled}`),
    ).toEqual(['Back:true', 'Refresh:false']);
    const refresh = within(bar).getByRole('button', { name: 'Refresh' });
    expect(refresh.getAttribute('data-tip')).toBe('Refresh');
    const before = reads(fake).length;
    fireEvent.click(refresh);
    for (let i = 0; i < 4; i += 1) await tick();
    expect(reads(fake)).toHaveLength(before + 1);
    fireEvent.keyDown(rows()[0] as HTMLElement, { key: 'F5' });
    for (let i = 0; i < 4; i += 1) await tick();
    expect(reads(fake)).toHaveLength(before + 2);
    // F5 has no typing meaning, so it refreshes from a field too, as in XP Explorer (#67).
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Look for:' }), { key: 'F5' });
    for (let i = 0; i < 4; i += 1) await tick();
    expect(reads(fake)).toHaveLength(before + 3);
  });

  it('a By project folder sets the Project filter: Filter Applied until Show all projects', async () => {
    fakeBridge();
    await renderBoard();
    fireEvent.click(folder('bakery-site (3)'));
    await tick();
    const box = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project:' });
    expect(box.value).toBe('/w/site');
    // Grouped by status in Hermes's order: running before blocked.
    expect(rowTitles()).toEqual([
      'Check deploy script',
      'Compare 3 till systems',
      'Publish the winter menu',
    ]);
    expect(screen.getByRole('region', { name: 'bakery-site - Board' })).toBeTruthy();
    // The filter stays on another folder: Running shows only bakery-site's task.
    fireEvent.click(folder(/^running/));
    await tick();
    expect(rowTitles()).toEqual(['Check deploy script']);
    expect(folder('running (1)')).toBeTruthy(); // counts follow the filter
    expect(document.querySelector('.board__banner')?.textContent).toContain('Filter Applied');
    expect(status()).toContain('Filter Applied');
    // Outlook's status bar: the view's count only, singular for one (#96).
    expect(status()).toBe('Filter Applied1 Item');
    fireEvent.click(screen.getByRole('button', { name: 'Show all projects' }));
    await tick();
    expect(box.value).toBe('*');
    // The link went away: focus is on the box it reset, not on the page (#96).
    expect(document.activeElement).toBe(box);
    expect(status()).toBe('2 Items');
    expect(rowTitles()).toEqual(['Check deploy script', 'Check last night backup']);
    expect(document.querySelector('.board__banner')?.textContent).not.toContain('Filter Applied');
    expect(status()).not.toContain('Filter Applied');
  });

  it('the Project: box narrows any folder, No project included', async () => {
    fakeBridge();
    await renderBoard();
    fireEvent.click(folder(/^ready/));
    fireEvent.change(screen.getByRole('combobox', { name: 'Project:' }), {
      target: { value: '-' },
    });
    await tick();
    expect(rowTitles()).toEqual(['Resize the menu photos']);
    fireEvent.change(screen.getByRole('combobox', { name: 'Project:' }), {
      target: { value: '/w/lab' },
    });
    await tick();
    expect(rowTitles()).toEqual([]);
    expect(screen.getByText('There are no items to show in this view.')).toBeTruthy();
  });

  it('no Show done tasks item any more; Show archived reads with --archived only while ticked', async () => {
    const fake = fakeBridge();
    await renderBoard();
    fireEvent.click(screen.getByRole('menuitem', { name: 'View' }));
    const view = screen.getByRole('menu', { name: 'View' });
    expect(view.textContent).not.toContain('Show done tasks');
    expect(view.textContent).toContain('Show Archived Tasks');
    fireEvent.click(screen.getByRole('menuitem', { name: 'View' }));
    await tick();
    fireEvent.click(folder('done (1)'));
    await tick();
    expect(document.querySelector('.board__group-head')?.textContent).toContain('Older');
    expect(reads(fake).every((c) => c.args.archived === false)).toBe(true);
    await viewMenu('Show Archived Tasks');
    expect(reads(fake).at(-1)?.args.archived).toBe(true);
    fireEvent.click(folder('archived (1)'));
    await tick();
    expect(screen.getByRole('region', { name: 'archived - Board' })).toBeTruthy();
    await viewMenu('Show Archived Tasks');
    expect(reads(fake).at(-1)?.args.archived).toBe(false);
    // The archived folder went away: back on Needs you.
    expect(within(tree()).queryByRole('treeitem', { name: /^archived/ })).toBeNull();
    expect(folder(/^Needs you/).getAttribute('aria-selected')).toBe('true');
  });

  it('a large board: Done shows the newest 200, Today open, older groups closed', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    fakeBridge(bigBoard(nowSec));
    await renderBoard();
    fireEvent.click(folder('done (3,000)'));
    await tick();
    const heads = [...document.querySelectorAll('.board__group-head')];
    expect(heads.map((h) => h.getAttribute('aria-expanded'))).toEqual(
      heads.map((_, i) => (i === 0 ? 'true' : 'false')),
    );
    // Open every date group: still at most one page of rows in the DOM.
    for (const h of heads) if (h.getAttribute('aria-expanded') === 'false') fireEvent.click(h);
    await tick();
    expect(rows()).toHaveLength(200);
    // The status bar counts the view; paging is the Show older line's job (#96).
    expect(status()).toBe('3,000 Items');
    expect(document.querySelector('.board__arranged')?.textContent).toBe(
      'Arranged By: CompletedNewest on top',
    );
    expect(document.querySelector('.board__more')?.textContent).toBe(
      'Showing the newest 200 of 3,000 · Show older',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await tick();
    expect(status()).toBe('3,000 Items');
    expect(document.querySelector('.board__more')?.textContent).toContain(
      'Showing the newest 400 of 3,000',
    );
    // Another folder starts again at one page.
    fireEvent.click(folder(/^Needs you/));
    await tick();
    fireEvent.click(folder('done (3,000)'));
    await tick();
    expect(document.querySelector('.board__more')?.textContent).toContain(
      'Showing the newest 200 of 3,000',
    );
  });

  it('a busy agent folder: open tasks, then its done ones below, newest first, one page', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    fakeBridge(bigBoard(nowSec));
    await renderBoard();
    // Counts stay open tasks only: 40 open over 5 agents.
    fireEvent.click(folder('coder (8)'));
    await tick();
    const heads = [...document.querySelectorAll('.board__group-head')].map((h) => h.textContent);
    expect(heads.at(-1)).toBe('−Status: done (600 items)');
    // Open groups first, in Hermes's status order, the done group last.
    expect(heads.slice(0, -1).every((h) => !h?.includes('done'))).toBe(true);
    const all = rows();
    const doneRows = all.filter((r) => r.classList.contains('board__row--done'));
    expect(all.length - doneRows.length).toBe(8);
    expect(doneRows).toHaveLength(200);
    expect(all.slice(0, 8).every((r) => !r.classList.contains('board__row--done'))).toBe(true);
    // Newest first: coder's newest done task is index 0 of the fixture (completed 20 min ago).
    expect(doneRows[0]?.dataset.task).toBe(onDefault(task(100_000).id));
    expect(doneRows[1]?.dataset.task).toBe(onDefault(task(100_005).id));
    expect(status()).toBe('608 Items');
    expect(document.querySelector('.board__more')?.textContent).toBe(
      'Showing the newest 200 of 600 · Show older',
    );
    // The line pages the done group: closed group, no line; open again, the line is back (#96).
    const doneHead = () =>
      [...document.querySelectorAll('.board__group-head')].at(-1) as HTMLElement;
    fireEvent.click(doneHead());
    await tick();
    expect(document.querySelector('.board__more')).toBeNull();
    fireEvent.click(doneHead());
    await tick();
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await tick();
    expect(rows().filter((r) => r.classList.contains('board__row--done'))).toHaveLength(400);
    const older = screen.getByRole('button', { name: 'Show older' });
    older.focus();
    fireEvent.click(older);
    await tick();
    // That was the last page: the line went away and focus is on the first row it loaded,
    // selected, not on the page (#96).
    expect(document.querySelector('.board__more')).toBeNull();
    const done = rows().filter((r) => r.classList.contains('board__row--done'));
    expect(done).toHaveLength(600);
    expect(document.activeElement).toBe(done[400]);
    expect(done[400]?.classList.contains('board__row--selected')).toBe(true);
  });

  it('a tick with the same read sorts and groups nothing again (big board, Done and agent)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nowSec = Math.floor(Date.now() / 1000);
    const board = bigBoard(nowSec);
    // Every read answers a fresh copy of the same JSON, like a real `kanban list` would.
    const fake = fakeBridge(board);
    mockIPC((cmd, args) => {
      if (cmd === 'kanban_boards') return ONE_BOARD;
      if (cmd === 'kanban_list') {
        fake.calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
        return JSON.parse(JSON.stringify(board)) as KanbanTask[];
      }
      if (cmd === 'board_places') {
        const tasks = (args as { tasks: { id: string }[] }).tasks;
        return tasks.map((t) => ({
          taskId: t.id,
          folder: null,
          profile: null,
          projectId: null,
          placedBy: null,
          path: null,
        }));
      }
      if (cmd === 'projects') return SNAPSHOT;
      if (cmd === 'hermes_version') return 'Hermes Agent v1.1.0';
      return null;
    });
    await renderBoard();
    const big = (spy: { mock: { contexts: unknown[] } }) =>
      spy.mock.contexts.filter((c) => Array.isArray(c) && c.length >= 500).length;
    for (const name of ['done (3,000)', 'coder (8)']) {
      fireEvent.click(folder(name));
      await tick();
      const before = rows().map((r) => r.dataset.task);
      const sort = vi.spyOn(Array.prototype, 'sort');
      const placesBefore = fake.calls.filter((c) => c.cmd === 'board_places').length;
      const readsBefore = reads(fake).length;
      await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS));
      for (let i = 0; i < 3; i += 1) await tick();
      expect(reads(fake).length).toBe(readsBefore + 1);
      expect(big(sort)).toBe(0);
      sort.mockRestore();
      // Nothing re-placed either, and the list is the same.
      expect(fake.calls.filter((c) => c.cmd === 'board_places').length).toBe(placesBefore);
      expect(rows().map((r) => r.dataset.task)).toEqual(before);
    }
  });

  it('Find filters the open folder by title or id', async () => {
    fakeBridge();
    await renderBoard();
    const find = screen.getByRole('searchbox', { name: 'Look for:' });
    fireEvent.change(find, { target: { value: 'winter' } });
    await tick();
    expect(rowTitles()).toEqual(['Publish the winter menu']);
    fireEvent.change(find, { target: { value: task(1).id } });
    await tick();
    expect(rowTitles()).toEqual(['Compare 3 till systems']);
  });

  it('View ▸ Group By ▸ Agent and the wide table with a Project column', async () => {
    fakeBridge();
    await renderBoard();
    fireEvent.click(folder(/^coder/));
    await tick();
    fireEvent.click(screen.getByRole('menuitem', { name: 'View' }));
    const view = screen.getByRole('menu', { name: 'View' });
    fireEvent.click(within(view).getByRole('menuitem', { name: /Group By/ }));
    await tick();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Project' }));
    await tick();
    const heads = [...document.querySelectorAll('.board__group-name')].map((h) => h.textContent);
    // coder's done task stays below the open groups, whatever they are grouped by (#126).
    expect(heads).toEqual([
      'Project: bakery-site',
      'Project: home-lab',
      'Project: No project',
      'Status: done',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'View' }));
    fireEvent.click(
      within(screen.getByRole('menu', { name: 'View' })).getByRole('menuitem', {
        name: /Reading Pane/,
      }),
    );
    await tick();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Off' }));
    await tick();
    expect(document.querySelector('.board__cols')?.textContent).toContain('Project');
    expect(document.querySelector('.board__reading')).toBeNull();
    expect(rows()[0]?.classList.contains('board__row--wide')).toBe(true);
  });

  it('keyboard: arrows move the selection, Enter opens it in the reading pane', async () => {
    fakeBridge();
    await renderBoard();
    const first = rows()[0] as HTMLElement;
    expect(first.tabIndex).toBe(0);
    act(() => first.focus());
    expect(first.getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    const second = rows()[1] as HTMLElement;
    expect(document.activeElement).toBe(second);
    expect(second.getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(second, { key: 'Enter' });
    await tick();
    const pane = screen.getByRole('region', { name: 'Reading pane' });
    expect(document.activeElement).toBe(pane);
    expect(within(pane).getByRole('heading', { level: 2 }).textContent).toBe(
      'Publish the winter menu',
    );
  });

  it('every date group closed: the first group header is the list Tab stop, one stop only', async () => {
    fakeBridge();
    await renderBoard();
    fireEvent.click(folder('done (1)'));
    await tick();
    // The only done task is from 2023: "Older" is closed, so no row is visible.
    expect(rows()).toHaveLength(0);
    const list = document.querySelector('.board__rows') as HTMLElement;
    const stops = () => [...list.querySelectorAll<HTMLElement>('[tabindex="0"]')];
    const head = document.querySelector<HTMLElement>('.board__group-head') as HTMLElement;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(stops()).toEqual([head]);
    act(() => head.focus());
    fireEvent.keyDown(head, { key: 'ArrowRight' });
    await tick();
    // Open: the row takes the Tab stop over, still one stop.
    expect(rowTitles()).toEqual(['Old finished task']);
    expect(stops()).toEqual([rows()[0]]);
  });

  it('the reading pane drops a task that leaves the list (folder, Project: filter, Look for)', async () => {
    fakeBridge();
    await renderBoard();
    const pane = () => screen.getByRole('region', { name: 'Reading pane' });
    const heading = () => within(pane()).queryByRole('heading', { level: 2 })?.textContent ?? null;
    fireEvent.click(rows()[0] as HTMLElement);
    await tick();
    expect(heading()).toBe('Compare 3 till systems');
    // Look for narrows it away, and back.
    const find = screen.getByRole('searchbox', { name: 'Look for:' });
    fireEvent.change(find, { target: { value: 'winter' } });
    await tick();
    expect(heading()).toBeNull();
    expect(within(pane()).getByText('Select a task to read it here.')).toBeTruthy();
    fireEvent.change(find, { target: { value: '' } });
    await tick();
    expect(heading()).toBe('Compare 3 till systems');
    // Project: filter.
    const box = screen.getByRole('combobox', { name: 'Project:' });
    fireEvent.change(box, { target: { value: '/w/lab' } });
    await tick();
    expect(heading()).toBeNull();
    fireEvent.change(box, { target: { value: '*' } });
    await tick();
    // Another folder.
    fireEvent.click(folder(/^running/));
    await tick();
    expect(heading()).toBeNull();
  });

  it('folder list keys: ↓ opens the next folder, ← closes a group', async () => {
    fakeBridge();
    await renderBoard();
    const needs = folder(/^Needs you/);
    act(() => needs.focus());
    fireEvent.keyDown(needs, { key: 'ArrowDown' });
    const byStatus = within(tree()).getByRole('treeitem', { name: /By status/ });
    expect(document.activeElement).toBe(byStatus);
    fireEvent.keyDown(byStatus, { key: 'ArrowLeft' });
    await tick();
    expect(byStatus.getAttribute('aria-expanded')).toBe('false');
    expect(within(tree()).queryByRole('treeitem', { name: /^triage/ })).toBeNull();
    fireEvent.keyDown(byStatus, { key: 'ArrowDown' });
    await tick();
    expect(document.activeElement?.textContent).toBe('▾By agent');
  });
});

// ---- Reading pane (#93) -----------------------------------------------------------------

/** Wait past the selection delay, then let `kanban show` answer and render. */
async function settle() {
  await act(() => new Promise((r) => setTimeout(r, SHOW_DELAY_MS + 20)));
  for (let i = 0; i < 3; i += 1) await tick();
}

const pane = () => screen.getByRole('region', { name: 'Reading pane' });
const paneTitle = () => within(pane()).queryByRole('heading', { level: 2 })?.textContent ?? null;
const shows = (f: Fake) => f.calls.filter((c) => c.cmd === 'kanban_show');
const field = (label: string) => {
  const dt = [...pane().querySelectorAll('dt')].find((d) => d.textContent === label);
  return dt?.nextElementSibling?.textContent ?? null;
};
const section = (name: RegExp | string) => within(pane()).getByRole('region', { name });
const runLines = () => [...pane().querySelectorAll<HTMLElement>('li[data-run]')];

async function select(title: string) {
  const row = rows().find((r) => r.querySelector('.board__title')?.textContent === title);
  if (!row) throw new Error(`no row ${title}`);
  fireEvent.click(row);
  await settle();
}

describe('Board reading pane', () => {
  it('a blocked task: Hermes reason and kind word for word, from one show of that task', async () => {
    const t1 = BOARD[0] as KanbanTask;
    const fake = fakeBridge(BOARD, {
      [t1.id]: detail(
        { ...t1, body: 'Compare three till systems.' },
        {
          events: [
            blockedEvent(null, 'An old reason Hermes kept', 'capability'),
            blockedEvent(
              1,
              'Which matters more: the monthly price or the card fees?',
              'needs_input',
            ),
          ],
        },
      ),
    });
    await renderBoard();
    await select('Compare 3 till systems');
    expect(shows(fake).map((c) => c.args)).toEqual([
      { connectionId: THIS_MAC, board: 'default', taskId: t1.id },
    ]);
    const info = within(pane()).getByRole('group', { name: 'Block reason' });
    expect(info.textContent).toBe(
      // Answer... (#192) ends the InfoBar.
      'Blocked: needs_inputWhich matters more: the monthly price or the card fees?Answer...',
    );
    expect(paneTitle()).toBe('Compare 3 till systems');
    expect(field('Task ID:')).toBe(t1.id);
    expect(field('Assigned to:')).toBe('researcher');
    expect(field('Status:')).toBe('blocked');
    expect(section('Task').textContent).toContain('Compare three till systems.');
  });

  it('a task that is no longer blocked shows no block reason, even with old blocked events', async () => {
    const t3 = BOARD[2] as KanbanTask;
    fakeBridge(BOARD, {
      [t3.id]: detail(t3, { events: [blockedEvent(1, 'Long answered', 'needs_input')] }),
    });
    await renderBoard();
    fireEvent.click(folder(/^running/));
    await tick();
    await select('Check deploy script');
    expect(within(pane()).queryByRole('group', { name: 'Block reason' })).toBeNull();
  });

  it('several runs, one without a chat: outcome, times, summary; each keeps its own chat id', async () => {
    const t3 = { ...(BOARD[2] as KanbanTask), session_id: 'local-creator-chat' };
    const nowSec = Math.floor(Date.now() / 1000);
    fakeBridge([t3, ...BOARD.slice(3)], {
      [t3.id]: detail(t3, {
        runs: [
          run(1, {
            status: 'reclaimed',
            outcome: 'reclaimed',
            error: 'manual_reclaim: worker lost',
          }),
          run(2, {
            status: 'blocked',
            outcome: 'blocked',
            summary: 'Waited on staging for 60 min.',
          }),
          run(3, {
            status: 'running',
            outcome: null,
            started_at: nowSec - 125,
            ended_at: null,
            summary: null,
          }),
        ],
        events: [admitted(2, 'local-run-two'), admitted(3, 'local-run-three')],
      }),
    });
    await renderBoard();
    fireEvent.click(folder(/^running/));
    await tick();
    await select('Check deploy script');
    expect(section('Runs (3)')).toBeTruthy();
    const lines = runLines();
    expect(lines.map((l) => l.dataset.chat ?? null)).toEqual([
      null,
      'local-run-two',
      'local-run-three',
    ]);
    expect(lines[0]?.textContent).toContain('coder · reclaimed');
    expect(lines[0]?.textContent).toContain('(5 min)');
    expect(lines[0]?.textContent).toContain('manual_reclaim: worker lost');
    expect(lines[1]?.textContent).toContain('coder · blocked');
    expect(lines[1]?.textContent).toContain('Waited on staging for 60 min.');
    expect(lines[2]?.textContent).toContain('–now (2 min)');
    expect(lines[2]?.textContent).toContain('coder · running');
    // The creator's chat (task.session_id) is never a run's chat, and the desktop does not
    // know this one: it is not offered (no guess, #94).
    expect(pane().innerHTML).not.toContain('local-creator-chat');
  });

  it('parents and children are links that select that task in Board (folder follows)', async () => {
    const [, , t3, , t5, t6] = BOARD as [
      KanbanTask,
      KanbanTask,
      KanbanTask,
      KanbanTask,
      KanbanTask,
      KanbanTask,
    ];
    fakeBridge(BOARD, {
      [t3.id]: detail(t3, { parents: [t5.id, 't_00000063'], children: [t6.id] }),
      [t5.id]: detail(t5, { children: [t3.id] }),
      [t6.id]: detail(t6, { parents: [t3.id] }),
    });
    await renderBoard();
    fireEvent.click(folder(/^running/));
    await tick();
    await select('Check deploy script');
    const linked = section('Linked tasks');
    expect(linked.textContent).toBe(
      `Linked tasksParents: ${t5.id} Resize the menu photos (ready), t_00000063Children: ${t6.id} Old finished task (done)`,
    );
    // An id the board read does not have stays plain text.
    expect(within(linked).queryByRole('button', { name: /t_00000063/ })).toBeNull();
    fireEvent.click(
      within(linked).getByRole('button', { name: `${t5.id} Resize the menu photos` }),
    );
    await settle();
    expect(paneTitle()).toBe('Resize the menu photos');
    expect(folder(/^ready/).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(pane());
    // Back through the child link, then on to a done task: the Done folder opens.
    fireEvent.click(within(section('Linked tasks')).getByRole('button', { name: /Check deploy/ }));
    await settle();
    expect(paneTitle()).toBe('Check deploy script');
    fireEvent.click(within(section('Linked tasks')).getByRole('button', { name: /Old finished/ }));
    await settle();
    expect(paneTitle()).toBe('Old finished task');
    expect(folder(/^done/).getAttribute('aria-selected')).toBe('true');
  });

  it('a link clears Look for and the Project: filter when they would hide the task', async () => {
    const [, , t3, , t5] = BOARD as [KanbanTask, KanbanTask, KanbanTask, KanbanTask, KanbanTask];
    fakeBridge(BOARD, {
      [t3.id]: detail(t3, { parents: [t5.id] }),
      [t5.id]: detail(t5),
    });
    await renderBoard();
    fireEvent.click(folder('bakery-site (3)'));
    await tick();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Look for:' }), {
      target: { value: 'deploy' },
    });
    await tick();
    await select('Check deploy script');
    fireEvent.click(within(section('Linked tasks')).getByRole('button', { name: /Resize/ }));
    await settle();
    expect(paneTitle()).toBe('Resize the menu photos');
    expect(screen.getByRole<HTMLInputElement>('searchbox', { name: 'Look for:' }).value).toBe('');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project:' }).value).toBe('*');
  });

  it('Project line: by project id, by working folder (grey note), scratch = No project', async () => {
    const byId = task(11, { title: 'Bound to a project', status: 'ready', project_id: 'p_1a2b' });
    const byFolder = task(12, {
      title: 'In the site folder',
      status: 'ready',
      workspace_kind: 'dir',
      workspace_path: '/w/site',
    });
    const scratch = task(13, { title: 'Scratch work', status: 'ready' });
    const board = [byId, byFolder, scratch];
    fakeBridge(board, Object.fromEntries(board.map((t) => [t.id, detail(t)])));
    await renderBoard();
    fireEvent.click(folder(/^ready/));
    await tick();
    await select('Bound to a project');
    expect(field('Project:')).toBe('bakery-site');
    await select('In the site folder');
    expect(field('Project:')).toBe('bakery-site (placed by working folder /w/site)');
    await select('Scratch work');
    expect(field('Project:')).toBe('No project (scratch workspace, no folder)');
  });

  it('refresh while open: show runs again on each shared read, for the shown task only', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const t1 = BOARD[0] as KanbanTask;
    const answers: Shows = {
      [t1.id]: detail(t1, {
        comments: [{ author: 'coder', body: 'First note.', created_at: 1_798_548_100 }],
      }),
    };
    const fake = fakeBridge(BOARD, answers);
    await renderBoard();
    await select('Compare 3 till systems');
    expect(section('Comments (1)').textContent).toContain('First note.');
    answers[t1.id] = detail(t1, {
      comments: [
        { author: 'coder', body: 'First note.', created_at: 1_798_548_100 },
        { author: 'researcher', body: 'Second note.', created_at: 1_798_548_200 },
      ],
    });
    // No timer of its own: nothing between reads.
    await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS / 2));
    expect(shows(fake)).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS / 2));
    for (let i = 0; i < 3; i += 1) await tick();
    expect(reads(fake)).toHaveLength(2);
    expect(shows(fake)).toHaveLength(2);
    expect(section('Comments (2)').textContent).toContain('Second note.');
    expect(shows(fake).every((c) => c.args.taskId === t1.id)).toBe(true);
    expect(fake.calls.some((c) => FORBIDDEN.test(c.cmd))).toBe(false);
  });

  it('slow show: reads and F5 while it runs start no second show for that task', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const [t1, t2] = BOARD as [KanbanTask, KanbanTask];
    let answer: (d: TaskDetail) => void = () => {};
    const answers: Shows = {
      [t1.id]: { wait: new Promise<TaskDetail>((r) => (answer = r)) },
      [t2.id]: detail(t2),
    };
    const fake = fakeBridge(BOARD, answers);
    await renderBoard();
    await select('Compare 3 till systems');
    expect(shows(fake)).toHaveLength(1);
    // Two shared reads and three F5 presses while Hermes has not answered: still one show.
    await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS * 2));
    for (let i = 0; i < 3; i += 1) {
      fireEvent.keyDown(pane(), { key: 'F5' });
      for (let j = 0; j < 3; j += 1) await tick();
    }
    expect(reads(fake).length).toBeGreaterThanOrEqual(4);
    expect(shows(fake)).toHaveLength(1);
    // It answers: the pane shows it, and the next read asks again.
    answer(detail(t1));
    for (let i = 0; i < 3; i += 1) await tick();
    expect(paneTitle()).toBe('Compare 3 till systems');
    expect(within(pane()).getByRole('region', { name: 'Task' })).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS));
    for (let i = 0; i < 3; i += 1) await tick();
    expect(shows(fake)).toHaveLength(2);
    // A newly selected task may start its own show while another one runs.
    answers[t1.id] = { wait: new Promise<TaskDetail>(() => {}) };
    await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS));
    expect(shows(fake)).toHaveLength(3);
    await select('Publish the winter menu');
    expect(shows(fake)).toHaveLength(4);
    expect(paneTitle()).toBe('Publish the winter menu');
  });

  it('a link to a task in a closed group opens that group: its row shows, selected', async () => {
    const [, , t3, , , t6] = BOARD as [
      KanbanTask,
      KanbanTask,
      KanbanTask,
      KanbanTask,
      KanbanTask,
      KanbanTask,
    ];
    fakeBridge(BOARD, {
      [t3.id]: detail(t3, { children: [t6.id] }),
      [t6.id]: detail(t6, { parents: [t3.id] }),
    });
    await renderBoard();
    fireEvent.click(folder(/^running/));
    await tick();
    await select('Check deploy script');
    // The done task is from 2023: its date group (Older) starts closed.
    fireEvent.click(within(section('Linked tasks')).getByRole('button', { name: /Old finished/ }));
    await settle();
    expect(folder(/^done/).getAttribute('aria-selected')).toBe('true');
    expect(paneTitle()).toBe('Old finished task');
    expect(rowTitles()).toEqual(['Old finished task']);
    expect(rows()[0]?.classList.contains('board__row--selected')).toBe(true);
    const head = document.querySelector<HTMLElement>('.board__group-head') as HTMLElement;
    expect(head.getAttribute('aria-expanded')).toBe('true');
    // The group stays the user's: it can be closed again.
    fireEvent.click(head);
    await tick();
    expect(rows()).toHaveLength(0);
  });

  it('a link to a row far down in a closed group scrolls it into view, focus stays', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const parent = task(1, { title: 'Weekly report', status: 'running', assignee: 'writer' });
    // 30 tasks done today fill the open Today group; the linked one was done yesterday, so its
    // group (Yesterday) starts closed, below all of them.
    const today = Array.from({ length: 30 }, (_, i) =>
      task(i + 10, { title: `Done today ${i}`, status: 'done', completed_at: nowSec - i }),
    );
    const linked = task(2, {
      title: 'Sales figures',
      status: 'done',
      assignee: 'researcher',
      completed_at: nowSec - 86_400,
    });
    fakeBridge([parent, ...today, linked], {
      [parent.id]: detail(parent, { children: [linked.id] }),
      [linked.id]: detail(linked, { parents: [parent.id] }),
    });
    await renderBoard();
    fireEvent.click(folder(/^running/));
    await tick();
    await select('Weekly report');
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const link = within(section('Linked tasks')).getByRole('button', { name: /Sales figures/ });
    act(() => link.focus());
    fireEvent.click(link);
    const focusAfterClick = document.activeElement;
    await settle();
    const row = rows().find((r) => r.dataset.task === onDefault(linked.id));
    expect(row?.classList.contains('board__row--selected')).toBe(true);
    expect(rows().indexOf(row as HTMLElement)).toBe(30);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    expect(scroll.mock.contexts).toContain(row);
    // No focus move: it stays where the link click left it (the reading pane), not the row.
    expect(document.activeElement).toBe(focusAfterClick);
    expect(document.activeElement).not.toBe(row);
    scroll.mockRestore();
  });

  it('a done task shows Hermes result word for word, first under the header; none without', async () => {
    const result = 'Merged PR #12.\n  Tests: 41 passed\n<b>not bold</b>';
    const withResult = task(21, {
      title: 'Ship the menu page',
      status: 'done',
      assignee: 'coder',
      completed_at: Math.floor(Date.now() / 1000) - 60,
      result,
    });
    const without = task(22, {
      title: 'Tidy the notes',
      status: 'done',
      assignee: 'coder',
      completed_at: Math.floor(Date.now() / 1000) - 120,
    });
    const board = [withResult, without];
    fakeBridge(board, Object.fromEntries(board.map((t) => [t.id, detail(t)])));
    await renderBoard();
    fireEvent.click(folder('done (2)'));
    await tick();
    fireEvent.click(rows()[0] as HTMLElement);
    // Before `show` answers: the list read already has it.
    await tick();
    expect(section('Result').querySelector('.board__rp-text')?.textContent).toBe(result);
    await settle();
    const block = section('Result');
    expect(block.querySelector('.board__rp-text')?.textContent).toBe(result);
    expect(block.querySelector('b')).toBeNull();
    // First section of the pane, above Task.
    const regions = [...pane().querySelectorAll('section[aria-labelledby]')];
    expect(regions[0]).toBe(block);
    expect(regions[1]).toBe(section('Task'));
    await select('Tidy the notes');
    expect(paneTitle()).toBe('Tidy the notes');
    expect(within(pane()).queryByRole('region', { name: 'Result' })).toBeNull();
  });

  it('a link to a done task beyond the loaded 200 loads down to it and selects its row', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const board = bigBoard(nowSec);
    // task(6) is blocked (Needs you, writer); done task 100_451 is writer's, 452nd newest.
    const parent = board.find((t) => t.id === task(6).id) as KanbanTask;
    const child = board.find((t) => t.id === task(100_451).id) as KanbanTask;
    expect(parent.status).toBe('blocked');
    fakeBridge(board, {
      [parent.id]: detail(parent, { children: [child.id] }),
      [child.id]: detail(child, { parents: [parent.id] }),
    });
    await renderBoard();
    fireEvent.click(rows().find((r) => r.dataset.task === onDefault(parent.id)) as HTMLElement);
    await settle();
    fireEvent.click(within(section('Linked tasks')).getByRole('button', { name: /100451/ }));
    await settle();
    expect(folder(/^done/).getAttribute('aria-selected')).toBe('true');
    const row = rows().find((r) => r.dataset.task === onDefault(child.id));
    expect(row?.classList.contains('board__row--selected')).toBe(true);
    expect(paneTitle()).toBe(child.title);
    expect(document.querySelector('.board__more')?.textContent).toContain(
      'Showing the newest 600 of 3,000',
    );
  });

  it('a link inside an agent folder stays there and loads that folder’s done part far enough', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const board = bigBoard(nowSec);
    // task(5) is coder's running task; done task 101_500 is coder's 301st newest.
    const parent = board.find((t) => t.id === task(5).id) as KanbanTask;
    const child = board.find((t) => t.id === task(101_500).id) as KanbanTask;
    expect([parent.assignee, child.assignee]).toEqual(['coder', 'coder']);
    fakeBridge(board, {
      [parent.id]: detail(parent, { children: [child.id] }),
      [child.id]: detail(child, { parents: [parent.id] }),
    });
    await renderBoard();
    fireEvent.click(folder('coder (8)'));
    await tick();
    fireEvent.click(rows().find((r) => r.dataset.task === onDefault(parent.id)) as HTMLElement);
    await settle();
    fireEvent.click(within(section('Linked tasks')).getByRole('button', { name: /101500/ }));
    await settle();
    expect(folder('coder (8)').getAttribute('aria-selected')).toBe('true');
    const row = rows().find((r) => r.dataset.task === onDefault(child.id));
    expect(row?.classList.contains('board__row--selected')).toBe(true);
    expect(rows().filter((r) => r.classList.contains('board__row--done'))).toHaveLength(400);
  });

  it('a show error appears in the pane as Hermes text, not a crash or a dialog', async () => {
    const t1 = BOARD[0] as KanbanTask;
    fakeBridge(BOARD, {
      [t1.id]: {
        reject: {
          kind: 'exit',
          command: `hermes kanban show --json ${t1.id}`,
          code: 1,
          stdout: '',
          stderr: `no such task: ${t1.id}\n`,
        },
      },
    });
    await renderBoard();
    await select('Compare 3 till systems');
    const alert = within(pane()).getByRole('alert');
    expect(alert.textContent).toContain(`hermes kanban show --json ${t1.id} failed (exit code 1).`);
    expect(alert.textContent).toContain(`no such task: ${t1.id}`);
    expect(paneTitle()).toBe('Compare 3 till systems');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('body and comments are plain text: markup is shown, never rendered', async () => {
    const t1 = BOARD[0] as KanbanTask;
    const body = '<b>bold?</b> **not bold**\n<img src=x onerror=alert(1)>';
    fakeBridge(BOARD, {
      [t1.id]: detail(
        { ...t1, body },
        { comments: [{ author: 'coder', body: '<i>hi</i> _there_', created_at: 1_798_548_100 }] },
      ),
    });
    await renderBoard();
    await select('Compare 3 till systems');
    const text = section('Task').querySelector('.board__rp-body') as HTMLElement;
    expect(text.textContent).toBe(body);
    expect(text.children).toHaveLength(0);
    expect(pane().querySelector('img, i')).toBeNull();
    expect(section('Comments (1)').textContent).toContain('<i>hi</i> _there_');
  });

  it('keyboard: the pane is a Tab stop, F6 / Shift+F6 cycle folder list, task list, pane', async () => {
    const t1 = BOARD[0] as KanbanTask;
    fakeBridge(BOARD, { [t1.id]: detail(t1) });
    await renderBoard();
    expect(pane().tabIndex).toBe(0);
    const first = rows()[0] as HTMLElement;
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'F6' });
    expect(document.activeElement).toBe(pane());
    fireEvent.keyDown(pane(), { key: 'F6' });
    expect(document.activeElement).toBe(folder(/^Needs you/));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'F6' });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(rows()[0] as HTMLElement, { key: 'F6', shiftKey: true });
    expect(document.activeElement).toBe(folder(/^Needs you/));
    await settle();
  });
});

// ---- Links (#94) ------------------------------------------------------------------------

/** The window manager, read from inside (which windows are open, with which params). */
let wm: ReturnType<typeof useWindowManager> | null = null;
function Grab() {
  const api = useWindowManager();
  useEffect(() => {
    wm = api;
  });
  return null;
}
const windows = (appId: string) => wm?.state.windows.filter((w) => w.appId === appId) ?? [];

/** Opens the reading pane's "Open chat ▾" menu; returns its entries. */
function openChatMenu(): HTMLElement[] {
  fireEvent.click(within(pane()).getByRole('button', { name: 'Open chat menu' }));
  const menu = screen.getByRole('menu', { name: 'Open chat' });
  return [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
}

/** A task with three runs: one with no chat, one ended, one live; made in a known chat. */
function threeRuns() {
  const t3 = { ...(BOARD[2] as KanbanTask), session_id: 'local-creator-chat', created_by: 'pm' };
  const nowSec = Math.floor(Date.now() / 1000);
  const shows = {
    [t3.id]: detail(t3, {
      runs: [
        run(1, { status: 'reclaimed', outcome: 'reclaimed' }),
        run(2, { status: 'crashed', outcome: 'crashed' }),
        run(3, { status: 'running', outcome: null, started_at: nowSec - 60, ended_at: null }),
      ],
      events: [admitted(2, 'local-run-two'), admitted(3, 'local-run-three')],
    }),
  };
  return { t3, shows, board: [t3, ...BOARD.slice(3)] };
}

/** One live run's chat as `sessions export` gives it (made-up text). */
const LIVE_CHAT: ChatExport = {
  title: 'Check deploy script',
  cwd: '/w/site',
  endedAt: null,
  messages: [
    {
      role: 'user',
      content: 'Work kanban task: Check deploy script',
      toolCalls: [],
      toolName: null,
      toolCallId: null,
      timestamp: 1,
    },
    {
      role: 'assistant',
      content: '',
      toolCalls: [{ id: 'c0', name: 'terminal', arguments: '{"command": "cat deploy.sh"}' }],
      toolName: null,
      toolCallId: null,
      timestamp: 2,
    },
    {
      role: 'tool',
      content: '{"output": "#!/bin/sh"}',
      toolCalls: [],
      toolName: 'terminal',
      toolCallId: 'c0',
      timestamp: 3,
    },
    {
      role: 'assistant',
      content: 'The script assumes Node 18.',
      toolCalls: [],
      toolName: null,
      toolCallId: null,
      timestamp: 4,
    },
  ],
};

const acpCalls = (f: Fake) => f.calls.filter((c) => c.cmd.startsWith('acp_'));

async function openRunning(t3: KanbanTask) {
  await renderBoard(<Grab />);
  fireEvent.click(folder(/^running/));
  await tick();
  await select(t3.title);
}

describe('Board links (#94)', () => {
  afterEach(() => {
    wm = null;
    resetBoardAsk();
    for (const k of Object.keys(EXPORTS)) delete EXPORTS[k];
  });

  it('Open chat ▾ lists each run newest first, a run without a chat greyed, then the chat it was made in', async () => {
    const { t3, shows, board } = threeRuns();
    fakeBridge(board, shows);
    await openRunning(t3);
    const entries = openChatMenu();
    expect(entries.map((e) => e.textContent)).toEqual([
      'Run 3 chat (running now)',
      'Run 2 chat (crashed)',
      'Run 1 (reclaimed): no chat for this run',
      'Chat it was created in: \u201cPlan the bakery site\u201d',
    ]);
    // No chat: greyed and does nothing (information, never a guess).
    expect(entries[2]?.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(entries[2] as HTMLElement);
    expect(windows('chat')).toHaveLength(0);
    expect(windows('board-run-chat')).toHaveLength(0);
  });

  it('a LIVE run opens read-only: export only, typing off with the reason, nothing sent', async () => {
    const { t3, shows, board } = threeRuns();
    EXPORTS['local-run-three'] = LIVE_CHAT;
    const fake = fakeBridge(board, shows);
    await openRunning(t3);
    // The main part opens the newest run's chat: the live one.
    fireEvent.click(within(pane()).getByRole('button', { name: 'Open chat' }));
    for (let i = 0; i < 4; i += 1) await tick();
    const [viewer] = windows('board-run-chat');
    expect(viewer?.params).toMatchObject({
      profile: 'coder',
      sessionId: 'local-run-three',
      task: onDefault(t3.id),
      run: '3',
    });
    expect(fake.calls.filter((c) => c.cmd === 'session_export').map((c) => c.args)).toEqual([
      { connectionId: THIS_MAC, profile: 'coder', sessionId: 'local-run-three' },
    ]);
    const box = document.querySelector('.board-run') as HTMLElement;
    const log = within(box).getByRole('log', { name: 'Chat with coder (watch only)' });
    expect(log.textContent).toContain('Guest says:Work kanban task: Check deploy script');
    expect(log.textContent).toContain('coder says:The script assumes Node 18.');
    expect(log.querySelector('.chat-tool__title')?.textContent).toBe('terminal');
    expect(log.querySelector('pre')?.textContent).toContain('cat deploy.sh');
    expect(log.querySelector('pre')?.textContent).toContain('#!/bin/sh');
    // Watch only: the box and Send are off; why is real text (no placeholder) tied to the box.
    const input = within(box).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message coder' });
    expect(input.disabled).toBe(true);
    expect(input.placeholder).toBe('');
    const why = box.querySelector('.board-run__why') as HTMLElement;
    expect(why.textContent).toBe('The board task is running: this chat is watch only.');
    expect(input.getAttribute('aria-describedby')).toBe(why.id);
    // The live region holds the state word only, never the "Read at" clock (#94 fix 1).
    const live = within(box).getByRole('status');
    expect(live.textContent).toBe('watch only, read again with the board every 10 s');
    expect(live.parentElement?.textContent).toMatch(/^Read at \d\d:\d\d:\d\d ·\u00a0watch only/);
    expect(within(box).getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(
      true,
    );
    fireEvent.keyDown(input, { key: 'Enter' });
    // Nothing reaches the worker's chat: no ACP call at all (no session/load, no prompt).
    expect(acpCalls(fake)).toEqual([]);
    expect(within(box).getByRole('button', { name: 'board task ' + t3.id })).toBeTruthy();
  });

  it('watch-only is per task: an ENDED run of a task that is not done opens read-only too', async () => {
    const { t3, shows, board } = threeRuns();
    EXPORTS['local-run-two'] = { ...LIVE_CHAT, cwd: '/w/site' };
    const fake = fakeBridge(board, shows);
    await openRunning(t3);
    fireEvent.click(openChatMenu()[1] as HTMLElement); // Run 2 chat (crashed)
    for (let i = 0; i < 6; i += 1) await tick();
    expect(windows('chat')).toHaveLength(0);
    const [viewer] = windows('board-run-chat');
    expect(viewer?.params).toMatchObject({ sessionId: 'local-run-two', run: '2' });
    expect(acpCalls(fake)).toEqual([]);
    const box = document.querySelector('.board-run') as HTMLElement;
    expect(within(box).getByRole<HTMLTextAreaElement>('textbox').disabled).toBe(true);
    expect(within(box).queryByRole('button', { name: 'Open chat' })).toBeNull();
  });

  it('a blocked task (may get a new worker) keeps its run chats read-only and says why', async () => {
    const { t3, shows, board } = threeRuns();
    const blocked = { ...t3, status: 'blocked' };
    EXPORTS['local-run-two'] = { ...LIVE_CHAT, cwd: '/w/site' };
    fakeBridge([blocked, ...board.slice(1)], {
      [t3.id]: { ...(shows[t3.id] as TaskDetail), task: blocked },
    });
    await renderBoard(<Grab />);
    await select(t3.title);
    fireEvent.click(openChatMenu()[1] as HTMLElement);
    for (let i = 0; i < 6; i += 1) await tick();
    expect(windows('chat')).toHaveLength(0);
    const box = document.querySelector('.board-run') as HTMLElement;
    expect(box.querySelector('.board-run__why')?.textContent).toBe(
      'The board task is blocked, not done: its run chats stay read-only, since the board may give it a new worker.',
    );
  });

  /** A done task whose one run has a chat. */
  function doneRun() {
    // Finished a minute ago, so its date group (Today) is open.
    const t6 = {
      ...(BOARD[5] as KanbanTask),
      completed_at: Math.floor(Date.now() / 1000) - 60,
      workspace_kind: 'scratch',
      workspace_path: null,
    };
    const shows = {
      [t6.id]: detail(t6, { runs: [run(1)], events: [admitted(1, 'local-run-one')] }),
    };
    return { t6, shows, board: [...BOARD.slice(0, 5), t6] };
  }

  async function openDone(t6: KanbanTask) {
    await renderBoard(<Grab />);
    fireEvent.click(folder(/^done/));
    await tick();
    await select(t6.title);
  }

  it("a done task's run opens with exactly the cwd Hermes stored and the Project line of it", async () => {
    const { t6, shows, board } = doneRun();
    EXPORTS['local-run-one'] = { ...LIVE_CHAT, title: 'Old finished task', cwd: '/w/lab' };
    const fake = fakeBridge(board, shows);
    await openDone(t6);
    fireEvent.click(within(pane()).getByRole('button', { name: 'Open chat' }));
    for (let i = 0; i < 8; i += 1) await tick();
    expect(windows('board-run-chat')).toHaveLength(0);
    const [chat] = windows('chat');
    expect(chat?.key).toBe(`${THIS_MAC}/coder/local-run-one`);
    // The task is a scratch one: no folder of its own; the chat's stored cwd is used as is.
    expect(chat?.params).toMatchObject({
      profile: 'coder',
      sessionId: 'local-run-one',
      cwd: '/w/lab',
      place: 'home-lab',
      source: 'kanban',
      task: onDefault(t6.id),
    });
    expect(fake.calls.filter((c) => c.cmd === 'session_export').map((c) => c.args)).toEqual([
      { connectionId: THIS_MAC, profile: 'coder', sessionId: 'local-run-one' },
    ]);
    // session/load got that folder too (no home fallback, nothing else).
    await waitFor(() =>
      expect(fake.calls.find((c) => c.cmd === 'acp_load_session')?.args).toMatchObject({
        sessionId: 'local-run-one',
        cwd: '/w/lab',
      }),
    );
    expect(fake.calls.some((c) => c.cmd === 'plugin:path|resolve_directory')).toBe(false);
    const chip = screen.getByRole('button', { name: `board task ${t6.id}` });
    expect(chip.closest('.chat-window')).toBeTruthy();
  });

  it('no cwd stored for the chat: never a guess or the home folder, the read-only viewer opens', async () => {
    const { t6, shows, board } = doneRun();
    EXPORTS['local-run-one'] = { ...LIVE_CHAT, cwd: null };
    const fake = fakeBridge(board, shows);
    await openDone(t6);
    fireEvent.click(within(pane()).getByRole('button', { name: 'Open chat' }));
    for (let i = 0; i < 8; i += 1) await tick();
    expect(windows('chat')).toHaveLength(0);
    expect(acpCalls(fake)).toEqual([]);
    expect(fake.calls.some((c) => c.cmd === 'plugin:path|resolve_directory')).toBe(false);
    const box = document.querySelector('.board-run') as HTMLElement;
    expect(box.querySelector('.board-run__why')?.textContent).toBe(
      'Hermes has no folder stored for this chat, so it can only be read here.',
    );
    expect(within(box).queryByRole('button', { name: 'Open chat' })).toBeNull();
  });

  it('"Chat it was created in" opens the creator\'s chat in its own profile, with its stored cwd', async () => {
    const { t3, shows, board } = threeRuns();
    EXPORTS['local-creator-chat'] = { ...LIVE_CHAT, title: 'Plan the bakery site', cwd: '/w/site' };
    fakeBridge(board, shows);
    await openRunning(t3);
    fireEvent.click(openChatMenu()[3] as HTMLElement);
    for (let i = 0; i < 6; i += 1) await tick();
    const [chat] = windows('chat');
    expect(chat?.key).toBe(`${THIS_MAC}/pm/local-creator-chat`);
    expect(chat?.params).toMatchObject({
      cwd: '/w/site',
      place: 'bakery-site',
      source: 'cli',
      task: onDefault(t3.id),
    });
  });

  it('no chat at all: no Open chat button, the greyed "no chat for this run" text instead', async () => {
    const t3 = { ...(BOARD[2] as KanbanTask), session_id: 'local-unknown' };
    fakeBridge([t3], { [t3.id]: detail(t3, { runs: [run(1, { outcome: 'crashed' })] }) });
    await openRunning(t3);
    expect(paneTitle()).toBe(t3.title);
    expect(within(pane()).queryByRole('button', { name: /Open chat/ })).toBeNull();
    const text = pane().querySelector('.board__rp-nochat') as HTMLElement;
    // Information, not a control.
    expect(text.tagName).toBe('P');
    expect(text.textContent).toBe('Run 1 (crashed): no chat for this run');
  });

  it('links from other windows: agent folder, a task selected, a project with Project: set', async () => {
    fakeBridge();
    await renderBoard(<Grab />);
    act(() => showOnBoard(wm?.openApp ?? (() => {}), { kind: 'agent', agent: 'coder' }));
    for (let i = 0; i < 4; i += 1) await tick();
    expect(folder(/^coder/).getAttribute('aria-selected')).toBe('true');
    expect(windows('board')).toHaveLength(1);

    const t2 = BOARD[1] as KanbanTask;
    fakeBridge(BOARD, { [t2.id]: detail(t2) });
    act(() => showOnBoard(wm?.openApp ?? (() => {}), { kind: 'task', task: onDefault(t2.id) }));
    await settle();
    // writer's task, not in coder's folder: By agent ▸ writer, selected, in the pane.
    expect(folder(/^writer/).getAttribute('aria-selected')).toBe('true');
    expect(paneTitle()).toBe(t2.title);

    act(() => showOnBoard(wm?.openApp ?? (() => {}), { kind: 'project', folder: '/w/site' }));
    for (let i = 0; i < 4; i += 1) await tick();
    expect(folder(/^bakery-site/).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project:' }).value).toBe(
      '/w/site',
    );
    // Still the one Board window.
    expect(windows('board')).toHaveLength(1);
  });

  it('the Project line opens that desktop folder window; No project stays plain text', async () => {
    const t1 = BOARD[0] as KanbanTask;
    const t5 = BOARD[4] as KanbanTask;
    fakeBridge(BOARD, { [t1.id]: detail(t1), [t5.id]: detail(t5) });
    await renderBoard(<Grab />);
    await select('Compare 3 till systems');
    fireEvent.click(
      within(pane()).getByRole('button', { name: 'Open project folder bakery-site' }),
    );
    await tick();
    expect(windows('project-folder').map((w) => w.params.folder)).toEqual(['/w/site']);
    fireEvent.click(folder(/^ready/));
    await tick();
    await select('Resize the menu photos');
    expect(field('Project:')).toContain('No project');
    expect(within(pane()).queryByRole('button', { name: /Open project folder/ })).toBeNull();
  });
});

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KanbanTask, TaskPlacement } from '../../hermes/board';
import { THIS_MAC } from '../../hermes/bridge';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { BOARD_POLL_MS, useBoard } from '../chats/useBoard';
import { apps } from '../registry';
import { BOARD_APP } from './Board';
import { bigBoard, task } from './fixtures/bigBoard';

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
  chats: [],
  errors: [],
};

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

function fakeBridge(board: KanbanTask[] = BOARD): Fake {
  const fake: Fake = { calls: [] };
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    fake.calls.push({ cmd, args: a });
    switch (cmd) {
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
        // The real rule lives in Rust (#91); here: workspace_path = the folder key.
        const tasks = a.tasks as { id: string; workspace_path: string | null }[];
        return tasks.map((t): TaskPlacement => ({
          taskId: t.id,
          folder: t.workspace_path,
          profile: null,
          projectId: null,
          placedBy: t.workspace_path ? 'workingFolder' : null,
          path: t.workspace_path,
        }));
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

/** Another reader of the shared board, like the Chats contact list or Clippy. */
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
    expect(screen.getByRole('region', { name: 'Board · Needs you' })).toBeTruthy();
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
    expect(within(tree()).queryByRole('treeitem', { name: /^done/ })).toBeNull();
  });

  it('reads the shared store: one kanban list for every reader, no second poll, no stats', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fake = fakeBridge();
    await renderBoard(<OtherReader />);
    expect(reads(fake)).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS));
    expect(reads(fake)).toHaveLength(2);
    expect(fake.calls.some((c) => FORBIDDEN.test(c.cmd))).toBe(false);
    expect(fake.calls.filter((c) => c.cmd === 'kanban_show')).toHaveLength(0);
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
    expect(refresh.getAttribute('title')).toBe('Refresh');
    const before = reads(fake).length;
    fireEvent.click(refresh);
    for (let i = 0; i < 4; i += 1) await tick();
    expect(reads(fake)).toHaveLength(before + 1);
    fireEvent.keyDown(rows()[0] as HTMLElement, { key: 'F5' });
    for (let i = 0; i < 4; i += 1) await tick();
    expect(reads(fake)).toHaveLength(before + 2);
    // Never while typing: F5 in Look for leaves the board alone.
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Look for:' }), { key: 'F5' });
    for (let i = 0; i < 4; i += 1) await tick();
    expect(reads(fake)).toHaveLength(before + 2);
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
    expect(screen.getByRole('region', { name: 'Board · bakery-site' })).toBeTruthy();
    // The filter stays on another folder: Running shows only bakery-site's task.
    fireEvent.click(folder(/^running/));
    await tick();
    expect(rowTitles()).toEqual(['Check deploy script']);
    expect(folder('running (1)')).toBeTruthy(); // counts follow the filter
    expect(document.querySelector('.board__banner')?.textContent).toContain('Filter Applied');
    expect(status()).toContain('Filter Applied');
    expect(status()).toContain('1 of 2 shown');
    fireEvent.click(screen.getByRole('button', { name: 'Show all projects' }));
    await tick();
    expect(box.value).toBe('*');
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

  it('View ▸ Show done tasks adds Done; Show archived reads with --archived only while ticked', async () => {
    const fake = fakeBridge();
    await renderBoard();
    await viewMenu('Show done tasks');
    fireEvent.click(folder('done (1)'));
    await tick();
    expect(document.querySelector('.board__group-head')?.textContent).toContain('Older');
    expect(reads(fake).every((c) => c.args.archived === false)).toBe(true);
    await viewMenu('Show archived tasks');
    expect(reads(fake).at(-1)?.args.archived).toBe(true);
    fireEvent.click(folder('archived (1)'));
    await tick();
    expect(screen.getByRole('region', { name: 'Board · archived' })).toBeTruthy();
    await viewMenu('Show archived tasks');
    expect(reads(fake).at(-1)?.args.archived).toBe(false);
    // The archived folder went away: back on Needs you.
    expect(within(tree()).queryByRole('treeitem', { name: /^archived/ })).toBeNull();
    expect(folder(/^Needs you/).getAttribute('aria-selected')).toBe('true');
  });

  it('a Hamon-size board: Done shows the newest 200, Today open, older groups closed', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    fakeBridge(bigBoard(nowSec));
    await renderBoard();
    await viewMenu('Show done tasks');
    fireEvent.click(folder('done (3,000)'));
    await tick();
    const heads = [...document.querySelectorAll('.board__group-head')];
    expect(heads.map((h) => h.getAttribute('aria-expanded'))).toEqual(
      heads.map((_, i) => (i === 0 ? 'true' : 'false')),
    );
    expect(rows().length).toBeLessThanOrEqual(200);
    expect(status()).toContain('3000 tasks · newest 200 shown');
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await tick();
    expect(status()).toContain('newest 400 shown');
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
    expect(heads).toEqual(['Project: bakery-site', 'Project: home-lab', 'Project: No project']);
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
    expect(within(pane).getByRole('heading').textContent).toBe('Publish the winter menu');
  });

  it('every date group closed: the first group header is the list Tab stop, one stop only', async () => {
    fakeBridge();
    await renderBoard();
    await viewMenu('Show done tasks');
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
    const heading = () => within(pane()).queryByRole('heading')?.textContent ?? null;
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

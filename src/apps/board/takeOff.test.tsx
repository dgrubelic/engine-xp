/**
 * Take a task off its agent (#193): the always-there Actions menu with items greyed by state,
 * the pane button and row menu (only where it applies), Confirm Take Off Agent (focus on No,
 * Esc/No write nothing), and the one Hermes write on the task's own board after Yes. Made-up
 * boards, agents and tasks only.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { KanbanTask } from '../../hermes/board';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { iconUrl } from '../../icons';
import { boardJson, type BoardJson } from '../../test/boards';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { apps } from '../registry';
import { BOARD_APP, resetBoardAsk } from './boardLinks';
import { task } from './fixtures/bigBoard';
import { detail } from './fixtures/taskDetail';
import { SHOW_DELAY_MS } from './paneModel';
import { canTakeOff, changedText, confirmLines } from './takeOffTask';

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

const SNAPSHOT: ProjectsSnapshot = { folders: [], chats: [], errors: [] };
const TWO_BOARDS: BoardJson[] = [
  boardJson('default', { is_current: true }),
  boardJson('lab', { name: 'Home lab' }),
];

/** Tauri rejects with the Rust side's `HermesFailure` object, not an Error. */
function reject(value: unknown): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

interface Options {
  /** `kanban_take_off` rejects with this. */
  takeOffFails?: unknown;
  /** `kanban_show` answers with this status/assignee instead (the task changed meanwhile). */
  changed?: Partial<KanbanTask>;
}

type Call = { cmd: string; args: Record<string, unknown> };

/** Same id t_00000001 on both boards; take-off acts on the named board only. */
function fakeBridge(options: Options = {}) {
  const boards: Record<string, KanbanTask[]> = {
    default: [
      task(1, { title: 'Pick a till', status: 'blocked', assignee: 'researcher' }),
      task(2, { title: 'Deploy the site', status: 'running', assignee: 'coder' }),
      // Done a minute ago: the Done folder's "Today" group is open.
      task(3, {
        title: 'Write the menu',
        status: 'done',
        assignee: 'coder',
        completed_at: Math.floor(Date.now() / 1000) - 60,
      }),
      task(4, { title: 'Sort photos', status: 'ready', assignee: null }),
      task(5, { title: 'Order flour', status: 'todo', assignee: 'buyer' }),
    ],
    lab: [task(1, { title: 'Rotate logs', status: 'running', assignee: 'ops' })],
  };
  const calls: Call[] = [];
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    const list = boards[a.board as string] ?? [];
    const t = list.find((x) => x.id === a.taskId);
    switch (cmd) {
      case 'kanban_boards':
        return TWO_BOARDS;
      case 'kanban_list':
        return list.map((x) => ({ ...x }));
      case 'kanban_show':
        if (!t) return Promise.reject(new Error('no such task'));
        return detail({ ...t, ...options.changed });
      case 'kanban_take_off':
        if (options.takeOffFails) return reject(options.takeOffFails);
        if (t) {
          t.assignee = null;
          if (t.status === 'running') t.status = 'ready';
        }
        return `Reassigned ${a.taskId as string} to (unassigned) (claim reclaimed)\n`;
      case 'connections':
        return [
          { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
        ];
      case 'hermes_version':
        return 'Hermes Agent v1.1.0';
      case 'projects':
        return SNAPSHOT;
      case 'board_places':
        return (a.tasks as { id: string }[]).map((x) => ({
          taskId: x.id,
          folder: null,
          profile: null,
          projectId: null,
          placedBy: null,
          path: null,
        }));
      default:
        return null;
    }
  });
  return {
    calls,
    writes: () => calls.filter((c) => c.cmd === 'kanban_take_off'),
  };
}

function OpenBoard() {
  const { openApp } = useWindowManager();
  useEffect(() => openApp(BOARD_APP), [openApp]);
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
  for (let i = 0; i < 8; i += 1) await tick();
}

const tree = () => screen.getByRole('tree');
const folder = (name: RegExp | string) => within(tree()).getByRole('treeitem', { name });
const rowOf = (title: string) => {
  const row = [...document.querySelectorAll<HTMLElement>('.board__row')].find((r) =>
    r.textContent?.includes(title),
  );
  if (!row) throw new Error(`no row ${title}`);
  return row;
};
const hasRow = (title: string) =>
  [...document.querySelectorAll('.board__row')].some((r) => r.textContent?.includes(title));
const menuItems = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    .filter((el) => el.closest('[role="menu"]') === menu)
    .map((el) => el.textContent);
const confirm = () => screen.getByRole('alertdialog', { name: 'Confirm Take Off Agent' });
const takeOffButton = () => screen.queryByRole('button', { name: 'Take Off Agent...' });

async function select(folderName: RegExp, title: string) {
  fireEvent.click(folder(folderName));
  await tick();
  fireEvent.click(rowOf(title));
  await settle();
}

function openActions() {
  const bar = screen.getByRole('menubar', { name: 'Menu bar' });
  fireEvent.click(within(bar).getByRole('menuitem', { name: 'Actions' }));
  return screen.getByRole('menu', { name: 'Actions' });
}

/** Each Actions item's label and whether it is greyed. */
function actionsState() {
  const menu = openActions();
  const state = Object.fromEntries(
    [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((el) => [
      el.textContent,
      el.getAttribute('aria-disabled') === 'true' ? 'greyed' : 'enabled',
    ]),
  );
  fireEvent.keyDown(menu, { key: 'Escape' });
  return state;
}

async function yes() {
  fireEvent.click(within(confirm()).getByRole('button', { name: 'Yes' }));
  for (let i = 0; i < 10; i += 1) await tick();
}

describe('Actions menu: always there, items greyed by state (Outlook 2003)', () => {
  it('nothing selected: both greyed, and a greyed item does nothing by click or key', async () => {
    const fake = fakeBridge();
    await renderBoard();
    expect(actionsState()).toEqual({ 'Answer...': 'greyed', 'Take Off Agent...': 'greyed' });
    const menu = openActions();
    const item = within(menu).getByRole('menuitem', { name: 'Take Off Agent...' });
    fireEvent.click(item);
    fireEvent.keyDown(item, { key: 'Enter' });
    await tick();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Answer Task' })).toBeNull();
    expect(fake.writes()).toEqual([]);
  });

  it('per state: blocked both, running/todo Take Off only, done or no agent neither', async () => {
    fakeBridge();
    await renderBoard();
    await select(/^Needs you/, 'Pick a till');
    expect(actionsState()).toEqual({ 'Answer...': 'enabled', 'Take Off Agent...': 'enabled' });
    await select(/^running/, 'Deploy the site');
    expect(actionsState()).toEqual({ 'Answer...': 'greyed', 'Take Off Agent...': 'enabled' });
    await select(/^todo/, 'Order flour');
    expect(actionsState()).toEqual({ 'Answer...': 'greyed', 'Take Off Agent...': 'enabled' });
    await select(/^done/, 'Write the menu');
    expect(actionsState()).toEqual({ 'Answer...': 'greyed', 'Take Off Agent...': 'greyed' });
    await select(/^ready/, 'Sort photos');
    expect(actionsState()).toEqual({ 'Answer...': 'greyed', 'Take Off Agent...': 'greyed' });
  });
});

describe('Take Off Agent... shows only where it applies (pane, row menu)', () => {
  it('reading pane: beside Open chat on a task with an agent; none on done or unassigned', async () => {
    fakeBridge();
    await renderBoard();
    await select(/^running/, 'Deploy the site');
    expect(takeOffButton()?.closest('.board__rp-actions')).toBeTruthy();
    await select(/^done/, 'Write the menu');
    expect(takeOffButton()).toBeNull();
    await select(/^ready/, 'Sort photos');
    expect(takeOffButton()).toBeNull();
  });

  it('row menu: Open | Take Off Agent... on a running task, Open only on a done one', async () => {
    fakeBridge();
    await renderBoard();
    fireEvent.click(folder(/^running/));
    await tick();
    fireEvent.contextMenu(rowOf('Deploy the site'), { clientX: 40, clientY: 60 });
    let menu = screen.getByRole('menu', { name: 'Deploy the site' });
    expect(menuItems(menu)).toEqual(['Open', 'Take Off Agent...']);
    const item = within(menu).getByRole('menuitem', { name: 'Take Off Agent...' });
    expect(item.previousElementSibling?.getAttribute('role')).toBe('separator');
    fireEvent.keyDown(menu, { key: 'Escape' });
    await tick();
    fireEvent.click(folder(/^done/));
    await tick();
    fireEvent.keyDown(rowOf('Write the menu'), { key: 'ContextMenu' });
    menu = screen.getByRole('menu', { name: 'Write the menu' });
    expect(menuItems(menu)).toEqual(['Open']);
  });
});

describe('Confirm Take Off Agent', () => {
  it('XP Confirm layout: question icon, what Hermes does, focus on No (the default)', async () => {
    fakeBridge();
    await renderBoard();
    await select(/^running/, 'Deploy the site');
    fireEvent.click(takeOffButton()!);
    await tick();
    const d = confirm();
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.querySelector('img')?.getAttribute('src')).toBe(iconUrl('question', 32));
    expect(d.textContent).toContain(
      "Are you sure you want to take the task 'Deploy the site' off the agent 'coder'?",
    );
    expect(d.textContent).toContain(
      "'coder' is working on it now. Hermes will stop that run and put the task back in 'ready' (or 'review' if it was being reviewed), with no one assigned.",
    );
    const no = within(d).getByRole('button', { name: 'No' });
    expect(document.activeElement).toBe(no);
    expect(no.className).toContain('xp-default');
  });

  it('Esc, No and Enter on No write nothing', async () => {
    const fake = fakeBridge();
    await renderBoard();
    await select(/^running/, 'Deploy the site');
    fireEvent.click(takeOffButton()!);
    await tick();
    fireEvent.keyDown(confirm(), { key: 'Escape' });
    await tick();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(takeOffButton()!);
    await tick();
    fireEvent.click(within(confirm()).getByRole('button', { name: 'No' }));
    await tick();
    fireEvent.click(takeOffButton()!);
    await tick();
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    for (let i = 0; i < 4; i += 1) await tick();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(fake.writes()).toEqual([]);
  });

  it('Yes: re-read, one take-off on the task board, the board read at once, no agent shown', async () => {
    const fake = fakeBridge();
    await renderBoard();
    await select(/^running/, 'Deploy the site');
    fireEvent.click(takeOffButton()!);
    await tick();
    const before = fake.calls.length;
    await yes();
    const after = fake.calls.slice(before);
    const at = after.findIndex((c) => c.cmd === 'kanban_take_off');
    // The fresh read comes first, then the write, then the board's list.
    expect(after.slice(0, at).some((c) => c.cmd === 'kanban_show')).toBe(true);
    expect(fake.writes()).toEqual([
      {
        cmd: 'kanban_take_off',
        args: { connectionId: 'this-mac', board: 'default', taskId: 't_00000002' },
      },
    ]);
    expect(after.slice(at).some((c) => c.cmd === 'kanban_list' && c.args.board === 'default')).toBe(
      true,
    );
    await settle();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // Back in 'ready' with no one assigned: it left the running folder, and focus went to the
    // next row there (as Outlook after an item leaves the view), not to the page.
    expect(hasRow('Deploy the site')).toBe(false);
    expect(document.activeElement).toBe(rowOf('Rotate logs'));
    fireEvent.click(folder(/^ready/));
    await tick();
    expect(rowOf('Deploy the site').textContent).toContain('(no assignee)');
  });

  it('a task on a non-current board is taken off on that board', async () => {
    const fake = fakeBridge();
    await renderBoard();
    fireEvent.click(folder(/^running/));
    await tick();
    fireEvent.contextMenu(rowOf('Rotate logs'), { clientX: 40, clientY: 60 });
    fireEvent.click(
      within(screen.getByRole('menu', { name: 'Rotate logs' })).getByRole('menuitem', {
        name: 'Take Off Agent...',
      }),
    );
    await tick();
    expect(confirm().textContent).toContain("off the agent 'ops'");
    await yes();
    expect(fake.writes().map((c) => [c.args.board, c.args.taskId])).toEqual([
      ['lab', 't_00000001'],
    ]);
  });

  it('Hermes refuses: XP error box with Hermes text and command; the board reads again', async () => {
    const fake = fakeBridge({
      takeOffFails: {
        kind: 'exit',
        command:
          'hermes kanban --board default reassign --reclaim --reason Taken off in Engine XP -- t_00000002 none',
        code: 1,
        stdout: '',
        stderr:
          'cannot reassign t_00000002 (unknown id, or still running — pass --reclaim to release first)\n',
      },
    });
    await renderBoard();
    await select(/^running/, 'Deploy the site');
    fireEvent.click(takeOffButton()!);
    await tick();
    const before = fake.calls.length;
    await yes();
    const error = screen.getByRole('alertdialog', { name: 'Error Taking Off Agent' });
    expect(error.textContent).toContain('cannot reassign t_00000002 (unknown id');
    expect(error.textContent).toContain('reassign --reclaim');
    expect(fake.calls.slice(before).some((c) => c.cmd === 'kanban_list')).toBe(true);
  });

  it('the task changed while the dialog was open: nothing is written, the box says why', async () => {
    const fake = fakeBridge({ changed: { status: 'done' } });
    await renderBoard();
    await select(/^running/, 'Deploy the site');
    fireEvent.click(takeOffButton()!);
    await tick();
    await yes();
    const error = screen.getByRole('alertdialog', { name: 'Error Taking Off Agent' });
    expect(error.textContent).toContain(changedText('Deploy the site', 'done', 'coder'));
    expect(fake.writes()).toEqual([]);
  });
});

describe('takeOffTask words and rules', () => {
  it('applies to todo, ready, running and blocked tasks with an agent only', () => {
    for (const status of ['todo', 'ready', 'running', 'blocked']) {
      expect(canTakeOff({ status, assignee: 'coder' })).toBe(true);
      expect(canTakeOff({ status, assignee: null })).toBe(false);
    }
    for (const status of ['done', 'archived', 'triage', 'review', 'scheduled']) {
      expect(canTakeOff({ status, assignee: 'coder' })).toBe(false);
    }
  });

  it('says what Hermes does for a task that is not running: status kept, no one assigned', () => {
    expect(
      confirmLines({ title: 'Pick a till', assignee: 'researcher', status: 'blocked' }),
    ).toEqual([
      "Are you sure you want to take the task 'Pick a till' off the agent 'researcher'?",
      "The task stays on the board as 'blocked', with no one assigned.",
    ]);
  });
});

/**
 * Answer a blocked task (#192): where Answer... shows, the Answer Task dialog, and the two
 * Hermes writes (comment, then unblock) on the task's own board, only after Send. Made-up
 * boards, agents and tasks only.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { KanbanTask, TaskDetail } from '../../hermes/board';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { boardJson, type BoardJson } from '../../test/boards';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { apps } from '../registry';
import { ANSWER_SAVED, answerText, YOUR_ANSWER } from './answerTask';
import { BOARD_APP, resetBoardAsk } from './boardLinks';
import { task } from './fixtures/bigBoard';
import { blockedEvent, detail } from './fixtures/taskDetail';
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

const SNAPSHOT: ProjectsSnapshot = { folders: [], chats: [], errors: [] };

const TWO_BOARDS: BoardJson[] = [
  boardJson('default', { is_current: true }),
  boardJson('lab', { name: 'Home lab' }),
];

/** A Hermes refusal as the bridge rejects with it (`HermesFailure`, kind exit). */
function exitFailure(verb: string, board: string, stderr: string) {
  return {
    kind: 'exit',
    command: `hermes kanban --board ${board} ${verb} -- t_00000001`,
    code: 1,
    stdout: '',
    stderr,
  };
}

/** Tauri rejects with the Rust side's `HermesFailure` object, not an Error. */
function reject(value: unknown): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

interface Options {
  /** `kanban_comment` rejects with this. */
  commentFails?: unknown;
  /** `kanban_unblock` rejects with this. */
  unblockFails?: unknown;
  /** `kanban_comment` waits until the test calls `release`. */
  holdComment?: { release: () => void };
}

interface Fake {
  calls: { cmd: string; args: Record<string, unknown> }[];
  writes: () => { cmd: string; args: Record<string, unknown> }[];
}

/** Two boards with the same id t_00000001 blocked on both; comment + unblock act on them. */
function fakeBridge(options: Options = {}): Fake {
  const boards: Record<string, KanbanTask[]> = {
    default: [
      task(1, { title: 'Pick a till', status: 'blocked', assignee: 'researcher' }),
      task(2, { title: 'Deploy the site', status: 'running', assignee: 'coder' }),
    ],
    lab: [task(1, { title: 'Rotate logs', status: 'blocked', assignee: 'ops' })],
  };
  const comments: string[] = [];
  const calls: Fake['calls'] = [];
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    const list = boards[a.board as string] ?? [];
    switch (cmd) {
      case 'kanban_boards':
        return TWO_BOARDS;
      case 'kanban_list':
        return list.map((t) => ({ ...t }));
      case 'kanban_show': {
        const t = list.find((x) => x.id === a.taskId);
        if (!t) return Promise.reject(new Error('no such task'));
        const d: TaskDetail = detail(
          { ...t },
          { events: [blockedEvent(1, 'Which till brand?', 'needs_input')] },
        );
        return d;
      }
      case 'kanban_comment':
        if (options.commentFails) return reject(options.commentFails);
        comments.push(a.text as string);
        if (options.holdComment) {
          const hold = options.holdComment;
          return new Promise<string>((resolve) => {
            hold.release = () => resolve(`Comment added to ${a.taskId as string}\n`);
          });
        }
        return `Comment added to ${a.taskId as string}\n`;
      case 'kanban_unblock': {
        if (options.unblockFails) return reject(options.unblockFails);
        const t = list.find((x) => x.id === a.taskId);
        if (t) t.status = 'ready';
        return `Unblocked ${a.taskId as string}\n`;
      }
      case 'connections':
        return [
          { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
        ];
      case 'hermes_version':
        return 'Hermes Agent v1.1.0';
      case 'projects':
        return SNAPSHOT;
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
  });
  return {
    calls,
    writes: () => calls.filter((c) => c.cmd === 'kanban_comment' || c.cmd === 'kanban_unblock'),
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
const dialog = () => screen.getByRole('dialog', { name: 'Answer Task' });
const answerBox = () => within(dialog()).getByRole('textbox', { name: 'Answer:' });
const sendButton = () =>
  within(dialog()).getByRole<HTMLButtonElement>('button', { name: 'Send and Unblock' });

async function select(title: string) {
  fireEvent.click(rowOf(title));
  await settle();
}

async function openFromPane(title: string) {
  await select(title);
  fireEvent.click(screen.getByRole('button', { name: 'Answer...' }));
  await settle();
}

async function type(text: string) {
  fireEvent.change(answerBox(), { target: { value: text } });
  await tick();
}

async function send() {
  fireEvent.click(sendButton());
  for (let i = 0; i < 8; i += 1) await tick();
}

describe('Answer... shows only on blocked tasks', () => {
  it('reading pane: in the InfoBar of a blocked task, none on a running one', async () => {
    fakeBridge();
    await renderBoard();
    await select('Pick a till');
    const info = screen.getByRole('group', { name: 'Block reason' });
    expect(within(info).getByRole('button', { name: 'Answer...' })).toBeTruthy();
    fireEvent.click(screen.getByRole('treeitem', { name: /^running/ }));
    await tick();
    await select('Deploy the site');
    expect(screen.queryByRole('button', { name: 'Answer...' })).toBeNull();
  });

  it('Actions menu: Answer... enabled while the selected task is blocked (#193: greyed else)', async () => {
    fakeBridge();
    await renderBoard();
    const bar = screen.getByRole('menubar', { name: 'Menu bar' });
    await select('Pick a till');
    fireEvent.click(within(bar).getByRole('menuitem', { name: 'Actions' }));
    const menu = screen.getByRole('menu', { name: 'Actions' });
    expect(menuItems(menu)).toEqual(['Answer...', 'Take Off Agent...']);
    const item = within(menu).getByRole('menuitem', { name: 'Answer...' });
    expect(item.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(item);
    await settle();
    expect(dialog()).toBeTruthy();
  });

  it('row right-click and Shift+F10: Open (default) and Answer... on blocked, not else', async () => {
    fakeBridge();
    await renderBoard();
    fireEvent.contextMenu(rowOf('Pick a till'), { clientX: 40, clientY: 60 });
    let menu = screen.getByRole('menu', { name: 'Pick a till' });
    // Take Off Agent... (#193) follows in the same group: the task has an agent.
    expect(menuItems(menu)).toEqual(['Open', 'Answer...', 'Take Off Agent...']);
    // A separator groups them as Outlook's Open | Reply.
    const answerItem = within(menu).getByRole('menuitem', { name: 'Answer...' });
    expect(answerItem.previousElementSibling?.getAttribute('role')).toBe('separator');
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect(
      within(menu)
        .getByRole('menuitem', { name: 'Open' })
        .classList.contains('desktop-menu__item--default'),
    ).toBe(true);
    fireEvent.keyDown(menu, { key: 'Escape' });
    await tick();

    fireEvent.click(screen.getByRole('treeitem', { name: /^running/ }));
    await tick();
    fireEvent.keyDown(rowOf('Deploy the site'), { key: 'F10', shiftKey: true });
    menu = screen.getByRole('menu', { name: 'Deploy the site' });
    expect(menuItems(menu)).toEqual(['Open', 'Take Off Agent...']);
  });

  it('the row menu opens the dialog for that task', async () => {
    fakeBridge();
    await renderBoard();
    fireEvent.keyDown(rowOf('Pick a till'), { key: 'ContextMenu' });
    const menu = screen.getByRole('menu', { name: 'Pick a till' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Answer...' }));
    await settle();
    expect(dialog().textContent).toContain('Pick a till');
  });
});

describe('Answer Task dialog', () => {
  it('shows the task, its agent and the block reason; focus on the answer box', async () => {
    fakeBridge();
    await renderBoard();
    await openFromPane('Pick a till');
    const d = dialog();
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(within(d).getByText('researcher')).toBeTruthy();
    expect(d.textContent).toContain('Pick a till (t_00000001)');
    // Two boards: the task's board name, as the list shows it.
    expect(d.textContent).toContain('Board:Default');
    const quote = within(d).getByRole('group', { name: 'Block reason' });
    expect(quote.textContent).toBe('Blocked: needs_inputWhich till brand?');
    expect(document.activeElement).toBe(answerBox());
    expect(answerBox().getAttribute('aria-describedby')).toBe(quote.id);
  });

  it('Send stays disabled while the text is empty or only spaces; nothing is written before Send', async () => {
    const fake = fakeBridge();
    await renderBoard();
    await openFromPane('Pick a till');
    expect(sendButton().disabled).toBe(true);
    await type('   \n  ');
    expect(sendButton().disabled).toBe(true);
    // Enter in the box is a new line, never a send.
    fireEvent.keyDown(answerBox(), { key: 'Enter' });
    await type('Use the Sumup one.');
    expect(sendButton().disabled).toBe(false);
    expect(sendButton().className).toContain('xp-default');
    // Esc = Cancel: the dialog closes, nothing was written.
    fireEvent.keyDown(answerBox(), { key: 'Escape' });
    await tick();
    expect(screen.queryByRole('dialog', { name: 'Answer Task' })).toBeNull();
    await openFromPane('Pick a till');
    await type('Second try');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await tick();
    expect(screen.queryByRole('dialog', { name: 'Answer Task' })).toBeNull();
    expect(fake.writes()).toEqual([]);
  });

  it('Send: comment (trimmed, one argument) then unblock on its board; the board is read at once', async () => {
    const fake = fakeBridge();
    await renderBoard();
    await openFromPane('Pick a till');
    await type('  Use the Sumup one.\nNot "Square"; -h $(id)  \n');
    const before = fake.calls.length;
    await send();
    expect(fake.writes()).toEqual([
      {
        cmd: 'kanban_comment',
        args: {
          connectionId: 'this-mac',
          board: 'default',
          taskId: 't_00000001',
          text: 'Use the Sumup one.\nNot "Square"; -h $(id)',
        },
      },
      {
        cmd: 'kanban_unblock',
        args: { connectionId: 'this-mac', board: 'default', taskId: 't_00000001' },
      },
    ]);
    expect(screen.queryByRole('dialog', { name: 'Answer Task' })).toBeNull();
    // The task's board is read right after the unblock (no wait for the poll).
    const after = fake.calls.slice(before);
    const unblockAt = after.findIndex((c) => c.cmd === 'kanban_unblock');
    expect(
      after.slice(unblockAt).some((c) => c.cmd === 'kanban_list' && c.args.board === 'default'),
    ).toBe(true);
    // The task left Needs you; the other board's blocked task stays.
    expect(hasRow('Pick a till')).toBe(false);
    expect(hasRow('Rotate logs')).toBe(true);
  });

  it('a task on a non-current board is answered on that board', async () => {
    const fake = fakeBridge();
    await renderBoard();
    await openFromPane('Rotate logs');
    expect(dialog().textContent).toContain('Board:Home lab');
    await type('Keep 14 days.');
    await send();
    expect(fake.writes().map((c) => [c.cmd, c.args.board, c.args.taskId])).toEqual([
      ['kanban_comment', 'lab', 't_00000001'],
      ['kanban_unblock', 'lab', 't_00000001'],
    ]);
    expect(hasRow('Rotate logs')).toBe(false);
    expect(hasRow('Pick a till')).toBe(true);
  });

  it('Alt+S sends (the underlined S)', async () => {
    const fake = fakeBridge();
    await renderBoard();
    await openFromPane('Pick a till');
    await type('Yes');
    expect(sendButton().querySelector('u')?.textContent).toBe('S');
    expect(sendButton().getAttribute('aria-keyshortcuts')).toBe('Alt+S');
    // A fast double press (both before any re-render) still sends once.
    fireEvent.keyDown(answerBox(), { key: 'ß', code: 'KeyS', altKey: true });
    fireEvent.keyDown(answerBox(), { key: 'ß', code: 'KeyS', altKey: true });
    for (let i = 0; i < 8; i += 1) await tick();
    expect(fake.writes().map((c) => c.cmd)).toEqual(['kanban_comment', 'kanban_unblock']);
  });

  it('while sending: status line on the button row, buttons aria-disabled', async () => {
    // The comment call is held, so the dialog stays busy.
    const hold = { release: () => {} };
    fakeBridge({ holdComment: hold });
    await renderBoard();
    await openFromPane('Pick a till');
    await type('Yes');
    fireEvent.click(sendButton());
    await tick();
    const status = within(dialog()).getByRole('status');
    expect(status.textContent).toBe('Sending the answer to Hermes…');
    expect(status.parentElement?.className).toBe('answer-task__buttons');
    for (const b of within(dialog()).getAllByRole('button', { name: /Send and Unblock|Cancel/ })) {
      expect(b.getAttribute('aria-disabled')).toBe('true');
    }
    hold.release();
    for (let i = 0; i < 8; i += 1) await tick();
    expect(screen.queryByRole('dialog', { name: 'Answer Task' })).toBeNull();
  });

  it('comment saved, unblock failed: the XP error says the answer was saved; text kept', async () => {
    const fake = fakeBridge({
      unblockFails: exitFailure('unblock', 'default', 'database is locked\n'),
    });
    await renderBoard();
    await openFromPane('Pick a till');
    await type('Use the Sumup one.');
    const before = fake.calls.length;
    await send();
    const error = screen.getByRole('alertdialog');
    expect(error.textContent).toContain(ANSWER_SAVED);
    expect(error.textContent).toContain('database is locked');
    expect(error.textContent).toContain('hermes kanban --board default unblock -- t_00000001');
    // The dialog stays with the text; the board is read again.
    expect((answerBox() as HTMLTextAreaElement).value).toBe('Use the Sumup one.');
    expect(fake.calls.slice(before).some((c) => c.cmd === 'kanban_list')).toBe(true);
  });

  it('task no longer blocked: Hermes refusal shown, the board reads again', async () => {
    const fake = fakeBridge({
      unblockFails: exitFailure(
        'unblock',
        'default',
        'cannot unblock t_00000001 (not blocked/scheduled?)\n',
      ),
    });
    await renderBoard();
    await openFromPane('Pick a till');
    await type('Use the Sumup one.');
    const before = fake.calls.length;
    await send();
    const error = screen.getByRole('alertdialog');
    expect(error.textContent).toContain(ANSWER_SAVED);
    expect(error.textContent).toContain('cannot unblock t_00000001 (not blocked/scheduled?)');
    expect(
      fake.calls.slice(before).some((c) => c.cmd === 'kanban_list' && c.args.board === 'default'),
    ).toBe(true);
  });

  it('comment refused: Hermes error as is but without the answer in the command; no unblock, text kept', async () => {
    // The bridge names the whole argv, answer included (one arg, joined with spaces).
    const refused = exitFailure('comment', 'default', 'unknown task t_00000001\n');
    refused.command += ' Use the Sumup one.\nSecond line';
    const fake = fakeBridge({ commentFails: refused });
    await renderBoard();
    await openFromPane('Pick a till');
    await type('Use the Sumup one.\nSecond line');
    await send();
    const error = screen.getByRole('alertdialog');
    expect(error.textContent).not.toContain(ANSWER_SAVED);
    expect(error.textContent).toContain('unknown task t_00000001');
    expect(error.textContent).toContain(
      `hermes kanban --board default comment -- t_00000001 ${YOUR_ANSWER} failed (exit code 1).`,
    );
    expect(error.textContent).not.toContain('Sumup');
    expect((answerBox() as HTMLTextAreaElement).value).toBe('Use the Sumup one.\nSecond line');
    expect(fake.writes().map((c) => c.cmd)).toEqual(['kanban_comment']);
  });
});

describe('answerText', () => {
  it('trims only leading and trailing whitespace', () => {
    expect(answerText('  a\n\n b \t')).toBe('a\n\n b');
    expect(answerText(' \n ')).toBe('');
  });
});

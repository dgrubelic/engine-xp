/**
 * The read queue of every Hermes board (#128): `SharedBoard` against a fake desktop app, with
 * fake timers. Made-up boards and tasks only.
 */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boardJson, NEVER_PATH, type BoardJson } from '../../test/boards';
import { BOARD_POLL_MS, BOARDS_LIST_MS, OTHER_BOARD_MS, SharedBoard } from './useBoard';

const desktop = globalThis as { isTauri?: boolean };

interface Call {
  cmd: string;
  args: Record<string, unknown>;
  at: number;
}

interface Fake {
  calls: Call[];
  boards: BoardJson[];
  /** Tasks per board slug, or a failure. */
  tasks: Record<string, unknown[] | { fail: string }>;
  /** How long each answer takes (ms of fake time). */
  delay: number;
  inFlight: number;
  maxInFlight: number;
}

function fake(boards: BoardJson[], tasks: Fake['tasks'] = {}): Fake {
  const f: Fake = { calls: [], boards, tasks, delay: 0, inFlight: 0, maxInFlight: 0 };
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    f.calls.push({ cmd, args: a, at: Date.now() });
    f.inFlight += 1;
    f.maxInFlight = Math.max(f.maxInFlight, f.inFlight);
    const answer = (): unknown => {
      if (cmd === 'kanban_boards') return f.boards;
      if (cmd === 'kanban_list') {
        const t = f.tasks[a.board as string] ?? [];
        if ('fail' in t) throw new Error(t.fail);
        return t;
      }
      return null;
    };
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        f.inFlight -= 1;
        try {
          resolve(answer());
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      }, f.delay);
    });
  });
  return f;
}

const reads = (f: Fake) =>
  f.calls.filter((c) => c.cmd === 'kanban_list' || c.cmd === 'kanban_boards');
const listsOf = (f: Fake, board: string) =>
  f.calls.filter((c) => c.cmd === 'kanban_list' && c.args.board === board);

function boards(n: number): BoardJson[] {
  return Array.from({ length: n }, (_, i) =>
    i === 0 ? boardJson('default', { is_current: true }) : boardJson(`b${i}`),
  );
}

const task = (id: string, status = 'ready') => ({
  id,
  title: `Task ${id}`,
  assignee: 'coder',
  status,
});

let errors: unknown[] = [];
let board: SharedBoard;
let leave: (() => void) | null = null;

function start(archived = false) {
  board = new SharedBoard('this-mac');
  leave = board.join({ current: (e) => errors.push(e), archived });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  errors = [];
});

afterEach(() => {
  leave?.();
  leave = null;
  clearMocks();
  vi.useRealTimers();
  delete desktop.isTauri;
});

describe('one serial read queue for every board (#128)', () => {
  it.each([
    [1, 7],
    [5, 11],
    [20, 26],
  ])('%i board(s): %i reads in the first minute, never two at once', async (n, perMinute) => {
    const f = fake(boards(n));
    start();
    await vi.advanceTimersByTimeAsync(60_000 - 1);
    expect(reads(f)).toHaveLength(perMinute);
    expect(f.maxInFlight).toBe(1);
    // boards list first, then the current board, then the others in Hermes's order.
    const head = n === 1 ? ['kanban_boards', 'default'] : ['kanban_boards', 'default', 'b1'];
    expect(
      reads(f)
        .slice(0, head.length)
        .map((c) => c.args.board ?? c.cmd),
    ).toEqual(head);
    // The current board every 10 s after its answer, the others once a minute.
    // (Each fake answer takes 1 ms: a zero-delay timer.)
    const at = listsOf(f, 'default').map((c) => c.at);
    expect(at).toHaveLength(6);
    for (let i = 1; i < at.length; i += 1) {
      expect((at[i] ?? 0) - (at[i - 1] ?? 0)).toBeGreaterThanOrEqual(BOARD_POLL_MS);
      expect((at[i] ?? 0) - (at[i - 1] ?? 0)).toBeLessThan(BOARD_POLL_MS + 5);
    }
    if (n > 1) expect(listsOf(f, 'b1')).toHaveLength(1);
  });

  it('slow Hermes (0.75 s a read): still one read at a time, timers count from each answer', async () => {
    const f = fake(boards(5));
    f.delay = 750;
    start();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(f.maxInFlight).toBe(1);
    const at = listsOf(f, 'default').map((c) => c.at);
    // boards list (0-750), default (750-1500), then 10 s after that answer, and so on.
    expect(at[0]).toBe(750);
    for (let i = 1; i < at.length; i += 1) {
      expect((at[i] ?? 0) - (at[i - 1] ?? 0)).toBeGreaterThanOrEqual(BOARD_POLL_MS + 750);
    }
    // Others: 60 s after their last answer.
    const b4 = listsOf(f, 'b4').map((c) => c.at);
    expect((b4[1] ?? 0) - (b4[0] ?? 0)).toBeGreaterThanOrEqual(OTHER_BOARD_MS + 750);
  });

  it('every list read names its board before anything else; never switch, never --all, never db_path', async () => {
    const f = fake(boards(3), { default: [task('t_1')], b1: [task('t_1')] });
    start(true);
    await vi.advanceTimersByTimeAsync(130_000);
    const lists = f.calls.filter((c) => c.cmd === 'kanban_list');
    expect(lists.length).toBeGreaterThan(3);
    for (const c of lists) {
      expect(typeof c.args.board).toBe('string');
      expect(c.args).toEqual({ connectionId: 'this-mac', board: c.args.board, archived: true });
    }
    expect(f.calls.every((c) => ['kanban_boards', 'kanban_list'].includes(c.cmd))).toBe(true);
    const all = JSON.stringify(f.calls);
    expect(all).not.toMatch(/switch|--all|HERMES_KANBAN_BOARD/);
    expect(all).not.toContain(NEVER_PATH);
  });

  it('tasks carry their board; the same id on two boards is two tasks', async () => {
    fake(boards(2), { default: [task('t_1', 'blocked')], b1: [task('t_1', 'running')] });
    start();
    await vi.advanceTimersByTimeAsync(10);
    const read = board.getRead();
    expect(read?.tasks.map((t) => [t.board, t.id, t.status])).toEqual([
      ['default', 't_1', 'blocked'],
      ['b1', 't_1', 'running'],
    ]);
    expect(read?.current).toBe('default');
    expect(read?.complete).toBe(true);
    expect(read?.boards.map((b) => b.name)).toEqual(['Default', 'b1']);
  });

  it('a bad slug in boards list never reaches argv', async () => {
    const f = fake([
      boardJson('default', { is_current: true }),
      boardJson('Bad Slug'),
      boardJson('-h'),
    ]);
    start();
    await vi.advanceTimersByTimeAsync(10);
    expect(f.calls.filter((c) => c.cmd === 'kanban_list').map((c) => c.args.board)).toEqual([
      'default',
    ]);
  });

  it('Hermes switches its current board mid-session: tasks keep their board, the new current goes to 10 s', async () => {
    const f = fake([boardJson('a', { is_current: true }), boardJson('b')], {
      a: [task('t_1', 'ready')],
      b: [task('t_1', 'blocked')],
    });
    start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(board.getRead()?.current).toBe('a');
    // `hermes kanban boards switch b` in a terminal: we only see it in the next boards list.
    f.boards = [boardJson('a'), boardJson('b', { is_current: true })];
    f.tasks.b = [task('t_1', 'blocked'), task('t_2', 'todo')];
    await vi.advanceTimersByTimeAsync(31_000);
    const read = board.getRead();
    expect(read?.current).toBe('b');
    // b was read at once after the boards list that said so (about 60 s), with --board b.
    const bAt = listsOf(f, 'b').map((c) => c.at);
    expect(bAt).toHaveLength(2);
    expect(bAt[1]).toBeGreaterThanOrEqual(60_000);
    expect(bAt[1]).toBeLessThan(60_010);
    expect(read?.tasks.map((t) => `${t.board}/${t.id}`)).toEqual(['a/t_1', 'b/t_1', 'b/t_2']);
    // Now b every 10 s; a once a minute from its last answer.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(listsOf(f, 'b')).toHaveLength(5);
    // a's last answer was its 10 s read at about 50 s: next one about 110 s.
    expect(listsOf(f, 'a').filter((c) => c.at > 55_000)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(listsOf(f, 'a').filter((c) => c.at > 55_000)).toHaveLength(1);
    expect(listsOf(f, 'b')).toHaveLength(7);
  });

  it("one board's failure shows Hermes's error once, keeps its last tasks; the others carry on", async () => {
    const f = fake(boards(2), { default: [task('t_1')], b1: [task('t_9', 'blocked')] });
    start();
    await vi.advanceTimersByTimeAsync(10);
    f.tasks.b1 = { fail: "board 'b1' does not exist" };
    await vi.advanceTimersByTimeAsync(OTHER_BOARD_MS * 2 + 10);
    expect(listsOf(f, 'b1')).toHaveLength(3);
    expect(errors).toHaveLength(1);
    expect(String(errors[0])).toContain("board 'b1' does not exist");
    expect(board.get()?.map((t) => `${t.board}/${t.id}`)).toEqual(['default/t_1', 'b1/t_9']);
    expect(listsOf(f, 'default').length).toBeGreaterThan(10);
    // Worked again, failed again: shown again.
    f.tasks.b1 = [task('t_9', 'blocked')];
    await vi.advanceTimersByTimeAsync(OTHER_BOARD_MS);
    f.tasks.b1 = { fail: 'gone again' };
    await vi.advanceTimersByTimeAsync(OTHER_BOARD_MS);
    expect(errors).toHaveLength(2);
  });

  it('says when a last read failed, until that read works again (#158)', async () => {
    const f = fake(boards(2), { default: [task('t_1', 'running')], b1: [] });
    start();
    await vi.advanceTimersByTimeAsync(10);
    expect(board.getRead()?.failed).toBe(false);
    f.tasks.b1 = { fail: 'Hermes is not answering' };
    await vi.advanceTimersByTimeAsync(OTHER_BOARD_MS);
    expect(board.getRead()?.failed).toBe(true);
    // The other board's answers do not clear it; only b1 working again does.
    await vi.advanceTimersByTimeAsync(BOARD_POLL_MS);
    expect(board.getRead()?.failed).toBe(true);
    f.tasks.b1 = [];
    await vi.advanceTimersByTimeAsync(OTHER_BOARD_MS);
    expect(board.getRead()?.failed).toBe(false);
  });

  it('a new board shows up at once; a gone (archived) board and its tasks go', async () => {
    const f = fake(boards(2), { default: [task('t_1')], b1: [task('t_2')] });
    start();
    await vi.advanceTimersByTimeAsync(10);
    f.boards = [boardJson('default', { is_current: true }), boardJson('b2')];
    f.tasks.b2 = [task('t_3')];
    await vi.advanceTimersByTimeAsync(BOARDS_LIST_MS);
    expect(board.get()?.map((t) => `${t.board}/${t.id}`)).toEqual(['default/t_1', 'b2/t_3']);
    const at = listsOf(f, 'b2').map((c) => c.at);
    expect(at).toHaveLength(1);
    expect(at[0]).toBeLessThan(BOARDS_LIST_MS + 10);
  });

  it('refresh (Board opens, F5) reads boards list and every board at once; readNow one board', async () => {
    const f = fake(boards(3));
    start();
    await vi.advanceTimersByTimeAsync(15_000);
    const before = reads(f).length;
    board.refresh();
    await vi.advanceTimersByTimeAsync(10);
    expect(
      reads(f)
        .slice(before)
        .map((c) => c.args.board ?? c.cmd),
    ).toEqual(['kanban_boards', 'default', 'b1', 'b2']);
    board.readNow('b2');
    await vi.advanceTimersByTimeAsync(10);
    expect(reads(f).at(-1)?.args.board).toBe('b2');
    board.readNow('not-a-board');
    await vi.advanceTimersByTimeAsync(10);
    expect(f.calls.some((c) => c.args.board === 'not-a-board')).toBe(false);
  });

  it('readNow while that board is being read: one more read right after it, still one at a time (#192)', async () => {
    const f = fake(boards(2), { default: [task('t_1', 'blocked')], b1: [task('t_2', 'blocked')] });
    f.delay = 750;
    start();
    // boards list 0-750, default 750-1500; b1 (overdue since 750) would be next.
    await vi.advanceTimersByTimeAsync(1000);
    expect(listsOf(f, 'default').map((c) => c.at)).toEqual([750]);
    // An unblock lands while default's read (started before it) is still running.
    f.tasks.default = [task('t_1', 'ready')];
    board.readNow('default');
    await vi.advanceTimersByTimeAsync(500);
    // default again at once after its answer (not 10 s later); b1 waits its turn.
    expect(listsOf(f, 'default').map((c) => c.at)).toEqual([750, 1500]);
    await vi.advanceTimersByTimeAsync(750);
    expect(board.get()?.find((t) => t.board === 'default')?.status).toBe('ready');
    // The same for another board (60 s otherwise).
    expect(listsOf(f, 'b1').map((c) => c.at)).toEqual([2250]);
    await vi.advanceTimersByTimeAsync(100);
    f.tasks.b1 = [task('t_2', 'ready')];
    board.readNow('b1');
    await vi.advanceTimersByTimeAsync(1500);
    expect(listsOf(f, 'b1').map((c) => c.at)).toEqual([2250, 3000]);
    expect(board.get()?.find((t) => t.board === 'b1')?.status).toBe('ready');
    expect(f.maxInFlight).toBe(1);
    // Then back to the usual timers: no third read of b1 within its 60 s.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(listsOf(f, 'b1')).toHaveLength(2);
  });

  it('the last reader leaving stops every read and drops the tasks', async () => {
    const f = fake(boards(2), { default: [task('t_1')] });
    start();
    await vi.advanceTimersByTimeAsync(10);
    leave?.();
    leave = null;
    const n = f.calls.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(f.calls).toHaveLength(n);
    expect(board.get()).toBeNull();
  });
});

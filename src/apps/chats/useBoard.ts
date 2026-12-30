import { useEffect, useRef, useSyncExternalStore } from 'react';
import { kanbanBoards, kanbanList, type BoardInfo } from '../../hermes/board';
import type { ShowError } from '../../hermes/errorContext';
import { boardTasks, type BoardTask } from './contacts';

/** How often the CURRENT board is read: 10 s after its last answer. */
export const BOARD_POLL_MS = 10_000;
/** How often every other board is read: 60 s after its last answer (#128). */
export const OTHER_BOARD_MS = 60_000;
/** How often `boards list` is read: 60 s after its last answer (#128). */
export const BOARDS_LIST_MS = 60_000;

/** What the list's status bar says about its status source: short, XP status bar style (#184). */
export const BOARD_SOURCE_TEXT = 'Status from Hermes boards';

/** The long form of the status source: tooltip and screen-reader description (#184). */
export const BOARD_SOURCE_TIP =
  'Agent status comes from your Hermes boards (hermes kanban list). The current board is read ' +
  'every 10 seconds and other boards every minute, so a task on another board can show up to ' +
  'a minute late. Wingy uses the same read.';

/** One reader of the shared board: where its errors go, and whether it wants archived tasks. */
interface Reader {
  current: ShowError;
  archived: boolean;
}

/** What the reads returned so far, every board together. */
export interface BoardRead {
  /** Every board's tasks (each tagged with its `board`), boards in `boards list` order. */
  tasks: BoardTask[];
  /** Every board's last read was asked with `--archived`. */
  archived: boolean;
  /** When the newest answer came (ms): the Board's Today / Yesterday groups count from it. */
  at: number;
  /** When each board's last answer came (ms), by slug: the reading pane re-reads a task's
   * detail on its own board's tick. */
  boardAt: Readonly<Record<string, number>>;
  /** Hermes's boards (not archived), in its order. */
  boards: readonly BoardInfo[];
  /** The slug Hermes marks `is_current`; null if none. */
  current: string | null;
  /** Every board was read (or failed) at least once: a link to a task can be followed. */
  complete: boolean;
  /** The last `boards list` or a board's last read failed (its tasks are the ones from
   * before): counts that must not guess (Patience's "N agents working", #158) hide. */
  failed: boolean;
}

/** One slot of the read queue: `boards list`, or one board's `list`. */
type Job = { kind: 'boards' } | { kind: 'board'; slug: string };
const BOARDS_JOB = '#boards';

interface Kept {
  tasks: BoardTask[];
  archived: boolean;
  at: number;
}

/**
 * The board read per connection, shared by everyone who shows it (the Chats contact list,
 * Wingy, #31, the Board, #92, and the peeks): only while at least one of them is mounted;
 * the last one leaving stops it and drops the tasks.
 *
 * Every Hermes board is read (#128) through ONE serial queue (never two Hermes processes at
 * once from here): `kanban boards list --json` first and then every `BOARDS_LIST_MS`; the
 * current board's `kanban --board <slug> list --json` every `BOARD_POLL_MS` after its answer;
 * every other board every `OTHER_BOARD_MS` after its answer. Every read names its board (the
 * current one too), so a `boards switch` in Hermes never tags a task with the wrong board. A
 * new board, the Board window opening (`refresh`) or the user picking a board (`readNow`)
 * moves that read to the front. 1 / 5 / 20 boards = 7 / 11 / 26 reads a minute.
 *
 * While any reader wants archived tasks (the Board's View ▸ Show archived tasks), every board
 * read adds `--archived`; the others never see those. A failed read keeps that board's last
 * tasks and shows Hermes's error once (through the first reader's error dialog); the next
 * failure of the same read shows again only after it worked. Other boards carry on.
 */
export class SharedBoard {
  private boards: BoardInfo[] | null = null;
  private current: string | null = null;
  private kept = new Map<string, Kept>();
  /** Boards read (or failed) at least once. */
  private tried = new Set<string>();
  private due = new Map<string, number>();
  private shown = new Set<string>();
  /** Reads (`BOARDS_JOB` or a slug) whose last try failed. */
  private failing = new Set<string>();
  private read: BoardRead | null = null;
  /** `read` without archived tasks (what most readers get), kept per read. */
  private open: BoardTask[] | null = null;
  private readers: Reader[] = [];
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  /** The read running now (`BOARDS_JOB` or a slug), null when none. */
  private running: string | null = null;
  /** Boards asked for by `readNow` while their read was already running: read again right
   * after it (that read may have started before the change the caller wants to see). */
  private again = new Set<string>();
  private run = 0;

  constructor(private readonly connectionId: string) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Every board's tasks without archived ones; null until the first answer. */
  get = () => this.open;

  /** The reads as they are (archived tasks only if they were asked for them). */
  getRead = () => this.read;

  join(reader: Reader): () => void {
    this.readers.push(reader);
    if (this.readers.length === 1) {
      this.due.set(BOARDS_JOB, Date.now());
      this.pump();
    } else this.retune();
    return () => {
      this.readers = this.readers.filter((r) => r !== reader);
      if (this.readers.length > 0) return;
      this.run += 1;
      this.busy = false;
      this.running = null;
      this.again.clear();
      clearTimeout(this.timer);
      this.boards = null;
      this.current = null;
      this.kept.clear();
      this.tried.clear();
      this.due.clear();
      this.shown.clear();
      this.failing.clear();
      this.publish(true);
    };
  }

  /** A reader changed its `archived` wish: read every board again now if the reads must
   * change. */
  retune = () => {
    if (this.readers.length === 0 || this.boards === null) return;
    const want = this.wantsArchived();
    const stale = this.boards.filter((b) => (this.kept.get(b.slug)?.archived ?? want) !== want);
    if (stale.length === 0) return;
    const now = Date.now();
    for (const b of stale) this.due.set(b.slug, now);
    this.pump();
  };

  /** Read everything now (Refresh / F5, the Board window opening): `boards list`, then every
   * board. Still one read at a time. */
  refresh = () => {
    if (this.readers.length === 0) return;
    const now = Date.now();
    this.due.set(BOARDS_JOB, now);
    for (const b of this.boards ?? []) this.due.set(b.slug, now);
    this.pump();
  };

  /** Read this board next (the user picked it in the Board: drop-down, or a write such as
   * Answer Task's unblock just changed it). If that board's read is running, it is read
   * again right after that one ends (still one read at a time). */
  readNow = (slug: string) => {
    if (this.readers.length === 0) return;
    if (slug === this.running) {
      this.again.add(slug);
      return;
    }
    if (!this.due.has(slug)) return;
    this.due.set(slug, Date.now());
    this.pump();
  };

  private wantsArchived() {
    return this.readers.some((r) => r.archived);
  }

  private interval(job: string): number {
    if (job === BOARDS_JOB) return BOARDS_LIST_MS;
    return job === this.current ? BOARD_POLL_MS : OTHER_BOARD_MS;
  }

  /** The next read, if one is due and none is running; else the timer for the next one. */
  private pump() {
    clearTimeout(this.timer);
    if (this.busy || this.readers.length === 0) return;
    let next: string | null = null;
    let at = Infinity;
    // `boards list` first, then the current board, then Hermes's board order.
    const order = [
      BOARDS_JOB,
      ...(this.current !== null ? [this.current] : []),
      ...(this.boards ?? []).map((b) => b.slug).filter((s) => s !== this.current),
    ];
    for (const job of order) {
      const when = this.due.get(job);
      if (when !== undefined && when < at) {
        at = when;
        next = job;
      }
    }
    if (next === null) return;
    const wait = at - Date.now();
    if (wait > 0) {
      this.timer = setTimeout(() => this.pump(), wait);
      return;
    }
    void this.take(next === BOARDS_JOB ? { kind: 'boards' } : { kind: 'board', slug: next });
  }

  private async take(job: Job) {
    const run = this.run;
    const key = job.kind === 'boards' ? BOARDS_JOB : job.slug;
    this.busy = true;
    this.running = key;
    this.due.delete(key);
    try {
      if (job.kind === 'boards') {
        const boards = await kanbanBoards(this.connectionId);
        if (run !== this.run) return;
        this.setBoards(boards);
      } else {
        const archived = this.wantsArchived();
        const tasks = boardTasks(await kanbanList(this.connectionId, job.slug, archived), job.slug);
        if (run !== this.run) return;
        if (this.boards?.some((b) => b.slug === job.slug)) {
          this.kept.set(job.slug, { tasks, archived, at: Date.now() });
          this.tried.add(job.slug);
        }
      }
      this.shown.delete(key);
      this.failing.delete(key);
    } catch (error) {
      if (run !== this.run) return;
      if (job.kind === 'board') this.tried.add(job.slug);
      this.failing.add(key);
      if (!this.shown.has(key)) {
        this.shown.add(key);
        this.readers[0]?.current(error);
      }
    }
    if (run !== this.run) return;
    this.busy = false;
    this.running = null;
    const again = this.again.delete(key);
    const known = key === BOARDS_JOB || this.boards?.some((b) => b.slug === key);
    // Asked for again meanwhile: next in line, before reads that are merely overdue.
    if (known && again) this.due.set(key, 0);
    else if (known && !this.due.has(key)) this.due.set(key, Date.now() + this.interval(key));
    this.publish();
    this.pump();
  }

  /** A new `boards list`: new boards are read at once, gone ones dropped (their tasks too);
   * when Hermes's current board changed, the new one is read at once and every 10 s, the old
   * one every 60 s. */
  private setBoards(boards: BoardInfo[]) {
    const now = Date.now();
    const before = this.current;
    this.boards = boards;
    this.current = boards.find((b) => b.isCurrent)?.slug ?? null;
    const slugs = new Set(boards.map((b) => b.slug));
    for (const slug of [...this.kept.keys()]) if (!slugs.has(slug)) this.kept.delete(slug);
    for (const slug of [...this.tried]) if (!slugs.has(slug)) this.tried.delete(slug);
    for (const key of [...this.failing]) {
      if (key !== BOARDS_JOB && !slugs.has(key)) this.failing.delete(key);
    }
    for (const slug of [...this.due.keys()]) {
      if (slug !== BOARDS_JOB && !slugs.has(slug)) this.due.delete(slug);
    }
    for (const b of boards) {
      if (!this.due.has(b.slug) && !this.kept.has(b.slug)) this.due.set(b.slug, now);
    }
    if (before !== this.current) {
      if (this.current !== null) this.due.set(this.current, now);
      const old = before !== null ? this.kept.get(before) : undefined;
      if (before !== null && slugs.has(before)) {
        this.due.set(before, (old?.at ?? now) + OTHER_BOARD_MS);
      }
    }
  }

  private publish(clear = false) {
    if (clear || this.boards === null) {
      this.read = null;
      this.open = null;
    } else {
      const boards = this.boards;
      const tasks: BoardTask[] = [];
      const boardAt: Record<string, number> = {};
      let at = this.read?.at ?? 0;
      for (const b of boards) {
        const kept = this.kept.get(b.slug);
        if (!kept) continue;
        tasks.push(...kept.tasks);
        boardAt[b.slug] = kept.at;
        at = Math.max(at, kept.at);
      }
      const archived = boards.length > 0 && boards.every((b) => this.kept.get(b.slug)?.archived);
      this.read = {
        tasks,
        archived,
        at: at || Date.now(),
        boardAt,
        boards,
        current: this.current,
        complete: boards.every((b) => this.tried.has(b.slug)),
        failed: this.failing.size > 0,
      };
      this.open = tasks.some((t) => t.status === 'archived')
        ? tasks.filter((t) => t.status !== 'archived')
        : tasks;
    }
    for (const l of this.listeners) l();
  }
}

const boards = new Map<string, SharedBoard>();

function boardOf(connectionId: string): SharedBoard {
  let board = boards.get(connectionId);
  if (!board) {
    board = new SharedBoard(connectionId);
    boards.set(connectionId, board);
  }
  return board;
}

/** Joins the shared read while the component is mounted. */
function useJoin(board: SharedBoard, showError: ShowError, archived: boolean) {
  const reader = useRef<Reader>({ current: showError, archived });
  useEffect(() => {
    reader.current.current = showError;
  }, [showError]);
  useEffect(() => board.join(reader.current), [board]);
  useEffect(() => {
    reader.current.archived = archived;
    board.retune();
  }, [board, archived]);
}

/** Every Hermes board of a connection (see `SharedBoard`), without archived tasks; null
 * until the first answer. */
export function useBoard(connectionId: string, showError: ShowError): BoardTask[] | null {
  const board = boardOf(connectionId);
  useJoin(board, showError, false);
  return useSyncExternalStore(board.subscribe, board.get);
}

/** The Board's view of the same reads (#92). With `archived` every board read adds
 * `--archived`; `read.archived` says whether the tasks already include them. `refresh` reads
 * everything now, `readNow` one board. */
export function useBoardRead(
  connectionId: string,
  showError: ShowError,
  archived: boolean,
): { read: BoardRead | null; refresh: () => void; readNow: (slug: string) => void } {
  const board = boardOf(connectionId);
  useJoin(board, showError, archived);
  const read = useSyncExternalStore(board.subscribe, board.getRead);
  return { read, refresh: board.refresh, readNow: board.readNow };
}

/** The last answers without joining the read (the Start menu's "N need you"): it never
 * starts a read of its own; null while nobody reads the board. */
export function useBoardPeek(connectionId: string): BoardTask[] | null {
  const board = boardOf(connectionId);
  return useSyncExternalStore(board.subscribe, board.get);
}

/** The board list and current board without joining (Wingy's watch follows the current
 * board; peeks name boards). */
export function useBoardsPeek(connectionId: string): BoardRead | null {
  const board = boardOf(connectionId);
  return useSyncExternalStore(board.subscribe, board.getRead);
}

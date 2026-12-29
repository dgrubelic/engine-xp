import { useEffect, useRef, useSyncExternalStore } from 'react';
import { hermes } from '../../hermes/bridge';
import type { ShowError } from '../../hermes/errorContext';
import { boardTasks, type BoardTask } from './contacts';

/** How often the board is read. */
export const BOARD_POLL_MS = 10_000;

/** What the list says about its status source (help line). */
export const BOARD_SOURCE_TEXT =
  'Status reads the Hermes board (hermes kanban list) every 10 s; Clippy shares the same read.';

/** One reader of the shared board: where its errors go, and whether it wants archived tasks. */
interface Reader {
  current: ShowError;
  archived: boolean;
}

/** What the last read returned: the tasks, and whether it was asked with `--archived`. */
export interface BoardRead {
  tasks: BoardTask[];
  archived: boolean;
  /** When the answer came (ms): the Board's Today / Yesterday groups count from it. */
  at: number;
}

/**
 * One board read per connection, shared by everyone who shows it (the Chats contact list,
 * Clippy, #31, and the Board, #92): `hermes kanban list --json` now and then every
 * `BOARD_POLL_MS` after the last answer, only while at least one of them is mounted; the last
 * one leaving stops it and drops the tasks. While any reader wants archived tasks (the Board's
 * View ▸ Show archived tasks), the same read adds `--archived`; the others never see those.
 * A failed read keeps the last tasks and shows Hermes's error once (through the first reader's
 * error dialog); the next failure shows again only after a read worked.
 */
class SharedBoard {
  private read: BoardRead | null = null;
  /** `read` without archived tasks (what most readers get), kept per read. */
  private open: BoardTask[] | null = null;
  private readers: Reader[] = [];
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private shown = false;
  private run = 0;
  /** `--archived` of the read in flight or last made. */
  private asked = false;

  constructor(private readonly connectionId: string) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The tasks without archived ones; null until the first answer. */
  get = () => this.open;

  /** The last read as is (archived tasks only if it was asked for them). */
  getRead = () => this.read;

  join(reader: Reader): () => void {
    this.readers.push(reader);
    if (this.readers.length === 1) this.restart();
    else this.retune();
    return () => {
      this.readers = this.readers.filter((r) => r !== reader);
      if (this.readers.length > 0) return;
      this.run += 1;
      clearTimeout(this.timer);
      this.shown = false;
      this.set(null);
    };
  }

  /** A reader changed its `archived` wish: read again now if the read must change. */
  retune = () => {
    if (this.readers.length > 0 && this.wantsArchived() !== this.asked) this.restart();
  };

  /** Read now (Refresh / F5 in the Board) instead of waiting for the timer. Same one read. */
  refresh = () => {
    if (this.readers.length > 0) this.restart();
  };

  private wantsArchived() {
    return this.readers.some((r) => r.archived);
  }

  private restart() {
    this.run += 1;
    clearTimeout(this.timer);
    void this.poll(this.run);
  }

  private async poll(run: number) {
    const archived = this.wantsArchived();
    this.asked = archived;
    try {
      const next = boardTasks(await hermes.kanbanList(this.connectionId, archived));
      if (run !== this.run) return;
      this.shown = false;
      this.set({ tasks: next, archived, at: Date.now() });
    } catch (error) {
      if (run !== this.run) return;
      if (!this.shown) {
        this.shown = true;
        this.readers[0]?.current(error);
      }
    }
    if (run === this.run) this.timer = setTimeout(() => void this.poll(run), BOARD_POLL_MS);
  }

  private set(read: BoardRead | null) {
    this.read = read;
    this.open =
      read && (read.archived ? read.tasks.filter((t) => t.status !== 'archived') : read.tasks);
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

/** The current Hermes board of a connection (see `SharedBoard`), without archived tasks; null
 * until the first answer. */
export function useBoard(connectionId: string, showError: ShowError): BoardTask[] | null {
  const board = boardOf(connectionId);
  useJoin(board, showError, false);
  return useSyncExternalStore(board.subscribe, board.get);
}

/** The Board's view of the same read (#92). With `archived` the read adds `--archived`;
 * `read.archived` says whether the tasks already include them. `refresh` reads now. */
export function useBoardRead(
  connectionId: string,
  showError: ShowError,
  archived: boolean,
): { read: BoardRead | null; refresh: () => void } {
  const board = boardOf(connectionId);
  useJoin(board, showError, archived);
  const read = useSyncExternalStore(board.subscribe, board.getRead);
  return { read, refresh: board.refresh };
}

/** The last board answer without joining the read (the Start menu's "N need you"): it never
 * starts a read of its own; null while nobody reads the board. */
export function useBoardPeek(connectionId: string): BoardTask[] | null {
  const board = boardOf(connectionId);
  return useSyncExternalStore(board.subscribe, board.get);
}

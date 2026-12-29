import { useEffect, useRef, useSyncExternalStore } from 'react';
import { hermes } from '../../hermes/bridge';
import type { ShowError } from '../../hermes/errorContext';
import { boardTasks, type BoardTask } from './contacts';

/** How often the board is read. */
export const BOARD_POLL_MS = 10_000;

/** What the list says about its status source (help line). */
export const BOARD_SOURCE_TEXT =
  'Status reads the Hermes board (hermes kanban list) every 10 s; Clippy shares the same read.';

type Report = { current: ShowError };

/**
 * One board read per connection, shared by everyone who shows it (the Chats contact list and
 * Clippy, #31): `hermes kanban list --json` now and then every `BOARD_POLL_MS` after the last
 * answer, only while at least one of them is mounted; the last one leaving stops it and drops
 * the tasks. A failed read keeps the last tasks and shows Hermes's error once (through the
 * first reader's error dialog); the next failure shows again only after a read worked.
 */
class SharedBoard {
  tasks: BoardTask[] | null = null;
  private readers: Report[] = [];
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private shown = false;
  private run = 0;

  constructor(private readonly connectionId: string) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get = () => this.tasks;

  join(report: Report): () => void {
    this.readers.push(report);
    if (this.readers.length === 1) {
      this.run += 1;
      void this.poll(this.run);
    }
    return () => {
      this.readers = this.readers.filter((r) => r !== report);
      if (this.readers.length > 0) return;
      this.run += 1;
      clearTimeout(this.timer);
      this.shown = false;
      this.set(null);
    };
  }

  private async poll(run: number) {
    try {
      const next = boardTasks(await hermes.kanbanList(this.connectionId));
      if (run !== this.run) return;
      this.shown = false;
      this.set(next);
    } catch (error) {
      if (run !== this.run) return;
      if (!this.shown) {
        this.shown = true;
        this.readers[0]?.current(error);
      }
    }
    if (run === this.run) this.timer = setTimeout(() => void this.poll(run), BOARD_POLL_MS);
  }

  private set(tasks: BoardTask[] | null) {
    this.tasks = tasks;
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

/** The current Hermes board of a connection (see `SharedBoard`); null until the first answer. */
export function useBoard(connectionId: string, showError: ShowError): BoardTask[] | null {
  const board = boardOf(connectionId);
  const report = useRef(showError);
  useEffect(() => {
    report.current = showError;
  }, [showError]);
  useEffect(() => board.join(report), [board]);
  return useSyncExternalStore(board.subscribe, board.get);
}

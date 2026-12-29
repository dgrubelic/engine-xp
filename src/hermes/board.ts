/**
 * The Hermes board beyond `kanban list` (#31): one task's runs, and the live board watch.
 * Both go through the desktop app's one spawn function (`src-tauri/bridge`): `kanban runs
 * --json <task>` and one long-running `kanban watch` per connection. Hermes's JSON and lines
 * come back unchanged.
 */
import { isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { call, type HermesFailure } from './bridge';

/** One attempt of a task, as `hermes kanban runs --json` prints it (fields we read). */
export interface BoardRun {
  id?: number;
  profile: string | null;
  status: string | null;
  outcome: string | null;
  started_at: number | null;
  ended_at: number | null;
  /** Hermes's own summary of the run, word for word. */
  summary: string | null;
  error: string | null;
}

export type WatchEvent =
  /** A task event line Hermes printed; `line` unchanged. */
  | { type: 'task'; taskId: string; kind: string; assignee: string | null; line: string }
  /** A line we could not read, unchanged. */
  | { type: 'unreadable'; line: string }
  /** `hermes kanban watch` exited on its own; Hermes's stderr unchanged. */
  | { type: 'ended'; command: string; code: number | null; stderr: string };

export interface WatchPayload {
  connectionId: string;
  event: WatchEvent;
}

/** `hermes kanban runs --json <task>`: Hermes's list of runs. Anything else fails visibly. */
export async function kanbanRuns(connectionId: string, taskId: string): Promise<BoardRun[]> {
  const json = await call<unknown>('kanban_runs', { connectionId, taskId });
  if (!Array.isArray(json)) {
    throw new Error(
      `hermes kanban runs --json ${taskId} did not answer with a list: ${JSON.stringify(json)}`,
    );
  }
  return json as BoardRun[];
}

/** Make sure `hermes kanban watch` runs for the connection (no-op while it does). */
export const watchBoard = (connectionId: string) => call<null>('board_watch', { connectionId });

/** Every board watch event of every connection. Outside the desktop app: nothing. */
export function onBoardWatch(handler: (payload: WatchPayload) => void): Promise<UnlistenFn> {
  if (!isTauri()) return Promise.resolve(() => {});
  return listen<WatchPayload>('board-watch', (e) => handler(e.payload));
}

/** What the error dialog gets when the watch stops on its own. */
export function watchEndedFailure(e: Extract<WatchEvent, { type: 'ended' }>): HermesFailure {
  return { kind: 'exit', command: e.command, code: e.code, stdout: '', stderr: e.stderr };
}

/**
 * Links INTO the one Board window (#94): a contact's "Show <agent>'s board tasks" / "Show task
 * t_…", the agent window's "Working on" links, a chat's "board task t_…" chip and a project
 * folder's "View board tasks". Each opens the Board (or brings it to the front: it is single
 * instance) and asks it to show a folder or a task. There is never a second Board window.
 *
 * The ask is kept here until the Board takes it, so a Board that is still opening finds it on
 * mount. Only the newest ask counts.
 */
import type { OpenOptions } from '../../wm/context';

export const BOARD_APP = 'board';

/** What the Board should show. */
export type BoardLink =
  /** By agent ▸ <agent>. */
  | { kind: 'agent'; agent: string }
  /** That task, selected, in a folder that holds it. */
  | { kind: 'task'; task: string }
  /** By project ▸ <folder>, with Project: set to it (a desktop folder key). */
  | { kind: 'project'; folder: string };

export interface BoardAsk {
  seq: number;
  link: BoardLink;
}

let ask: BoardAsk | null = null;
let seq = 0;
const listeners = new Set<() => void>();

/** The newest ask (null before any). */
export const boardAsk = (): BoardAsk | null => ask;

export function subscribeBoardAsk(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Open (or bring to the front) the Board and show `link` in it. */
export function showOnBoard(
  openApp: (appId: string, options?: OpenOptions) => void,
  link: BoardLink,
): void {
  seq += 1;
  ask = { seq, link };
  for (const l of listeners) l();
  openApp(BOARD_APP);
}

/** Tests only: forget the last ask. */
export function resetBoardAsk(): void {
  ask = null;
}

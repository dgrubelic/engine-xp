/**
 * A contact's right-click menu (#94), in the form of MSN/Windows Messenger's contact menu:
 * the default action first, then the board links. Only entries whose function works are listed
 * (no Properties, no greyed look-alikes): "Show <agent>'s board tasks" only while the agent has
 * open board tasks, "Show task t_…" only while it is working on one (Hermes `running`, the
 * first in Hermes's order, the same task the contact list shows).
 */
import type { ContextMenuItem } from '../../shell/ContextMenu';
import { taskKey, type BoardTask } from './contacts';

/** Hermes statuses that are no longer open work (hidden on the Board unless asked for). */
const CLOSED = new Set(['done', 'archived']);

/** The task the agent is working on: its first `running` task in Hermes's order. */
export function workingOn(board: readonly BoardTask[] | null, agent: string): BoardTask | null {
  return board?.find((t) => t.assignee === agent && t.status === 'running') ?? null;
}

/** How many open board tasks the agent has (the Board's By agent folder count). */
export function openTaskCount(board: readonly BoardTask[] | null, agent: string): number {
  return board?.filter((t) => t.assignee === agent && !CLOSED.has(t.status)).length ?? 0;
}

export interface ContactActions {
  openAgent: () => void;
  showTasks: () => void;
  showTask: (id: string) => void;
}

export function contactMenuItems(
  agent: string,
  board: readonly BoardTask[] | null,
  act: ContactActions,
): ContextMenuItem[] {
  const items: ContextMenuItem[] = [{ label: `Open ${agent}'s window`, onSelect: act.openAgent }];
  const task = workingOn(board, agent);
  if (openTaskCount(board, agent) > 0) {
    items.push({
      label: `Show ${agent}'s board tasks`,
      separatorBefore: true,
      onSelect: act.showTasks,
    });
  }
  if (task) {
    items.push({
      label: `Show task ${task.id}`,
      separatorBefore: items.length === 1,
      onSelect: () => act.showTask(taskKey(task)),
    });
  }
  return items;
}

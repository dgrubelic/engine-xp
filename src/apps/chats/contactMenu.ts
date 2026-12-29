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
  /** A new chat with no project (the agent window's New chat ▸ No project). */
  newChat: () => void;
  showTasks: () => void;
  showTask: (id: string) => void;
}

/** Our own commands in XP's Title Case; agent names and task ids stay as Hermes gives them
 * (#96). The double-click action comes first, in bold, as XP draws it. */
export function contactMenuItems(
  agent: string,
  board: readonly BoardTask[] | null,
  act: ContactActions,
): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    { label: `Open ${agent}'s Window`, isDefault: true, onSelect: act.openAgent },
    { label: `New Chat with ${agent}`, onSelect: act.newChat },
  ];
  const base = items.length;
  const task = workingOn(board, agent);
  if (openTaskCount(board, agent) > 0) {
    items.push({
      label: `Show ${agent}'s Board Tasks`,
      separatorBefore: true,
      onSelect: act.showTasks,
    });
  }
  if (task) {
    items.push({
      label: `Show Task ${task.id}`,
      separatorBefore: items.length === base,
      onSelect: () => act.showTask(taskKey(task)),
    });
  }
  return items;
}

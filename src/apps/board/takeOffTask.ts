/**
 * Take a task off its agent (#193): the Board's second write. One Hermes call after the user's
 * Yes, on the task's own board:
 *
 *   `hermes kanban --board <b> reassign --reclaim --reason "Taken off in Engine XP" -- <task> none`
 *
 * What Hermes 1.1.0 really does (live test on a throwaway board, PR #193):
 * - running: Hermes stops the worker (SIGTERM to the worker process on this machine, SIGKILL
 *   after ~5 s), ends its run as `reclaimed` ("manual_reclaim: Taken off in Engine XP" in the
 *   run history) and puts the task back where it waited, with no one assigned: `ready`, or
 *   `review` when the run was a reviewer's (claimed from review; `_retry_status_for_run` in
 *   Hermes's kanban_db.py). The Board can't tell which, so the dialog names both;
 * - todo / ready / blocked: only the assignee goes; the status stays;
 * - the dispatcher skips unassigned tasks (unless the user set `kanban.default_assignee`).
 * We never stop a process ourselves: that is Hermes's own reclaim.
 *
 * Hermes's reassign would also unassign a task that is done by now, so Yes reads the task once
 * more (`kanban show`) and writes only if its status and agent are still what the dialog said.
 */
import { THIS_MAC } from '../../hermes/bridge';
import { kanbanShow, kanbanTakeOff } from '../../hermes/board';
import { NoticeError } from '../../hermes/errorText';

/** The statuses the command applies to (open tasks an agent can hold). */
export const TAKE_OFF_STATUSES: readonly string[] = ['todo', 'ready', 'running', 'blocked'];

/** Take Off Agent... applies: an open task with an assignee. */
export function canTakeOff(task: { status: string; assignee: string | null }): boolean {
  return task.assignee !== null && task.assignee !== '' && TAKE_OFF_STATUSES.includes(task.status);
}

export const TAKE_OFF_COMMAND = 'Take Off Agent...';
export const CONFIRM_TITLE = 'Confirm Take Off Agent';
export const ERROR_TITLE = 'Error Taking Off Agent';

interface Shown {
  title: string;
  assignee: string;
  status: string;
}

/** Confirm Take Off Agent's lines: the question first, then what Hermes does. */
export function confirmLines({ title, assignee, status }: Shown): string[] {
  return [
    `Are you sure you want to take the task '${title}' off the agent '${assignee}'?`,
    status === 'running'
      ? `'${assignee}' is working on it now. Hermes will stop that run and put the task back in 'ready' (or 'review' if it was being reviewed), with no one assigned.`
      : `The task stays on the board as '${status}', with no one assigned.`,
  ];
}

/** The task changed while the dialog was open: nothing was written. */
export function changedText(title: string, status: string, assignee: string | null): string {
  const who = assignee === null || assignee === '' ? 'no one' : `'${assignee}'`;
  return (
    `'${title}' changed while you were deciding: it is now '${status}', assigned to ${who}. ` +
    'Nothing was changed. Look at the task again and try once more if you still want to.'
  );
}

/** Re-read, then take off. Rejects with a `NoticeError` (nothing written) when the task is no
 * longer what the dialog showed, or with Hermes's own error. */
export async function takeOffTask(
  task: { board: string; id: string } & Shown,
  connectionId: string = THIS_MAC,
): Promise<void> {
  const now = (await kanbanShow(connectionId, task.board, task.id)).task;
  if (now.status !== task.status || now.assignee !== task.assignee) {
    throw new NoticeError(changedText(task.title, now.status, now.assignee));
  }
  await kanbanTakeOff(connectionId, task.board, task.id);
}

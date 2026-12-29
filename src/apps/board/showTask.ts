/**
 * "Show task" (#95): the Needs-you box and Wingy open the one Board window on a task, as
 * Outlook 2003 opened an item from its Reminder window. The caller puts the task here and opens
 * (or brings forward) Board; Board takes the request, opens Needs you with the task selected and
 * its block reason in the reading pane. One request at a time; a later one replaces it.
 */
import { parseTaskKey } from '../chats/contacts';

export interface ShowTaskRequest {
  /** The task key (board + id, `taskKey`, #128). */
  taskId: string;
  /** Goes up with every request, so asking for the same task again shows it again. */
  seq: number;
}

let request: ShowTaskRequest | null = null;
let seq = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export const showTaskRequests = {
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  get: (): ShowTaskRequest | null => request,
  /** Asks Board to show this task (its task key). Anything that is not board + a Hermes task
   * id is ignored. */
  ask: (taskId: string): boolean => {
    if (parseTaskKey(taskId) === null) return false;
    seq += 1;
    request = { taskId, seq };
    emit();
    return true;
  },
  /** Board has handled this request (a newer one stays). */
  done: (handled: number) => {
    if (request === null || request.seq !== handled) return;
    request = null;
    emit();
  },
  /** Tests: forget any request. */
  reset: () => {
    request = null;
    emit();
  },
};

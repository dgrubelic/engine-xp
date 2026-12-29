import { THIS_MAC } from '../../hermes/bridge';
import { useBoardsPeek, type BoardRead } from '../chats/useBoard';

/**
 * The status bar's "N agents working" (#158): Board tasks with status running, every board of
 * the shared read. Null (hidden) at 0, before the first answer and while a read has failed (no
 * guessing from old tasks). Chats waiting for a reply and agents outside the Board do not count.
 */
export function agentsWorkingText(read: BoardRead | null): string | null {
  if (read === null || read.failed) return null;
  const n = read.tasks.filter((t) => t.status === 'running').length;
  if (n === 0) return null;
  return n === 1 ? '1 agent working' : `${n} agents working`;
}

/** The same shared Board read Wingy's Needs-you keeps going (Wingy is always on the desktop):
 * a peek, so the game never starts a Hermes call or a poll of its own. */
export function useAgentsWorking(): string | null {
  return agentsWorkingText(useBoardsPeek(THIS_MAC));
}

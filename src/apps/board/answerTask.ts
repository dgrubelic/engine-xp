/**
 * Answer a blocked task (#192): the Board's first write to the user's Hermes. Two Hermes
 * calls, only after the user's Send, both on the task's own board:
 *
 *   1. `hermes kanban --board <b> comment -- <task> <text>`: the answer, stored as a plain
 *      comment (author = Hermes's own default for a CLI call); the worker reads it in its
 *      task context ("comment from worker `<author>`").
 *   2. `hermes kanban --board <b> unblock -- <task>`: back to Ready (or Todo while parents are
 *      open), so the dispatcher hands it to its agent again.
 *
 * Not one `unblock --reason <text>`: Hermes 1.1.0 writes that reason as an `UNBLOCK: <text>`
 * comment BEFORE it tries to unblock and keeps it when the unblock is refused, so its exit
 * code could not tell whether the answer was saved. Two calls can: a failed comment saved
 * nothing; a failed unblock after a saved comment says so (`ANSWER_SAVED`).
 */
import { HermesError, THIS_MAC } from '../../hermes/bridge';
import { kanbanComment, kanbanUnblock } from '../../hermes/board';
import { ReportError, toErrorText } from '../../hermes/errorText';

/** The summary when the answer was saved but Hermes did not unblock the task. True in both
 * cases that get here: the task is still blocked (the unblock failed), or it was not blocked
 * any more (someone else answered first). */
export const ANSWER_SAVED = 'Your answer was saved, but Hermes did not unblock the task.';

/** What goes to Hermes: the typed text without leading/trailing whitespace, nothing else
 * changed. Empty = nothing to send (Send stays disabled). */
export function answerText(typed: string): string {
  return typed.trim();
}

/** Stands in for the answer in a failed comment's command line. */
export const YOUR_ANSWER = '<your answer>';

/** The failed comment's error without the answer in its command line: the bridge names the
 * whole argv (`hermes kanban --board b comment -- <task> <text>`), so a long answer would
 * fill the error box; the answer stays in the dialog's text box. Hermes's own text is kept. */
function withoutAnswer(error: unknown, text: string): unknown {
  if (!(error instanceof HermesError) || !('command' in error.failure)) return error;
  const { command } = error.failure;
  if (!command.endsWith(` ${text}`)) return error;
  const shown = `${command.slice(0, command.length - text.length)}${YOUR_ANSWER}`;
  return new HermesError({ ...error.failure, command: shown });
}

/** Comment, then unblock. Rejects with Hermes's own error when the comment fails (nothing
 * was written), or with a `ReportError` (`ANSWER_SAVED` + Hermes's text) when the unblock
 * fails after the comment was saved. */
export async function answerTask(
  task: { board: string; id: string },
  typed: string,
  connectionId: string = THIS_MAC,
): Promise<void> {
  const text = answerText(typed);
  try {
    await kanbanComment(connectionId, task.board, task.id, text);
  } catch (error) {
    throw withoutAnswer(error, text);
  }
  try {
    await kanbanUnblock(connectionId, task.board, task.id);
  } catch (error) {
    const why = toErrorText(error);
    throw new ReportError({
      summary: ANSWER_SAVED,
      hermes: why.hermes === '' ? why.summary : `${why.summary}\n\n${why.hermes}`,
    });
  }
}

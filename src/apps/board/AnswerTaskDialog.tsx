import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { blockReason, kanbanShow, type TaskDetail } from '../../hermes/board';
import { THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { toErrorText, type ErrorText } from '../../hermes/errorText';
import { useModal } from '../newProject/useModal';
import { answerTask, answerText } from './answerTask';
import { NO_ASSIGNEE, type BoardItem } from './boardModel';

interface Props {
  task: BoardItem;
  /** The board's name, shown only with 2+ boards (null = one board), as in the list (#128). */
  boardLabel: string | null;
  /** Hermes took the answer and unblocked the task. */
  onSent: () => void;
  /** Hermes refused part of it (the dialog stays open with the text): read the board again. */
  onFailed: () => void;
  onClose: () => void;
}

type Why =
  | { state: 'reading' }
  | { state: 'read'; detail: TaskDetail }
  | { state: 'failed'; error: ErrorText };

/**
 * Answer Task (#192), held against Outlook 2003's reply form (the To / Subject header above
 * the message box, the original quoted read-only) in XP's dialog chrome: title bar with ✕
 * only, buttons bottom right, "Send and Unblock" the default button.
 *
 * Nothing is written before Send: opening the dialog only reads the task (`kanban show`) for
 * its block reason. Enter in the box is a new line; Send is the button or Alt+S (its
 * underlined letter). Esc, Cancel, ✕ or Alt+F4 close it without writing. While Hermes runs,
 * nothing can be pressed; on a failure the box keeps the text.
 */
export function AnswerTaskDialog({ task, boardLabel, onSent, onFailed, onClose }: Props) {
  const showError = useShowError();
  const ref = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<Why>({ state: 'reading' });
  const titleId = useId();
  const textId = useId();
  const quoteId = useId();
  const empty = answerText(text) === '';

  useModal(ref, textRef, onClose, busy);

  // The block reason as the Board's reading pane shows it (#93), from one fresh read.
  useEffect(() => {
    let live = true;
    kanbanShow(THIS_MAC, task.board, task.id).then(
      (detail) => live && setWhy({ state: 'read', detail }),
      (e: unknown) => live && setWhy({ state: 'failed', error: toErrorText(e) }),
    );
    return () => {
      live = false;
    };
  }, [task.board, task.id]);

  // Set at once on Send: `busy` from this render's closure can still be false for a second
  // Alt+S that arrives before the re-render (two comments, then a false "did not unblock").
  const busyRef = useRef(false);

  async function send() {
    if (busyRef.current || empty) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await answerTask(task, text);
      onSent();
    } catch (error) {
      busyRef.current = false;
      setBusy(false);
      onFailed();
      // The box keeps the text and gets focus back once the error box closes.
      showError(error, { returnTo: textRef.current });
    }
  }

  // Alt+S (the underlined S, always shown, as in New Project) sends; Alt+F4 closes as in any
  // XP dialog. Option+S on a Mac types no character here (`code`, not `key`).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: KeyboardEvent) {
      const altOnly = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (altOnly && e.code === 'KeyS') {
        e.preventDefault();
        void send();
      } else if (altOnly && e.key === 'F4') {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) onClose();
      }
    }
    el.addEventListener('keydown', onKeyDown);
    return () => {
      el.removeEventListener('keydown', onKeyDown);
    };
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    void send();
  }

  const detail = why.state === 'read' ? why.detail : null;
  const block = detail && detail.task.status === 'blocked' ? blockReason(detail) : null;

  return (
    <div className="board__modal">
      <div
        ref={ref}
        className="window answer-task"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            Answer Task
          </div>
          <div className="title-bar-controls">
            <button
              type="button"
              aria-label="Close"
              tabIndex={-1}
              disabled={busy}
              onClick={onClose}
            />
          </div>
        </div>
        <form className="window-body answer-task__body" onSubmit={submit}>
          <dl className="answer-task__fields">
            <dt>To:</dt>
            <dd>{task.assignee ?? NO_ASSIGNEE}</dd>
            <dt>Task:</dt>
            <dd>
              {task.title} <span className="answer-task__id">({task.id})</span>
            </dd>
            {boardLabel !== null && (
              <>
                <dt>Board:</dt>
                <dd>{boardLabel}</dd>
              </>
            )}
          </dl>
          <div className="answer-task__quote" id={quoteId} role="group" aria-label="Block reason">
            {why.state === 'reading' && <p className="answer-task__dim">Reading the task…</p>}
            {why.state === 'failed' && (
              <p className="answer-task__dim" role="alert">
                {why.error.summary}
                {why.error.hermes !== '' && ` ${why.error.hermes}`}
              </p>
            )}
            {detail && detail.task.status !== 'blocked' && (
              <p role="alert">
                This task is not blocked any more (status: {detail.task.status}). Hermes will refuse
                to unblock it.
              </p>
            )}
            {detail && detail.task.status === 'blocked' && (
              <>
                <p className="answer-task__kind">Blocked{block?.kind ? `: ${block.kind}` : ''}</p>
                <p className="answer-task__reason">{block?.reason ?? 'No reason given.'}</p>
              </>
            )}
          </div>
          <label htmlFor={textId}>Answer:</label>
          <textarea
            id={textId}
            ref={textRef}
            rows={6}
            value={text}
            readOnly={busy}
            aria-describedby={quoteId}
            spellCheck
            onChange={(e) => setText(e.target.value)}
          />
          <div className="answer-task__buttons">
            <p className="answer-task__status" role="status">
              {busy ? 'Sending the answer to Hermes…' : ''}
            </p>
            <button
              type="submit"
              className="xp-default"
              disabled={empty}
              aria-disabled={busy || undefined}
              aria-keyshortcuts="Alt+S"
            >
              <u>S</u>end and Unblock
            </button>
            <button
              type="button"
              aria-disabled={busy || undefined}
              onClick={() => !busy && onClose()}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

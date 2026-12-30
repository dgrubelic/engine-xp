/**
 * The Board's reading pane (#93), held against Outlook 2003's reading pane on a task item: a
 * header block (subject, then the item's fields), the InfoBar for a blocked task, Hermes's
 * `result` for a finished one (#126), then the body. Below the body: comments, runs and
 * linked tasks, as Hermes lists them.
 *
 * Everything comes from ONE `hermes kanban --board <its board> show --json <task>` for the
 * selected task (#91's `kanbanShow`, through the app's one spawn function), asked again on each
 * tick of its board's read while the pane shows it: no timer of its own, never for the whole
 * list.
 * Read-only, except two buttons that only ask the Board to open a dialog: Answer... in a
 * blocked task's InfoBar (#192, Answer Task) and Take Off Agent... beside Open chat on an open
 * task with an agent (#193, Confirm Take Off Agent). Hermes's text is shown as plain text (React text nodes), never as HTML/markdown.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { blockReason, kanbanShow, type TaskDetail, type TaskPlacement } from '../../hermes/board';
import { THIS_MAC } from '../../hermes/bridge';
import { toErrorText, type ErrorText } from '../../hermes/errorText';
import type { ProjectFolder } from '../../hermes/projects';
import type { ContextMenuItem } from '../../shell/ContextMenu';
import { taskKey } from '../chats/contacts';
import { NO_ASSIGNEE, timeText, type BoardItem } from './boardModel';
import { TAKE_OFF_COMMAND } from './takeOffTask';
import {
  chatChoices,
  defaultChat,
  fullTime,
  linkedTasks,
  projectLine,
  runRows,
  SHOW_DELAY_MS,
  type ChatChoice,
  type KnownChat,
  type LinkedTask,
} from './paneModel';
import { described } from '../../shell/described';

const NOT_READ = 'Not in the board read (archived tasks show with View ▸ Show Archived Tasks)';

type Shown = { id: string; detail: TaskDetail } | { id: string; error: ErrorText };

/** The task to show: its board and id (task ids repeat across boards, #128). */
type Which = { board: string; id: string };

/** `kanban show` for `which` (keyed `id` = its task key): after `SHOW_DELAY_MS` when the
 * selection changes, at once on each new read of its board (`tick`). The last answer stays on
 * screen while the next one runs; a failure
 * replaces it with Hermes's text. While a show for `id` is still running (slow Hermes, F5
 * pressed again), a tick for the same id starts none: the running one answers it and the next
 * tick catches up, so `hermes kanban show` processes never pile up. A newly selected id may
 * start its own show at once. */
function useTaskDetail(which: Which | null, tick: number): Shown | null {
  const id = which && taskKey(which);
  const board = which?.board ?? '';
  const taskId = which?.id ?? '';
  const [shown, setShown] = useState<Shown | null>(null);
  const asked = useRef<string | null>(null);
  /** The newest show started: only its answer is shown; `busy` while it runs. */
  const latest = useRef<{ seq: number; id: string; busy: boolean }>({
    seq: 0,
    id: '',
    busy: false,
  });
  useEffect(() => {
    if (id === null) return;
    const fresh = asked.current !== id;
    asked.current = id;
    if (!fresh && latest.current.busy && latest.current.id === id) return;
    const timer = setTimeout(
      () => {
        const seq = latest.current.seq + 1;
        latest.current = { seq, id, busy: true };
        const answer = (next: Shown) => {
          if (latest.current.seq !== seq) return;
          latest.current.busy = false;
          setShown(next);
        };
        kanbanShow(THIS_MAC, board, taskId).then(
          (detail) => answer({ id, detail }),
          (e: unknown) => answer({ id, error: toErrorText(e) }),
        );
      },
      fresh ? SHOW_DELAY_MS : 0,
    );
    return () => clearTimeout(timer);
    // `id` stands for `board` + `taskId`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tick]);
  return shown !== null && shown.id === id ? shown : null;
}

interface Props {
  paneRef: RefObject<HTMLElement | null>;
  /** The selected task, only while it is in the list (#92's rule); null = placeholder. */
  task: BoardItem | null;
  /** Its board's name (the "Board:" line, always shown, #128). */
  boardLabel: string;
  /** When its board was last read (ms): re-runs `kanban show`. */
  tick: number;
  placement: TaskPlacement | undefined;
  projects: readonly ProjectFolder[];
  /** Every task of the board read (titles of parents and children). */
  tasks: readonly BoardItem[];
  /** `BoardRead.at` (ms): "now" for times. */
  now: number;
  /** A parent/child link: select that task (its task key) in the Board. */
  onOpenTask: (id: string) => void;
  /** Chats the desktop knows (the projects snapshot): "Chat it was created in". */
  knownChats: readonly KnownChat[];
  /** "Open chat ▾": open one run's chat (or the one it was created in) for this task. */
  onOpenChat: (choice: ChatChoice, task: TaskDetail['task']) => void;
  /** Shows the ▾ menu under `anchor` (the Board renders it, outside the scroll box). */
  onMenu: (anchor: HTMLElement, items: ContextMenuItem[]) => void;
  /** The Project line: open that desktop folder. */
  onOpenProject: (folderKey: string) => void;
  /** Answer... in a blocked task's InfoBar (#192): the Board opens Answer Task. */
  onAnswer?: () => void;
  /** Take Off Agent... (#193), only for a task it applies to; gets the button for focus to come
   * back to. */
  onTakeOff?: (from: HTMLElement) => void;
  /** A take-off is running in Hermes: the button is greyed until it ends. */
  takeOffBusy?: boolean;
}

export function ReadingPane({ paneRef, task, tick, ...rest }: Props) {
  const shown = useTaskDetail(task, tick);
  return (
    // A scroll box the keyboard can reach (Tab, F6) and scroll; its text is selectable.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <section className="board__reading" aria-label="Reading pane" tabIndex={0} ref={paneRef}>
      {task ? (
        <TaskView key={taskKey(task)} task={task} shown={shown} {...rest} />
      ) : (
        <p className="board__reading-empty">Select a task to read it here.</p>
      )}
    </section>
  );
}

function TaskView({
  task: listed,
  shown,
  boardLabel,
  placement,
  projects,
  tasks,
  now,
  onOpenTask,
  knownChats,
  onOpenChat,
  onMenu,
  onOpenProject,
  onAnswer,
  onTakeOff,
  takeOffBusy = false,
}: Omit<Props, 'paneRef' | 'task' | 'tick'> & { task: BoardItem; shown: Shown | null }) {
  const detail = shown && 'detail' in shown ? shown.detail : null;
  const error = shown && 'error' in shown ? shown.error : null;
  // Fields from `show` once it answered, from the list read until then (the same 27 fields).
  const t = (detail?.task ?? listed) as BoardItem & Partial<TaskDetail['task']>;
  const project = projectLine(
    { workspace_kind: t.workspace_kind ?? 'scratch' },
    placement,
    projects,
  );
  const block = detail && t.status === 'blocked' ? blockReason(detail) : null;
  const created = fullTime(t.created_at);
  const choices = detail ? chatChoices(detail, knownChats) : [];
  const main = defaultChat(choices);
  const folder =
    placement?.folder != null ? projects.find((p) => p.key === placement.folder) : undefined;

  return (
    <>
      <div className="board__rp-head">
        <h2 className="board__reading-title">{t.title}</h2>
        <dl className="board__rp-fields">
          <dt>Task ID:</dt>
          <dd>{t.id}</dd>
          <dt>Assigned to:</dt>
          <dd>{t.assignee ?? NO_ASSIGNEE}</dd>
          <dt>Status:</dt>
          <dd>{t.status}</dd>
          {created !== '' && (
            <>
              <dt>Created:</dt>
              <dd>
                {created}
                {t.created_by ? ` by ${t.created_by}` : ''}
              </dd>
            </>
          )}
          {t.started_at != null && (
            <>
              <dt>Started:</dt>
              <dd>{fullTime(t.started_at)}</dd>
            </>
          )}
          {t.completed_at != null && (
            <>
              <dt>Completed:</dt>
              <dd>{fullTime(t.completed_at)}</dd>
            </>
          )}
          {project && (
            <>
              <dt>Project:</dt>
              <dd>
                {folder ? (
                  // Opens the desktop folder window, as double-clicking its desktop icon does.
                  <button
                    type="button"
                    className="xp-plain board__link board__rp-link board__rp-project"
                    aria-label={`Open project folder ${project.name}`}
                    onClick={() => onOpenProject(folder.key)}
                  >
                    {project.name}
                  </button>
                ) : (
                  project.name
                )}
                {project.note && (
                  <>
                    {' '}
                    <span className="board__rp-note">({project.note})</span>
                  </>
                )}
              </dd>
            </>
          )}
          <dt>Board:</dt>
          <dd>{boardLabel}</dd>
        </dl>
        {((detail && main) || onTakeOff) && (
          <div className="board__rp-actions">
            {detail && main && (
              <OpenChat
                main={main}
                watchOnly={main.run > 0 && detail.task.status !== 'done'}
                choices={choices}
                onOpen={(c) => onOpenChat(c, detail.task)}
                onMenu={onMenu}
              />
            )}
            {onTakeOff && (
              <button
                type="button"
                className="board__rp-takeoff"
                // Greyed but still focused while Hermes runs (a disabled button drops focus).
                aria-disabled={takeOffBusy || undefined}
                onClick={(e) => !takeOffBusy && onTakeOff(e.currentTarget)}
              >
                {TAKE_OFF_COMMAND}
              </button>
            )}
          </div>
        )}
        {detail && !main && choices.length > 0 && (
          // No run has a chat: say so (information, not a control), newest run first.
          <p className="board__rp-nochat">{choices[0]?.label}</p>
        )}
      </div>
      {block && (
        <div className="board__rp-info" role="group" aria-label="Block reason">
          <p className="board__rp-info-kind">
            Blocked{block.kind !== null ? `: ${block.kind}` : ''}
          </p>
          {block.reason !== null && <p className="board__rp-text">{block.reason}</p>}
          {onAnswer && (
            <button type="button" className="board__rp-answer" onClick={onAnswer}>
              Answer...
            </button>
          )}
        </div>
      )}
      {t.result != null && t.result !== '' && (
        // Hermes's own result line (the list read has it, so it shows before `show` answers),
        // word for word. No result: no block; run summaries stay under Runs.
        <Section id={`rp-${t.id}-result`} title="Result" className="board__rp-result">
          <div className="board__rp-text">{t.result}</div>
        </Section>
      )}
      {error && (
        <div className="board__rp-error" role="alert">
          <p className="board__rp-error-summary">{error.summary}</p>
          {error.hermes !== '' && <pre className="board__rp-text">{error.hermes}</pre>}
        </div>
      )}
      {!detail && !error && <p className="board__rp-loading">Reading the task…</p>}
      {detail && (
        <Sections
          detail={detail}
          board={listed.board}
          tasks={tasks}
          now={now}
          onOpenTask={(id) => onOpenTask(taskKey({ board: listed.board, id }))}
        />
      )}
    </>
  );
}

/**
 * "Open chat ▾", in the form of Outlook 2003's split "Open ▾" button: the main part opens the
 * newest run's chat (or the one the task was created in); ▾ (or ↓ / Alt+↓ on the main part)
 * lists every run's chat, greyed for a run without one, then "Chat it was created in".
 */
function OpenChat({
  main,
  watchOnly,
  choices,
  onOpen,
  onMenu,
}: {
  main: ChatChoice;
  /** The task is not done: its run chats open read-only. */
  watchOnly: boolean;
  choices: ChatChoice[];
  onOpen: (choice: ChatChoice) => void;
  onMenu: (anchor: HTMLElement, items: ContextMenuItem[]) => void;
}) {
  const items: ContextMenuItem[] = choices.map((c, i) => ({
    id: c.key,
    label: c.label,
    disabled: c.sessionId === null,
    separatorBefore: c.run === 0 && i > 0,
    onSelect: c.sessionId === null ? undefined : () => onOpen(c),
  }));
  const tip = `${main.label}${watchOnly ? ' · watch only until the task is done' : ''}`;
  return (
    <span className="board__split" data-menu-anchor="">
      <button
        type="button"
        className="board__split-main"
        data-tip={tip}
        {...described(tip)}
        onClick={() => onOpen(main)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown') return;
          e.preventDefault();
          const arrow = e.currentTarget.nextElementSibling;
          if (arrow instanceof HTMLElement) onMenu(arrow, items);
        }}
      >
        Open chat
      </button>
      <button
        type="button"
        className="board__split-arrow"
        aria-label="Open chat menu"
        aria-haspopup="menu"
        data-tip="Every run's chat"
        {...described("Every run's chat")}
        onClick={(e) => onMenu(e.currentTarget, items)}
      >
        <span aria-hidden="true">▾</span>
      </button>
    </span>
  );
}

function Section({
  id,
  title,
  className,
  children,
}: {
  id: string;
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={`board__rp-section${className ? ` ${className}` : ''}`}
      aria-labelledby={id}
    >
      <h3 className="board__rp-section-title" id={id}>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Sections({
  detail,
  board,
  tasks,
  now,
  onOpenTask,
}: {
  detail: TaskDetail;
  board: string;
  tasks: readonly BoardItem[];
  now: number;
  onOpenTask: (id: string) => void;
}) {
  const base = `rp-${detail.task.id}`;
  const runs = runRows(detail, now);
  return (
    <>
      <Section id={`${base}-body`} title="Task">
        {detail.task.body !== null && detail.task.body !== '' ? (
          <div className="board__rp-text board__rp-body">{detail.task.body}</div>
        ) : (
          <p className="board__rp-none">None</p>
        )}
      </Section>
      <Section id={`${base}-comments`} title={`Comments (${detail.comments.length})`}>
        {detail.comments.length === 0 ? (
          <p className="board__rp-none">None</p>
        ) : (
          <ol className="board__rp-list">
            {detail.comments.map((c, i) => (
              <li key={i} className="board__rp-comment">
                <p className="board__rp-meta">
                  <b>{c.author}</b> {timeText(c.created_at, now)}
                </p>
                <div className="board__rp-text">{c.body}</div>
              </li>
            ))}
          </ol>
        )}
      </Section>
      <Section id={`${base}-runs`} title={`Runs (${runs.length})`}>
        {runs.length === 0 ? (
          <p className="board__rp-none">None</p>
        ) : (
          <ol className="board__rp-list">
            {runs.map((r) => (
              <li
                key={r.id}
                className="board__rp-run"
                data-run={r.id}
                data-chat={r.chat ?? undefined}
              >
                <p className="board__rp-meta">
                  <span className="board__rp-when">
                    {r.start}–{r.end}
                    {r.elapsed !== '' ? ` (${r.elapsed})` : ''}
                  </span>{' '}
                  {r.profile} · <b>{r.outcome}</b>
                </p>
                {r.summary !== null && <div className="board__rp-text">{r.summary}</div>}
                {r.error !== null && (
                  <div className="board__rp-text board__rp-run-error">{r.error}</div>
                )}
              </li>
            ))}
          </ol>
        )}
      </Section>
      <Section id={`${base}-linked`} title="Linked tasks">
        <p className="board__rp-linked">
          Parents:{' '}
          <Links list={linkedTasks(detail.parents, tasks, board)} onOpenTask={onOpenTask} />
        </p>
        <p className="board__rp-linked">
          Children:{' '}
          <Links list={linkedTasks(detail.children, tasks, board)} onOpenTask={onOpenTask} />
        </p>
      </Section>
    </>
  );
}

function Links({ list, onOpenTask }: { list: LinkedTask[]; onOpenTask: (id: string) => void }) {
  if (list.length === 0) return <span className="board__rp-none">none</span>;
  return (
    <>
      {list.map((l, i) => (
        <span key={l.id}>
          {i > 0 && ', '}
          {l.task ? (
            <>
              <button
                type="button"
                className="xp-plain board__link board__rp-link"
                onClick={() => onOpenTask(l.id)}
              >
                {l.id} {l.task.title}
              </button>{' '}
              ({l.task.status})
            </>
          ) : (
            <span data-tip={NOT_READ} {...described(NOT_READ)}>
              {l.id}
            </span>
          )}
        </span>
      ))}
    </>
  );
}

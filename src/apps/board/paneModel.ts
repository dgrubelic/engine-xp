/**
 * Pure parts of the Board's reading pane (#93): what one `hermes kanban show --json` answer
 * (#91's `TaskDetail`) turns into on screen. Hermes's words stay word for word; the only
 * things of ours are times and the "placed by" note.
 */
import {
  isSessionId,
  runChats,
  type KanbanTask,
  type TaskDetail,
  type TaskPlacement,
} from '../../hermes/board';
import type { ProjectFolder } from '../../hermes/projects';
import { NO_PROJECT, NO_PROJECT_NAME, projectLabel, timeText, type BoardItem } from './boardModel';

/** How long a new selection waits before `kanban show` runs: arrowing through the list asks
 * Hermes only for the row it stops on. A poll tick re-reads at once. */
export const SHOW_DELAY_MS = 200;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');

/** A header time as Outlook 2003 wrote it: "Tue 29/12/2026 10:02". `sec` in epoch seconds. */
export function fullTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return '';
  const d = new Date(sec * 1000);
  return `${DAYS[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A run's length: "45 s", "12 min", "2 h 05 min", "3 days 4 h". */
export function elapsedText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ${pad(min % 60)} min`;
  const days = Math.floor(h / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ${h % 24} h`;
}

/** One line of the Runs list. */
export interface RunRow {
  id: number;
  profile: string;
  /** Hermes's outcome, or its status while the run has none (a live run). */
  outcome: string;
  start: string;
  /** "now" for a run without an end. */
  end: string;
  elapsed: string;
  /** Hermes's summary line, word for word. */
  summary: string | null;
  /** Hermes's error text for the run, word for word (when it differs from the summary). */
  error: string | null;
  /** The run's own chat (`owner_admitted`), kept for #94's Open chat; null = none. */
  chat: string | null;
}

/** The Runs list, in Hermes's order (oldest first). `now` in ms. */
export function runRows(detail: Pick<TaskDetail, 'runs' | 'events'>, now: number): RunRow[] {
  const chats = new Map(runChats(detail).map((c) => [c.runId, c.sessionId]));
  return detail.runs.map((run) => {
    const live = run.ended_at === null;
    const until = live ? now / 1000 : (run.ended_at ?? 0);
    return {
      id: run.id,
      profile: run.profile ?? '',
      outcome: run.outcome ?? run.status ?? '',
      start: timeText(run.started_at, now),
      end: live ? 'now' : timeText(run.ended_at, now),
      elapsed: run.started_at === null ? '' : elapsedText(until - run.started_at),
      summary: run.summary,
      error: run.error !== null && run.error !== run.summary ? run.error : null,
      chat: chats.get(run.id) ?? null,
    };
  });
}

/** The header's Project line: the desktop folder's name, or "No project"; the grey note says
 * how it got there (working folder) or why there is none (scratch). null = not placed yet. */
export function projectLine(
  task: Pick<KanbanTask, 'workspace_kind'>,
  placement: TaskPlacement | undefined,
  projects: readonly ProjectFolder[],
): { name: string; note: string | null } | null {
  if (!placement) return null;
  if (placement.folder === null) {
    return {
      name: NO_PROJECT_NAME,
      note: task.workspace_kind === 'scratch' ? 'scratch workspace, no folder' : null,
    };
  }
  return {
    name: projectLabel(placement.folder ?? NO_PROJECT, projects),
    note:
      placement.placedBy === 'workingFolder' && placement.path
        ? `placed by working folder ${placement.path}`
        : placement.placedBy === 'board'
          ? 'the board is bound to this project'
          : null,
  };
}

/** A parent or child as the pane lists it: the title and status from the board read, or the
 * bare id when the read does not have it (archived without Show archived, or gone). */
export interface LinkedTask {
  id: string;
  task: BoardItem | null;
}

/** Parents and children live on the task's own board (one database per board), so a linked
 * id is looked up on `board` only: the same id on another board is another task (#128). */
export function linkedTasks(
  ids: readonly string[],
  tasks: readonly BoardItem[],
  board: string,
): LinkedTask[] {
  return ids.map((id) => ({
    id,
    task: tasks.find((t) => t.id === id && t.board === board) ?? null,
  }));
}

// ---- Open chat ▾ (#94) ----------------------------------------------------------------------

/** One entry of the reading pane's "Open chat ▾". */
export interface ChatChoice {
  /** `run-<id>` or `created`. */
  key: string;
  label: string;
  /** The profile whose chat it is (the run's profile; the creator's for "created in"). */
  profile: string;
  /** null = no chat for this run: greyed, never guessed. */
  sessionId: string | null;
  /** The run's worker is still going: Hermes refuses `session/load` of its chat
   * (`session_busy`), so it opens read-only in the run viewer (watch only). */
  live: boolean;
  /** "Run N" (N counts the task's runs, oldest = 1); 0 for "created in". */
  run: number;
  /** For a "created in" chat: Hermes's source word. (Its folder is never taken from here:
   * `openBoardChat` reads the cwd Hermes stored with the chat.) */
  source?: string | null;
}

/** The creator's chat as the desktop knows it (`ProjectsSnapshot.chats`). */
export interface KnownChat {
  id: string;
  profile: string;
  title: string | null;
  cwd: string | null;
  source: string | null;
}

/**
 * The reading pane's "Open chat ▾" entries: each run's own chat (`owner_admitted`, #91's
 * `runChats`), newest run first, with Hermes's outcome word (or "running now"); a run without
 * a chat is listed greyed ("no chat for this run"). Then the chat the task was created in
 * (`task.session_id`), only when the desktop knows that chat (its profile and title); no guess.
 */
export function chatChoices(
  detail: Pick<TaskDetail, 'runs' | 'events'> & {
    task: Pick<KanbanTask, 'assignee' | 'session_id'>;
  },
  knownChats: readonly KnownChat[],
): ChatChoice[] {
  const chats = new Map(runChats(detail).map((c) => [c.runId, c.sessionId]));
  const runs: ChatChoice[] = detail.runs
    .map((run, i) => {
      const live = run.ended_at === null;
      const raw = chats.get(run.id) ?? null;
      // An id Hermes would not make never reaches an argv: no chat.
      const sessionId = raw !== null && isSessionId(raw) ? raw : null;
      const word = live ? 'running now' : (run.outcome ?? run.status ?? '');
      const n = i + 1;
      return {
        key: `run-${run.id}`,
        label:
          sessionId === null
            ? `Run ${n}${word ? ` (${word})` : ''}: no chat for this run`
            : `Run ${n} chat${word ? ` (${word})` : ''}`,
        profile: run.profile ?? detail.task.assignee ?? '',
        sessionId,
        live,
        run: n,
      };
    })
    .reverse();
  const createdIn = detail.task.session_id;
  const known = createdIn ? knownChats.find((c) => c.id === createdIn) : undefined;
  if (known && isSessionId(known.id)) {
    runs.push({
      key: 'created',
      label: known.title
        ? `Chat it was created in: \u201c${known.title}\u201d`
        : 'Chat it was created in',
      profile: known.profile,
      sessionId: known.id,
      live: false,
      run: 0,
      source: known.source,
    });
  }
  return runs.filter((c) => c.profile !== '' || c.sessionId === null);
}

/** What the main part of "Open chat ▾" opens: the newest run's chat that exists, else the
 * chat it was created in. null = no chat at all: the button is not shown. */
export function defaultChat(choices: readonly ChatChoice[]): ChatChoice | null {
  return choices.find((c) => c.sessionId !== null) ?? null;
}

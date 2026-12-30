/**
 * The Hermes boards: the board list and each board's tasks (#128), one task's runs and the
 * live board watch (#31), one task's detail and the project each task belongs to (#91). All
 * Hermes calls go through the desktop app's one spawn function (`src-tauri/bridge`): `kanban
 * boards list --json`, and `kanban --board <slug> list|runs|show|watch`, the board ALWAYS named
 * before the verb (the current one too; we never run `boards switch` or set
 * `HERMES_KANBAN_BOARD`). Hermes's JSON and lines come back unchanged. READ-ONLY: no kanban
 * write verb is ever called from here.
 */
import { isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { call, HermesError, type HermesFailure } from './bridge';
import type { Project, ProjectsSnapshot } from './projects';

/** One attempt of a task, as `hermes kanban runs --json` prints it (fields we read). */
export interface BoardRun {
  id?: number;
  profile: string | null;
  status: string | null;
  outcome: string | null;
  started_at: number | null;
  ended_at: number | null;
  /** Hermes's own summary of the run, word for word. */
  summary: string | null;
  error: string | null;
}

export type WatchEvent =
  /** A task event line Hermes printed; `line` unchanged. */
  | { type: 'task'; taskId: string; kind: string; assignee: string | null; line: string }
  /** A line we could not read, unchanged. */
  | { type: 'unreadable'; line: string }
  /** `hermes kanban watch` exited on its own; Hermes's stderr unchanged. */
  | { type: 'ended'; command: string; code: number | null; stderr: string };

export interface WatchPayload {
  connectionId: string;
  /** The board the watch runs on: its events' task ids belong to it (#128). */
  board: string;
  event: WatchEvent;
}

// ---- Boards (#128) ----------------------------------------------------------------------------

/** A board slug as Hermes 1.1.0 makes them, on the exact string (the Rust side checks the
 * same): anything else never reaches argv. */
export function isBoardSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(slug) && !slug.includes('\n');
}

/** One board of `hermes kanban boards list --json`: the fields the app reads. Hermes also
 * sends `db_path` and `default_workdir`; they are passed through by the desktop app and never
 * read here (no field for them, nothing opens them). */
export interface BoardInfo {
  slug: string;
  /** Hermes's `name`; the slug when Hermes has none. */
  name: string;
  isCurrent: boolean;
  /** `hermes project bind-board`: the project (id + profile) its tasks belong to. */
  projectId: string | null;
  projectProfile: string | null;
}

function refuseBoard(command: string, board: string): HermesError {
  return new HermesError({
    kind: 'spawn',
    command,
    message: `not a board name Hermes uses: ${JSON.stringify(board)}`,
  });
}

/** `hermes kanban boards list --json` (never `--all`: archived boards stay out), in Hermes's
 * order. A board whose slug is not Hermes's form is left out (it could never be named in a
 * read); anything that is not a list fails visibly. */
export async function kanbanBoards(connectionId: string): Promise<BoardInfo[]> {
  return boardsOf(await call<unknown>('kanban_boards', { connectionId }));
}

/** Reads `boards list --json` (see `kanbanBoards`). */
export function boardsOf(json: unknown): BoardInfo[] {
  if (!Array.isArray(json)) {
    throw new HermesError({
      kind: 'parse',
      command: 'hermes kanban boards list --json',
      message: 'not the board list Hermes prints',
      output: JSON.stringify(json).slice(0, 2000),
    });
  }
  const text = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : null);
  return json.flatMap((b: unknown): BoardInfo[] => {
    if (typeof b !== 'object' || b === null) return [];
    const r = b as Record<string, unknown>;
    if (typeof r.slug !== 'string' || !isBoardSlug(r.slug) || r.archived === true) return [];
    return [
      {
        slug: r.slug,
        name: text(r.name) ?? r.slug,
        isCurrent: r.is_current === true,
        projectId: text(r.project_id),
        projectProfile: text(r.project_profile),
      },
    ];
  });
}

/** `hermes kanban --board <slug> list --json`: Hermes's own JSON, unchanged. `archived` adds
 * `--archived` (only while the Board's View ▸ Show archived tasks is ticked, #92). */
export function kanbanList(connectionId: string, board: string, archived = false) {
  if (!isBoardSlug(board)) return Promise.reject(refuseBoard('hermes kanban list', board));
  return call<unknown>('kanban_list', { connectionId, board, archived });
}

/** `hermes kanban --board <slug> runs --json <task>`: Hermes's list of runs. Anything else
 * fails visibly. */
export async function kanbanRuns(
  connectionId: string,
  board: string,
  taskId: string,
): Promise<BoardRun[]> {
  if (!isBoardSlug(board)) throw refuseBoard('hermes kanban runs', board);
  const json = await call<unknown>('kanban_runs', { connectionId, board, taskId });
  if (!Array.isArray(json)) {
    throw new Error(
      `hermes kanban --board ${board} runs --json ${taskId} did not answer with a list: ${JSON.stringify(json)}`,
    );
  }
  return json as BoardRun[];
}

/** Make sure `hermes kanban --board <board> watch` runs for the connection (no-op while it
 * does on that board; moved to `board` when the current board changed). */
export function watchBoard(connectionId: string, board: string) {
  if (!isBoardSlug(board)) return Promise.reject(refuseBoard('hermes kanban watch', board));
  return call<null>('board_watch', { connectionId, board });
}

/** Every board watch event of every connection. Outside the desktop app: nothing. */
export function onBoardWatch(handler: (payload: WatchPayload) => void): Promise<UnlistenFn> {
  if (!isTauri()) return Promise.resolve(() => {});
  return listen<WatchPayload>('board-watch', (e) => handler(e.payload));
}

/** What the error dialog gets when the watch stops on its own. */
export function watchEndedFailure(e: Extract<WatchEvent, { type: 'ended' }>): HermesFailure {
  return { kind: 'exit', command: e.command, code: e.code, stdout: '', stderr: e.stderr };
}

// ---- Task detail and project lookup (#91) ---------------------------------------------------

/**
 * One task, as both `hermes kanban list --json` (the shared 10 s read, `useBoard`) and `kanban
 * show --json` print it: Hermes 1.1.0 `_task_to_dict`, 27 fields, kept as they come. The list
 * has no comments, runs, events, block reason or parents/children: those come from
 * `kanbanShow`, for the selected task only. Chats reads only a few of these (`BoardTask`).
 */
export interface KanbanTask {
  id: string;
  title: string;
  body: string | null;
  assignee: string | null;
  /** archived, blocked, done, ready, review, running, scheduled, todo, triage. */
  status: string;
  priority: number;
  tenant: string | null;
  /** `scratch`, `worktree` or `dir`. */
  workspace_kind: string;
  workspace_path: string | null;
  branch_name: string | null;
  /** Hermes's project id (`p_<hex>`), in the creator's projects. */
  project_id: string | null;
  created_by: string | null;
  /** Epoch seconds. */
  created_at: number;
  started_at: number | null;
  completed_at: number | null;
  result: string | null;
  skills: string[];
  max_runtime_seconds: number | null;
  max_retries: number | null;
  model_override: string | null;
  provider_override: string | null;
  /** The CREATOR's chat (where the card was made), NOT the worker's: a "created from" link
   * at most. The worker's chat per run is in `runChats`. */
  session_id: string | null;
  workflow_template_id: string | null;
  current_step_key: string | null;
  completion_contract: string | null;
  last_failure_error: string | null;
  scheduled_until: number | null;
}

export interface TaskComment {
  author: string;
  body: string;
  created_at: number;
}

export interface TaskEvent {
  /** `created`, `claimed`, `owner_admitted`, `blocked`, `completed`, ... as Hermes writes it. */
  kind: string;
  payload: Record<string, unknown> | null;
  created_at: number;
  /** The attempt it belongs to; null = about the task as a whole. */
  run_id: number | null;
}

/** One attempt in `show --json` (`_SHOW_RUN_FIELDS`). */
export interface TaskRun extends BoardRun {
  id: number;
  step_key: string | null;
  metadata: Record<string, unknown> | null;
  worker_pid: number | null;
}

/** `hermes kanban show --json <task>`, unchanged. Lists are in Hermes's order (oldest first). */
export interface TaskDetail {
  task: KanbanTask;
  /** Hermes's newest run summary, word for word. */
  latest_summary: string | null;
  parents: string[];
  children: string[];
  comments: TaskComment[];
  events: TaskEvent[];
  runs: TaskRun[];
}

/** A task id as Hermes makes them: `t_` + lowercase hex (the Rust side checks the same). */
export function isTaskId(id: string): boolean {
  return /^t_[0-9a-f]{1,62}$/.test(id);
}

/** `hermes kanban --board <slug> show --json <task>`. A bad id or slug never reaches the
 * desktop app: it fails here with the same text the Rust side gives (for the XP error dialog).
 * Hermes's own errors (e.g. `no such task: <id>`) come back unchanged. Run it only for the
 * selected task. */
export async function kanbanShow(
  connectionId: string,
  board: string,
  taskId: string,
): Promise<TaskDetail> {
  if (!isTaskId(taskId)) {
    throw new HermesError({
      kind: 'spawn',
      command: 'hermes kanban show',
      message: `not a task id Hermes uses: ${JSON.stringify(taskId)}`,
    });
  }
  if (!isBoardSlug(board)) throw refuseBoard('hermes kanban show', board);
  return taskDetail(await call<unknown>('kanban_show', { connectionId, board, taskId }), taskId);
}

// ---- Board writes (#192 Answer, #193 Take Off Agent) ------------------------------------------
// Only ever from a user's click. One Hermes call each, on the task's own board, no profile.

function checkWrite(verb: string, board: string, taskId: string) {
  if (!isTaskId(taskId)) {
    throw new HermesError({
      kind: 'spawn',
      command: `hermes kanban ${verb}`,
      message: `not a task id Hermes uses: ${JSON.stringify(taskId)}`,
    });
  }
  if (!isBoardSlug(board)) throw refuseBoard(`hermes kanban ${verb}`, board);
}

/** `hermes kanban --board <slug> comment -- <task> <text>`: `text` goes as ONE argument,
 * unchanged. Resolves with what Hermes printed. */
export async function kanbanComment(
  connectionId: string,
  board: string,
  taskId: string,
  text: string,
): Promise<string> {
  checkWrite('comment', board, taskId);
  return call<string>('kanban_comment', { connectionId, board, taskId, text });
}

/** `hermes kanban --board <slug> unblock -- <task>` (no `--reason`: no comment of Hermes's
 * own). Resolves with what Hermes printed. */
export async function kanbanUnblock(
  connectionId: string,
  board: string,
  taskId: string,
): Promise<string> {
  checkWrite('unblock', board, taskId);
  return call<string>('kanban_unblock', { connectionId, board, taskId });
}

/** `hermes kanban --board <slug> reassign --reclaim --reason "Taken off in Engine XP" --
 * <task> none` (#193): no one assigned; a running task's worker is stopped by Hermes. Resolves
 * with what Hermes printed. */
export async function kanbanTakeOff(
  connectionId: string,
  board: string,
  taskId: string,
): Promise<string> {
  checkWrite('reassign', board, taskId);
  return call<string>('kanban_take_off', { connectionId, board, taskId });
}

/** Checks the shape of a `show --json` answer; anything else fails visibly, no repair. */
export function taskDetail(json: unknown, taskId: string): TaskDetail {
  const d = json as Partial<Record<keyof TaskDetail, unknown>> | null;
  const ok =
    typeof d === 'object' &&
    d !== null &&
    typeof d.task === 'object' &&
    d.task !== null &&
    typeof (d.task as { id?: unknown }).id === 'string' &&
    (['parents', 'children', 'comments', 'events', 'runs'] as const).every((k) =>
      Array.isArray(d[k]),
    );
  if (!ok) {
    throw new HermesError({
      kind: 'parse',
      command: `hermes kanban show --json ${taskId}`,
      message: 'not the task detail Hermes prints',
      output: JSON.stringify(json).slice(0, 2000),
    });
  }
  return json as TaskDetail;
}

/** Why the task is blocked: the newest `blocked` event's `payload.reason` and `payload.kind`
 * (needs_input, capability, transient, dependency), word for word; null when it never was.
 * Hermes keeps old events, so show it only while `task.status` is `blocked`. */
export function blockReason(
  detail: Pick<TaskDetail, 'events'>,
): { reason: string | null; kind: string | null } | null {
  const event = detail.events.findLast((e) => e.kind === 'blocked');
  if (!event) return null;
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  return { reason: text(event.payload?.reason), kind: text(event.payload?.kind) };
}

/** One run's chat. `sessionId` null = no chat for this run (it died before its worker started,
 * or never ran): shown greyed out, no fallback. */
export interface RunChat {
  runId: number;
  profile: string | null;
  sessionId: string | null;
}

/** Each run's chat, in Hermes's run order: `events[kind=owner_admitted].payload.session_id`
 * with that `run_id` (the newest one if Hermes admitted the run twice). Open it in the run's
 * profile. Never `task.session_id` (that is the creator's chat). */
export function runChats(detail: Pick<TaskDetail, 'events' | 'runs'>): RunChat[] {
  return detail.runs.map((run) => {
    const admit = detail.events.findLast((e) => e.kind === 'owner_admitted' && e.run_id === run.id);
    const id = admit?.payload?.session_id;
    return {
      runId: run.id,
      profile: run.profile,
      sessionId: typeof id === 'string' && id !== '' ? id : null,
    };
  });
}

// ---- A board run's chat, read-only (#94) ------------------------------------------------------

/** One tool call of an exported chat, as Hermes stored it. */
export interface ExportToolCall {
  id: string | null;
  name: string | null;
  /** The arguments as a JSON text. */
  arguments: string | null;
}

/** One message of `sessions export --session-id` (the Rust `ExportMessage`). */
export interface ExportMessage {
  /** `user`, `assistant`, `tool`, ... as Hermes wrote it. */
  role: string;
  content: string | null;
  toolCalls: ExportToolCall[];
  toolName: string | null;
  toolCallId: string | null;
  timestamp: number | null;
}

/** One chat, read-only (the Rust `ChatExport`). */
export interface ChatExport {
  title: string | null;
  /** The working folder Hermes stored for the chat; null = none. An ended run's chat opens
   * with exactly this (any other cwd makes Hermes move the chat for good); never guessed. */
  cwd: string | null;
  /** Epoch seconds; null while the chat goes on. */
  endedAt: number | null;
  messages: ExportMessage[];
}

/** A chat id as Hermes makes them (`local-<hex>`, `20261229_103000_ab12cd`); the Rust side
 * checks the same before any argv. */
export function isSessionId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id);
}

/**
 * `hermes -p <profile> sessions export --session-id <id> --format jsonl -`: one chat's
 * messages, read-only. For a LIVE board run's chat: Hermes refuses `session/load` of a chat
 * whose kanban worker is still running (`session_busy`, tested on the throwaway board for #94),
 * while the export works mid-run. Nothing can be sent through it. A bad id fails here, never
 * reaching the desktop app.
 */
export async function sessionExport(
  connectionId: string,
  profile: string,
  sessionId: string,
): Promise<ChatExport> {
  if (!isSessionId(sessionId)) {
    throw new HermesError({
      kind: 'spawn',
      command: 'hermes sessions export',
      message: `not a chat id Hermes uses: ${JSON.stringify(sessionId)}`,
    });
  }
  return call<ChatExport>('session_export', { connectionId, profile, sessionId });
}

/** Where one board task shows (the Rust `TaskProject`). */
export interface TaskPlacement {
  taskId: string;
  /** `ProjectFolder.key` of the desktop folder; null = No project. */
  folder: string | null;
  /** The matched project (profile + id); null = No project. */
  profile: string | null;
  projectId: string | null;
  /** Which rule placed it: Hermes's `project_id`, its board's bound project (#128), or the
   * working folder; null = No project. */
  placedBy: 'projectId' | 'board' | 'workingFolder' | null;
  /** The working folder that placed it ("placed by working folder <path>"); only with
   * `workingFolder`. */
  path: string | null;
}

/** The task fields the lookup reads; nothing else (no body) goes to the desktop app. `id` is
 * the app's task key (board + id, `taskKey`); the board's bound project, if any, goes along
 * and counts only when the task has no `project_id` of its own (#128). */
export type TaskWhere = Pick<
  KanbanTask,
  'id' | 'assignee' | 'created_by' | 'project_id' | 'workspace_kind' | 'workspace_path'
> & { board_project_id?: string | null; board_project_profile?: string | null };

/**
 * Which desktop folder each task belongs to, with the projects the desktop already loaded
 * (`ProjectsProvider`'s snapshot; nothing new is read from Hermes): 1) Hermes's `project_id`
 * (a board's bound project is stored there too), 2) else `workspace_path` through the same
 * longest-folder rule that places chats (in Rust, `projects::place`: one copy), 3) never the
 * title. Anything else, and every scratch workspace, is No project. One answer per task, in
 * order.
 */
export function placeTasks(
  snapshot: Pick<ProjectsSnapshot, 'folders'>,
  tasks: readonly TaskWhere[],
): Promise<TaskPlacement[]> {
  const projects: Project[] = snapshot.folders.flatMap((f) => f.projects);
  return call<TaskPlacement[]>('board_places', {
    projects,
    tasks: tasks.map((t) => ({
      id: t.id,
      assignee: t.assignee,
      created_by: t.created_by,
      project_id: t.project_id,
      workspace_kind: t.workspace_kind,
      workspace_path: t.workspace_path,
      board_project_id: t.board_project_id ?? null,
      board_project_profile: t.board_project_profile ?? null,
    })),
  });
}

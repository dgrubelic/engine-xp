/**
 * The ONE way a board chat opens (#94 fix 1): the reading pane's "Open chat ▾" and the run
 * viewer's "Open chat" both come here, so the same chat always gets the same folder and the
 * same Project line.
 *
 * - While the task is not done, every run chat of it opens in the read-only run viewer, live
 *   run or ended one: a blocked or ready task may get a new worker, and a message in an older
 *   run's chat would resume that worker next to it. The safe reading of the ticket; it can be
 *   loosened later.
 * - Otherwise the chat opens in the normal chat window (`session/load`) with exactly the cwd
 *   Hermes stored for it (`sessions export --session-id`, `ChatExport.cwd`). Hermes moves a
 *   chat for good when `session/load` names another folder (ACP `_resume` ->
 *   `_move_workspace`), so we never guess one: no cwd stored = the run viewer again.
 * - The Project line is the folder that cwd places in, by the same rule that places board
 *   tasks (`board_places`).
 */
import { placeTasks, sessionExport, type ChatExport, type TaskPlacement } from '../../hermes/board';
import { THIS_MAC } from '../../hermes/bridge';
import type { ProjectsSnapshot } from '../../hermes/projects';
import type { OpenOptions } from '../../wm/context';
import { openChatWindow } from '../chat/openChatWindow';
import { NO_PROJECT_NAME, projectLabel } from './boardModel';
import { RUN_CHAT_APP, runChatWindow } from './runChatModel';

export interface BoardChatToOpen {
  profile: string;
  sessionId: string;
  /** The board task (`t_…`). */
  task: string;
  /** The task's status on the board (`done` is the only one that allows writing). */
  taskStatus: string | null;
  /** "Run N" of the task; 0 = the chat the task was created in (not a run: never watch-only
   * because of the task, but still opened only with its stored cwd). */
  run: number;
  /** The task's title: the window title until Hermes's chat title is known. */
  title: string;
  /** For "created in": Hermes's source word (`cli`, `local`, ...); runs are `kanban`. */
  source?: string | null;
}

export interface BoardChatDeps {
  openApp: (appId: string, options?: OpenOptions) => void;
  snapshot: Pick<ProjectsSnapshot, 'folders'> | null;
  /** The chat as already read (the run viewer has it); otherwise it is read here. */
  chat?: ChatExport;
  read?: typeof sessionExport;
  place?: typeof placeTasks;
}

/** Where it opened: the read-only run viewer or the normal chat window. */
export type BoardChatOpened = 'viewer' | 'chat';

/** A run chat of a task that is not done is watch-only (per task, not per run). */
export const watchOnly = (c: Pick<BoardChatToOpen, 'run' | 'taskStatus'>) =>
  c.run > 0 && c.taskStatus !== 'done';

/** The Project line for a chat's stored cwd: the folder it places in, else "No project". */
export async function placeOfCwd(
  cwd: string,
  c: Pick<BoardChatToOpen, 'task' | 'profile'>,
  snapshot: Pick<ProjectsSnapshot, 'folders'> | null,
  place: typeof placeTasks = placeTasks,
): Promise<string> {
  if (!snapshot) return NO_PROJECT_NAME;
  const [hit]: TaskPlacement[] = await place(snapshot, [
    {
      id: c.task,
      assignee: c.profile,
      created_by: c.profile,
      project_id: null,
      workspace_kind: 'dir',
      workspace_path: cwd,
    },
  ]);
  return hit?.folder != null ? projectLabel(hit.folder, snapshot.folders) : NO_PROJECT_NAME;
}

export async function openBoardChat(
  c: BoardChatToOpen,
  { openApp, snapshot, chat, read = sessionExport, place = placeTasks }: BoardChatDeps,
): Promise<BoardChatOpened> {
  const viewer = (): BoardChatOpened => {
    openApp(
      RUN_CHAT_APP,
      runChatWindow({
        profile: c.profile,
        sessionId: c.sessionId,
        task: c.task,
        run: c.run,
        title: c.title,
      }),
    );
    return 'viewer';
  };
  if (watchOnly(c)) return viewer();
  const exported = chat ?? (await read(THIS_MAC, c.profile, c.sessionId));
  const cwd = exported.cwd;
  if (cwd === null || cwd.trim() === '') return viewer();
  openChatWindow(openApp, {
    profile: c.profile,
    sessionId: c.sessionId,
    title: exported.title ?? c.title,
    cwd,
    place: await placeOfCwd(cwd, c, snapshot, place),
    source: c.run > 0 ? 'kanban' : (c.source ?? null),
    task: c.task,
  });
  return 'chat';
}

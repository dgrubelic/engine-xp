/**
 * The Board (#92) as plain data: which folders the folder list shows, how many tasks each
 * holds, which tasks a folder lists and how the list groups them. Everything comes from the
 * shared `hermes kanban list --json` read (`useBoardRead`), word for word: Hermes's statuses,
 * assignees and titles. Nothing of our own on top: "Needs you" is Hermes's `blocked`, the same
 * rule as the contact list's box. Display grouping and hiding archived happen here. Done is
 * always on (#126): the Done folder, and done tasks below the open ones in agent and project
 * folders.
 */
import { isNeedsYou, NO_ASSIGNEE, taskKey, type BoardTask } from '../chats/contacts';
import type { BoardInfo, KanbanTask } from '../../hermes/board';
import type { ProjectFolder } from '../../hermes/projects';

/** One task of the read: the fields the Board shows (Hermes sends all 27; see KanbanTask). */
export type BoardItem = BoardTask &
  Partial<
    Pick<
      KanbanTask,
      'created_at' | 'created_by' | 'project_id' | 'workspace_kind' | 'workspace_path' | 'result'
    >
  >;

/** Hermes's own status order (By status), without done and archived. */
export const OPEN_STATUSES = [
  'triage',
  'todo',
  'scheduled',
  'ready',
  'running',
  'blocked',
  'review',
] as const;

/** Done loads the newest this many (wireframe 04); "Show older" adds as many again. */
export const DONE_PAGE = 200;

/** Project filter (the toolbar's Project: box): every project, No project, or a folder key. */
export const ALL_PROJECTS = '*';
export const NO_PROJECT = '-';

/** Board filter (the toolbar's Board: box, #128): every board, or one board's slug. */
export const ALL_BOARDS = '*';

/** Where each task shows, by task key (board + id): `ProjectFolder.key`, null = No project.
 * Missing = not known yet. */
export type Places = ReadonlyMap<string, string | null>;

export type FolderId = 'needs-you' | `status:${string}` | `agent:${string}` | `project:${string}`;

export const NEEDS_YOU: FolderId = 'needs-you';
export const statusFolder = (s: string): FolderId => `status:${s}`;
export const agentFolder = (a: string | null): FolderId => `agent:${a ?? ''}`;
export const projectFolder = (key: string): FolderId => `project:${key}`;

export type GroupBy = 'status' | 'agent' | 'project' | 'board' | 'none';

export { NO_ASSIGNEE };
export const NO_PROJECT_NAME = 'No project';

export function isOpen(t: Pick<BoardTask, 'status'>): boolean {
  return t.status !== 'done' && t.status !== 'archived';
}

export function matchesProject(t: BoardTask, filter: string, places: Places): boolean {
  if (filter === ALL_PROJECTS) return true;
  const key = taskKey(t);
  if (!places.has(key)) return false;
  const place = places.get(key) ?? null;
  return filter === NO_PROJECT ? place === null : place === filter;
}

/** The Board: filter (#128); it combines with Project:. */
export function matchesBoard(t: Pick<BoardTask, 'board'>, filter: string): boolean {
  return filter === ALL_BOARDS || t.board === filter;
}

/** A board as shown (Board: box, column, line 2, reading pane): Hermes's name (the slug when
 * it has none, or when the board is not in the list any more). */
export function boardName(slug: string, boards: readonly BoardInfo[]): string {
  return boards.find((b) => b.slug === slug)?.name ?? slug;
}

/** Find: the open folder by title or id, case-insensitive. */
export function matchesFind(t: BoardTask, find: string): boolean {
  const q = find.trim().toLowerCase();
  if (q === '') return true;
  return t.title.toLowerCase().includes(q) || t.id.toLowerCase().includes(q);
}

/** The tasks a folder holds, before the project filter and Find. Agent and project folders
 * hold open and done tasks (archived ones only show in Archived). */
export function inFolder(folder: FolderId, t: BoardItem, places: Places): boolean {
  if (folder === NEEDS_YOU) return isNeedsYou(t);
  const [kind, ...rest] = folder.split(':');
  const value = rest.join(':');
  switch (kind) {
    case 'status':
      return t.status === value;
    case 'agent':
      return t.status !== 'archived' && (t.assignee ?? '') === value;
    case 'project': {
      const key = taskKey(t);
      return (
        t.status !== 'archived' && places.has(key) && (places.get(key) ?? NO_PROJECT) === value
      );
    }
    default:
      return false;
  }
}

/** The project filter a folder sets when picked (By project folders), else unchanged. */
export function filterOfFolder(folder: FolderId): string | null {
  return folder.startsWith('project:') ? folder.slice('project:'.length) : null;
}

/** A folder that lists open tasks, then its done tasks below (agent and project folders). */
export function splitsDone(folder: FolderId): boolean {
  return folder.startsWith('agent:') || folder.startsWith('project:');
}

/** A folder arranged by completion date only (Done, Archived). */
export function isDated(folder: FolderId): boolean {
  return folder === statusFolder('done') || folder === statusFolder('archived');
}

export interface FolderNode {
  id: FolderId;
  label: string;
  /** Tasks in it with the project filter applied; null = not known yet (no count shown). */
  count: number | null;
  /** Shown greyed (a project folder whose tasks are not placed yet). */
  dim?: boolean;
}

export interface FolderSection {
  /** Tree group id. */
  id: 'status' | 'agent' | 'project';
  label: string;
  folders: FolderNode[];
}

export interface FolderTree {
  needsYou: FolderNode;
  sections: FolderSection[];
}

export interface TreeOptions {
  showArchived: boolean;
  /** The read already holds archived tasks (it ran with `--archived`). */
  archivedKnown: boolean;
  filter: string;
  /** The Board: filter (`ALL_BOARDS` or a slug); counts follow it as they follow Project:. */
  boardFilter?: string;
  /** The desktop's project folders (ProjectsProvider snapshot). */
  projects: readonly ProjectFolder[];
  /** Tasks placed yet (false until `board_places` answered once). */
  placed: boolean;
}

/** The folder list: Needs you, By status (Hermes's order, then Done, then Archived when
 * ticked), By agent (assignees, A-Z, "(no assignee)" last), By project (desktop folders + No
 * project). Counts follow the project filter, as Outlook's did with a filter on. Agent and
 * project folders count open tasks only (what is left); they list their done ones too. */
export function folderTree(
  tasks: readonly BoardItem[],
  places: Places,
  o: TreeOptions,
): FolderTree {
  const byStatus = new Map<string, number>();
  const byAgent = new Map<string, number>();
  const agents = new Set<string>();
  const byProject = new Map<string, number>();
  let needsYou = 0;
  for (const t of tasks) {
    if (t.status === 'archived' && !o.showArchived) continue;
    agents.add(t.assignee ?? '');
    if (!matchesProject(t, o.filter, places)) continue;
    if (!matchesBoard(t, o.boardFilter ?? ALL_BOARDS)) continue;
    if (isNeedsYou(t)) needsYou += 1;
    byStatus.set(t.status, (byStatus.get(t.status) ?? 0) + 1);
    if (!isOpen(t)) continue;
    byAgent.set(t.assignee ?? '', (byAgent.get(t.assignee ?? '') ?? 0) + 1);
    const tk = taskKey(t);
    if (places.has(tk)) {
      const key = places.get(tk) ?? NO_PROJECT;
      byProject.set(key, (byProject.get(key) ?? 0) + 1);
    }
  }
  const statuses: FolderNode[] = OPEN_STATUSES.map((s) => ({
    id: statusFolder(s),
    label: s,
    count: byStatus.get(s) ?? 0,
  }));
  statuses.push({ id: statusFolder('done'), label: 'done', count: byStatus.get('done') ?? 0 });
  if (o.showArchived) {
    statuses.push({
      id: statusFolder('archived'),
      label: 'archived',
      count: o.archivedKnown ? (byStatus.get('archived') ?? 0) : null,
    });
  }
  const agentNames = [...agents].sort((a, b) =>
    a === '' ? 1 : b === '' ? -1 : a.localeCompare(b),
  );
  const projectNodes: FolderNode[] = [
    ...o.projects.map((f) => ({ key: f.key, label: folderName(f) })),
    { key: NO_PROJECT, label: NO_PROJECT_NAME },
  ].map(({ key, label }) => ({
    id: projectFolder(key),
    label,
    count: o.placed ? (byProject.get(key) ?? 0) : null,
    ...(o.placed ? {} : { dim: true }),
  }));
  return {
    needsYou: { id: NEEDS_YOU, label: 'Needs you', count: needsYou },
    sections: [
      { id: 'status', label: 'By status', folders: statuses },
      {
        id: 'agent',
        label: 'By agent',
        folders: agentNames.map((a) => ({
          id: agentFolder(a === '' ? null : a),
          label: a === '' ? NO_ASSIGNEE : a,
          count: byAgent.get(a) ?? 0,
        })),
      },
      { id: 'project', label: 'By project', folders: projectNodes },
    ],
  };
}

/** A desktop folder's name, with its path when another folder has the same name. */
export function folderName(f: Pick<ProjectFolder, 'name' | 'sameName' | 'path'>): string {
  return f.sameName && f.path ? `${f.name} (${f.path})` : f.name;
}

/** The folder's name for the title bar, banner and status bar. */
export function folderLabel(folder: FolderId, projects: readonly ProjectFolder[]): string {
  if (folder === NEEDS_YOU) return 'Needs you';
  const [kind, ...rest] = folder.split(':');
  const value = rest.join(':');
  if (kind === 'status') return value;
  if (kind === 'agent') return value === '' ? NO_ASSIGNEE : value;
  return projectLabel(value, projects);
}

/** A project filter value as shown (Project: box, rows, banner). */
export function projectLabel(key: string, projects: readonly ProjectFolder[]): string {
  if (key === ALL_PROJECTS) return 'All projects';
  if (key === NO_PROJECT) return NO_PROJECT_NAME;
  const f = projects.find((p) => p.key === key);
  return f ? folderName(f) : key;
}

/** A task's project as shown on its row; "" while not placed yet. */
export function taskProject(
  t: BoardTask,
  places: Places,
  projects: readonly ProjectFolder[],
): string {
  const key = taskKey(t);
  if (!places.has(key)) return '';
  return projectLabel(places.get(key) ?? NO_PROJECT, projects);
}

export interface TaskGroup {
  key: string;
  title: string;
  tasks: BoardItem[];
  /** Starts closed (Done's older date groups). */
  closed?: boolean;
  /** Tasks in the group when only the newest page of it is loaded (the done group). */
  total?: number;
}

/** The done tasks below the open ones in an agent or project folder (one group). */
export const DONE_GROUP = 'done-below';

/** Group by status (Hermes's order), agent (A-Z, no assignee last), project (desktop folder
 * order, No project last), board (`boards list` order, #128) or none. Within a group: Hermes's
 * list order. */
export function groupTasks(
  tasks: readonly BoardItem[],
  by: GroupBy,
  places: Places,
  projects: readonly ProjectFolder[],
  boards: readonly BoardInfo[] = [],
): TaskGroup[] {
  if (by === 'none') return [{ key: 'all', title: '', tasks: [...tasks] }];
  const groups = new Map<string, BoardItem[]>();
  const keyOf = (t: BoardItem): string => {
    if (by === 'status') return t.status;
    if (by === 'agent') return t.assignee ?? '';
    if (by === 'board') return t.board;
    const key = taskKey(t);
    return places.has(key) ? (places.get(key) ?? NO_PROJECT) : '';
  };
  for (const t of tasks) {
    const k = keyOf(t);
    const list = groups.get(k);
    if (list) list.push(t);
    else groups.set(k, [t]);
  }
  const order = (k: string): number => {
    if (by === 'status') {
      const i = [...OPEN_STATUSES, 'done', 'archived'].indexOf(k);
      return i === -1 ? 99 : i;
    }
    if (by === 'project') {
      if (k === NO_PROJECT) return 1e6;
      if (k === '') return 1e6 + 1;
      const i = projects.findIndex((p) => p.key === k);
      return i === -1 ? 1e5 : i;
    }
    if (by === 'board') {
      const i = boards.findIndex((b) => b.slug === k);
      return i === -1 ? 1e5 : i;
    }
    return 0;
  };
  const title = (k: string): string => {
    if (by === 'status') return k;
    if (by === 'agent') return k === '' ? NO_ASSIGNEE : k;
    if (by === 'board') return boardName(k, boards);
    return k === '' ? 'Project not known yet' : projectLabel(k, projects);
  };
  return [...groups.entries()]
    .sort(([a], [b]) => {
      const d = order(a) - order(b);
      if (d !== 0) return d;
      if (by === 'agent') return a === '' ? 1 : b === '' ? -1 : a.localeCompare(b);
      return 0;
    })
    .map(([k, list]) => ({ key: k === '' ? '~' : k, title: title(k), tasks: list }));
}

/** The time Done and Archived are arranged by: when Hermes completed it (else created). */
export function doneTime(t: BoardItem): number {
  return t.completed_at ?? t.created_at ?? 0;
}

/** The status bar's count, as Outlook's: "1 Item", "2,903 Items" (#96). */
export function itemCount(n: number): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'Item' : 'Items'}`;
}

/** A group header's count, as Outlook's "Status: blocked (5 items)" (#96). */
export function groupCount(n: number): string {
  return `(${n.toLocaleString('en-US')} ${n === 1 ? 'item' : 'items'})`;
}

/** Done / Archived: newest first, the first `limit` only (all without one). */
export function newestFirst(tasks: readonly BoardItem[], limit = Infinity): BoardItem[] {
  return [...tasks].sort((a, b) => doneTime(b) - doneTime(a)).slice(0, limit);
}

/** How many done rows must be loaded (whole pages of `DONE_PAGE`) to show the row at `rank`
 * (0 = newest). */
export function donePage(rank: number): number {
  return Math.max(1, Math.ceil((rank + 1) / DONE_PAGE)) * DONE_PAGE;
}

/** Two reads hold the same tasks, field for field, in the same order: the Board keeps the
 * older list then, so a 10 s tick that changed nothing sorts and groups nothing again. */
export function sameTasks(a: readonly BoardItem[], b: readonly BoardItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] as unknown as Record<string, unknown>;
    const y = b[i] as unknown as Record<string, unknown>;
    if (x === y) continue;
    const keys = Object.keys(x);
    if (keys.length !== Object.keys(y).length) return false;
    for (const k of keys) {
      const u = x[k];
      const v = y[k];
      if (u === v) continue;
      // Lists such as `skills`: compare their contents.
      if (typeof u !== 'object' || typeof v !== 'object' || u === null || v === null) return false;
      if (JSON.stringify(u) !== JSON.stringify(v)) return false;
    }
  }
  return true;
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Today / Yesterday / Last week / Older (Outlook's date groups), newest first; every group
 * but Today starts closed. Empty groups are left out. `now` in ms. */
export function dateGroups(tasks: readonly BoardItem[], now: number): TaskGroup[] {
  const today = startOfDay(now);
  const yesterday = startOfDay(today - 12 * 3600_000);
  const week = startOfDay(today - 7 * 24 * 3600_000 + 12 * 3600_000);
  const groups: TaskGroup[] = [
    { key: 'today', title: 'Today', tasks: [] },
    { key: 'yesterday', title: 'Yesterday', tasks: [], closed: true },
    { key: 'last-week', title: 'Last week', tasks: [], closed: true },
    { key: 'older', title: 'Older', tasks: [], closed: true },
  ];
  for (const t of tasks) {
    const ms = doneTime(t) * 1000;
    const i = ms >= today ? 0 : ms >= yesterday ? 1 : ms >= week ? 2 : 3;
    groups[i]?.tasks.push(t);
  }
  return groups.filter((g) => g.tasks.length > 0);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');

/** A row's time: "10:41" today, "Mon 10:41" this week, else "28/12/2026". `sec` in epoch
 * seconds, `now` in ms. */
export function timeText(sec: number | null | undefined, now: number): string {
  if (sec === null || sec === undefined) return '';
  const d = new Date(sec * 1000);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.getTime() >= startOfDay(now)) return hm;
  if (d.getTime() >= startOfDay(now) - 6 * 24 * 3600_000) return `${DAYS[d.getDay()]} ${hm}`;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** The one time a row shows: done = completed, running = started, else created. */
export function rowTime(t: BoardItem): number | null {
  if (t.status === 'done' || t.status === 'archived') return t.completed_at ?? t.created_at ?? null;
  if (t.status === 'running') return t.started_at ?? t.created_at ?? null;
  return t.created_at ?? null;
}

/** The fields `board_places` reads, as one string: placements are asked again only when
 * one of them changes (the read itself comes every 10 s). */
export function placeKey(tasks: readonly BoardItem[]): string {
  return tasks
    .map(
      (t) =>
        `${taskKey(t)}|${t.assignee ?? ''}|${t.created_by ?? ''}|${t.project_id ?? ''}|${t.workspace_kind ?? ''}|${t.workspace_path ?? ''}`,
    )
    .join('\n');
}

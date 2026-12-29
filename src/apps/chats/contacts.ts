/**
 * The contact list as plain data: every Hermes profile is a contact, placed in one of three
 * sections. No main agent, no filter. Which section a profile is in comes from a `StatusOf`
 * function: the Hermes board (#25, `boardStatus`) plus pending approvals (#24).
 */
import { isBoardSlug, isTaskId } from '../../hermes/board';
import type { Profile } from '../../hermes/bridge';
import type { IconName } from '../../icons';

export type ContactStatus = 'needs_you' | 'working' | 'online';

/** Section order, top to bottom. */
export const SECTIONS: readonly { status: ContactStatus; title: string; icon: IconName }[] = [
  { status: 'needs_you', title: 'Needs you', icon: 'agent-needs-you' },
  { status: 'working', title: 'Working', icon: 'agent-working' },
  { status: 'online', title: 'Online', icon: 'agent-online' },
];

export interface ContactState {
  status: ContactStatus;
  /** One line under the name (e.g. what the agent is busy with); the model if left out. */
  detail?: string;
}

/** Where a profile belongs right now. */
export type StatusOf = (profile: Profile) => ContactState;

/** Before the first board answer: Hermes has told us nothing about work yet. */
export const everyoneOnline: StatusOf = () => ({ status: 'online' });

/** The fields of one `hermes kanban list --json` task that the list reads. Hermes's JSON is
 * kept as it comes; anything else in a task is ignored. `board` is ours: the slug of the board
 * whose `--board <slug> list` returned it (#128). */
export interface BoardTask {
  id: string;
  /** The board it is on. Task ids repeat across boards: board + id is the task. */
  board: string;
  title: string;
  assignee: string | null;
  status: string;
  /** Epoch seconds, as Hermes stores them (Wingy's log picks recent tasks by these). */
  started_at?: number | null;
  completed_at?: number | null;
}

/** Hermes's `kanban --board <board> list --json` answer as is: a JSON list of tasks, each
 * tagged with `board`. Anything else fails visibly (shown in the error dialog), no repair. */
export function boardTasks(json: unknown, board: string): BoardTask[] {
  if (!Array.isArray(json)) {
    throw new Error(
      `hermes kanban --board ${board} list --json did not answer with a list: ${JSON.stringify(json)}`,
    );
  }
  return (json as Omit<BoardTask, 'board'>[]).map((t) => ({ ...t, board }));
}

/** A task's identity everywhere in the app (selection, links, Wingy, the contact list): its
 * board and its id (#128). Neither can hold a `/`. */
export function taskKey(t: Pick<BoardTask, 'board' | 'id'>): string {
  return `${t.board}/${t.id}`;
}

/** A task key back to board + id; null when it is not one (e.g. a link saved before #128). */
export function parseTaskKey(key: string): { board: string; id: string } | null {
  const at = key.indexOf('/');
  if (at === -1) return null;
  const board = key.slice(0, at);
  const id = key.slice(at + 1);
  return isBoardSlug(board) && isTaskId(id) ? { board, id } : null;
}

/**
 * Status straight from Hermes, per profile (= task assignee):
 * - a blocked task, or a pending approval in an open chat → Needs you;
 * - else a running task → Working, with the task's title;
 * - else Online.
 * Several tasks: the first one in Hermes's own list order wins.
 * `pendingApprovals` = profiles with an approval waiting in an open chat window (#24).
 */
export function boardStatus(
  tasks: readonly BoardTask[],
  pendingApprovals: ReadonlySet<string> = new Set(),
): StatusOf {
  return (profile) => {
    const own = tasks.filter((t) => t.assignee === profile.name);
    const blocked = own.find(isNeedsYou);
    if (blocked) return { status: 'needs_you', detail: `Blocked: ${blocked.title}` };
    if (pendingApprovals.has(profile.name)) {
      return { status: 'needs_you', detail: 'Waiting for your approval' };
    }
    const running = own.find((t) => t.status === 'running');
    if (running) return { status: 'working', detail: running.title };
    return { status: 'online' };
  };
}

/** How a task without an assignee is named (Board rows, Needs-you items). */
export const NO_ASSIGNEE = '(no assignee)';

/** The ONE Needs-you rule for board tasks (#95): Hermes's status `blocked`, nothing of our own.
 * The contact list's Needs-you box, Wingy's Waiting list and Board's Needs you folder all use
 * it, so they always list the same tasks. */
export function isNeedsYou(t: Pick<BoardTask, 'status'>): boolean {
  return t.status === 'blocked';
}

/** Blocked board tasks as Needs-you items, in Hermes's order: every task `isNeedsYou` holds,
 * whoever it is assigned to (Board's Needs you folder lists the same ones). */
export function blockedItems(
  tasks: readonly BoardTask[],
  boardNames: ReadonlyMap<string, string> = new Map(),
): NeedsYouItem[] {
  const blocked = tasks.filter(isNeedsYou);
  // Two or more blocked tasks with one title get Hermes's board name (the slug when the read
  // has no name) after it, so the detail and the "Show task: …" label tell them apart (#96).
  const seen = new Map<string, number>();
  for (const t of blocked) seen.set(t.title, (seen.get(t.title) ?? 0) + 1);
  return blocked.map((t) => ({
    id: `task:${taskKey(t)}`,
    once: `task:${taskKey(t)}`,
    kind: 'task' as const,
    profile: t.assignee ?? NO_ASSIGNEE,
    title: 'blocked task',
    detail:
      (seen.get(t.title) ?? 0) > 1 ? `${t.title} (${boardNames.get(t.board) ?? t.board})` : t.title,
    taskId: taskKey(t),
  }));
}

export interface Contact {
  profile: Profile;
  status: ContactStatus;
  detail: string;
}

/** One item waiting for the user in the Needs-you box and Wingy's Waiting tab: an approval
 * or agent question in an open chat, a Hermes error in an open chat, a blocked board task. */
export interface NeedsYouItem {
  /** Stable while the item waits; Wingy announces each id once (#31). */
  id: string;
  /** What Wingy remembers across a reload or restart so the item is not announced again
   * (#31): the board task, or the chat + Hermes's tool call id (never what it asks). None for
   * Hermes errors and approvals without a tool call id: they are announced once per app run. */
  once?: string;
  kind: 'approval' | 'question' | 'error' | 'task';
  /** Profile name. */
  profile: string;
  /** e.g. "asks: Run: ls". */
  title: string;
  /** e.g. the chat it is in, or Hermes's error text. */
  detail: string;
  /** The chat window to go to (window key), when the item is answered in a chat. */
  chatKey?: string;
  /** That chat window's title (for "Go to chat: <chat>"). */
  chat?: string;
  /** The board task "Show task" opens in Board (#95): blocked tasks only. Its task key (board +
   * id, `taskKey`), not the bare id (#128). */
  taskId?: string;
}

/** An approval card waiting in an open chat (see `openApprovals`). */
export interface ApprovalToShow {
  id: string;
  profile: string;
  /** What Hermes asks, verbatim ("" when it sent nothing). */
  asks: string;
  /** An agent question (Hermes's clarify) rather than a tool approval. */
  question?: boolean;
  /** Hermes's tool call id, when it sent one. */
  call?: string;
  /** The chat window's key. */
  chatKey: string;
  /** The chat window's title. */
  chat: string;
}

/** Open approvals as Needs-you items: who asks, what, and in which chat. The item only leads
 * to the chat; the answer is given on the card there. */
export function approvalItems(approvals: readonly ApprovalToShow[]): NeedsYouItem[] {
  return approvals.map((a) => ({
    id: `approval:${a.id}`,
    // Our card id restarts with every load; Hermes's tool call id stays the same when it
    // asks again after `session/load`. Only ids are stored, never what Hermes asks (it may
    // hold command arguments). Without a tool call id: announced once per app run only.
    ...(a.call !== undefined ? { once: `approval:${a.chatKey}/${a.call}` } : {}),
    kind: a.question === true ? 'question' : 'approval',
    profile: a.profile,
    title: a.asks === '' ? 'asks for your approval' : `asks: ${a.asks}`,
    detail: a.chat,
    chatKey: a.chatKey,
    chat: a.chat,
  }));
}

/** A Hermes failure in an open chat (see `openErrors`). */
export interface ErrorToShow {
  id: string;
  profile: string;
  /** Hermes's own text, unchanged (our one-line summary when Hermes said nothing). */
  text: string;
  chatKey: string;
  chat: string;
}

/** Hermes errors in open chats as Needs-you items, with Hermes's words as the detail. */
export function errorItems(errors: readonly ErrorToShow[]): NeedsYouItem[] {
  return errors.map((e) => ({
    id: `error:${e.id}`,
    kind: 'error',
    profile: e.profile,
    title: 'Hermes error',
    detail: e.text,
    chatKey: e.chatKey,
    chat: e.chat,
  }));
}

export interface Section {
  status: ContactStatus;
  title: string;
  icon: IconName;
  contacts: Contact[];
}

/** `—` is how Hermes shows "no model". */
function modelLine(profile: Profile): string {
  return profile.model === '—' ? '' : profile.model;
}

export function contactsOf(profiles: readonly Profile[], statusOf: StatusOf = everyoneOnline) {
  return profiles.map((profile): Contact => {
    const state = statusOf(profile);
    return { profile, status: state.status, detail: state.detail ?? modelLine(profile) };
  });
}

/** Every section, in order, each with its contacts in Hermes's own profile order. */
export function sectionsOf(contacts: readonly Contact[]): Section[] {
  return SECTIONS.map((section) => ({
    ...section,
    contacts: contacts.filter((c) => c.status === section.status),
  }));
}

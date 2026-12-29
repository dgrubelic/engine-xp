/**
 * The contact list as plain data: every Hermes profile is a contact, placed in one of three
 * sections. No main agent, no filter. Which section a profile is in comes from a `StatusOf`
 * function: the Hermes board (#25, `boardStatus`) plus pending approvals (#24).
 */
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
 * kept as it comes; anything else in a task is ignored. */
export interface BoardTask {
  id: string;
  title: string;
  assignee: string | null;
  status: string;
}

/** Hermes's `kanban list --json` answer as is: a JSON list of tasks. Anything else fails
 * visibly (shown in the error dialog), no repair. */
export function boardTasks(json: unknown): BoardTask[] {
  if (!Array.isArray(json)) {
    throw new Error(
      `hermes kanban list --json did not answer with a list: ${JSON.stringify(json)}`,
    );
  }
  return json as BoardTask[];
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
    const blocked = own.find((t) => t.status === 'blocked');
    if (blocked) return { status: 'needs_you', detail: `Blocked: ${blocked.title}` };
    if (pendingApprovals.has(profile.name)) {
      return { status: 'needs_you', detail: 'Waiting for your approval' };
    }
    const running = own.find((t) => t.status === 'running');
    if (running) return { status: 'working', detail: running.title };
    return { status: 'online' };
  };
}

/** Blocked board tasks as Needs-you items, in Hermes's order. Only tasks of known profiles. */
export function blockedItems(
  tasks: readonly BoardTask[],
  profiles: readonly Profile[],
): NeedsYouItem[] {
  const names = new Set(profiles.map((p) => p.name));
  return tasks
    .filter((t) => t.status === 'blocked' && t.assignee !== null && names.has(t.assignee))
    .map((t) => ({
      id: `task:${t.id}`,
      profile: t.assignee ?? '',
      title: 'blocked task',
      detail: t.title,
    }));
}

export interface Contact {
  profile: Profile;
  status: ContactStatus;
  detail: string;
}

/** One item waiting for the user in the Needs-you box (approval in an open chat, blocked
 * task; later questions, Hermes errors). */
export interface NeedsYouItem {
  id: string;
  /** Profile name. */
  profile: string;
  /** e.g. "asks: Run: ls". */
  title: string;
  /** e.g. the chat it is in, or Hermes's error text. */
  detail: string;
  /** The chat window to go to (window key), when the item is answered in a chat. */
  chatKey?: string;
}

/** An approval card waiting in an open chat (see `openApprovals`). */
export interface ApprovalToShow {
  id: string;
  profile: string;
  /** What Hermes asks, verbatim ("" when it sent nothing). */
  asks: string;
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
    profile: a.profile,
    title: a.asks === '' ? 'asks for your approval' : `asks: ${a.asks}`,
    detail: a.chat,
    chatKey: a.chatKey,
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

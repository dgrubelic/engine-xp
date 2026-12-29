/**
 * What the agent window (#22) shows, built from the #21 snapshot as is: the agent's chats in
 * Hermes's Pinned / project / No project buckets, the project filter and the New chat targets.
 * No placement of our own: `Chat.folder` and `Chat.pinned` come from Hermes's data.
 */
import {
  chatsOf,
  type Chat,
  type ProjectFolder,
  type ProjectsSnapshot,
} from '../../hermes/projects';

/** Filter value: every group, the "No project" bucket, or one `ProjectFolder.key`. */
export type ProjectFilter = { kind: 'all' } | { kind: 'none' } | { kind: 'folder'; key: string };

export const ALL: ProjectFilter = { kind: 'all' };

export interface ChatGroup {
  /** Stable key: `pinned`, `none` or the folder key. */
  key: string;
  title: string;
  /** Shown under the title when another folder has the same name (#21 `sameName`). */
  path: string | null;
  chats: Chat[];
}

export interface FilterOption {
  filter: ProjectFilter;
  label: string;
  count: number;
}

/** A project this agent can start a chat in: Hermes's own project with its primary folder. */
export interface NewChatTarget {
  label: string;
  /** Primary folder of the agent's project (ACP `session/new` cwd). */
  cwd: string;
}

/** Chat sources `session/load` was seen to resume on Hermes 1.1.0 (#17): ACP chats (`local`)
 * and CLI chats. Any other source (Telegram, Desktop, ...) was not checked. */
const RESUME_CHECKED: readonly string[] = ['local', 'cli'];

/** `null` when Chats has seen Hermes resume this kind of chat; otherwise why it is marked. */
export function resumeNote(chat: Chat): string | null {
  if (chat.source !== null && RESUME_CHECKED.includes(chat.source)) return null;
  const from = chat.source ? `${chat.source} chats` : 'chats without a source';
  return `Not checked: Hermes may not resume ${from} here (only chats started in Chats or the CLI were tested).`;
}

/** The folders this agent's chats or projects are in, in snapshot order (by name). */
function foldersOf(snapshot: ProjectsSnapshot, profile: string, chats: Chat[]): ProjectFolder[] {
  const used = new Set(chats.map((c) => c.folder));
  return snapshot.folders.filter(
    (f) => used.has(f.key) || f.projects.some((p) => p.profile === profile),
  );
}

/** The agent's groups for a filter. "All": Pinned (if any), each project with chats, then
 * No project (always). A project or No project filter: that group only, pinned chats in it. */
export function groupsOf(
  snapshot: ProjectsSnapshot,
  profile: string,
  filter: ProjectFilter = ALL,
): ChatGroup[] {
  const chats = chatsOf(snapshot, profile);
  const folders = foldersOf(snapshot, profile, chats);
  const group = (f: ProjectFolder, list: Chat[]): ChatGroup => ({
    key: f.key,
    title: f.name,
    path: f.sameName ? f.path : null,
    chats: list.filter((c) => c.folder === f.key),
  });
  const none = (list: Chat[]): ChatGroup => ({
    key: 'none',
    title: 'No project',
    path: null,
    chats: list.filter((c) => c.folder === null),
  });
  if (filter.kind === 'none') return [none(chats)];
  if (filter.kind === 'folder') {
    const f = folders.find((x) => x.key === filter.key);
    return f ? [group(f, chats)] : [];
  }
  const pinned = chats.filter((c) => c.pinned);
  const rest = chats.filter((c) => !c.pinned);
  return [
    ...(pinned.length > 0 ? [{ key: 'pinned', title: 'Pinned', path: null, chats: pinned }] : []),
    ...folders.map((f) => group(f, rest)).filter((g) => g.chats.length > 0),
    none(rest),
  ];
}

/** The Show dropdown: All projects, each of the agent's projects, No project (with counts). */
export function filterOptions(snapshot: ProjectsSnapshot, profile: string): FilterOption[] {
  const chats = chatsOf(snapshot, profile);
  const count = (folder: string | null) => chats.filter((c) => c.folder === folder).length;
  return [
    { filter: ALL, label: 'All projects', count: chats.length },
    ...foldersOf(snapshot, profile, chats).map((f) => ({
      filter: { kind: 'folder', key: f.key } as const,
      label: f.sameName && f.path ? `${f.name} (${f.path})` : f.name,
      count: count(f.key),
    })),
    { filter: { kind: 'none' }, label: 'No project', count: count(null) },
  ];
}

/** The agent's own projects that have a primary folder, by name. */
export function newChatTargets(snapshot: ProjectsSnapshot, profile: string): NewChatTarget[] {
  return snapshot.folders.flatMap((f) =>
    f.projects
      .filter((p) => p.profile === profile && p.primary !== null)
      .map((p) => ({ label: p.name, cwd: p.primary as string })),
  );
}

export function sameFilter(a: ProjectFilter, b: ProjectFilter): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== 'folder' || (b.kind === 'folder' && a.key === b.key);
}

/** "today 08:12", "yesterday 21:30", "15 Dec 21:30", "15 Dec 2025" (local time). */
export function lastActiveText(seconds: number | null, now: Date = new Date()): string {
  if (seconds === null) return '';
  const d = new Date(seconds * 1000);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  if (d.getFullYear() === now.getFullYear()) return `${date} ${time}`;
  return `${date} ${d.getFullYear()}`;
}

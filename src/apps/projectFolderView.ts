/**
 * What a project folder window (#29, wireframe 02) shows, built from the #21 snapshot as is:
 * the folder's chats grouped by agent, its real folders, the agents that can start a chat
 * there, and the status bar texts. No placement of our own: `Chat.folder` is Hermes's rule.
 */
import type { FileEntry } from '../hermes/files';
import { chatsIn, type Chat, type ProjectFolder, type ProjectsSnapshot } from '../hermes/projects';
import { lastActiveText, resumeNote } from './agent/agentChats';
import type { DetailsGroup } from './explorer/Explorer';

/** One "Show in Groups" header: an agent with chats in this folder. */
export interface AgentGroup {
  profile: string;
  /** Newest first. */
  chats: Chat[];
}

/** The folder's chats grouped by agent, across every agent with chats there. Groups follow
 * their newest chat (the snapshot is newest first), chats keep that order. `null` = Hermes's
 * "No project" chats (My Computer, #30). */
export function chatGroups(snapshot: ProjectsSnapshot, folderKey: string | null): AgentGroup[] {
  const groups = new Map<string, Chat[]>();
  for (const chat of chatsIn(snapshot, folderKey)) {
    const list = groups.get(chat.profile) ?? [];
    list.push(chat);
    groups.set(chat.profile, list);
  }
  return [...groups].map(([profile, chats]) => ({ profile, chats }));
}

/** The details-view groups of `chatGroups`: one header per agent ("coder · 2 chats"), one row
 * per chat (Name, Agent, Last active, Started in). Shared by project folders and My Computer. */
export function agentChatGroups(
  groups: AgentGroup[],
  open: (chat: Chat) => void,
  /** Delete (#131): the row's menu gets Open + Delete and the Delete key works. Left out when
   * there is no Delete (no menu at all, never a dead entry). */
  askDelete?: ((chat: Chat, from?: HTMLElement | null) => void) | null,
): DetailsGroup[] {
  return groups.map((g) => ({
    key: `agent-${g.profile}`,
    title: g.profile,
    note: countText(g.chats.length, 'chat', 'chats'),
    rows: g.chats.map((chat) => {
      const title = chat.title ?? 'Untitled chat';
      const resume = resumeNote(chat);
      return {
        key: chat.id,
        icon: 'chat' as const,
        name: title,
        cells: [chat.profile, lastActiveText(chat.lastActive), chat.source ?? ''],
        title: resume ? `${title}\n${resume}` : title,
        dim: resume !== null,
        order: chat.lastActive,
        open: () => open(chat),
        ...(askDelete
          ? {
              // XP's file menu: Open, then Delete after a line.
              menu: (el: HTMLElement) => [
                { label: 'Open', onSelect: () => open(chat) },
                { label: 'Delete', separatorBefore: true, onSelect: () => askDelete(chat, el) },
              ],
              onDelete: (el: HTMLElement) => askDelete(chat, el),
            }
          : {}),
      };
    }),
  }));
}

/** One of the project's real folders. */
export interface FolderRoot {
  path: string;
  /** The desktop folder's primary path. */
  primary: boolean;
}

/** A path as Hermes compares it (NFC, no empty segments or trailing slash). */
export function pathKey(path: string): string {
  return `/${path
    .split('/')
    .filter((s) => s !== '')
    .map((s) => s.normalize('NFC'))
    .join('/')}`;
}

/** Every folder of the merged projects, the primary first, each path once. */
export function folderRoots(folder: ProjectFolder): FolderRoot[] {
  const seen = new Set<string>();
  const roots: FolderRoot[] = [];
  const add = (path: string, primary: boolean) => {
    const key = pathKey(path);
    if (seen.has(key)) return;
    seen.add(key);
    roots.push({ path, primary });
  };
  if (folder.path) add(folder.path, true);
  for (const p of folder.projects) for (const f of p.folders) add(f, false);
  return roots;
}

/** An agent that can start a chat here: one holding this project, in its primary folder. */
export interface NewChatAgent {
  profile: string;
  cwd: string;
}

/** The profiles holding the project (with a primary folder), each once, in profile order. */
export function newChatAgents(folder: ProjectFolder): NewChatAgent[] {
  const agents: NewChatAgent[] = [];
  for (const p of folder.projects) {
    if (p.primary !== null && !agents.some((a) => a.profile === p.profile)) {
      agents.push({ profile: p.profile, cwd: p.primary });
    }
  }
  return agents;
}

/** The profiles that hold the project, each once. */
export function heldBy(folder: ProjectFolder): string[] {
  return [...new Set(folder.projects.map((p) => p.profile))];
}

/** `Also called: "Bakery" (writer)`, or null when every profile uses the folder's name. */
export function alsoCalledText(folder: ProjectFolder): string | null {
  if (folder.alsoCalled.length === 0) return null;
  const names = folder.alsoCalled.map((o) => `“${o.name}” (${o.profiles.join(', ')})`);
  return `Also called: ${names.join(', ')}`;
}

/** `1 chat`, `2 chats`. */
export function countText(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The type column of a file row: `folder`, `PDF file`, `file`. */
export function fileKind(entry: Pick<FileEntry, 'name' | 'isDir'>): string {
  if (entry.isDir) return 'folder';
  const dot = entry.name.lastIndexOf('.');
  if (dot <= 0 || dot === entry.name.length - 1) return 'file';
  return `${entry.name.slice(dot + 1).toUpperCase()} file`;
}

/** The folder names from `root` down to `path` (`path` inside `root`), for the address bar. */
export function partsBelow(root: string, path: string): string[] {
  const r = pathKey(root);
  const p = pathKey(path);
  if (p === r || !p.startsWith(`${r}/`)) return [];
  return p.slice(r.length + 1).split('/');
}

/** The folder above `path`, or null when `path` is the root itself (back to the top level). */
export function parentWithin(root: string, path: string): string | null {
  if (pathKey(path) === pathKey(root)) return null;
  const trimmed = path.replace(/\/+$/, '');
  const at = trimmed.lastIndexOf('/');
  return at <= 0 ? null : trimmed.slice(0, at);
}

/** My Computer's first group (#104): one folder row per desktop project folder, with the
 * desktop's name (path after it when two share a name), the agents holding it and its newest
 * chat; the path in the tooltip. Null when there are no projects (XP shows no empty group). */
export function projectGroup(
  snapshot: ProjectsSnapshot,
  open: (folder: ProjectFolder) => void,
): DetailsGroup | null {
  if (snapshot.folders.length === 0) return null;
  return {
    key: 'projects',
    title: 'Projects',
    note: countText(snapshot.folders.length, 'project', 'projects'),
    rows: snapshot.folders.map((f) => {
      const name = f.sameName && f.path ? `${f.name} (${f.path})` : f.name;
      const times = chatsIn(snapshot, f.key).flatMap((c) => c.lastActive ?? []);
      const newest = times.length > 0 ? Math.max(...times) : null;
      return {
        key: `p/${f.key}`,
        icon: 'folder' as const,
        name,
        cells: [heldBy(f).join(', '), lastActiveText(newest), ''],
        title: f.path ? `${name}\n${f.path}` : name,
        order: newest,
        folder: true,
        open: () => open(f),
      };
    }),
  };
}

/** View ▸ Show in Groups off (#50): one list without headers, folders first (#104), then rows
 * with an `order` (chats, newest first, like the Last active column), then the rest in their
 * order. */
export function withoutGroups(groups: DetailsGroup[]): DetailsGroup[] {
  const rows = groups.flatMap((g) => g.rows.map((r) => ({ ...r, key: `${g.key}/${r.key}` })));
  const newestFirst = (list: typeof rows) => [
    ...list.filter((r) => r.order != null).sort((a, b) => (b.order ?? 0) - (a.order ?? 0)),
    ...list.filter((r) => r.order == null),
  ];
  return [
    {
      key: 'all',
      rows: [
        ...newestFirst(rows.filter((r) => r.folder)),
        ...newestFirst(rows.filter((r) => !r.folder)),
      ],
    },
  ];
}

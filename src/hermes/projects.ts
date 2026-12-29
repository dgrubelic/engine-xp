/**
 * Hermes projects and where every chat belongs (#21): the data behind the desktop folders,
 * the project folder window, the agent window and My Computer. No UI here.
 *
 * The desktop app builds the snapshot in Rust (`src-tauri/bridge/src/projects.rs`) from
 * `hermes project list/show` and `hermes sessions export` per profile, with Hermes's own
 * rules. Read it on open and on refresh only: every read runs one export per profile.
 */
import { call, HermesError, THIS_MAC } from './bridge';

export interface Project {
  profile: string;
  /** `p_<hex>`, unique per profile only. */
  id: string;
  slug: string;
  name: string;
  primary: string | null;
  folders: string[];
}

/** One desktop folder: one primary path (projects of several profiles merged). */
export interface ProjectFolder {
  /** Stable key: the compared primary path, or `profile:<profile>/<id>` without folders. */
  key: string;
  /** Most common name of the merged projects. */
  name: string;
  /** Primary path as Hermes prints it; null for a project without folders. */
  path: string | null;
  /** "Also called: My Site (bob)". */
  alsoCalled: { name: string; profiles: string[] }[];
  /** Another folder has the same name: show `path` under the name. */
  sameName: boolean;
  projects: Project[];
}

/** One chat's metadata (never its messages). Open it with ACP `session/load`. */
export interface Chat {
  profile: string;
  id: string;
  title: string | null;
  /** `cli`, `local` (ACP), `telegram`, ... as Hermes stores it. */
  source: string | null;
  cwd: string | null;
  gitRepoRoot: string | null;
  /** Unix seconds. */
  lastActive: number | null;
  startedAt: number | null;
  /** Hermes's pin (`sessions pin`, the Desktop's "Pinned" section). */
  pinned: boolean;
  /** Compressed by Hermes into more than one session row (a compression chain). Hermes's CLI
   * `sessions delete` removes one row of such a chain only, so Chats does not delete it. */
  compressed: boolean;
  /** Project id in the chat's own profile; null = Hermes's "No project". */
  projectId: string | null;
  /** `ProjectFolder.key` it shows in; null = My Computer. */
  folder: string | null;
}

export interface ProjectsSnapshot {
  /** Sorted by name, then path. */
  folders: ProjectFolder[];
  /** Newest first. */
  chats: Chat[];
  /** Profiles that could not be read (their chats are left out); show `error` as is. */
  errors: { profile: string; error: HermesError['failure'] }[];
}

export const loadProjects = (connectionId: string) =>
  call<ProjectsSnapshot>('projects', { connectionId });

/** `hermes -p <profile> sessions rename`; only from the user's rename. Hermes's text back. */
export const renameChat = (connectionId: string, chat: Chat, title: string) =>
  call<string>('session_rename', {
    connectionId,
    profile: chat.profile,
    sessionId: chat.id,
    title,
  });

/** `hermes -p <profile> sessions pin|unpin`; only from the user's click. */
export const pinChat = (connectionId: string, chat: Chat, pinned: boolean) =>
  call<string>('session_pin', { connectionId, profile: chat.profile, sessionId: chat.id, pinned });

/** `hermes -p <profile> sessions delete --yes -- <id>`: permanent. Only from the Yes button of
 * Confirm Chat Delete (#131, `DeleteChatProvider`). Hermes's text back. */
export const deleteChat = (connectionId: string, chat: Chat) =>
  call<string>('session_delete', { connectionId, profile: chat.profile, sessionId: chat.id });

/** Chats in one desktop folder; `null` = the "No project" chats (My Computer). */
export function chatsIn(snapshot: ProjectsSnapshot, folder: string | null): Chat[] {
  return snapshot.chats.filter((c) => c.folder === folder);
}

/** One agent's chats (its window groups them by `folder`). */
export function chatsOf(snapshot: ProjectsSnapshot, profile: string): Chat[] {
  return snapshot.chats.filter((c) => c.profile === profile);
}

export interface ProjectsState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** The last good snapshot; kept while a refresh runs or after it failed. */
  snapshot: ProjectsSnapshot | null;
  /** The last refresh's failure, for the error dialog (#18). */
  error: HermesError | null;
}

export interface ProjectsStore {
  getState: () => ProjectsState;
  /** For `useSyncExternalStore`; returns the unsubscribe. */
  subscribe: (listener: () => void) => () => void;
  /** Read Hermes again. A refresh already running is shared, not doubled. */
  refresh: () => Promise<void>;
}

/** One store per connection; the windows read from it and call `refresh` on open. */
export function createProjectsStore(
  connectionId: string = THIS_MAC,
  load: (connectionId: string) => Promise<ProjectsSnapshot> = loadProjects,
): ProjectsStore {
  let state: ProjectsState = { status: 'idle', snapshot: null, error: null };
  let running: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const set = (next: Partial<ProjectsState>) => {
    state = { ...state, ...next };
    listeners.forEach((l) => l());
  };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh() {
      running ??= (async () => {
        set({ status: 'loading' });
        try {
          set({ status: 'ready', snapshot: await load(connectionId), error: null });
        } catch (e) {
          const error =
            e instanceof HermesError
              ? e
              : new HermesError({ kind: 'spawn', command: 'hermes', message: String(e) });
          set({ status: 'error', error });
        } finally {
          running = null;
        }
      })();
      return running;
    },
  };
}

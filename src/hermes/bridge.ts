/**
 * The UI's only way to Hermes: typed calls to the desktop app's Rust commands
 * (`src-tauri/src/main.rs`), which run the `hermes` CLI through its one spawn function.
 * Every call names a connection; v1 has one, "This Mac" (`THIS_MAC`).
 *
 * In the browser (`npm run dev`) there is no desktop app: calls fail with kind `no_desktop`.
 */
import { invoke, isTauri } from '@tauri-apps/api/core';

export const THIS_MAC = 'this-mac';

export interface Connection {
  id: string;
  name: string;
  /** The `hermes` executable in use, once known. */
  hermesPath: string | null;
  /** Entered by the user, found by the app, or not known yet. */
  pathSource: 'user' | 'probed' | null;
  /** First line of `hermes --version`, once asked. */
  version: string | null;
}

export interface Profile {
  name: string;
  /** `—` when Hermes shows no model. */
  model: string;
  gateway: string;
  /** Hermes's sticky default profile. */
  active: boolean;
}

/** Why a call failed. `stderr` / `output` are Hermes's own text, unchanged. */
export type HermesFailure =
  | { kind: 'not_found'; message: string }
  | { kind: 'spawn'; command: string; message: string }
  | { kind: 'timeout'; command: string; seconds: number; stderr: string }
  | { kind: 'exit'; command: string; code: number | null; stdout: string; stderr: string }
  | { kind: 'parse'; command: string; message: string; output: string }
  /** A live chat call failed: Hermes's own JSON-RPC error (`output`), or `hermes acp` went away. */
  | { kind: 'acp'; command: string; message: string; output: string }
  /** A project file could not be listed or opened (#29): the system's text, not Hermes's. */
  | { kind: 'file'; command: string; message: string }
  | { kind: 'no_desktop'; message: string };

/** Every bridge call rejects with this; `failure` holds the details for the error dialog. */
export class HermesError extends Error {
  readonly failure: HermesFailure;

  constructor(failure: HermesFailure) {
    super('message' in failure ? failure.message : `${failure.command} failed`);
    this.name = 'HermesError';
    this.failure = failure;
  }
}

/** Calls a Rust command; any rejection comes out as a `HermesError`. */
export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    throw new HermesError({
      kind: 'no_desktop',
      message: 'Hermes is reachable only from the desktop app (npm run tauri dev).',
    });
  }
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new HermesError(toFailure(error));
  }
}

/** Rust rejects with a `HermesFailure` object or, for plain failures, a string. */
function toFailure(error: unknown): HermesFailure {
  if (typeof error === 'object' && error !== null && 'kind' in error) {
    return error as HermesFailure;
  }
  return { kind: 'spawn', command: 'hermes', message: String(error) };
}

export const hermes = {
  connections: () => call<Connection[]>('connections'),
  /** `path` null = let the app find `hermes` again. */
  setHermesPath: (connectionId: string, path: string | null) =>
    call<Connection>('set_hermes_path', { connectionId, path }),
  version: (connectionId: string) => call<string>('hermes_version', { connectionId }),
  profileList: (connectionId: string) => call<Profile[]>('profile_list', { connectionId }),
  /** Hermes's own JSON from `hermes kanban list --json`, unchanged. `archived` adds
   * `--archived` (only while the Board's View ▸ Show archived tasks is ticked, #92). */
  kanbanList: (connectionId: string, archived = false) =>
    call<unknown>('kanban_list', { connectionId, archived }),
  /** Only ever on the user's click (Add agent): `hermes profile create`. `cloneFrom` null = a
   * bare agent (`--no-credentials`). Resolves with what Hermes printed. */
  profileCreate: (
    connectionId: string,
    agent: { name: string; description: string; cloneFrom: string | null },
  ) => call<string>('profile_create', { connectionId, ...agent }),
  /** Only ever on the user's Create (New Project, #61): `hermes -p <profile> project create --
   * <name> <folder>` for ONE agent. Resolves with what Hermes printed. */
  projectCreate: (
    connectionId: string,
    project: { profile: string; name: string; folder: string },
  ) => call<string>('project_create', { connectionId, ...project }),
  /** Only ever on the user's click: the Mac folder picker (folders only). null = Cancel. */
  pickFolder: () => call<string | null>('pick_folder'),
  /** Only ever on the user's click: Hermes's global pause for new work. */
  pause: (connectionId: string) => call<string>('hermes_pause', { connectionId }),
  resume: (connectionId: string) => call<string>('hermes_resume', { connectionId }),
  /** Hermes's pause banner line from `hermes status`, or null when Hermes is not paused. */
  pauseState: (connectionId: string) => call<string | null>('hermes_pause_state', { connectionId }),
};

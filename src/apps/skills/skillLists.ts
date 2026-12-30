/**
 * The skills lists one Skills window has read, per agent (#196). One store per window, kept
 * while it is open. The window loads every agent's list as it opens (the one list, #208); a
 * change re-reads only that agent with `load(p, { again: true })`, and Try Again re-reads the
 * agents that failed.
 */
import { skillsList, type Skill } from '../../hermes/skills';

export type ListState =
  | { status: 'loading' }
  | { status: 'ready'; skills: Skill[] }
  | { status: 'error'; error: unknown };

export interface SkillLists {
  /** The agent's list as read so far (undefined = never asked). */
  get: (profile: string) => ListState | undefined;
  /** Reads the agent's list unless it is loaded or loading (`again` re-reads). Resolves when
   * the read ends; a failure is kept in the state (and rejected for the caller to show). */
  load: (profile: string, options?: { again?: boolean }) => Promise<void>;
  subscribe: (listener: () => void) => () => void;
  /** Changes on every state change (for useSyncExternalStore). */
  version: () => number;
}

export function createSkillLists(
  connectionId: string,
  read: typeof skillsList = skillsList,
): SkillLists {
  const states = new Map<string, ListState>();
  const pending = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  let version = 0;
  const set = (profile: string, state: ListState) => {
    states.set(profile, state);
    version += 1;
    for (const l of listeners) l();
  };
  const load: SkillLists['load'] = (profile, options) => {
    const running = pending.get(profile);
    // A re-read after a switch must start after the switch: a read already running may have
    // begun before it, so `again` waits for that one and then reads once more.
    if (running) {
      return options?.again
        ? running.then(
            () => load(profile, options),
            () => load(profile, options),
          )
        : running;
    }
    const now = states.get(profile);
    if (now?.status === 'ready' && !options?.again) return Promise.resolve();
    // A re-read keeps the list on screen (and the focus in it) until the new one arrives.
    if (now?.status !== 'ready') set(profile, { status: 'loading' });
    const p = read(connectionId, profile).then(
      (skills) => {
        pending.delete(profile);
        set(profile, { status: 'ready', skills });
      },
      (error: unknown) => {
        pending.delete(profile);
        set(profile, { status: 'error', error });
        throw error;
      },
    );
    pending.set(profile, p);
    return p;
  };
  return {
    get: (profile) => states.get(profile),
    load,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
  };
}

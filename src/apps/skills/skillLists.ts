/**
 * The skills lists one Skills window has read, per agent (#196). One store per window, kept
 * while it is open. #197 reuses it: "Also on" loads the other agents' lists through `load`,
 * and a switch re-reads one agent with `load(profile, { again: true })`.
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
  return {
    get: (profile) => states.get(profile),
    load: (profile, options) => {
      const running = pending.get(profile);
      if (running) return running;
      const now = states.get(profile);
      if (now?.status === 'ready' && !options?.again) return Promise.resolve();
      set(profile, { status: 'loading' });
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
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
  };
}

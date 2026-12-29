import { createContext, useContext, useSyncExternalStore } from 'react';
import type { ProjectsState, ProjectsStore } from './projects';

export const ProjectsContext = createContext<ProjectsStore | null>(null);

/**
 * The desktop's one projects store (#21 snapshot) and its refresh. Needs `<ProjectsProvider>`
 * above (the desktop has one); it loads on start and reports failures itself.
 */
export function useProjects(): ProjectsState & { refresh: () => Promise<void> } {
  const store = useContext(ProjectsContext);
  if (!store) throw new Error('useProjects must be used inside <ProjectsProvider>');
  const state = useSyncExternalStore(store.subscribe, store.getState);
  return { ...state, refresh: store.refresh };
}

const noStore = () => () => {};
const noSnapshot = () => null;

/**
 * Hermes's `last_active` (unix seconds) of one chat from the desktop's snapshot, or null when
 * the chat is not listed (yet) or there is no `<ProjectsProvider>` (single-window tests).
 */
export function useChatLastActive(profile: string, sessionId: string): number | null {
  const store = useContext(ProjectsContext);
  const state = useSyncExternalStore(store?.subscribe ?? noStore, store?.getState ?? noSnapshot);
  const chat = state?.snapshot?.chats.find((c) => c.profile === profile && c.id === sessionId);
  return chat?.lastActive ?? null;
}

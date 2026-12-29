import { useEffect, useState, type ReactNode } from 'react';
import { HermesError } from './bridge';
import { useShowError } from './errorContext';
import { createProjectsStore, type ProjectsStore } from './projects';
import { ProjectsContext } from './projectsContext';

interface Props {
  children: ReactNode;
  /** Defaults to a store on "This Mac". */
  store?: ProjectsStore;
}

/**
 * Holds the projects snapshot for everything on the desktop (folders, Start menu, later the
 * folder windows) and reads Hermes once on start. Every failed read, and every profile Hermes
 * could not read, goes to the error dialog as Hermes wrote it.
 */
export function ProjectsProvider({ children, store: given }: Props) {
  const [store] = useState(() => given ?? createProjectsStore());
  const showError = useShowError();

  useEffect(() => {
    // Report from the store's own transitions, so a shared refresh is reported once.
    const unsubscribe = store.subscribe(() => {
      const { status, error, snapshot } = store.getState();
      if (status === 'error' && error) showError(error);
      if (status === 'ready') {
        for (const failed of snapshot?.errors ?? []) showError(new HermesError(failed.error));
      }
    });
    void store.refresh();
    return unsubscribe;
  }, [store, showError]);

  return <ProjectsContext value={store}>{children}</ProjectsContext>;
}

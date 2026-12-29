import { useCallback, useState, type ReactNode } from 'react';
import { THIS_MAC } from '../../hermes/bridge';
import { NewProjectContext } from './newProjectContext';
import { NewProjectDialog } from './NewProjectDialog';

/**
 * Holds the New Project dialog for the whole desktop (#61): any entry point opens it with
 * `useNewProject()()`. Needs `ErrorDialogProvider` and `ProjectsProvider` above.
 */
export function NewProjectProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  return (
    <NewProjectContext value={show}>
      {children}
      {open && <NewProjectDialog connectionId={THIS_MAC} onClose={close} />}
    </NewProjectContext>
  );
}

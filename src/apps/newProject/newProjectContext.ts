import { createContext, useContext } from 'react';
import type { ContextMenuItem } from '../../shell/ContextMenu';

/** Opens the New Project dialog (#61); one at a time. */
export const NewProjectContext = createContext<(() => void) | null>(null);

/**
 * The entry points' one hook (desktop right-click > New > Project, My Computer File > New >
 * Project). `<NewProjectProvider>` sits in the desktop; without it (a test rendering one
 * window alone) this is null and the entry is left out.
 */
export function useNewProject(): (() => void) | null {
  return useContext(NewProjectContext);
}

/** The menu entries every place adds: none without the provider. */
export function newProjectItems(open: (() => void) | null, label = 'Project'): ContextMenuItem[] {
  return open ? [{ label, onSelect: open }] : [];
}

/** `items` with a separator above the first one when `separate` (File › New ▸: Project, then
 * the agents, #64). */
export function withSeparator(items: ContextMenuItem[], separate: boolean): ContextMenuItem[] {
  const [first, ...rest] = items;
  if (!separate || !first) return items;
  return [{ ...first, separatorBefore: true }, ...rest];
}

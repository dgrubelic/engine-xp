/**
 * One app-wide Explorer view (#109): the last Icons / List / Details the user picked in any
 * Explorer-style window (project folders, My Computer) is saved, and every window opened after
 * that starts in it, as if XP's Folder Options > View > Apply to All Folders were pressed each
 * time. Windows that are already open keep their own view until the user changes it there.
 * Arrange Icons by and Show in Groups stay per window.
 *
 * Stored like the saved desktop (#82): its own versioned localStorage key holding only the view
 * name. A missing, corrupt or unknown value is ignored: Details, as before.
 */
import { useCallback, useState } from 'react';
import type { ViewMode } from './Explorer';

/** The localStorage key with the saved view. */
export const EXPLORER_VIEW_KEY = 'engine-xp.explorerView';
/** Format of the saved value; any other version is ignored. */
export const EXPLORER_VIEW_VERSION = 1;

/** The view when nothing (usable) is saved. */
export const DEFAULT_VIEW: ViewMode = 'details';

const ALL_VIEWS: readonly ViewMode[] = ['icons', 'list', 'details'];

const isView = (v: unknown): v is ViewMode => ALL_VIEWS.includes(v as ViewMode);

/** The saved view, or `null` when it is missing, corrupt or of another format. */
export function parseExplorerView(raw: string | null): ViewMode | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { v, view } = value as Record<string, unknown>;
  return v === EXPLORER_VIEW_VERSION && isView(view) ? view : null;
}

/**
 * The view a window that can show `supported` opens in: the saved one, or its nearest
 * equivalent the window can show (no such window today; kept here so the rule lives in one
 * place), or Details.
 */
export function viewFor(
  saved: ViewMode | null,
  supported: readonly ViewMode[] = ALL_VIEWS,
): ViewMode {
  const wanted = saved ?? DEFAULT_VIEW;
  if (supported.includes(wanted)) return wanted;
  // Nearest first: Icons and List both show names only, Details is the fallback for both.
  const nearest: Record<ViewMode, ViewMode[]> = {
    icons: ['list', 'details'],
    list: ['icons', 'details'],
    details: ['list', 'icons'],
  };
  return nearest[wanted].find((m) => supported.includes(m)) ?? supported[0] ?? DEFAULT_VIEW;
}

/** The saved view (Details when there is none or storage cannot be read). */
export function loadExplorerView(): ViewMode {
  try {
    return viewFor(parseExplorerView(localStorage.getItem(EXPLORER_VIEW_KEY)));
  } catch {
    return DEFAULT_VIEW;
  }
}

/** Saves `view` for windows opened from now on. */
export function saveExplorerView(view: ViewMode): void {
  try {
    localStorage.setItem(EXPLORER_VIEW_KEY, JSON.stringify({ v: EXPLORER_VIEW_VERSION, view }));
  } catch {
    // Storage full or blocked: this window still changes, new ones start in Details.
  }
}

/**
 * A window's own view: starts from the saved one when the window mounts; every change is
 * shown here at once and saved for windows opened later. Other open windows do not follow.
 */
export function useExplorerView(): [ViewMode, (view: ViewMode) => void] {
  const [view, setViewState] = useState<ViewMode>(loadExplorerView);
  const setView = useCallback((next: ViewMode) => {
    setViewState(next);
    saveExplorerView(next);
  }, []);
  return [view, setView];
}

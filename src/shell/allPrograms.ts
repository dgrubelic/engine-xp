import { isLauncher, type AppDefinition } from '../apps/types';

/**
 * Project folders in the Start menu's left column (XP's frequent list holds 6 by default).
 * The left column never scrolls, so All Programs stays in view; it lists every folder.
 */
export const START_PROJECTS_MAX = 6;

/**
 * Start ▸ All Programs lists every app that opens on its own, by name: the launchers plus
 * single-instance apps without a launcher (Clippy, My Computer, Control Panel). Apps that need a target (agent, chat and project folder windows) are left out, and so are settings
 * dialogs XP never listed there (`allPrograms: false`, Display Properties).
 */
export function allProgramsApps(apps: readonly AppDefinition[]): AppDefinition[] {
  return apps
    .filter((app) => app.allPrograms !== false && (isLauncher(app) || app.singleInstance))
    .sort((a, b) => a.name.localeCompare(b.name));
}

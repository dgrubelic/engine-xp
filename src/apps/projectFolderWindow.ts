import type { OpenOptions } from '../wm/context';

/** App id of the project folder window (src/apps/ProjectFolder.tsx). */
export const PROJECT_FOLDER_APP = 'project-folder';

/** `openApp` options for one desktop folder: one window per folder key (`ProjectFolder.key`). */
export function projectFolderWindow(folder: { key: string; name: string }): OpenOptions {
  return { title: folder.name, key: folder.key, params: { folder: folder.key } };
}

/**
 * A project's real files (#29): the user's files, never Hermes's own. Rust lists a folder and
 * opens a path with macOS `open` (`src-tauri/bridge/src/files.rs`); both refuse any path that
 * is not inside the desktop folder's project folders (from the last projects snapshot).
 */
import { call } from './bridge';

export interface FileEntry {
  name: string;
  /** Full path (pass it back to `listFiles` / `openPath`). */
  path: string;
  isDir: boolean;
  /** Last modified, Unix seconds. */
  modified: number | null;
}

/** One folder inside the desktop folder `folder` (`ProjectFolder.key`), folders first. */
export const listFiles = (connectionId: string, folder: string, path: string) =>
  call<FileEntry[]>('project_files', { connectionId, folder, path });

/** THE one way to open a project file or folder: macOS `open <path>` (default app; a folder
 * opens in Finder). Only the path goes over, never a command line. */
export const openPath = (connectionId: string, folder: string, path: string) =>
  call<null>('open_path', { connectionId, folder, path });

/** Where the app keeps the full licence texts (bundle resources, src-tauri/tauri.conf.json). */
export const LICENCE_TEXTS_PLACE = 'Engine XP.app/Contents/Resources';

/** Opens THIRD-PARTY-LICENSES.txt from the app's own resources in the Mac's default text app.
 * A fixed file: nothing but the call goes over. */
export const openLicenceTexts = () => call<null>('open_licence_texts');

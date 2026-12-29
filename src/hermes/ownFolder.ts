/**
 * The user's own folders (#68; wallpapers in #69; one per source in #106): folders on their Mac
 * with icons and wallpapers (a self-made set named after our slots, or a known download), which
 * Engine XP never ships or downloads. Rust owns the folders
 * (`src-tauri/bridge/src/own_folder.rs`): it opens the folder picker itself, saves only the
 * paths, finds out which source each one is, and reads only known file names inside them
 * (nothing written). Icons are only probed by name; the listings are the collection's wallpapers
 * folder and each pick's `wallpapers` subfolder. The one file outside them is the picture the
 * user chose with Display Properties' Browse... (Rust's file picker, path kept in Rust).
 */
import { call } from './bridge';
import type { DownloadId, PickPoint } from '../icons/collection';

/** Why a present file can't be used (Rust `own_folder::Problem`). */
export type OwnFileProblem = 'outside' | 'not_a_file' | 'too_big' | 'unreadable';

export interface OwnFileFound {
  name: string;
  /** null = usable. */
  problem: OwnFileProblem | null;
}

/** Where a folder came from: a self-made set (`own`) or a known download. */
export type OwnSource = 'own' | DownloadId;

/** One picked folder (Rust `own_folder::Folder`). */
export interface OwnFolderInfo {
  source: OwnSource;
  path: string;
  /** Where the pick sits in a download (its root or a kind's folder); null for an own set. */
  at: PickPoint | null;
}

const bytesOf = (data: ArrayBuffer | Uint8Array | number[]) =>
  data instanceof Uint8Array ? data : new Uint8Array(data);

export const ownFolder = {
  /** The picked folders (own set first, then the download order); empty = none. */
  folders: () => call<OwnFolderInfo[]>('own_folder'),
  /**
   * Only on the user's click: the Mac folder picker. The folders now in use (the new one
   * replaces the folder of its source), or null = cancelled (choice unchanged).
   */
  pick: () => call<OwnFolderInfo[] | null>('own_folder_pick'),
  /** Forget every folder and the Browse... picture. */
  reset: () => call<null>('own_folder_reset'),
  /** Forget only the folder of `source` (the others and the picture stay); the folders now in use. */
  remove: (source: OwnSource) => call<OwnFolderInfo[]>('own_folder_remove', { source }),
  /** Which of the known `names` are present in the folder of `source` (missing ones left out). */
  probe: (source: OwnSource, names: string[]) =>
    call<OwnFileFound[]>('own_folder_probe', { source, names }),
  /** The bytes of one known file in the folder of `source`. */
  read: async (source: OwnSource, name: string): Promise<Uint8Array> =>
    bytesOf(await call<ArrayBuffer | Uint8Array | number[]>('own_folder_read', { source, name })),
};

/** Wallpapers (#69): the folders' wallpapers and the Browse... picture. */
export const ownWallpapers = {
  /**
   * The wallpapers lying directly in `dir` of the folder of `source`: the collection's
   * wallpapers folder from its root, '' when the pick is that folder itself, or `wallpapers`
   * (any pick's subfolder, #106). Rust lists no other folder. Read them with `ownFolder.read`.
   */
  list: (source: OwnSource, dir: string) =>
    call<OwnFileFound[]>('own_folder_list', { source, dir }),
  /** The Browse... picture's file name, or null. */
  picture: () => call<string | null>('wallpaper_picture'),
  /**
   * Only on the user's click: the Mac file picker. The file name, or null = cancelled. The
   * picture is only PENDING in Rust (nothing saved) until `commitPicture` (OK/Apply).
   */
  browse: () => call<string | null>('wallpaper_browse'),
  /** OK/Apply on the pending Browse... picture: Rust saves its path. Its file name. */
  commitPicture: () => call<string>('wallpaper_picture_commit'),
  /** The saved Browse... picture's bytes, or (`pending`) the one waiting for OK. */
  readPicture: async (pending = false): Promise<Uint8Array> =>
    bytesOf(await call<ArrayBuffer | Uint8Array | number[]>('wallpaper_picture_read', { pending })),
};

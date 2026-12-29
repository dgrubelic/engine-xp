/**
 * The user's own folder (#68; wallpapers in #69): a folder on their Mac with XP's own files,
 * which Engine XP never ships or downloads. Rust owns the folder
 * (`src-tauri/bridge/src/own_folder.rs`): it opens the folder picker itself, saves only the
 * path, and reads only known file names inside that folder (nothing written). The one listing
 * is the wallpapers folder; the one file outside it is the picture the user chose with Display
 * Properties' Browse... (Rust's file picker, path kept in Rust).
 */
import { call } from './bridge';

/** Why a present file can't be used (Rust `own_folder::Problem`). */
export type OwnFileProblem = 'outside' | 'not_a_file' | 'too_big' | 'unreadable';

export interface OwnFileFound {
  name: string;
  /** null = usable. */
  problem: OwnFileProblem | null;
}

const bytesOf = (data: ArrayBuffer | Uint8Array | number[]) =>
  data instanceof Uint8Array ? data : new Uint8Array(data);

export const ownFolder = {
  /** The chosen folder, or null. */
  get: () => call<string | null>('own_folder'),
  /** Only on the user's click: the Mac folder picker. null = cancelled (choice unchanged). */
  pick: () => call<string | null>('own_folder_pick'),
  /** Forget the folder and the Browse... picture. */
  reset: () => call<null>('own_folder_reset'),
  /** Which of the known `names` are present (missing ones are left out). */
  probe: (names: string[]) => call<OwnFileFound[]>('own_folder_probe', { names }),
  /** The bytes of one known file. */
  read: async (name: string): Promise<Uint8Array> =>
    bytesOf(await call<ArrayBuffer | Uint8Array | number[]>('own_folder_read', { name })),
};

/** Wallpapers (#69): the folder's wallpapers and the Browse... picture. */
export const ownWallpapers = {
  /**
   * The wallpapers lying directly in `dir`: the wallpapers folder from the collection root, or
   * '' when the pick is that folder itself (Rust lists no other folder). Read them with
   * `ownFolder.read`.
   */
  list: (dir: string) => call<OwnFileFound[]>('own_folder_list', { dir }),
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

/**
 * The user's own folder (#68; wallpaper and fonts reuse it in #69): a folder on their Mac with
 * XP's own files, which Engine XP never ships or downloads. Rust owns the folder
 * (`src-tauri/bridge/src/own_folder.rs`): it opens the folder picker itself, saves only the
 * path, and reads only known file names inside that folder (no listing, nothing written).
 */
import { call } from './bridge';

/** Why a present file can't be used (Rust `own_folder::Problem`). */
export type OwnFileProblem = 'outside' | 'not_a_file' | 'too_big' | 'unreadable';

export interface OwnFileFound {
  name: string;
  /** null = usable. */
  problem: OwnFileProblem | null;
}

export const ownFolder = {
  /** The chosen folder, or null. */
  get: () => call<string | null>('own_folder'),
  /** Only on the user's click: the Mac folder picker. null = cancelled (choice unchanged). */
  pick: () => call<string | null>('own_folder_pick'),
  /** Forget the folder. */
  reset: () => call<null>('own_folder_reset'),
  /** Which of the known `names` are present (missing ones are left out). */
  probe: (names: string[]) => call<OwnFileFound[]>('own_folder_probe', { names }),
  /** The bytes of one known file. */
  read: async (name: string): Promise<Uint8Array> => {
    const data = await call<ArrayBuffer | Uint8Array | number[]>('own_folder_read', { name });
    return data instanceof Uint8Array ? data : new Uint8Array(data);
  },
};

import mark16 from '../../src-tauri/icons/source/icon-16.png';
import mark32 from '../../src-tauri/icons/source/icon-32.png';
import mark64 from '../../src-tauri/icons/64x64.png';

/**
 * Engine XP's own app icon (the Luna wing, #78), the same files the macOS bundle uses:
 * the designer's hand-tuned 16 and 32 px images, and the 64 px made from the 1024 px
 * master for 32 px on Retina. Kept out of the line icon lookup (src/icons): it is a
 * picture, not a line icon, and never comes from the user's own icon folder.
 */
export interface AppMark {
  src: string;
  /** Sharper image for Retina screens. */
  srcSet: string;
}

export const APP_MARK: Readonly<Record<16 | 32, AppMark>> = {
  16: { src: mark16, srcSet: `${mark32} 2x` },
  32: { src: mark32, srcSet: `${mark64} 2x` },
};

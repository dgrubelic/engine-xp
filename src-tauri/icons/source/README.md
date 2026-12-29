# App icon sources (#78)

Engine XP's app icon, a wing after the messenger god Hermes, drawn for Engine XP.

- `icon-1024.svg` / `icon-1024.png`: the master.
- `icon-32.png` (from `icon-32.svg`) and `icon-16.png` (pixel art): hand-tuned small sizes.
  `icon-32.png` is also the 16 px @2x image.

To rebuild the bundle icons in `src-tauri/icons/`:

1. `npx tauri icon src-tauri/icons/source/icon-1024.png -o <scratch dir>`, then copy
   `32x32.png`, `64x64.png`, `128x128.png`, `128x128@2x.png`, `icon.png` and `icon.icns`
   (the Windows, Linux and mobile files are not used: the app is macOS only).
2. Put the hand-tuned images into `icon.icns`: `is32` + `s8mk` from `icon-16.png`,
   `il32` + `l8mk` from `icon-32.png`, `ic11` = `icon-32.png` (for example with the
   Python package `icnsutil`, `ArgbImage(file=...).rgb_data()` / `.mask_data()`).

The About window uses `icon-16.png`, `icon-32.png` and `../64x64.png` (`src/apps/appMark.ts`).

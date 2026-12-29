import { describe, expect, test } from 'vitest';

/**
 * Guard (#68): every icon is drawn through the one lookup (`iconUrl`), so the own icon folder
 * reaches all of them. Reads the source files themselves.
 */
const code = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
  eager: true,
  query: '?raw',
  import: 'default',
});
const styles = import.meta.glob<string>('/src/**/*.css', {
  eager: true,
  query: '?raw',
  import: 'default',
});

const IMAGE = /\.(svg|png|ico|gif|jpe?g|webp|bmp)\b/;

/**
 * The one exception: Engine XP's own app icon (the Luna wing, #78, src/apps/appMark.ts) is a
 * picture, not a line icon, and never comes from the own icon folder. An app that shows it
 * (`app.picture`) falls back to `iconUrl` otherwise.
 */
const APP_MARK_FILE = '/src/apps/appMark.ts';
/**
 * The second exception: Wingy's Patience's card art (#155: backs, court pictures, suit
 * sprite) are pictures of the game, not icons, and never come from the own icon folder. They
 * come from that one file.
 */
const CARD_ART_FILE = '/src/apps/patience/cardArt.ts';
const IMG_SRC =
  /\ssrc=\{(iconUrl\(|APP_MARK\[\d+\]\.src\}|app\.picture\?\.\[\d+\]\.src \?\? iconUrl\(|cardBackUrl\()/;

describe('one icon lookup', () => {
  test('the guard sees the source', () => {
    expect(Object.keys(code)).toContain('/src/icons/index.ts');
    expect(Object.keys(code).length).toBeGreaterThan(40);
  });

  test('every <img> takes its src from iconUrl', () => {
    const offenders: string[] = [];
    for (const [path, text] of Object.entries(code)) {
      for (const tag of text.match(/<img\b[^>]*>/g) ?? []) {
        if (!IMG_SRC.test(tag)) offenders.push(`${path}: ${tag}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('no image file is imported or globbed outside src/icons/index.ts (and the app mark)', () => {
    const offenders = Object.entries(code)
      .filter(([path]) => !['/src/icons/index.ts', APP_MARK_FILE, CARD_ART_FILE].includes(path))
      .filter(([, text]) =>
        text
          .split('\n')
          .some(
            (line) =>
              (/^\s*import\b/.test(line) && IMAGE.test(line)) ||
              line.includes('import.meta.glob') ||
              /new URL\(/.test(line),
          ),
      )
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  test('CSS draws no icons (only the wallpaper picture)', () => {
    const offenders: string[] = [];
    for (const [path, text] of Object.entries(styles)) {
      for (const url of text.match(/url\([^)]*\)/g) ?? []) {
        if (url !== "url('./wallpaper.jpg')") offenders.push(`${path}: ${url}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

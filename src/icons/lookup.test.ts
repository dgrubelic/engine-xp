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
// Vitest hands CSS imports back empty (even `?raw`, #118), so read the CSS files with Node
// itself. The repo has no Node types, hence the narrow local type. Tests run from the repo root.
type Fs = {
  readFileSync(path: string, encoding: 'utf8'): string;
  readdirSync(path: string, options: { recursive: true }): string[];
};
const node = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: string): unknown; cwd(): string };
  }
).process;
const fs = node.getBuiltinModule('node:fs') as Fs;
const srcDir = `${node.cwd()}/src`;
const styles: Record<string, string> = Object.fromEntries(
  fs
    .readdirSync(srcDir, { recursive: true })
    .filter((file) => file.endsWith('.css'))
    .map((file) => [`/src/${file}`, fs.readFileSync(`${srcDir}/${file}`, 'utf8')]),
);

/**
 * CSS pictures allowed by the CSS guard, as `file: selector`. The wallpaper is a picture, not
 * an icon. The other three are small inline SVG drawings from the window chrome (#65); they
 * were already there when #118 made the guard read the real CSS, so they are listed here
 * as they are (no CSS change in #118). Any new `url(...)` in CSS fails the guard.
 */
const CSS_PICTURES = [
  "/src/shell/shell.css: url('./wallpaper.jpg')",
  '/src/index.css: .chats__need::before',
  '/src/index.css: .explorer .explorer__task-toggle',
  '/src/index.css: .xp-size-grip',
];

/** The selector of the CSS rule that holds position `at` (comments removed). */
function ruleSelector(text: string, at: number): string {
  const open = text.lastIndexOf('{', at);
  const start = Math.max(text.lastIndexOf('}', open), text.lastIndexOf(';', open)) + 1;
  return text
    .slice(start, open)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim();
}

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

  test('the CSS guard sees the real CSS', () => {
    expect(Object.keys(styles)).toContain('/src/index.css');
    expect(Object.keys(styles).length).toBeGreaterThan(5);
    expect(styles['/src/index.css']?.length ?? 0).toBeGreaterThan(1000);
  });

  test('CSS draws no icons (only the listed pictures)', () => {
    const offenders: string[] = [];
    for (const [path, text] of Object.entries(styles)) {
      for (const match of text.matchAll(/url\([^)]*\)/g)) {
        const url = match[0];
        const allowed =
          CSS_PICTURES.includes(`${path}: ${url}`) ||
          (url.startsWith('url("data:') &&
            CSS_PICTURES.includes(`${path}: ${ruleSelector(text, match.index)}`));
        if (!allowed) offenders.push(`${path}: ${url.slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * The one place every icon in the app comes from: name (+ size) → image URL.
 *
 * - `line/<name>-16.svg` and `line/<name>-32.svg`: our own XP-style colour set, drawn the
 *   way XP's generic system icons are (full colour, gradients, dark outline; #102). The
 *   folder keeps its old name `line/` so the slots and the own-folder mapping stay as they are.
 * - `shell/<name>.svg`: one-size shell glyphs (Start orb, Log off, Turn off, user picture).
 * - The user's own folder (#68, Control Panel) can replace any slot through `setIconOverride`;
 *   our drawing stays the fallback per slot and size.
 *
 * Unknown names fall back to the generic file icon, so a missing icon never breaks a view.
 * All artwork is drawn for Engine XP; no Microsoft file is used (credited in About).
 */
const files = import.meta.glob<string>('./**/*.svg', {
  eager: true,
  import: 'default',
  query: '?url',
});

const byKey = new Map<string, string>(
  Object.entries(files).map(([path, url]) => [
    path.replace(/^.*\//, '').replace(/\.svg$/, ''),
    url,
  ]),
);

/** Icons drawn in 16 and 32 px. */
export const LINE_ICONS = [
  'chats',
  'folder',
  'folder-open',
  'my-computer',
  'network',
  'control-panel',
  'chat',
  'file',
  'agent',
  'agent-online',
  'agent-working',
  'agent-needs-you',
  'about',
  'notepad',
  'error',
  // Confirm Chat Delete (#131) and Pause all (#139); own-folder slot warning.png.
  'warning',
  // Confirm Take Off Agent (#193), XP's question icon; own-folder slot question.png.
  'question',
  // Wallpaper rows in Display Properties > Desktop > Background (#139): our own picture
  // file (a page with a photo); own-folder slot picture.png.
  'picture',
  'assistant',
  // Board (#92): our own line clipboard; own-folder slot board.png (no XP file exists).
  'board',
  // Wingy's Patience (#155): two of our own cards; own-folder slot patience.png (no mapped XP
  // file: the game is ours, not XP's card game).
  'patience',
  // Skills window (#196): our own box with a gear, a skill page with a gear, and the page with a
  // gold shield for a skill Hermes keeps on. Own-folder slots skills.png (marchmountain: Change
  // or Remove Programs.png), skill.png, skill-essential.png.
  'skills',
  'skill',
  'skill-essential',
  // Add New Skills in the Skills window's left bar (#198): our own page with a green plus (XP
  // had a CD with a green arrow). Own-folder slot skills-add.png (marchmountain: Add New
  // Programs.png).
  'skills-add',
  // Task pane slots (#64). Own-folder file names for #68 (slot names, no XP file exists):
  // new-chat.png, show-in-finder.png, system-info.png (closest XP: shell32 ICON16_1.ico),
  // desktop.png (XP: shell32 ICON35_1.ico).
  'new-chat',
  'show-in-finder',
  'system-info',
  'desktop',
] as const;

/**
 * Explorer toolbar and Address bar icons (#64), drawn in 24 px (toolbar) and 16 px (menus,
 * small places). XP's own images were toolbar bitmap strips in browseui.dll, not icons, so
 * #68's own folder takes them by slot name only: nav-back.png / nav-back-16.png,
 * nav-forward.png, nav-up.png, nav-refresh.png (#122), views.png, go.png (each also as `-16`).
 */
export const TOOLBAR_ICONS = [
  'nav-back',
  'nav-forward',
  'nav-up',
  'nav-refresh',
  'views',
  'go',
] as const;

/**
 * One-size shell glyphs. `assistant-figure` (48 x 72): Wingy, the white wing from our app icon
 * (#148); `assistant-figure-announcing`: the same with the wing raised, while a balloon is open
 * (an own folder without that file uses its `assistant-figure` file, own-folder.json
 * `fallbacks`).
 */
export const SHELL_ICONS = [
  'start',
  'log-off',
  'power',
  'user-picture',
  'assistant-figure',
  'assistant-figure-announcing',
] as const;

export type IconName =
  (typeof LINE_ICONS)[number] | (typeof TOOLBAR_ICONS)[number] | (typeof SHELL_ICONS)[number];

/**
 * Every icon the app draws today: the slots the own folder (#68) previews and fills. A new icon
 * set joins this list, and its slots then appear in Control Panel.
 */
export const DRAWN_ICONS: readonly string[] = [...LINE_ICONS, ...TOOLBAR_ICONS, ...SHELL_ICONS];

/** 16 and 32 for line icons, 16 and 24 for toolbar icons. */
export type IconSize = 16 | 24 | 32;

export const FALLBACK_ICON: IconName = 'file';

/** The own-folder hook (#68, `ownIcons.ts`): the user's image for a slot and size, if any. */
type IconOverride = (name: string, size: IconSize) => string | undefined;
let override: IconOverride | null = null;

/** Set (or clear with null) the own-folder images; our icons stay the per-slot fallback. */
export function setIconOverride(next: IconOverride | null): void {
  override = next;
}

/** URL of an icon. Line icons come in the asked size; shell glyphs have one size. */
export function iconUrl(name: IconName | (string & {}), size: IconSize = 32): string {
  return (
    override?.(name, size) ??
    byKey.get(`${name}-${size}`) ??
    byKey.get(name) ??
    (byKey.get(`${FALLBACK_ICON}-${size}`) as string)
  );
}

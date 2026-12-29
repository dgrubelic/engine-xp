/**
 * The one place every icon in the app comes from: name (+ size) → image URL.
 *
 * - `line/<name>-16.svg` and `line/<name>-32.svg`: our own line set, modelled on XP's
 *   generic system icons (1.5 px line at 32 px, 1 px at 16 px, one flat tint).
 * - `shell/<name>.svg`: one-size shell glyphs (Start orb, Log off, Turn off, user picture).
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
  'clippy',
] as const;

/** One-size shell glyphs (`clippy-figure`: our own paper-clip look-alike, #31). */
export const SHELL_ICONS = ['start', 'log-off', 'power', 'user-picture', 'clippy-figure'] as const;

export type IconName = (typeof LINE_ICONS)[number] | (typeof SHELL_ICONS)[number];
export type IconSize = 16 | 32;

export const FALLBACK_ICON: IconName = 'file';

/** URL of an icon. Line icons come in the asked size; shell glyphs have one size. */
export function iconUrl(name: IconName | (string & {}), size: IconSize = 32): string {
  return (
    byKey.get(`${name}-${size}`) ??
    byKey.get(name) ??
    (byKey.get(`${FALLBACK_ICON}-${size}`) as string)
  );
}

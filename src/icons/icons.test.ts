import { describe, expect, test } from 'vitest';
import { FALLBACK_ICON, LINE_ICONS, SHELL_ICONS, TOOLBAR_ICONS, iconUrl } from '.';

// Small SVGs are inlined as data URLs, so compare lookups instead of file names.
const fallback16 = iconUrl(FALLBACK_ICON, 16);
const fallback32 = iconUrl(FALLBACK_ICON, 32);

describe('icon lookup', () => {
  test('every line icon has its own 16 and 32 px drawing', () => {
    const seen = new Set<string>();
    for (const name of LINE_ICONS) {
      const small = iconUrl(name, 16);
      const large = iconUrl(name, 32);
      expect(small).not.toBe(large);
      if (name !== FALLBACK_ICON) {
        expect(small).not.toBe(fallback16);
        expect(large).not.toBe(fallback32);
      }
      seen.add(small).add(large);
    }
    expect(seen.size).toBe(LINE_ICONS.length * 2);
  });

  test('every toolbar icon has its own 16 and 24 px drawing', () => {
    const seen = new Set<string>();
    for (const name of TOOLBAR_ICONS) {
      const small = iconUrl(name, 16);
      const large = iconUrl(name, 24);
      expect(small).not.toBe(large);
      expect(small).not.toBe(fallback16);
      seen.add(small).add(large);
    }
    expect(seen.size).toBe(TOOLBAR_ICONS.length * 2);
  });

  test('every shell glyph resolves to its own image', () => {
    for (const name of SHELL_ICONS) {
      expect(iconUrl(name)).not.toBe(fallback32);
    }
  });

  test('an unknown name falls back to the generic file icon', () => {
    expect(iconUrl('no-such-icon', 16)).toBe(fallback16);
    expect(iconUrl('no-such-icon')).toBe(fallback32);
  });
});

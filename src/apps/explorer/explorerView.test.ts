import { describe, expect, it } from 'vitest';
import {
  EXPLORER_VIEW_KEY,
  loadExplorerView,
  parseExplorerView,
  saveExplorerView,
  viewFor,
} from './explorerView';

describe('saved Explorer view (#109)', () => {
  it('stores only the view name under its own versioned key', () => {
    saveExplorerView('list');
    expect(JSON.parse(localStorage.getItem(EXPLORER_VIEW_KEY) ?? '')).toEqual({
      v: 1,
      view: 'list',
    });
    expect(loadExplorerView()).toBe('list');
  });

  it('nothing saved, or a corrupt, unknown or other-version value: Details', () => {
    expect(loadExplorerView()).toBe('details');
    for (const raw of [
      '{',
      'null',
      '"icons"',
      '[1,"icons"]',
      '{"v":1,"view":"tiles"}',
      '{"v":1,"view":"ICONS"}',
      '{"v":1}',
      '{"v":2,"view":"icons"}',
      '{"view":"icons"}',
    ]) {
      expect(parseExplorerView(raw)).toBeNull();
      localStorage.setItem(EXPLORER_VIEW_KEY, raw);
      expect(loadExplorerView()).toBe('details');
    }
  });

  it('a window that cannot show the saved view uses its nearest equivalent', () => {
    expect(viewFor('icons')).toBe('icons');
    expect(viewFor(null)).toBe('details');
    expect(viewFor('icons', ['list', 'details'])).toBe('list');
    expect(viewFor('list', ['icons', 'details'])).toBe('icons');
    expect(viewFor('details', ['icons'])).toBe('icons');
    expect(viewFor(null, ['list'])).toBe('list');
  });
});

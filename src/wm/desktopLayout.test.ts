import { describe, expect, test } from 'vitest';
import { apps } from '../apps/registry';
import {
  LAYOUT_KEY,
  LAYOUT_VERSION,
  layoutOf,
  parseLayout,
  readLayout,
  restoreSpecs,
  writeLayout,
  type SavedLayout,
} from './desktopLayout';
import { initialState, wmReducer, type WmAction, type WmState } from './windowStore';

const viewport = { width: 1280, height: 800 };

function desktop(...actions: WmAction[]): WmState {
  return actions.reduce(wmReducer, initialState(viewport));
}

const chatSpec = {
  appId: 'chat',
  title: 'Fix the menu',
  titleTail: ' · coder',
  key: 'this-mac/coder/s-1',
  params: { profile: 'coder', sessionId: 's-1', place: 'bakery', cwd: '/Users/x/site', fresh: '1' },
  defaultSize: { width: 480, height: 560 },
};

describe('saved desktop (#82)', () => {
  test('saves app, key, params, title, geometry, stacking, min/max and focus', () => {
    const state = desktop(
      { type: 'open', spec: { appId: 'notepad', title: 'Notepad', defaultSize: viewport } },
      { type: 'open', spec: chatSpec },
      { type: 'move', id: 'w2', x: 400, y: 50 },
      { type: 'toggleMaximize', id: 'w1' },
      { type: 'minimize', id: 'w1' },
    );
    const layout = layoutOf(state);
    expect(layout).toEqual({
      v: LAYOUT_VERSION,
      windows: [
        {
          appId: 'notepad',
          title: 'Notepad',
          params: {},
          rect: state.windows[0]?.rect,
          minimized: true,
          maximized: true,
          z: 3,
        },
        {
          appId: 'chat',
          title: 'Fix the menu',
          titleTail: ' · coder',
          key: 'this-mac/coder/s-1',
          // `fresh` is gone: a restored chat replays its history.
          params: { profile: 'coder', sessionId: 's-1', place: 'bakery', cwd: '/Users/x/site' },
          rect: { ...state.windows[1]?.rect, x: 400, y: 50 },
          minimized: false,
          maximized: false,
          z: 2,
        },
      ],
      active: 1,
    });
  });

  test('a saved desktop reads back unchanged and becomes restore specs with app sizes', () => {
    const state = desktop({ type: 'open', spec: chatSpec });
    const layout = parseLayout(JSON.stringify(layoutOf(state)));
    expect(layout).toEqual(layoutOf(state));
    const [spec] = restoreSpecs(layout as SavedLayout, apps);
    expect(spec).toMatchObject({
      appId: 'chat',
      key: 'this-mac/coder/s-1',
      params: { profile: 'coder', sessionId: 's-1', restored: '1' },
      minSize: { width: 320, height: 300 },
      active: true,
    });
    expect(spec?.params).not.toHaveProperty('fresh');
  });

  test('windows of apps that no longer exist are left out, the rest comes back', () => {
    const layout = layoutOf(desktop({ type: 'open', spec: chatSpec }));
    layout.windows.unshift({ ...(layout.windows[0] as SavedLayout['windows'][0]), appId: 'gone' });
    expect(restoreSpecs(layout, apps).map((s) => s.appId)).toEqual(['chat']);
  });

  test.each([
    ['missing', null],
    ['not JSON', '{"v":1,'],
    ['an older format', JSON.stringify({ v: 0, windows: [] })],
    ['a newer format', JSON.stringify({ v: 2, windows: [] })],
    ['an array', '[]'],
    ['windows not a list', JSON.stringify({ v: 1, windows: {}, active: null })],
    [
      'a window without a rect',
      JSON.stringify({
        v: 1,
        windows: [
          { appId: 'notepad', title: 'N', params: {}, minimized: false, maximized: false, z: 1 },
        ],
        active: null,
      }),
    ],
    [
      'a rect with text',
      JSON.stringify({
        v: 1,
        windows: [
          {
            appId: 'notepad',
            title: 'N',
            params: {},
            rect: { x: '1', y: 0, width: 1, height: 1 },
            minimized: false,
            maximized: false,
            z: 1,
          },
        ],
        active: null,
      }),
    ],
    [
      'a param that is not text',
      JSON.stringify({
        v: 1,
        windows: [
          {
            appId: 'notepad',
            title: 'N',
            params: { a: 1 },
            rect: { x: 1, y: 0, width: 1, height: 1 },
            minimized: false,
            maximized: false,
            z: 1,
          },
        ],
        active: null,
      }),
    ],
    ['a fractional focus', JSON.stringify({ v: 1, windows: [], active: 0.5 })],
  ])('%s: ignored (empty desktop)', (_, raw) => {
    expect(parseLayout(raw)).toBeNull();
  });

  test("a window saved under the assistant's old app id comes back as Wingy (#148)", () => {
    const saved = {
      v: LAYOUT_VERSION,
      windows: [
        {
          appId: 'clippy',
          title: 'Clippy',
          params: {},
          rect: { x: 40, y: 30, width: 360, height: 420 },
          minimized: false,
          maximized: false,
          z: 1,
        },
      ],
      active: 0,
    };
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(saved));
    const [spec] = readLayout(apps);
    expect(spec).toMatchObject({ appId: 'assistant', title: 'Wingy', active: true });
    expect(spec?.rect).toEqual(saved.windows[0]?.rect);
    // Saving again writes the new id only.
    const state = desktop({ type: 'restore', windows: readLayout(apps) });
    writeLayout(state);
    expect(localStorage.getItem(LAYOUT_KEY)).not.toContain('clippy');
    expect(parseLayout(localStorage.getItem(LAYOUT_KEY))?.windows[0]?.appId).toBe('assistant');
  });

  test('a corrupt stored value gives an empty desktop, never a throw', () => {
    localStorage.setItem(LAYOUT_KEY, '\u0000{garbage');
    expect(readLayout(apps)).toEqual([]);
    localStorage.removeItem(LAYOUT_KEY);
    expect(readLayout(apps)).toEqual([]);
  });

  test('stores only window data: no message text or anything else of the app', () => {
    writeLayout(desktop({ type: 'open', spec: chatSpec }));
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null') as SavedLayout;
    expect(Object.keys(raw).sort()).toEqual(['active', 'v', 'windows']);
    expect(Object.keys(raw.windows[0] ?? {}).sort()).toEqual([
      'appId',
      'key',
      'maximized',
      'minimized',
      'params',
      'rect',
      'title',
      'titleTail',
      'z',
    ]);
  });
});

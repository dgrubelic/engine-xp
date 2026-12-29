import { describe, expect, test } from 'vitest';
import {
  KEEP_VISIBLE,
  KEEP_VISIBLE_LEFT,
  MIN_SIZE,
  TITLE_BAR_CONTROLS_WIDTH,
  TITLE_BAR_HEIGHT,
  displayRect,
  fitOnScreen,
  initialState,
  resizeRect,
  stackOrder,
  wmReducer,
  type RestoreSpec,
  type WindowSpec,
  type WmAction,
  type WmState,
} from './windowStore';

const viewport = { width: 1280, height: 800 };
const notepad: WindowSpec = {
  appId: 'notepad',
  title: 'Notepad',
  defaultSize: { width: 480, height: 320 },
};
const about: WindowSpec = {
  appId: 'about',
  title: 'About',
  defaultSize: { width: 400, height: 300 },
  singleInstance: true,
};

function run(...actions: WmAction[]): WmState {
  return actions.reduce(wmReducer, initialState(viewport));
}

function win(state: WmState, id: string) {
  const found = state.windows.find((w) => w.id === id);
  if (!found) throw new Error(`no window ${id}`);
  return found;
}

describe('open', () => {
  test('opens a window at its default size, in front and active', () => {
    const state = run({ type: 'open', spec: notepad });

    expect(state.windows).toHaveLength(1);
    const w = win(state, 'w1');
    expect(w).toMatchObject({ appId: 'notepad', title: 'Notepad', minimized: false });
    expect(w.rect).toMatchObject({ width: 480, height: 320 });
    expect(state.activeId).toBe('w1');
  });

  test('opens several windows of the same app, cascaded, newest in front', () => {
    const state = run({ type: 'open', spec: notepad }, { type: 'open', spec: notepad });

    expect(state.windows.map((w) => w.appId)).toEqual(['notepad', 'notepad']);
    expect(win(state, 'w2').rect.x).toBeGreaterThan(win(state, 'w1').rect.x);
    // Right of the desktop icon column.
    expect(win(state, 'w1').rect.x).toBeGreaterThanOrEqual(96);
    expect(stackOrder(state)).toEqual(['w1', 'w2']);
    expect(state.activeId).toBe('w2');
  });

  test('repeat instances get a unique accessible label, reusing freed numbers', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'open', spec: notepad },
      { type: 'open', spec: notepad },
      { type: 'close', id: 'w2' },
      { type: 'open', spec: notepad },
    );

    expect(state.windows.map((w) => w.label)).toEqual(['Notepad', 'Notepad (3)', 'Notepad (2)']);
    expect(state.windows.every((w) => w.title === 'Notepad')).toBe(true);
  });

  test('a single-instance app focuses its existing window instead of opening another', () => {
    const state = run(
      { type: 'open', spec: about },
      { type: 'open', spec: notepad },
      { type: 'minimize', id: 'w1' },
      { type: 'open', spec: about },
    );

    expect(state.windows.filter((w) => w.appId === 'about')).toHaveLength(1);
    expect(state.activeId).toBe('w1');
    expect(win(state, 'w1').minimized).toBe(false);
    expect(stackOrder(state)).toEqual(['w2', 'w1']);
  });

  test('a key gives one window per key, with its own title and params', () => {
    const agent = (name: string): WindowSpec => ({
      appId: 'agent',
      title: name,
      defaultSize: { width: 400, height: 300 },
      key: name,
      params: { profile: name },
    });
    const s = run(
      { type: 'open', spec: agent('coder') },
      { type: 'open', spec: agent('ops') },
      { type: 'open', spec: agent('coder') },
    );
    expect(s.windows.map((w) => [w.title, w.params.profile])).toEqual([
      ['coder', 'coder'],
      ['ops', 'ops'],
    ]);
    expect(s.activeId).toBe('w1');
    expect(run({ type: 'open', spec: notepad }).windows[0]?.params).toEqual({});
  });

  test('never opens bigger than the viewport or smaller than the min size', () => {
    const big = { ...notepad, defaultSize: { width: 5000, height: 5000 } };
    const small = { ...notepad, defaultSize: { width: 10, height: 10 } };
    const state = run({ type: 'open', spec: big }, { type: 'open', spec: small });

    const bigRect = win(state, 'w1').rect;
    expect(bigRect.x + bigRect.width).toBeLessThanOrEqual(viewport.width);
    expect(bigRect.y + bigRect.height).toBeLessThanOrEqual(viewport.height);
    expect(win(state, 'w2').rect).toMatchObject(MIN_SIZE);
  });
});

describe('focus and z-order', () => {
  test('focusing a back window brings it to the front and keeps the others in order', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'open', spec: notepad },
      { type: 'open', spec: notepad },
      { type: 'focus', id: 'w1' },
    );

    expect(stackOrder(state)).toEqual(['w2', 'w3', 'w1']);
    expect(state.activeId).toBe('w1');
  });

  test('focusing the active front window changes nothing', () => {
    const before = run({ type: 'open', spec: notepad });

    expect(wmReducer(before, { type: 'focus', id: 'w1' })).toBe(before);
  });

  test('focusing an unknown window changes nothing', () => {
    const before = run({ type: 'open', spec: notepad });

    expect(wmReducer(before, { type: 'focus', id: 'nope' })).toBe(before);
  });
});

describe('move', () => {
  test('moves a window', () => {
    const state = run({ type: 'open', spec: notepad }, { type: 'move', id: 'w1', x: 300, y: 200 });

    expect(win(state, 'w1').rect).toMatchObject({ x: 300, y: 200 });
  });

  test('cannot be dragged fully off screen in any direction', () => {
    const left = run({ type: 'open', spec: notepad }, { type: 'move', id: 'w1', x: -9999, y: -50 });
    const right = run(
      { type: 'open', spec: notepad },
      { type: 'move', id: 'w1', x: 9999, y: 9999 },
    );

    const l = win(left, 'w1').rect;
    expect(l.x + l.width).toBe(KEEP_VISIBLE_LEFT + TITLE_BAR_CONTROLS_WIDTH);
    expect(l.y).toBe(0);
    const r = win(right, 'w1').rect;
    expect(r.x).toBe(viewport.width - KEEP_VISIBLE);
    expect(r.y).toBe(viewport.height - TITLE_BAR_HEIGHT);
  });

  test('off the left edge, a draggable part of the title bar stays visible besides the buttons', () => {
    const wide = { ...notepad, defaultSize: { width: 520, height: 320 } };
    const state = run(
      { type: 'open', spec: wide },
      { type: 'move', id: 'w1', x: -456, y: 100 },
      { type: 'toggleMaximize', id: 'w1' },
      { type: 'toggleMaximize', id: 'w1' },
    );

    const r = win(state, 'w1').rect;
    expect(r.x).toBe(KEEP_VISIBLE_LEFT + TITLE_BAR_CONTROLS_WIDTH - 520);
    // Visible width minus the buttons leaves at least KEEP_VISIBLE_LEFT px to grab.
    expect(r.x + r.width - TITLE_BAR_CONTROLS_WIDTH).toBeGreaterThanOrEqual(KEEP_VISIBLE_LEFT);
  });

  test('a window narrower than the left keep-visible part cannot go off the left edge', () => {
    const narrow = { ...notepad, defaultSize: { width: 200, height: 200 } };
    const state = run({ type: 'open', spec: narrow }, { type: 'move', id: 'w1', x: -100, y: 0 });

    expect(win(state, 'w1').rect.x).toBe(0);
  });

  test('a maximised window does not move', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'toggleMaximize', id: 'w1' },
      { type: 'move', id: 'w1', x: 300, y: 200 },
    );

    expect(win(state, 'w1').rect).toMatchObject({ x: 96, y: 24 });
  });
});

describe('resize', () => {
  test('resizes but never below the min size', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'resize', id: 'w1', rect: { x: 24, y: 24, width: 50, height: 40 } },
    );

    expect(win(state, 'w1').rect).toMatchObject(MIN_SIZE);
  });

  test('an app can ask for a bigger min size', () => {
    const spec = { ...notepad, minSize: { width: 300, height: 200 } };
    const state = run(
      { type: 'open', spec },
      { type: 'resize', id: 'w1', rect: { x: 24, y: 24, width: 50, height: 40 } },
    );

    expect(win(state, 'w1').rect).toMatchObject({ width: 300, height: 200 });
  });

  test('dragging the left or top edge keeps the opposite edge in place, also at min size', () => {
    const start = { x: 100, y: 100, width: 400, height: 300 };

    expect(resizeRect(start, 'w', -50, 0, MIN_SIZE)).toEqual({ ...start, x: 50, width: 450 });
    expect(resizeRect(start, 'nw', 1000, 1000, MIN_SIZE)).toEqual({
      x: 500 - MIN_SIZE.width,
      y: 400 - MIN_SIZE.height,
      ...MIN_SIZE,
    });
    expect(resizeRect(start, 'se', 20, 10, MIN_SIZE)).toEqual({
      ...start,
      width: 420,
      height: 310,
    });
  });

  test('the top edge cannot be dragged above the screen', () => {
    const start = { x: 100, y: 100, width: 400, height: 300 };

    expect(resizeRect(start, 'n', 0, -500, MIN_SIZE)).toEqual({ ...start, y: 0, height: 400 });
  });
});

describe('minimise', () => {
  test('hides the window and activates the next window in front', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'open', spec: notepad },
      { type: 'minimize', id: 'w2' },
    );

    expect(win(state, 'w2').minimized).toBe(true);
    expect(state.activeId).toBe('w1');
  });

  test('focusing a minimised window restores it', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'minimize', id: 'w1' },
      { type: 'focus', id: 'w1' },
    );

    expect(win(state, 'w1').minimized).toBe(false);
    expect(state.activeId).toBe('w1');
  });

  test('minimising the only window leaves nothing active', () => {
    const state = run({ type: 'open', spec: notepad }, { type: 'minimize', id: 'w1' });

    expect(state.activeId).toBeNull();
  });
});

describe('maximise and restore', () => {
  test('maximise fills the viewport, restore brings back the old rect', () => {
    const maxed = run(
      { type: 'open', spec: notepad },
      { type: 'move', id: 'w1', x: 300, y: 200 },
      { type: 'toggleMaximize', id: 'w1' },
    );
    const restored = wmReducer(maxed, { type: 'toggleMaximize', id: 'w1' });

    expect(displayRect(win(maxed, 'w1'), viewport)).toEqual({ x: 0, y: 0, ...viewport });
    expect(displayRect(win(restored, 'w1'), viewport)).toEqual({
      x: 300,
      y: 200,
      width: 480,
      height: 320,
    });
  });

  test('maximising a back window also brings it to the front', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'open', spec: notepad },
      { type: 'toggleMaximize', id: 'w1' },
    );

    expect(stackOrder(state)).toEqual(['w2', 'w1']);
    expect(state.activeId).toBe('w1');
  });
});

describe('close', () => {
  test('removes the window and activates the next window in front', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'open', spec: notepad },
      { type: 'open', spec: notepad },
      { type: 'focus', id: 'w2' },
      { type: 'close', id: 'w2' },
    );

    expect(state.windows.map((w) => w.id)).toEqual(['w1', 'w3']);
    expect(state.activeId).toBe('w3');
  });

  test('closing a back window keeps the active one', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'open', spec: notepad },
      { type: 'close', id: 'w1' },
    );

    expect(state.activeId).toBe('w2');
  });

  test('a closed single-instance app opens a fresh window next time', () => {
    const state = run(
      { type: 'open', spec: about },
      { type: 'close', id: 'w1' },
      { type: 'open', spec: about },
    );

    expect(state.windows.map((w) => w.id)).toEqual(['w2']);
  });
});

describe('set title', () => {
  test('renames one window and keeps its label unique', () => {
    const state = run(
      { type: 'open', spec: { ...notepad, title: 'Plan · coder' } },
      { type: 'open', spec: { ...notepad, title: 'New chat · coder' } },
      { type: 'setTitle', id: 'w2', title: 'Plan · coder' },
    );

    expect(win(state, 'w2')).toMatchObject({ title: 'Plan · coder', label: 'Plan · coder (2)' });
    expect(win(state, 'w1').label).toBe('Plan · coder');
  });

  test('a title tail is part of the label and kept when only the title changes', () => {
    const state = run(
      { type: 'open', spec: { ...notepad, title: 'New chat', titleTail: ' · coder' } },
      { type: 'setTitle', id: 'w1', title: 'Plan' },
    );

    expect(win(state, 'w1')).toMatchObject({
      title: 'Plan',
      titleTail: ' · coder',
      label: 'Plan · coder',
    });
    expect(
      wmReducer(state, { type: 'setTitle', id: 'w1', title: 'Plan', titleTail: ' · coder' }),
    ).toBe(state);
  });

  test('the same title or an unknown window changes nothing', () => {
    const before = run({ type: 'open', spec: notepad });
    expect(wmReducer(before, { type: 'setTitle', id: 'w1', title: 'Notepad' })).toBe(before);
    expect(wmReducer(before, { type: 'setTitle', id: 'w9', title: 'X' })).toBe(before);
  });
});

describe('viewport changes', () => {
  test('a smaller viewport pulls windows back so they stay reachable', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'move', id: 'w1', x: 1000, y: 700 },
      { type: 'setViewport', viewport: { width: 640, height: 480 } },
    );

    const r = win(state, 'w1').rect;
    expect(r.x).toBe(640 - KEEP_VISIBLE);
    expect(r.y).toBe(480 - TITLE_BAR_HEIGHT);
  });
});

describe('taskbar button', () => {
  test('focuses a back window and brings it to the front', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'open', spec: about },
      {
        type: 'taskbarClick',
        id: 'w1',
      },
    );
    expect(state.activeId).toBe('w1');
    expect(stackOrder(state)).toEqual(['w2', 'w1']);
  });

  test('minimises the active window and activates the next one', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'open', spec: about },
      {
        type: 'taskbarClick',
        id: 'w2',
      },
    );
    expect(win(state, 'w2').minimized).toBe(true);
    expect(state.activeId).toBe('w1');
  });

  test('restores a minimised window and makes it active', () => {
    const state = run(
      { type: 'open', spec: notepad },
      { type: 'taskbarClick', id: 'w1' },
      { type: 'taskbarClick', id: 'w1' },
    );
    expect(win(state, 'w1').minimized).toBe(false);
    expect(state.activeId).toBe('w1');
  });

  test('an unknown window changes nothing', () => {
    const before = run({ type: 'open', spec: notepad });
    expect(wmReducer(before, { type: 'taskbarClick', id: 'nope' })).toBe(before);
  });
});

describe('desktop area', () => {
  test('maximise fills the area the shell reports (above the taskbar), not more', () => {
    const area = { width: 1280, height: 770 };
    const state = run(
      { type: 'setViewport', viewport: area },
      { type: 'open', spec: notepad },
      { type: 'toggleMaximize', id: 'w1' },
    );
    expect(displayRect(win(state, 'w1'), state.viewport)).toEqual({ x: 0, y: 0, ...area });
  });

  test('a window cannot be dragged below the area (under the taskbar)', () => {
    const state = run(
      { type: 'setViewport', viewport: { width: 1280, height: 770 } },
      { type: 'open', spec: notepad },
      { type: 'move', id: 'w1', x: 100, y: 5000 },
    );
    expect(win(state, 'w1').rect.y).toBe(770 - TITLE_BAR_HEIGHT);
  });

  test('the same size again keeps the state object (no re-render loop)', () => {
    const before = run({ type: 'open', spec: notepad });
    expect(wmReducer(before, { type: 'setViewport', viewport: { ...viewport } })).toBe(before);
  });
});

describe('restore (#82)', () => {
  const saved = (over: Partial<RestoreSpec> & Pick<RestoreSpec, 'z'>): RestoreSpec => ({
    ...notepad,
    rect: { x: 300, y: 200, width: 480, height: 320 },
    minimized: false,
    maximized: false,
    active: false,
    ...over,
  });

  test('puts windows back with their geometry, stacking, min/max state and focus', () => {
    const state = run({
      type: 'restore',
      windows: [
        saved({ z: 7, rect: { x: 10, y: 20, width: 500, height: 400 } }),
        saved({ ...about, z: 3, maximized: true, rect: { x: 50, y: 60, width: 420, height: 310 } }),
        saved({ z: 12, minimized: true }),
        saved({
          z: 9,
          active: true,
          title: 'Notes',
          rect: { x: 600, y: 300, width: 300, height: 200 },
        }),
      ],
    });
    // Opening order kept (stable DOM), new ids.
    expect(state.windows.map((w) => [w.id, w.title])).toEqual([
      ['w1', 'Notepad'],
      ['w2', 'About'],
      ['w3', 'Notepad'],
      ['w4', 'Notes'],
    ]);
    expect(state.windows.map((w) => w.label)).toEqual(['Notepad', 'About', 'Notepad (2)', 'Notes']);
    expect(win(state, 'w1').rect).toEqual({ x: 10, y: 20, width: 500, height: 400 });
    expect(win(state, 'w4').rect).toEqual({ x: 600, y: 300, width: 300, height: 200 });
    // Maximised keeps its normal rect for later.
    expect(win(state, 'w2')).toMatchObject({ maximized: true, minimized: false });
    expect(win(state, 'w2').rect).toEqual({ x: 50, y: 60, width: 420, height: 310 });
    expect(win(state, 'w3').minimized).toBe(true);
    // Back to front as saved, the focused one in front of all and active.
    expect(stackOrder(state)).toEqual(['w2', 'w1', 'w3', 'w4']);
    expect(state.activeId).toBe('w4');
    // Later windows go on top.
    const next = wmReducer(state, { type: 'open', spec: notepad });
    expect(stackOrder(next).at(-1)).toBe('w5');
    expect(next.activeId).toBe('w5');
  });

  test('with no saved focus (or a minimised one), the top visible window is active', () => {
    const state = run({
      type: 'restore',
      windows: [saved({ z: 1 }), saved({ z: 2 }), saved({ z: 3, minimized: true, active: true })],
    });
    expect(state.activeId).toBe('w2');
  });

  test('nothing saved changes nothing', () => {
    const before = run();
    expect(wmReducer(before, { type: 'restore', windows: [] })).toBe(before);
  });

  test('a second single-instance window or a repeated key is left out', () => {
    const state = run({
      type: 'restore',
      windows: [
        saved({ ...about, z: 1 }),
        saved({ ...about, z: 2 }),
        saved({ z: 3, key: 'chat-1' }),
        saved({ z: 4, key: 'chat-1' }),
        saved({ z: 5, key: 'chat-2' }),
      ],
    });
    expect(state.windows.map((w) => [w.appId, w.key])).toEqual([
      ['about', undefined],
      ['notepad', 'chat-1'],
      ['notepad', 'chat-2'],
    ]);
  });

  test('a window off a smaller screen is pulled back fully on-screen, shrunk to fit', () => {
    const small = { width: 800, height: 600 };
    const actions: WmAction[] = [
      { type: 'setViewport', viewport: small },
      {
        type: 'restore',
        windows: [
          // Was on a bigger screen to the right and below.
          saved({ z: 1, rect: { x: 1500, y: 900, width: 500, height: 400 } }),
          // Bigger than this screen.
          saved({ z: 2, rect: { x: 40, y: 30, width: 1600, height: 1000 } }),
          // Off the left and top edges.
          saved({ z: 3, rect: { x: -300, y: -50, width: 400, height: 300 } }),
          // Fits: stays exactly where it was.
          saved({ z: 4, rect: { x: 100, y: 100, width: 300, height: 200 } }),
        ],
      },
    ];
    const state = actions.reduce(wmReducer, initialState(viewport));
    expect(state.windows.map((w) => w.rect)).toEqual([
      { x: 300, y: 200, width: 500, height: 400 },
      { x: 0, y: 0, width: 800, height: 600 },
      { x: 0, y: 0, width: 400, height: 300 },
      { x: 100, y: 100, width: 300, height: 200 },
    ]);
  });

  test('fitting never shrinks below the minimum size', () => {
    const tiny = { width: 150, height: 100 };
    expect(fitOnScreen({ x: 50, y: 50, width: 400, height: 300 }, MIN_SIZE, tiny)).toEqual({
      x: 0,
      y: 0,
      width: MIN_SIZE.width,
      height: MIN_SIZE.height,
    });
  });
});

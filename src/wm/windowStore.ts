/**
 * Window manager state: one pure reducer, no DOM. The provider feeds it the
 * viewport size, so every rule (min size, "not fully off screen") is testable.
 */

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

/** What the store needs to know about an app to open a window for it. */
export interface WindowSpec {
  appId: string;
  title: string;
  /** Shown after the title and never cut off by a long one (e.g. " · coder" after a chat
   * title, wireframe 05). Part of the accessible name. */
  titleTail?: string;
  defaultSize: Size;
  minSize?: Size;
  singleInstance?: boolean;
  /** One window per key: opening the same app with the same key focuses that window
   * (e.g. one agent window per profile). */
  key?: string;
  /** Data the app's component gets (e.g. which profile an agent window shows). */
  params?: Readonly<Record<string, string>>;
  /** An XP dialog window (`AppDefinition.dialog`): never resized or maximised. */
  dialog?: boolean;
}

export interface WindowState {
  id: string;
  appId: string;
  title: string;
  titleTail?: string;
  key?: string;
  params: Readonly<Record<string, string>>;
  /** Unique accessible name: the title, plus " (2)", " (3)"... for repeat instances. */
  label: string;
  /** Normal (restored) position and size; kept while maximised. */
  rect: Rect;
  minSize: Size;
  minimized: boolean;
  maximized: boolean;
  /** Stacking order: higher is in front. */
  z: number;
  /** An XP dialog (Display Properties): only ✕, fixed size, never maximised (#138). */
  dialog?: true;
  /** System menu ▸ Move is running (keyboard move): where the window was when it began,
   * so Esc can put it back. */
  moveFrom?: Rect;
}

export interface WmState {
  /** In opening order (stable, so the DOM never reorders). */
  windows: WindowState[];
  activeId: string | null;
  viewport: Size;
  nextId: number;
  nextZ: number;
}

export type WmAction =
  | { type: 'open'; spec: WindowSpec }
  | { type: 'focus'; id: string }
  | { type: 'move'; id: string; x: number; y: number }
  | { type: 'resize'; id: string; rect: Rect }
  | { type: 'minimize'; id: string }
  | { type: 'toggleMaximize'; id: string }
  | { type: 'close'; id: string }
  /** The app's content changed its name (e.g. Hermes titled a new chat). */
  | { type: 'setTitle'; id: string; title: string; titleTail?: string }
  /** Taskbar button: focus the window, or minimise it if it is already the active one. */
  | { type: 'taskbarClick'; id: string }
  /** System menu ▸ Move: the arrow keys move the window until Enter (keep) or Esc (back). */
  | { type: 'keyMoveStart'; id: string }
  | { type: 'keyMoveEnd'; id: string; cancel: boolean }
  | { type: 'setViewport'; viewport: Size }
  /** The desktop as it was saved (#82): replaces every window, once, when the desktop starts. */
  | { type: 'restore'; windows: readonly RestoreSpec[] };

/** A saved window to put back (#82): what to open, where, and in which state. */
export interface RestoreSpec extends WindowSpec {
  rect: Rect;
  minimized: boolean;
  maximized: boolean;
  /** Saved stacking order: only the order counts (higher is in front). */
  z: number;
  /** It had focus when the desktop was saved. */
  active: boolean;
}

/** Smallest size any window can be resized to (apps may ask for more). */
export const MIN_SIZE: Size = { width: 200, height: 120 };
/** Part of a window's width that must stay on screen. */
export const KEEP_VISIBLE = 64;
/** Draggable title bar that must stay on screen when a window goes off the left edge. */
export const KEEP_VISIBLE_LEFT = 140;
/** Width of the Minimize/Maximize/Close buttons at the right end of the title bar. */
export const TITLE_BAR_CONTROLS_WIDTH = 80;
/** Height of the title bar; it must stay reachable so the window can be dragged back. */
export const TITLE_BAR_HEIGHT = 30;
/** New windows start right of the desktop icon column (6 px padding + 76 px icon). */
const CASCADE_LEFT = 96;
const CASCADE_TOP = 24;
const CASCADE_STEP = 24;
const CASCADE_STEPS = 8;

export function initialState(viewport: Size): WmState {
  return { windows: [], activeId: null, viewport, nextId: 1, nextZ: 1 };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * Keeps the title bar reachable: the whole bar height, KEEP_VISIBLE px across on the
 * right, and on the left KEEP_VISIBLE_LEFT px of draggable bar besides the buttons.
 */
export function clampPosition(rect: Rect, viewport: Size): Rect {
  const keep = Math.min(KEEP_VISIBLE, rect.width);
  const minX = Math.min(0, KEEP_VISIBLE_LEFT + TITLE_BAR_CONTROLS_WIDTH - rect.width);
  return {
    ...rect,
    x: clamp(rect.x, minX, viewport.width - keep),
    y: clamp(rect.y, 0, viewport.height - TITLE_BAR_HEIGHT),
  };
}

/**
 * A saved window on today's screen (#82): no bigger than the screen (shrunk if needed, never
 * below its minimum size) and moved just enough to be fully on it, so its title bar is too.
 * A window that is already fully on-screen stays exactly where it was.
 */
export function fitOnScreen(rect: Rect, minSize: Size, viewport: Size): Rect {
  const width = clamp(rect.width, minSize.width, viewport.width);
  const height = clamp(rect.height, minSize.height, viewport.height);
  return {
    width,
    height,
    x: clamp(rect.x, 0, viewport.width - width),
    y: clamp(rect.y, 0, viewport.height - height),
  };
}

function minSizeOf(spec: WindowSpec): Size {
  return {
    width: Math.max(MIN_SIZE.width, spec.minSize?.width ?? 0),
    height: Math.max(MIN_SIZE.height, spec.minSize?.height ?? 0),
  };
}

/**
 * Puts the saved windows back: same opening order, geometry (fitted to the screen), stacking
 * and min/max state; the one that had focus is in front and active. A second window for a
 * single-instance app or an already used key (only in a hand-edited save) is left out.
 */
function restore(state: WmState, specs: readonly RestoreSpec[]): WmState {
  const kept: RestoreSpec[] = [];
  for (const spec of specs) {
    const twin = kept.some(
      (k) =>
        k.appId === spec.appId &&
        (spec.singleInstance || (spec.key !== undefined && k.key === spec.key)),
    );
    if (!twin) kept.push(spec);
  }
  if (kept.length === 0) return state;
  const focused = kept.find((s) => s.active && !s.minimized);
  // Back to front by the saved order; the focused window goes in front of all.
  const stack = [...kept].sort((a, b) => a.z - b.z).filter((s) => s !== focused);
  if (focused) stack.push(focused);
  const windows: WindowState[] = [];
  let activeId: string | null = null;
  kept.forEach((spec, i) => {
    const minSize = minSizeOf(spec);
    const win: WindowState = {
      id: `w${state.nextId + i}`,
      appId: spec.appId,
      title: spec.title,
      ...(spec.titleTail ? { titleTail: spec.titleTail } : {}),
      key: spec.key,
      params: spec.params ?? {},
      label: uniqueLabel(windows, spec.title + (spec.titleTail ?? '')),
      rect: fitOnScreen(spec.rect, minSize, state.viewport),
      minSize,
      minimized: spec.minimized,
      maximized: spec.maximized && !spec.dialog,
      z: stack.indexOf(spec) + 1,
      ...(spec.dialog ? { dialog: true as const } : {}),
    };
    if (spec === focused) activeId = win.id;
    windows.push(win);
  });
  return {
    ...state,
    windows,
    activeId: activeId ?? topVisible(windows),
    nextId: state.nextId + kept.length,
    nextZ: kept.length + 1,
  };
}

function uniqueLabel(windows: WindowState[], title: string): string {
  const used = new Set(windows.map((w) => w.label));
  if (!used.has(title)) return title;
  let n = 2;
  while (used.has(`${title} (${n})`)) n++;
  return `${title} (${n})`;
}

function withMinSize(rect: Rect, minSize: Size): Rect {
  return {
    ...rect,
    width: Math.max(rect.width, minSize.width),
    height: Math.max(rect.height, minSize.height),
  };
}

/** Which edges a resize handle moves: any mix of n, s, e, w. */
export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * New rect for dragging `edge` by (dx, dy) from `start`. The opposite edge stays put,
 * also when the min size stops the drag, and the top edge never goes above the screen.
 */
export function resizeRect(start: Rect, edge: Edge, dx: number, dy: number, minSize: Size): Rect {
  let { x, y, width, height } = start;
  if (edge.includes('e')) width = Math.max(minSize.width, start.width + dx);
  if (edge.includes('s')) height = Math.max(minSize.height, start.height + dy);
  if (edge.includes('w')) {
    const right = start.x + start.width;
    x = Math.min(start.x + dx, right - minSize.width);
    width = right - x;
  }
  if (edge.includes('n')) {
    const bottom = start.y + start.height;
    y = clamp(start.y + dy, 0, bottom - minSize.height);
    height = bottom - y;
  }
  return { x, y, width, height };
}

/** Where and how big a window is drawn right now (maximised fills the viewport). */
export function displayRect(win: WindowState, viewport: Size): Rect {
  return win.maximized ? { x: 0, y: 0, ...viewport } : win.rect;
}

/** Window ids from back to front. */
export function stackOrder(state: WmState): string[] {
  return [...state.windows].sort((a, b) => a.z - b.z).map((w) => w.id);
}

function topVisible(windows: WindowState[]): string | null {
  let top: WindowState | null = null;
  for (const w of windows) {
    if (!w.minimized && (!top || w.z > top.z)) top = w;
  }
  return top?.id ?? null;
}

function update(state: WmState, id: string, change: (w: WindowState) => WindowState): WmState {
  const windows = state.windows.map((w) => (w.id === id ? change(w) : w));
  return { ...state, windows };
}

function focus(state: WmState, id: string): WmState {
  const win = state.windows.find((w) => w.id === id);
  if (!win) return state;
  const isTop = win.z === state.nextZ - 1;
  if (state.activeId === id && isTop && !win.minimized) return state;
  const next = update(state, id, (w) => ({
    ...w,
    minimized: false,
    z: isTop ? w.z : state.nextZ,
  }));
  return { ...next, activeId: id, nextZ: isTop ? state.nextZ : state.nextZ + 1 };
}

function open(state: WmState, spec: WindowSpec): WmState {
  if (spec.singleInstance) {
    const existing = state.windows.find((w) => w.appId === spec.appId);
    if (existing) return focus(state, existing.id);
  }
  if (spec.key !== undefined) {
    const existing = state.windows.find((w) => w.appId === spec.appId && w.key === spec.key);
    if (existing) return focus(state, existing.id);
  }
  const { viewport } = state;
  const minSize = minSizeOf(spec);
  const step = (state.windows.length % CASCADE_STEPS) * CASCADE_STEP;
  const x = CASCADE_LEFT + step;
  const y = CASCADE_TOP + step;
  const size = withMinSize(
    {
      x: 0,
      y: 0,
      width: Math.min(spec.defaultSize.width, viewport.width - x),
      height: Math.min(spec.defaultSize.height, viewport.height - y),
    },
    minSize,
  );
  const rect = clampPosition({ ...size, x, y }, viewport);
  const win: WindowState = {
    id: `w${state.nextId}`,
    appId: spec.appId,
    title: spec.title,
    ...(spec.titleTail ? { titleTail: spec.titleTail } : {}),
    key: spec.key,
    params: spec.params ?? {},
    label: uniqueLabel(state.windows, spec.title + (spec.titleTail ?? '')),
    rect,
    minSize,
    minimized: false,
    maximized: false,
    z: state.nextZ,
    ...(spec.dialog ? { dialog: true as const } : {}),
  };
  return {
    ...state,
    windows: [...state.windows, win],
    activeId: win.id,
    nextId: state.nextId + 1,
    nextZ: state.nextZ + 1,
  };
}

export function wmReducer(state: WmState, action: WmAction): WmState {
  switch (action.type) {
    case 'open':
      return open(state, action.spec);
    case 'focus':
      return focus(state, action.id);
    case 'move':
      return update(state, action.id, (w) =>
        w.maximized
          ? w
          : { ...w, rect: clampPosition({ ...w.rect, x: action.x, y: action.y }, state.viewport) },
      );
    case 'resize':
      return update(state, action.id, (w) =>
        w.maximized || w.dialog
          ? w
          : { ...w, rect: clampPosition(withMinSize(action.rect, w.minSize), state.viewport) },
      );
    case 'minimize': {
      const next = update(state, action.id, (w) => ({ ...w, minimized: true }));
      return state.activeId === action.id ? { ...next, activeId: topVisible(next.windows) } : next;
    }
    case 'toggleMaximize': {
      if (state.windows.find((w) => w.id === action.id)?.dialog) return state;
      const next = update(state, action.id, (w) => ({ ...w, maximized: !w.maximized }));
      return focus(next, action.id);
    }
    case 'setTitle': {
      const win = state.windows.find((w) => w.id === action.id);
      const tail = action.titleTail ?? win?.titleTail;
      if (!win || (win.title === action.title && win.titleTail === tail)) return state;
      const others = state.windows.filter((w) => w.id !== action.id);
      return update(state, action.id, (w) => ({
        ...w,
        title: action.title,
        ...(tail ? { titleTail: tail } : {}),
        label: uniqueLabel(others, action.title + (tail ?? '')),
      }));
    }
    case 'close': {
      const windows = state.windows.filter((w) => w.id !== action.id);
      const activeId = state.activeId === action.id ? topVisible(windows) : state.activeId;
      return { ...state, windows, activeId };
    }
    case 'taskbarClick': {
      const win = state.windows.find((w) => w.id === action.id);
      if (!win) return state;
      return state.activeId === win.id && !win.minimized
        ? wmReducer(state, { type: 'minimize', id: win.id })
        : focus(state, win.id);
    }
    case 'keyMoveStart': {
      const win = state.windows.find((w) => w.id === action.id);
      if (!win || win.maximized) return state;
      return focus(
        update(state, action.id, (w) => ({ ...w, moveFrom: w.rect })),
        action.id,
      );
    }
    case 'keyMoveEnd':
      return update(state, action.id, (w) => {
        if (!w.moveFrom) return w;
        const { moveFrom, ...rest } = w;
        return action.cancel ? { ...rest, rect: moveFrom } : rest;
      });
    case 'restore':
      return restore(state, action.windows);
    case 'setViewport':
      if (
        action.viewport.width === state.viewport.width &&
        action.viewport.height === state.viewport.height
      ) {
        return state;
      }
      return {
        ...state,
        viewport: action.viewport,
        windows: state.windows.map((w) => ({ ...w, rect: clampPosition(w.rect, action.viewport) })),
      };
  }
}

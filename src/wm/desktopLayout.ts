/**
 * The saved desktop (#82): which windows were open, where, and in which state, so the next
 * start puts them back. One versioned localStorage key, like Wingy's announced list.
 *
 * Only what reopening needs is kept: the app, its window key and params (ids such as profile,
 * session id, project folder, cwd), the title, geometry, stacking, min/max and focus. Never a
 * message, tool output or anything read from Hermes's files. A value that is not exactly this
 * shape (corrupt, hand-edited, an older format) is ignored: the desktop starts empty.
 */
import type { AppDefinition } from '../apps/types';
import type { Rect, RestoreSpec, WmState } from './windowStore';

/** The localStorage key with the saved desktop. */
export const LAYOUT_KEY = 'engine-xp.desktop';
/** Format of the saved value; any other version is ignored. */
export const LAYOUT_VERSION = 1;

/** Params that describe one moment, not what the window shows: never saved. `fresh` = a chat
 * just made with `session/new` (a restored chat must replay its history); `restored` is set
 * by the restore itself; `model` = the agent's model as the profile list showed it when the
 * window opened (a restored agent window asks Hermes again, so it never shows a stale one). */
const MOMENT_PARAMS = new Set(['fresh', 'restored', 'model']);

/** Param a restored window gets, so its app can tell (a restored chat shows a failed load in
 * its window only, not as one error dialog per chat at start). */
export const RESTORED_PARAM = 'restored';

export interface SavedWindow {
  appId: string;
  title: string;
  titleTail?: string;
  key?: string;
  params: Record<string, string>;
  rect: Rect;
  minimized: boolean;
  maximized: boolean;
  z: number;
}

export interface SavedLayout {
  v: typeof LAYOUT_VERSION;
  /** In opening order. */
  windows: SavedWindow[];
  /** Index in `windows` of the window that had focus. */
  active: number | null;
}

/** The value to save for the current windows. */
export function layoutOf(state: WmState): SavedLayout {
  const windows = state.windows.map((w): SavedWindow => {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(w.params)) if (!MOMENT_PARAMS.has(k)) params[k] = v;
    return {
      appId: w.appId,
      title: w.title,
      ...(w.titleTail ? { titleTail: w.titleTail } : {}),
      ...(w.key !== undefined ? { key: w.key } : {}),
      params,
      rect: { x: w.rect.x, y: w.rect.y, width: w.rect.width, height: w.rect.height },
      minimized: w.minimized,
      maximized: w.maximized,
      z: w.z,
    };
  });
  const active = state.windows.findIndex((w) => w.id === state.activeId);
  return { v: LAYOUT_VERSION, windows, active: active < 0 ? null : active };
}

/** Apps renamed since a layout may have been saved: old app id -> its id and window title now.
 * Mapped once on load; the next save writes the new id (#148: Clippy became Wingy). */
const RENAMED_APPS: Readonly<Record<string, { appId: string; title: string }>> = {
  clippy: { appId: 'assistant', title: 'Wingy' },
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function parseWindow(v: unknown): SavedWindow | null {
  if (!isObject(v)) return null;
  const { appId, title, titleTail, key, params, rect, minimized, maximized, z } = v;
  if (!isStr(appId) || !isStr(title) || !isNum(z)) return null;
  if (titleTail !== undefined && !isStr(titleTail)) return null;
  if (key !== undefined && !isStr(key)) return null;
  if (typeof minimized !== 'boolean' || typeof maximized !== 'boolean') return null;
  if (!isObject(params) || !Object.values(params).every(isStr)) return null;
  if (!isObject(rect)) return null;
  const { x, y, width, height } = rect;
  if (!isNum(x) || !isNum(y) || !isNum(width) || !isNum(height)) return null;
  const renamed = RENAMED_APPS[appId];
  return {
    appId: renamed?.appId ?? appId,
    title: renamed?.title ?? title,
    ...(titleTail !== undefined ? { titleTail } : {}),
    ...(key !== undefined ? { key } : {}),
    params: params as Record<string, string>,
    rect: { x, y, width, height },
    minimized,
    maximized,
    z,
  };
}

/** The saved value, or `null` when it is missing, corrupt or of another format. */
export function parseLayout(raw: string | null): SavedLayout | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(value) || value.v !== LAYOUT_VERSION || !Array.isArray(value.windows)) return null;
  const windows: SavedWindow[] = [];
  for (const w of value.windows as unknown[]) {
    const parsed = parseWindow(w);
    if (!parsed) return null;
    windows.push(parsed);
  }
  const { active } = value;
  if (active !== null && !(Number.isInteger(active) && isNum(active))) return null;
  return { v: LAYOUT_VERSION, windows, active };
}

/** What to put back: saved windows of apps that still exist, with their app's sizes. */
export function restoreSpecs(layout: SavedLayout, apps: readonly AppDefinition[]): RestoreSpec[] {
  const specs: RestoreSpec[] = [];
  layout.windows.forEach((w, i) => {
    const app = apps.find((a) => a.id === w.appId);
    if (!app) return;
    specs.push({
      appId: app.id,
      title: w.title,
      ...(w.titleTail ? { titleTail: w.titleTail } : {}),
      ...(w.key !== undefined ? { key: w.key } : {}),
      params: { ...w.params, [RESTORED_PARAM]: '1' },
      defaultSize: app.defaultSize,
      ...(app.minSize ? { minSize: app.minSize } : {}),
      ...(app.singleInstance ? { singleInstance: true } : {}),
      ...(app.dialog ? { dialog: true } : {}),
      rect: w.rect,
      minimized: w.minimized,
      maximized: w.maximized,
      z: w.z,
      active: layout.active === i,
    });
  });
  return specs;
}

/** The saved desktop's windows ([] when nothing usable is saved). Never throws. */
export function readLayout(apps: readonly AppDefinition[]): RestoreSpec[] {
  try {
    const layout = parseLayout(localStorage.getItem(LAYOUT_KEY));
    return layout ? restoreSpecs(layout, apps) : [];
  } catch {
    return [];
  }
}

/** Saves the current windows. A full or blocked storage loses only this save. */
export function writeLayout(state: WmState): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layoutOf(state)));
  } catch {
    // Nothing to do: the desktop keeps working, the next save tries again.
  }
}

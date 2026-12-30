import { createContext } from 'react';
import { clampPosition, resizeRect, type Edge, type Rect, type Size } from './windowStore';

/**
 * What an owned dialog (#214) needs to know about its owner: a WM window (Skills) or another
 * owned dialog (Properties, for the install check opened from it). Owned dialogs are drawn on
 * the desktop layer, not inside the owner, so they can be moved anywhere; they are no WM
 * windows (no taskbar button, not saved with the desktop).
 */
export interface DialogOwnerInfo {
  /** Where the owner is on the desktop layer right now. */
  rect: Rect;
  /** The owner window's stacking order: owned dialogs sit just above it. */
  z: number;
  /** The owner window is minimised: its dialogs are hidden with it. */
  hidden: boolean;
  /** The owner window is the active one (else the dialog's title bar is the pale one). */
  active: boolean;
  /** The desktop work area (the WM layer's size). */
  viewport: Size;
  /** Class for the dialog's layer, so the owner's styles (font, colours) reach it. */
  layerClass: string;
  /** The WM layer (`.wm-layer`) the dialog is drawn into. */
  layer: HTMLElement;
  /** Owner is an owned dialog: puts the focus back where it was in it (used when a dialog
   * opened from it closes and the focus fell to the page, e.g. WebKit doesn't focus a clicked
   * button, so there was no opener to return to). */
  refocus?: () => void;
}

/** null = no window manager around (single-component tests): the dialog is drawn in place. */
export const DialogOwnerContext = createContext<DialogOwnerInfo | null>(null);

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(n, lo), Math.max(lo, hi));
}

/** No bigger than the work area. */
export function fitSize(size: Size, viewport: Size): Size {
  return {
    width: Math.min(size.width, viewport.width),
    height: Math.min(size.height, viewport.height),
  };
}

/** Centred over the owner, moved just enough to be fully on the work area (when it fits). */
export function centreOver(owner: Rect, size: Size, viewport: Size): Rect {
  const { width, height } = fitSize(size, viewport);
  return {
    width,
    height,
    x: clamp(Math.round(owner.x + (owner.width - width) / 2), 0, viewport.width - width),
    y: clamp(Math.round(owner.y + (owner.height - height) / 2), 0, viewport.height - height),
  };
}

/** Dragging `edge` by (dx, dy): the window rule (`resizeRect`, opposite edge stays put, min
 * size), at most the work area, title bar kept reachable (`clampPosition`). */
export function resizeOwned(
  start: Rect,
  edge: Edge,
  dx: number,
  dy: number,
  minSize: Size,
  viewport: Size,
): Rect {
  let { x, y, width, height } = resizeRect(start, edge, dx, dy, minSize);
  if (width > viewport.width) {
    if (edge.includes('w')) x += width - viewport.width;
    width = viewport.width;
  }
  if (height > viewport.height) {
    if (edge.includes('n')) y += height - viewport.height;
    height = viewport.height;
  }
  return clampPosition({ x, y, width, height }, viewport);
}

/** Last size of each resizable dialog until the app quits (by its `remember` key). */
const lastSizes = new Map<string, Size>();

export function rememberedSize(key: string | undefined, start: Size): Size {
  return (key && lastSizes.get(key)) || start;
}

export function rememberSize(key: string | undefined, size: Size) {
  if (key) lastSizes.set(key, size);
}

/** Tests only: forget every remembered size. */
export function forgetSizes() {
  lastSizes.clear();
}

import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { WindowManagerContext } from './context';
import {
  centreOver,
  DialogOwnerContext,
  fitSize,
  rememberedSize,
  rememberSize,
  resizeOwned,
  type DialogOwnerInfo,
} from './ownedDialogOwner';
import { clampPosition, displayRect, type Edge, type Rect, type Size } from './windowStore';

const EDGES: readonly Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/**
 * Makes a WM window the owner of the owned dialogs (#214) opened inside it. Wraps the app's
 * content (`display: contents`, no box of its own) and finds the WM layer from there, so a
 * dialog opened later is drawn on the desktop layer from its first render.
 */
export function DialogOwner({
  windowId,
  layerClass,
  children,
}: {
  windowId: string;
  /** Class on each dialog's layer, so the app's styles reach the dialogs (e.g. its font). */
  layerClass: string;
  children: ReactNode;
}) {
  const wm = useContext(WindowManagerContext);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const find = useCallback((el: HTMLDivElement | null) => {
    if (el) setLayer(el.closest<HTMLElement>('.wm-layer'));
  }, []);
  const win = wm?.state.windows.find((w) => w.id === windowId);
  const viewport = wm?.state.viewport;
  const rect = win && viewport ? displayRect(win, viewport) : null;
  const active = wm?.state.activeId === windowId;
  const { x, y, width, height } = rect ?? { x: 0, y: 0, width: 0, height: 0 };
  const value = useMemo<DialogOwnerInfo | null>(
    () =>
      win && viewport && layer
        ? {
            rect: { x, y, width, height },
            z: win.z,
            hidden: win.minimized,
            active,
            viewport,
            layerClass,
            layer,
          }
        : null,
    [win, viewport, layer, x, y, width, height, active, layerClass],
  );
  return (
    <div className="wm-owner" ref={find}>
      <DialogOwnerContext value={value}>{children}</DialogOwnerContext>
    </div>
  );
}

export interface OwnedResize {
  /** Smallest size (also the first size when nothing is remembered yet). */
  min: Size;
  start: Size;
  /** Key for the last size until the app quits. */
  remember?: string;
}

type Props = Omit<ComponentPropsWithoutRef<'div'>, 'style' | 'hidden' | 'children'> & {
  /** The dialog element (`role=dialog`); the caller's hooks (useModal) read it. */
  frameRef: RefObject<HTMLDivElement | null>;
  /** Resizable from every edge and corner and the size grip (XP's Open dialog). */
  resize?: OwnedResize;
  children: ReactNode;
};

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  rect: Rect;
  /** null = moving by the title bar. */
  edge: Edge | null;
}

/**
 * An owned dialog (#214, held against XP Folder Options over Explorer): modal to its owner (the
 * owner keeps its grey backdrop; a press there brings the dialog forward and keeps the focus in
 * it), drawn on the desktop layer just above the owner window, so it can be moved anywhere by
 * its title bar (the title bar never goes off-screen). Opens centred over the owner (and stays
 * centred until moved), hidden while the owner window is minimised, pale title bar while the
 * owner is not the active window. Optionally resizable (XP's Open dialog): every edge and corner
 * plus the size grip in the frame corner, from `resize.min` up to the work area.
 *
 * Dialogs opened from it (children) are owned by it in turn: centred over it, so they follow a
 * move. Without a window manager around (single-component tests) it is drawn in place, centred
 * in its owner, as before #214.
 */
export function OwnedDialog({ frameRef, resize, className, children, ...rest }: Props) {
  const owner = useContext(DialogOwnerContext);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(() =>
    resize ? rememberedSize(resize.remember, resize.start) : null,
  );
  const [measured, setMeasured] = useState<Size>({ width: 0, height: 0 });
  /** null = centred over the owner (never moved). */
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);

  const setFrame = useCallback(
    (el: HTMLDivElement | null) => {
      frameRef.current = el;
      if (!el) return;
      const read = () => {
        const next = { width: el.offsetWidth, height: el.offsetHeight };
        setMeasured((now) => (now.width === next.width && now.height === next.height ? now : next));
      };
      read();
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
      observer?.observe(el);
      // React calls this instead of the ref with null.
      return () => {
        observer?.disconnect();
        if (frameRef.current === el) frameRef.current = null;
      };
    },
    [frameRef],
  );

  const viewport = owner?.viewport ?? { width: 0, height: 0 };
  const shownSize = size ? fitSize(size, viewport) : measured;
  const rect: Rect | null = owner
    ? pos
      ? clampPosition({ ...pos, ...shownSize }, viewport)
      : centreOver(owner.rect, shownSize, viewport)
    : null;

  // Dialogs opened from this one are owned by it.
  const { x = 0, y = 0, width = 0, height = 0 } = rect ?? {};
  const refocus = useCallback(() => {
    const el = frameRef.current;
    if (!el || el.hidden) return;
    const back = lastFocus.current;
    (back?.isConnected && el.contains(back) ? back : el).focus({ preventScroll: true });
  }, [frameRef]);
  const inner = useMemo<DialogOwnerInfo | null>(
    () => (owner ? { ...owner, rect: { x, y, width, height }, refocus } : null),
    [owner, x, y, width, height, refocus],
  );

  // Closing: if the focus fell to the page (nothing to return it to), back into the dialog
  // this one was opened from. After the caller's own focus return (useModal) had its go.
  const ownerRefocus = owner?.refocus;
  useEffect(
    () => () => {
      if (!ownerRefocus) return;
      window.setTimeout(() => {
        const at = document.activeElement;
        if (!at || at === document.body) ownerRefocus();
      }, 0);
    },
    [ownerRefocus],
  );

  const owned = owner !== null;
  // Modal: focus never stays in the owner while the dialog is open (a press on the owner's
  // title bar, the owner window restored from the taskbar): it goes back to the dialog, where
  // it was. The owner is the WM window or owned dialog the backdrop sits in.
  useEffect(() => {
    const backdrop = backdropRef.current;
    const ownerEl = backdrop?.parentElement?.closest<HTMLElement>('.wm-window, .wm-owned');
    if (!backdrop || !ownerEl) return;
    function onFocusIn(e: FocusEvent) {
      const frame = frameRef.current;
      const t = e.target;
      if (!frame || !(t instanceof HTMLElement)) return;
      if (frame.contains(t)) {
        lastFocus.current = t;
        return;
      }
      if (!ownerEl?.contains(t) || frame.hidden) return;
      const back = lastFocus.current;
      (back?.isConnected && frame.contains(back) ? back : frame).focus({ preventScroll: true });
    }
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [frameRef, owned]);

  function startDrag(e: PointerEvent<HTMLDivElement>, edge: Edge | null, from: Element) {
    if (!rect) return;
    // No text selection and no native drag from this press: in WebKit either one swallows the
    // pointerup (see Window.tsx).
    e.preventDefault();
    try {
      from.setPointerCapture(e.pointerId);
    } catch {
      // Pointer already gone (or a synthetic event): the drag still works while over it.
    }
    drag.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, rect, edge };
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    const frame = e.currentTarget;
    const t = e.target;
    // Presses inside a dialog opened from this one reach here through React's tree: not ours.
    if (e.button !== 0 || !owner || !(t instanceof Element) || t.closest('.wm-owned') !== frame)
      return;
    // A dialog opened from this one is open: this one neither moves nor resizes meanwhile.
    if (frame.querySelector(':scope > .wm-owned-backdrop')) return;
    const handle = t.closest<HTMLElement>('[data-owned-edge]');
    if (handle && resize) {
      startDrag(e, handle.dataset.ownedEdge as Edge, handle);
      return;
    }
    const bar = t.closest('.title-bar');
    if (!bar || t.closest('button')) return;
    // startDrag prevents the default focus move: the frame takes it, so Esc and Enter work.
    if (!frame.contains(document.activeElement)) frame.focus({ preventScroll: true });
    startDrag(e, null, bar);
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId || !owner) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.edge === null) {
      const at = clampPosition({ ...d.rect, x: d.rect.x + dx, y: d.rect.y + dy }, viewport);
      setPos({ x: at.x, y: at.y });
    } else if (resize) {
      const r = resizeOwned(d.rect, d.edge, dx, dy, resize.min, viewport);
      const next = { width: r.width, height: r.height };
      setSize(next);
      setPos({ x: r.x, y: r.y });
      rememberSize(resize.remember, next);
    }
  }

  function endDrag(e: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === e.pointerId) drag.current = null;
  }

  const frame = (
    <div
      ref={setFrame}
      {...rest}
      className={`${className ?? ''} wm-owned${owner && !owner.active ? ' wm-owned--inactive' : ''}${resize ? ' wm-owned--sizable' : ''}`}
      hidden={owner?.hidden || undefined}
      style={
        rect
          ? {
              left: rect.x,
              top: rect.y,
              ...(size ? { width: rect.width, height: rect.height } : {}),
            }
          : undefined
      }
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <DialogOwnerContext value={inner}>{children}</DialogOwnerContext>
      {owner &&
        resize &&
        EDGES.map((edge) => (
          <div
            key={edge}
            className={`wm-resize wm-resize--${edge}`}
            data-owned-edge={edge}
            aria-hidden="true"
          />
        ))}
      {/* XP's size grip (the Open dialog's corner): three dotted diagonals, only the lower right
          triangle takes presses, so it never covers the button beside it. */}
      {owner && resize && (
        <div className="wm-owned__grip" data-owned-edge="se" aria-hidden="true">
          <span className="xp-size-grip" />
        </div>
      )}
    </div>
  );

  if (!owner) return <div className="wm-owned-backdrop">{frame}</div>;
  return (
    <>
      {/* A press on the owner keeps the focus in the dialog (the owner window still comes
          forward, with the dialog above it). */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        ref={backdropRef}
        className="wm-owned-backdrop"
        onMouseDown={(e) => {
          e.preventDefault();
          const el = frameRef.current;
          if (el && !el.contains(document.activeElement)) {
            const back = lastFocus.current;
            (back?.isConnected && el.contains(back) ? back : el).focus({ preventScroll: true });
          }
        }}
      />
      {createPortal(
        <div className={`wm-owned-layer ${owner.layerClass}`} style={{ zIndex: owner.z }}>
          {frame}
        </div>,
        owner.layer,
      )}
    </>
  );
}

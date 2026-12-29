import { iconUrl } from '../icons';
import { useEffect, useRef, type Dispatch, type PointerEvent } from 'react';
import type { AppDefinition } from '../apps/types';
import {
  displayRect,
  resizeRect,
  type Edge,
  type Rect,
  type Size,
  type WindowState,
  type WmAction,
} from './windowStore';

const EDGES: readonly Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  rect: Rect;
  /** null = moving by the title bar. */
  edge: Edge | null;
}

interface Props {
  win: WindowState;
  app: AppDefinition;
  active: boolean;
  viewport: Size;
  dispatch: Dispatch<WmAction>;
}

function onButton(e: { target: EventTarget }): boolean {
  return e.target instanceof Element && e.target.closest('button') !== null;
}

/**
 * One window: XP.css chrome, move by the title bar and resize from the edges with
 * pointer events (mouse, pen and touch alike), focus on any pointer or keyboard entry.
 * There is deliberately no Escape handling: Esc never closes a window.
 */
export function Window({ win, app, active, viewport, dispatch }: Props) {
  const ref = useRef<HTMLElement>(null);
  const drag = useRef<Drag | null>(null);
  const { id } = win;
  const titleId = `${id}-title`;
  const rect = displayRect(win, viewport);
  const App = app.component;

  // Bring keyboard focus along when the window becomes active (opened, restored, or the
  // window above it closed), unless focus is already inside it or a dialog has it (#77).
  // Apps that want focus on a part of themselves (a chat's message box) move it first: their
  // effects run before this one.
  useEffect(() => {
    const el = ref.current;
    if (!active || win.minimized || !el || el.contains(document.activeElement)) return;
    if (document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')) return;
    el.focus();
  }, [active, win.minimized]);

  function startDrag(e: PointerEvent<HTMLElement>, edge: Edge | null) {
    if (e.button !== 0 || win.maximized) return;
    if (edge === null && onButton(e)) return;
    // No text selection and no native drag from this press: in WebKit either one swallows
    // the pointerup, and the window keeps following the mouse with no button held.
    e.preventDefault();
    try {
      // Keeps the drag going when the pointer leaves the bar (fast moves, touch).
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer already gone (or a synthetic event): the drag still works while over the bar.
    }
    drag.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      rect: win.rect,
      edge,
    };
  }

  function onDrag(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.edge === null) {
      dispatch({ type: 'move', id, x: d.rect.x + dx, y: d.rect.y + dy });
    } else {
      dispatch({ type: 'resize', id, rect: resizeRect(d.rect, d.edge, dx, dy, win.minSize) });
    }
  }

  function endDrag(e: PointerEvent<HTMLElement>) {
    if (drag.current?.pointerId === e.pointerId) drag.current = null;
  }

  const dragHandlers = {
    onPointerMove: onDrag,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
  };

  return (
    <section
      ref={ref}
      className={`window wm-window${active ? '' : ' wm-window--inactive'}${win.maximized ? ' wm-window--maximized' : ''}`}
      aria-label={win.label}
      data-app={app.id}
      hidden={win.minimized}
      tabIndex={-1}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, zIndex: win.z }}
      onPointerDownCapture={() => dispatch({ type: 'focus', id })}
      onFocus={() => dispatch({ type: 'focus', id })}
    >
      {/* Double-click is a mouse shortcut; the Maximize/Restore button does the same by keyboard. */}
      <div
        className="title-bar wm-window__bar"
        onPointerDown={(e) => startDrag(e, null)}
        onDoubleClick={(e) => {
          if (!onButton(e)) dispatch({ type: 'toggleMaximize', id });
        }}
        {...dragHandlers}
      >
        <div className="wm-window__title">
          <img
            className="wm-window__icon"
            src={app.picture?.[16].src ?? iconUrl(app.icon, 16)}
            srcSet={app.picture?.[16].srcSet}
            alt=""
            width={16}
            height={16}
          />
          <h2 className="title-bar-text" id={titleId}>
            {win.titleTail ? (
              <>
                <span className="wm-window__title-main">{win.title}</span>
                <span className="wm-window__title-tail">{win.titleTail}</span>
              </>
            ) : (
              win.title
            )}
          </h2>
        </div>
        <div className="title-bar-controls">
          <button
            type="button"
            aria-label="Minimize"
            onClick={() => dispatch({ type: 'minimize', id })}
          />
          <button
            type="button"
            aria-label={win.maximized ? 'Restore' : 'Maximize'}
            onClick={() => dispatch({ type: 'toggleMaximize', id })}
          />
          <button
            type="button"
            aria-label="Close"
            onClick={() => dispatch({ type: 'close', id })}
          />
        </div>
      </div>
      <div className="window-body wm-window__body">
        <App windowId={id} params={win.params} />
      </div>
      {!win.maximized &&
        EDGES.map((edge) => (
          <div
            key={edge}
            className={`wm-resize wm-resize--${edge}`}
            data-edge={edge}
            aria-hidden="true"
            onPointerDown={(e) => startDrag(e, edge)}
            {...dragHandlers}
          />
        ))}
    </section>
  );
}

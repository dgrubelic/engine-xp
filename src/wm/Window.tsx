import { iconUrl } from '../icons';
import { useEffect, useRef, useState, type Dispatch, type PointerEvent } from 'react';
import type { AppDefinition } from '../apps/types';
import { ContextMenu } from '../shell/ContextMenu';
import { windowMenuItems } from '../shell/desktopMenu';
import { moveStep, wrapTarget } from './dialogKeys';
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
  /** An XP dialog (#138): only ✕, no resize, no title double-click, Move + Close menu. */
  const dialog = app.dialog === true;
  /** The system menu (E-1, #65): open, whether the keyboard opened it, and where Esc puts
   * the focus back. */
  const [sysMenu, setSysMenu] = useState<{ byKey: boolean; back: HTMLElement | null } | null>(null);

  // Alt+Space opens the system menu, as in XP (Option+Space on the Mac keyboard).
  // Alt+F4 closes the window, the system menu's Close accelerator (Option+F4, with fn on
  // Mac keyboards). Inside an in-window dialog (Add an agent) it is left alone: XP's
  // Alt+F4 there would close that dialog, never the window behind it.
  // An XP dialog window (#138) also keeps Tab and Shift+Tab inside itself, going round; keys
  // inside an in-window modal (it wraps on its own) are left alone.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (dialog && e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const t = e.target instanceof Element ? e.target : null;
        if (e.defaultPrevented || t?.closest('[role="dialog"], [role="alertdialog"]')) return;
        const to = wrapTarget(el, t === el ? null : t, e.shiftKey);
        if (to) {
          e.preventDefault();
          to.focus();
        }
        return;
      }
      if (!e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setSysMenu({ byKey: true, back });
        return;
      }
      if (e.key === 'F4' && !e.shiftKey) {
        const t = e.target instanceof Element ? e.target : null;
        if (t?.closest('[role="dialog"], [role="alertdialog"]')) return;
        // A modal dialog open in the window, focus somehow outside it: never close behind it.
        if (el.querySelector('[aria-modal="true"]')) return;
        e.preventDefault();
        dispatch({ type: 'close', id });
      }
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [dispatch, id, dialog]);

  // System menu ▸ Move (dialogs, #138), as in XP: the arrow keys move the window, Enter or a
  // click keeps it there, Esc puts it back. Every other key waits until the move ends.
  const moving = win.moveFrom !== undefined;
  const at = useRef(win.rect);
  useEffect(() => {
    at.current = win.rect;
  }, [win.rect]);
  /** Where focus was when the system menu last opened. */
  const menuBack = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (sysMenu) menuBack.current = sysMenu.back;
  }, [sysMenu]);
  useEffect(() => {
    if (!moving) return;
    // The chosen menu item is gone, so focus fell to the page: back to where it was before the
    // menu opened (or the window), so Tab and Alt+Space work once the move is over.
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) {
      const back = menuBack.current;
      (back?.isConnected && el.contains(back) ? back : el).focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const by = moveStep(e.key);
      if (by) {
        dispatch({ type: 'move', id, x: at.current.x + by.dx, y: at.current.y + by.dy });
      } else if (e.key === 'Enter' || e.key === 'Escape') {
        dispatch({ type: 'keyMoveEnd', id, cancel: e.key === 'Escape' });
      }
    };
    const onPress = () => dispatch({ type: 'keyMoveEnd', id, cancel: false });
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPress, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPress, true);
    };
  }, [moving, dispatch, id]);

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
      className={`window wm-window${active ? '' : ' wm-window--inactive'}${win.maximized ? ' wm-window--maximized' : ''}${dialog ? ' wm-window--dialog' : ''}${moving ? ' wm-window--moving' : ''}`}
      aria-label={win.label}
      data-app={app.id}
      hidden={win.minimized}
      tabIndex={-1}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, zIndex: win.z }}
      onPointerDownCapture={() => dispatch({ type: 'focus', id })}
      onFocus={() => dispatch({ type: 'focus', id })}
    >
      {/* Double-click is a mouse shortcut; the Maximize/Restore button does the same by keyboard.
          A dialog has neither (XP): its title double-click does nothing. */}
      <div
        className="title-bar wm-window__bar"
        onPointerDown={(e) => {
          // startDrag prevents the default focus move, and an already active window gets no
          // focus effect: focus it here, or Alt+F4 / Alt+Space would go to the desktop (#67).
          if (!ref.current?.contains(document.activeElement))
            ref.current?.focus({ preventScroll: true });
          startDrag(e, null);
        }}
        onDoubleClick={(e) => {
          if (!dialog && !onButton(e)) dispatch({ type: 'toggleMaximize', id });
        }}
        {...dragHandlers}
      >
        <div className="wm-window__title">
          {/* XP system menu (E-1, #65): click the icon (or Alt+Space) for Restore / Minimize /
              Maximize / Close; double-click the icon closes the window. Not a Tab stop. */}
          <button
            type="button"
            className="xp-plain wm-window__sysmenu"
            tabIndex={-1}
            aria-label="System menu"
            aria-haspopup="menu"
            aria-expanded={sysMenu !== null}
            // A press on the icon while the menu is open closes it here (click), not twice.
            onPointerDown={(e) => {
              if (sysMenu) e.stopPropagation();
            }}
            onClick={(e) => {
              const back = e.currentTarget;
              setSysMenu((m) => (m ? null : { byKey: false, back }));
            }}
            onDoubleClick={() => dispatch({ type: 'close', id })}
          >
            <img
              className="wm-window__icon"
              src={app.picture?.[16].src ?? iconUrl(app.icon, 16)}
              srcSet={app.picture?.[16].srcSet}
              alt=""
              width={16}
              height={16}
              draggable={false}
            />
          </button>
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
          {!dialog && (
            <>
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
            </>
          )}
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
      {sysMenu && (
        <ContextMenu
          label={`${win.label} system menu`}
          at={{ x: 4, y: 26 }}
          focusFirst={sysMenu.byKey}
          className={`wm-window__menu${sysMenu.byKey ? ' desktop-menu--key' : ''}`}
          onClose={() => setSysMenu(null)}
          returnFocus={sysMenu.back}
          items={windowMenuItems(win, dispatch, () => setSysMenu(null))}
        />
      )}
      {!win.maximized &&
        !dialog &&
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

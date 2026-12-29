import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react';
import type { AppDefinition } from '../apps/types';
import { WindowManagerContext, type OpenOptions, type WindowManagerApi } from './context';
import { readLayout, writeLayout } from './desktopLayout';
import { Window } from './Window';
import { initialState, wmReducer, type Size } from './windowStore';

/** First guess before the layer is measured (and in tests, where nothing has a size). */
function fallbackSize(): Size {
  return { width: window.innerWidth, height: window.innerHeight };
}

/**
 * The area windows live in = the layer's own box. The shell's CSS makes that box the
 * desktop above the taskbar, so maximise and the drag clamp stop at the taskbar, and
 * the desktop does not depend on filling the whole app window.
 */
function measure(el: HTMLElement): Size | null {
  const size = { width: el.clientWidth, height: el.clientHeight };
  return size.width > 0 && size.height > 0 ? size : null;
}

/** Saving waits this long after a change, so a drag saves once, not on every frame. */
export const SAVE_DELAY_MS = 250;

interface Props {
  apps: readonly AppDefinition[];
  /** Save the windows on every change and at quit, and put them back on mount (#82). */
  persist?: boolean;
  children?: ReactNode;
}

/** Holds the window store and draws every open window above its children. */
export function WindowManager({ apps, persist = false, children }: Props) {
  const [state, dispatch] = useReducer(wmReducer, undefined, () => initialState(fallbackSize()));
  const layerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const update = () => {
      const viewport = measure(el);
      if (viewport) dispatch({ type: 'setViewport', viewport });
    };
    update();
    // ResizeObserver follows the layer itself (the app window being resized, or any
    // layout change around the desktop).
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The saved desktop goes back once, right after the size above is known, so it is fitted to
  // this screen (#82).
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!persist || restored.current) return;
    restored.current = true;
    dispatch({ type: 'restore', windows: readLayout(apps) });
  }, [persist, apps]);

  // Saved on every change (a short pause first, so a drag saves once) and when the app goes
  // away (quit, hidden, the desktop closing). The state as it was before the restore is never
  // saved: it would wipe the saved desktop before it is back.
  const initial = useRef(state);
  const latest = useRef(state);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    latest.current = state;
  }, [state]);
  const saveNow = useCallback(() => {
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (latest.current !== initial.current) writeLayout(latest.current);
  }, []);
  useEffect(() => {
    if (!persist || state === initial.current) return;
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(saveNow, SAVE_DELAY_MS);
  }, [persist, state, saveNow]);
  useEffect(() => {
    if (!persist) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden') saveNow();
    };
    window.addEventListener('pagehide', saveNow);
    window.addEventListener('beforeunload', saveNow);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', saveNow);
      window.removeEventListener('beforeunload', saveNow);
      document.removeEventListener('visibilitychange', onHide);
      if (saveTimer.current !== null) saveNow();
    };
  }, [persist, saveNow]);

  const openApp = useCallback(
    (appId: string, options: OpenOptions = {}) => {
      const app = apps.find((a) => a.id === appId);
      if (!app) throw new Error(`Unknown app: ${appId}`);
      dispatch({
        type: 'open',
        spec: {
          appId: app.id,
          title: options.title ?? app.name,
          titleTail: options.titleTail,
          key: options.key,
          params: options.params,
          defaultSize: app.defaultSize,
          minSize: app.minSize,
          singleInstance: app.singleInstance,
          ...(app.dialog ? { dialog: true } : {}),
        },
      });
    },
    [apps],
  );

  const api = useMemo<WindowManagerApi>(
    () => ({ state, dispatch, apps, openApp }),
    [state, apps, openApp],
  );

  return (
    <WindowManagerContext value={api}>
      {children}
      <div className="wm-layer" ref={layerRef}>
        {state.windows.map((win) => {
          const app = apps.find((a) => a.id === win.appId);
          return app ? (
            <Window
              key={win.id}
              win={win}
              app={app}
              active={state.activeId === win.id}
              viewport={state.viewport}
              dispatch={dispatch}
            />
          ) : null;
        })}
      </div>
    </WindowManagerContext>
  );
}

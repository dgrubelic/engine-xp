import { useCallback, useLayoutEffect, useMemo, useReducer, useRef, type ReactNode } from 'react';
import type { AppDefinition } from '../apps/types';
import { WindowManagerContext, type OpenOptions, type WindowManagerApi } from './context';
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

interface Props {
  apps: readonly AppDefinition[];
  children?: ReactNode;
}

/** Holds the window store and draws every open window above its children. */
export function WindowManager({ apps, children }: Props) {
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

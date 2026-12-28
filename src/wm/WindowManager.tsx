import { useCallback, useEffect, useMemo, useReducer, type ReactNode } from 'react';
import type { AppDefinition } from '../apps/types';
import { WindowManagerContext, type WindowManagerApi } from './context';
import { Window } from './Window';
import { initialState, wmReducer, type Size } from './windowStore';

function viewportSize(): Size {
  return { width: window.innerWidth, height: window.innerHeight };
}

interface Props {
  apps: readonly AppDefinition[];
  children?: ReactNode;
}

/** Holds the window store and draws every open window above its children. */
export function WindowManager({ apps, children }: Props) {
  const [state, dispatch] = useReducer(wmReducer, undefined, () => initialState(viewportSize()));

  useEffect(() => {
    const onResize = () => dispatch({ type: 'setViewport', viewport: viewportSize() });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const openApp = useCallback(
    (appId: string) => {
      const app = apps.find((a) => a.id === appId);
      if (!app) throw new Error(`Unknown app: ${appId}`);
      dispatch({
        type: 'open',
        spec: {
          appId: app.id,
          title: app.name,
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
      <div className="wm-layer">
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

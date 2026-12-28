import { useWindowManager } from '../wm/context';

/**
 * TEMPORARY until the desktop and taskbar land (#4): opens apps and brings back
 * minimised windows. To remove: delete this folder and its one line in App.tsx.
 */
export function TempLauncher() {
  const { apps, openApp, state, dispatch } = useWindowManager();
  const minimized = state.windows.filter((w) => w.minimized);

  return (
    <nav className="temp-launcher window" aria-label="Apps (temporary)">
      <div className="temp-launcher__row">
        {apps.map((app) => (
          <button
            key={app.id}
            type="button"
            className="temp-launcher__app"
            onClick={() => openApp(app.id)}
          >
            <img src={app.icon} alt="" width={16} height={16} />
            {app.name}
          </button>
        ))}
      </div>
      {minimized.length > 0 && (
        <div className="temp-launcher__row">
          {minimized.map((w) => (
            <button key={w.id} type="button" onClick={() => dispatch({ type: 'focus', id: w.id })}>
              Restore {w.title}
            </button>
          ))}
        </div>
      )}
    </nav>
  );
}

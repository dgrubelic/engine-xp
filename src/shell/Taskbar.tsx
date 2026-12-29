import type { Ref } from 'react';
import { useWindowManager } from '../wm/context';
import { Clock } from './Clock';
import { iconUrl } from '../icons';

interface Props {
  startOpen: boolean;
  startButtonRef: Ref<HTMLButtonElement>;
  onToggleStart: () => void;
}

export const START_MENU_ID = 'start-menu';

/**
 * Start button, one button per open window (click = focus, click on the active one =
 * minimise) and the clock.
 */
export function Taskbar({ startOpen, startButtonRef, onToggleStart }: Props) {
  const { apps, state, dispatch } = useWindowManager();

  return (
    <nav className="taskbar" aria-label="Taskbar">
      <button
        ref={startButtonRef}
        type="button"
        className="xp-plain start-button"
        aria-haspopup="menu"
        aria-expanded={startOpen}
        aria-controls={startOpen ? START_MENU_ID : undefined}
        onClick={onToggleStart}
      >
        <img className="start-button__logo" src={iconUrl('start')} alt="" width={20} height={20} />
        <span className="start-button__text">start</span>
      </button>

      <ul className="taskbar__windows" aria-label="Open windows">
        {state.windows.map((win) => {
          const app = apps.find((a) => a.id === win.appId);
          const pressed = state.activeId === win.id && !win.minimized;
          return (
            <li key={win.id} className="taskbar__item">
              <button
                type="button"
                className={`xp-plain taskbar__window${pressed ? ' taskbar__window--active' : ''}`}
                aria-pressed={pressed}
                title={win.label}
                onClick={() => dispatch({ type: 'taskbarClick', id: win.id })}
              >
                {app && <img src={iconUrl(app.icon, 16)} alt="" width={16} height={16} />}
                <span className="taskbar__label">{win.label}</span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="taskbar__tray">
        <Clock />
      </div>
    </nav>
  );
}

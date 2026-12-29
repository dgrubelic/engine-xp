import { useState, type Ref } from 'react';
import { useWindowManager } from '../wm/context';
import { Clock } from './Clock';
import { ContextMenu } from './ContextMenu';
import { windowMenuItems } from './desktopMenu';
import { HermesTray } from './HermesTray';
import { iconUrl } from '../icons';

interface Props {
  startOpen: boolean;
  startButtonRef: Ref<HTMLButtonElement>;
  onToggleStart: () => void;
}

export const START_MENU_ID = 'start-menu';

interface ButtonMenu {
  id: string;
  /** Bottom-left corner relative to the desktop screen (the menu grows upwards). */
  x: number;
  y: number;
  byKey: boolean;
  button: HTMLElement;
}

/**
 * Start button, one button per open window (click = focus, click on the active one =
 * minimise; right-click or Shift+F10 = Restore / Minimize / Maximize / Close), the Hermes
 * tray icon and the clock.
 */
export function Taskbar({ startOpen, startButtonRef, onToggleStart }: Props) {
  const { apps, state, dispatch } = useWindowManager();
  const [menu, setMenu] = useState<ButtonMenu | null>(null);
  const menuWin = menu && state.windows.find((w) => w.id === menu.id);

  function openMenu(id: string, button: HTMLElement, at: { x: number; y: number } | null) {
    const screen = button.closest('.desktop-screen')?.getBoundingClientRect();
    const r = button.getBoundingClientRect();
    const point = at ?? { x: r.left, y: r.top };
    setMenu({
      id,
      x: point.x - (screen?.left ?? 0),
      y: point.y - (screen?.top ?? 0),
      byKey: at === null,
      button,
    });
  }

  const close = () => setMenu(null);

  return (
    <>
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
          <img
            className="start-button__logo"
            src={iconUrl('start')}
            alt=""
            width={20}
            height={20}
          />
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
                  data-tip={win.label}
                  onClick={() => dispatch({ type: 'taskbarClick', id: win.id })}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openMenu(win.id, e.currentTarget, { x: e.clientX, y: e.clientY });
                  }}
                  onKeyDown={(e) => {
                    if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
                      e.preventDefault();
                      openMenu(win.id, e.currentTarget, null);
                    }
                  }}
                >
                  {app && (
                    <img
                      src={app.picture?.[16].src ?? iconUrl(app.icon, 16)}
                      srcSet={app.picture?.[16].srcSet}
                      alt=""
                      width={16}
                      height={16}
                    />
                  )}
                  <span className="taskbar__label">{win.label}</span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="taskbar__tray">
          <HermesTray />
          <Clock />
        </div>
      </nav>
      {menu && menuWin && (
        <ContextMenu
          label={menuWin.label}
          at={{ x: menu.x, y: menu.y }}
          above
          focusFirst={menu.byKey}
          className={`desktop-menu--taskbar${menu.byKey ? ' desktop-menu--key' : ''}`}
          onClose={close}
          returnFocus={menu.button}
          items={windowMenuItems(menuWin, dispatch, close)}
        />
      )}
    </>
  );
}

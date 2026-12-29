import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { isLauncher } from '../apps/types';
import { useWindowManager } from '../wm/context';
import { iconUrl } from '../icons';
import { START_MENU_ID } from './Taskbar';
import { USER_NAME } from './Welcome';

interface Props {
  startButtonRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onLogOff: () => void;
  onTurnOff: () => void;
}

/**
 * The Start menu: every registered app, then Log off and Turn off. Arrow keys move,
 * Esc closes and returns focus to Start; a click outside or Tab closes it.
 */
export function StartMenu({ startButtonRef, onClose, onLogOff, onTurnOff }: Props) {
  const { apps, openApp } = useWindowManager();
  const panel = useRef<HTMLDivElement>(null);

  const items = () =>
    Array.from(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  useEffect(() => {
    items()[0]?.focus();
  }, []);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panel.current?.contains(target) || startButtonRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [onClose, startButtonRef]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      e.preventDefault();
      list[(to + list.length) % list.length]?.focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        return move(index + 1);
      case 'ArrowUp':
        return move(index - 1);
      case 'Home':
        return move(0);
      case 'End':
        return move(list.length - 1);
      case 'Escape':
        e.preventDefault();
        onClose();
        startButtonRef.current?.focus();
        return;
      case 'Tab':
        onClose();
        return;
    }
  }

  return (
    <div className="start-menu" id={START_MENU_ID} ref={panel}>
      <div className="start-menu__head">
        <img
          className="start-menu__picture"
          src={iconUrl('user-picture')}
          alt=""
          width={40}
          height={40}
        />
        <span className="start-menu__user">{USER_NAME}</span>
      </div>
      <div
        role="menu"
        aria-label="Start menu"
        className="start-menu__menu"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div role="group" aria-label="Apps" className="start-menu__apps">
          {apps.filter(isLauncher).map((app) => (
            <button
              key={app.id}
              type="button"
              role="menuitem"
              className="xp-plain start-menu__app"
              onClick={() => {
                onClose();
                openApp(app.id);
              }}
            >
              <img src={iconUrl(app.icon, 32)} alt="" width={32} height={32} />
              <span>{app.name}</span>
            </button>
          ))}
        </div>
        <div role="group" aria-label="Session" className="start-menu__foot">
          <button
            type="button"
            role="menuitem"
            className="xp-plain start-menu__off"
            onClick={onLogOff}
          >
            <img src={iconUrl('log-off')} alt="" width={22} height={22} />
            Log off
          </button>
          <button
            type="button"
            role="menuitem"
            className="xp-plain start-menu__off"
            onClick={onTurnOff}
          >
            <img src={iconUrl('power')} alt="" width={22} height={22} />
            Turn off
          </button>
        </div>
      </div>
    </div>
  );
}

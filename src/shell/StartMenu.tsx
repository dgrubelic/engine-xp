import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { PROJECT_FOLDER_APP, projectFolderWindow } from '../apps/projectFolderWindow';
import { isLauncher } from '../apps/types';
import { useProjects } from '../hermes/projectsContext';
import { useWindowManager } from '../wm/context';
import { iconUrl, type IconName } from '../icons';
import { START_MENU_ID } from './Taskbar';
import { USER_NAME } from './Welcome';

interface Props {
  startButtonRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onLogOff: () => void;
  onTurnOff: () => void;
}

interface Place {
  /** Registry id of the app it opens; greyed until that app exists. */
  appId: string;
  name: string;
  icon: IconName;
  /** Drawn on purpose but not built in v1 (machines come later). */
  later?: boolean;
}

/** Right column (wireframe 06). */
const PLACES: readonly Place[] = [
  { appId: 'my-computer', name: 'My Computer', icon: 'my-computer' },
  { appId: 'network', name: 'My Network Places', icon: 'network', later: true },
  { appId: 'control-panel', name: 'Control Panel', icon: 'control-panel' },
];

/**
 * The Start menu. Left: every app with a launcher (Chats first once registered), then one entry
 * per desktop project folder. Right: My Computer, My Network Places (later), Control Panel.
 * Then Log off and Turn off. Arrow keys move, Esc closes and returns focus to Start; a click
 * outside or Tab closes it.
 */
export function StartMenu({ startButtonRef, onClose, onLogOff, onTurnOff }: Props) {
  const { apps, openApp } = useWindowManager();
  const { snapshot } = useProjects();
  const folders = snapshot?.folders ?? [];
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
        <div className="start-menu__columns">
          <div className="start-menu__left">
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
            {folders.length > 0 && (
              <div role="group" aria-labelledby="start-menu-projects">
                <div id="start-menu-projects" className="start-menu__heading">
                  Projects
                </div>
                {folders.map((folder) => (
                  <button
                    key={folder.key}
                    type="button"
                    role="menuitem"
                    className="xp-plain start-menu__project"
                    title={folder.path || undefined}
                    onClick={() => {
                      onClose();
                      openApp(PROJECT_FOLDER_APP, projectFolderWindow(folder));
                    }}
                  >
                    <img src={iconUrl('folder', 16)} alt="" width={16} height={16} />
                    <span className="start-menu__project-name">{folder.name}</span>
                    {folder.sameName && folder.path && (
                      <>
                        {' '}
                        <span className="start-menu__path">{folder.path}</span>
                      </>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div role="group" aria-label="Places" className="start-menu__places">
            {PLACES.map((place) => {
              const ready = !place.later && apps.some((a) => a.id === place.appId);
              return (
                <button
                  key={place.appId}
                  type="button"
                  role="menuitem"
                  aria-disabled={!ready}
                  className="xp-plain start-menu__place"
                  onClick={() => {
                    if (!ready) return;
                    onClose();
                    openApp(place.appId);
                  }}
                >
                  <img src={iconUrl(place.icon, 16)} alt="" width={16} height={16} />
                  <span>{place.name}</span>
                  {place.later && (
                    <>
                      {' '}
                      <span className="start-menu__later">later</span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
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

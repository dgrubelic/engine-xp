import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { BOARD_APP } from '../apps/board/boardLinks';
import { useBoardPeek } from '../apps/chats/useBoard';
import { useNewProject } from '../apps/newProject/newProjectContext';
import { THIS_MAC } from '../hermes/bridge';
import { PROJECT_FOLDER_APP, projectFolderWindow } from '../apps/projectFolderWindow';
import { isLauncher } from '../apps/types';
import type { ProjectFolder } from '../hermes/projects';
import { useProjects } from '../hermes/projectsContext';
import { useWindowManager } from '../wm/context';
import { iconUrl, type IconName } from '../icons';
import { allProgramsApps, START_PROJECTS_MAX } from './allPrograms';
import { MenuList, SUBMENU_DELAY_MS, type ContextMenuItem } from './ContextMenu';
import { START_MENU_ID } from './Taskbar';
import { USER_NAME } from './Welcome';
import { described } from './described';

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
  /** XP's separator line above it (before Control Panel). */
  separatorBefore?: boolean;
}

/** Right column. My Network Places is gone until machines exist (#66, audit C-2). */
const PLACES: readonly Place[] = [
  { appId: 'my-computer', name: 'My Computer', icon: 'my-computer' },
  { appId: 'control-panel', name: 'Control Panel', icon: 'control-panel', separatorBefore: true },
];

const ALL_PROGRAMS_ID = 'start-menu-all-programs';

function folderLabel(folder: ProjectFolder): string {
  return folder.sameName && folder.path ? `${folder.name} (${folder.path})` : folder.name;
}

/**
 * The Start menu (XP Luna). Left: every app with a launcher (bold, 32 px), a line, the desktop
 * project folders as plain items (XP's frequent list), a line and All Programs ▸ (fly-out with
 * every app and project folder). Right: My Computer, a line, Control Panel. Then Log Off and
 * Turn Off Computer. Arrow keys move (→ opens All Programs, ← / Esc goes back), Esc closes and
 * returns focus to Start; a click outside or Tab closes it.
 */
export function StartMenu({ startButtonRef, onClose, onLogOff, onTurnOff }: Props) {
  const { apps, openApp } = useWindowManager();
  const { snapshot } = useProjects();
  const newProject = useNewProject();
  // Board's second line (#92): Hermes's blocked tasks from the shared read (never a read of
  // its own); left out while nothing reads the board.
  const board = useBoardPeek(THIS_MAC);
  const needYou = board?.filter((t) => t.status === 'blocked').length ?? 0;
  const folders = snapshot?.folders ?? [];
  const layer = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const allButton = useRef<HTMLButtonElement>(null);
  const flyout = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  /** All Programs open: `byKey` = its first item is focused. */
  const [all, setAll] = useState<{ byKey: boolean } | null>(null);
  const [flyoutAt, setFlyoutAt] = useState<{ left: number; bottom: number } | null>(null);

  const items = () =>
    Array.from(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []).filter(
      (el) => el.closest('[role="menu"]')?.classList.contains('start-menu__menu'),
    );

  useEffect(() => {
    items()[0]?.focus();
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (layer.current?.contains(target) || startButtonRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [onClose, startButtonRef]);

  // The fly-out sits outside the menu box (which clips): beside All Programs, bottoms level.
  useLayoutEffect(() => {
    if (!all) return;
    const button = allButton.current;
    const screen = button?.closest('.desktop-screen');
    if (!button || !screen) return;
    const s = screen.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    setFlyoutAt({ left: b.right - s.left, bottom: s.bottom - b.bottom });
  }, [all]);

  useEffect(() => {
    if (!all || !flyoutAt) return;
    if (all.byKey) flyout.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [all, flyoutAt]);

  /** Hover opens / closes All Programs after XP's delay; click and → open it at once. */
  function later(open: boolean) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => setAll((now) => (open ? (now ?? { byKey: false }) : null)),
      SUBMENU_DELAY_MS,
    );
  }

  function openAll(byKey: boolean) {
    window.clearTimeout(timer.current);
    setAll({ byKey });
  }

  function closeAll() {
    window.clearTimeout(timer.current);
    setAll(null);
    allButton.current?.focus();
  }

  function choose(open: () => void) {
    onClose();
    open();
  }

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
      case 'ArrowRight':
        if (document.activeElement === allButton.current) {
          e.preventDefault();
          openAll(true);
        }
        return;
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

  const programs: ContextMenuItem[] = [
    ...allProgramsApps(apps).map((app) => ({
      label: app.name,
      icon: app.icon,
      onSelect: () => choose(() => openApp(app.id)),
    })),
    ...folders.map((folder, i) => ({
      label: folderLabel(folder),
      icon: 'folder' as const,
      separatorBefore: i === 0,
      onSelect: () => choose(() => openApp(PROJECT_FOLDER_APP, projectFolderWindow(folder))),
    })),
  ];

  return (
    <div ref={layer} className="start-menu-layer">
      <div className="start-menu" id={START_MENU_ID} ref={panel}>
        <div className="start-menu__head">
          <img
            className="start-menu__picture"
            src={iconUrl('user-picture')}
            alt=""
            width={48}
            height={48}
          />
          <span className="start-menu__user">{USER_NAME}</span>
        </div>
        <div
          role="menu"
          aria-label="Start menu"
          className="start-menu__menu"
          tabIndex={-1}
          onKeyDown={onKeyDown}
          onPointerOver={(e) => {
            // Any other item under the pointer closes All Programs (after the delay).
            const item = (e.target as Element).closest('[role="menuitem"]');
            if (item && item !== allButton.current) later(false);
          }}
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
                    onClick={() => choose(() => openApp(app.id))}
                  >
                    <img src={iconUrl(app.icon, 32)} alt="" width={32} height={32} />
                    {app.id === BOARD_APP && needYou > 0 ? (
                      <span className="start-menu__app-text">
                        <span>{app.name}</span>{' '}
                        <span className="start-menu__app-sub">{needYou} need you</span>
                      </span>
                    ) : (
                      <span>{app.name}</span>
                    )}
                  </button>
                ))}
                {newProject && (
                  // #61: the same New Project dialog as the desktop and File menus.
                  <button
                    type="button"
                    role="menuitem"
                    className="xp-plain start-menu__app"
                    onClick={() => choose(newProject)}
                  >
                    <img src={iconUrl('folder', 32)} alt="" width={32} height={32} />
                    <span>New Project</span>
                  </button>
                )}
              </div>
              {folders.length > 0 && (
                <div role="group" aria-label="Projects" className="start-menu__projects">
                  {folders.slice(0, START_PROJECTS_MAX).map((folder) => (
                    <button
                      key={folder.key}
                      type="button"
                      role="menuitem"
                      className="xp-plain start-menu__project"
                      data-tip={folder.path || undefined}
                      {...described(folder.path || undefined)}
                      onClick={() =>
                        choose(() => openApp(PROJECT_FOLDER_APP, projectFolderWindow(folder)))
                      }
                    >
                      <img src={iconUrl('folder', 32)} alt="" width={32} height={32} />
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
              <div className="start-menu__all-wrap">
                <button
                  ref={allButton}
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={all !== null}
                  aria-controls={all ? ALL_PROGRAMS_ID : undefined}
                  className={`xp-plain start-menu__all${all ? ' start-menu__all--open' : ''}`}
                  onPointerEnter={() => later(true)}
                  onClick={(e) => openAll(e.detail === 0)}
                >
                  <span>All Programs</span>
                  <span className="start-menu__all-arrow" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div role="group" aria-label="Places" className="start-menu__places">
              {PLACES.map((place) => {
                const ready = apps.some((a) => a.id === place.appId);
                return (
                  <div key={place.appId}>
                    {place.separatorBefore && <div role="separator" className="start-menu__sep" />}
                    <button
                      type="button"
                      role="menuitem"
                      aria-disabled={!ready}
                      className="xp-plain start-menu__place"
                      onClick={() => {
                        if (ready) choose(() => openApp(place.appId));
                      }}
                    >
                      <img src={iconUrl(place.icon, 32)} alt="" width={24} height={24} />
                      <span>{place.name}</span>
                    </button>
                  </div>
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
              Log Off
            </button>
            <button
              type="button"
              role="menuitem"
              className="xp-plain start-menu__off"
              onClick={onTurnOff}
            >
              <img src={iconUrl('power')} alt="" width={22} height={22} />
              Turn Off Computer
            </button>
          </div>
        </div>
      </div>
      {all && (
        // Keys are handled by the menu itself (MenuList: ← / Esc back to All Programs).
        <div
          className="start-menu__flyout"
          style={
            flyoutAt ? { left: flyoutAt.left, bottom: flyoutAt.bottom } : { visibility: 'hidden' }
          }
          onPointerEnter={() => window.clearTimeout(timer.current)}
        >
          <MenuList
            id={ALL_PROGRAMS_ID}
            label="All Programs"
            items={programs}
            menuRef={flyout}
            className="desktop-menu start-menu__programs"
            onBack={closeAll}
          />
        </div>
      )}
    </div>
  );
}

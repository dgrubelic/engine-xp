import { homeDir } from '@tauri-apps/api/path';
import { useState, type KeyboardEvent } from 'react';
import { openChatWindow } from '../apps/chat/openChatWindow';
import { MY_COMPUTER_APP } from '../apps/MyComputer';
import { PROJECT_FOLDER_APP, projectFolderWindow } from '../apps/projectFolderWindow';
import { useNewProject } from '../apps/newProject/newProjectContext';
import { isLauncher } from '../apps/types';
import { acpAgent } from '../hermes/acp';
import { hermes, THIS_MAC } from '../hermes/bridge';
import { useShowError } from '../hermes/errorContext';
import { useProjects } from '../hermes/projectsContext';
import { iconUrl, type IconName } from '../icons';
import { DISPLAY_PROPERTIES_APP } from '../apps/displayProperties/displayPropertiesApp';
import { useWindowManager } from '../wm/context';
import { ContextMenu } from './ContextMenu';
import { byName, desktopMenuItems, newMenuItems, type NewAgents } from './desktopMenu';
import { described } from './described';

interface Icon {
  id: string;
  label: string;
  /** Second line under the label (a same-name project's folder path). */
  detail?: string;
  /** A project folder's full path: the icon's tooltip (the detail line may show only its end). */
  path?: string;
  icon: IconName;
  open: () => void;
}

interface MenuState {
  x: number;
  y: number;
  /** Shift+F10 / the menu key: first item highlighted. A right-click highlights nothing. */
  byKey: boolean;
}

const MY_COMPUTER_ICON = `app:${MY_COMPUTER_APP}`;

/**
 * One icon per registered app, then one folder per Hermes project (#21 snapshot, as is).
 * Click (or keyboard focus) selects, double-click or Enter opens. Clicking the empty desktop
 * clears the selection (and focuses the desktop, so Shift+F10 opens its menu). Right-click:
 * Arrange Icons By ▸ Name, Refresh (reads Hermes's projects again), New ▸ Chat with … (#66).
 */
export function DesktopIcons() {
  const { apps, openApp } = useWindowManager();
  const { snapshot, refresh } = useProjects();
  const showError = useShowError();
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [agents, setAgents] = useState<NewAgents>(null);
  const [sorted, setSorted] = useState(false);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const newProject = useNewProject();

  const myComputer = apps.find((app) => app.id === MY_COMPUTER_APP);
  const icons: Icon[] = [
    // My Computer first, as in XP (wireframe 06); it has no Start menu app entry (Places has it).
    ...(myComputer
      ? [
          {
            id: MY_COMPUTER_ICON,
            label: myComputer.name,
            icon: myComputer.icon,
            open: () => openApp(myComputer.id),
          },
        ]
      : []),
    ...apps.filter(isLauncher).map((app) => ({
      id: `app:${app.id}`,
      label: app.name,
      icon: app.icon,
      open: () => openApp(app.id),
    })),
    ...(snapshot?.folders ?? []).map((folder) => ({
      id: `folder:${folder.key}`,
      label: folder.name,
      detail: folder.sameName ? (folder.path ?? undefined) : undefined,
      path: folder.path || undefined,
      icon: 'folder' as const,
      open: () => openApp(PROJECT_FOLDER_APP, projectFolderWindow(folder)),
    })),
  ];
  const shown = sorted ? byName(icons, MY_COMPUTER_ICON) : icons;

  /** The agents for New ▸, asked each time the menu opens (every profile). */
  function openMenu(at: MenuState) {
    setMenu(at);
    setAgents(null);
    hermes.profileList(THIS_MAC).then(
      (profiles) => setAgents(profiles.map((p) => p.name)),
      (e: unknown) => {
        setAgents('failed');
        showError(e);
      },
    );
  }

  /** ACP `session/new` in the home folder (Hermes's "No project"), then the chat's window. */
  async function chatWith(profile: string) {
    try {
      const cwd = await homeDir();
      const id = await acpAgent(THIS_MAC, profile).newSession(cwd);
      openChatWindow(openApp, {
        profile,
        sessionId: id,
        title: 'New chat',
        cwd,
        place: 'No project',
        fresh: true,
      });
    } catch (e) {
      showError(e);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;
    if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      e.preventDefault();
      openMenu({ x: 8, y: 8, byKey: true });
    }
  }

  const close = () => setMenu(null);
  const openNewProject =
    newProject &&
    (() => {
      close();
      newProject();
    });

  return (
    // The desktop itself is focusable (tabIndex -1) only so Shift+F10 reaches it after a click.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={setArea}
      className="desktop-area"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setSelected(null);
      }}
      onContextMenu={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        const box = e.currentTarget.getBoundingClientRect();
        openMenu({ x: e.clientX - box.left, y: e.clientY - box.top, byKey: false });
      }}
    >
      <ul className="desktop-icons" aria-label="Desktop">
        {shown.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className={`xp-plain desktop-icon${selected === item.id ? ' desktop-icon--selected' : ''}`}
              data-tip={item.path}
              {...described(item.path)}
              onClick={() => setSelected(item.id)}
              onFocus={() => setSelected(item.id)}
              onDoubleClick={item.open}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  item.open();
                }
              }}
            >
              <img
                className="desktop-icon__image"
                src={iconUrl(item.icon, 32)}
                alt=""
                width={32}
                height={32}
              />
              <span
                className={`desktop-icon__label${item.detail ? ' desktop-icon__label--detail' : ''}`}
              >
                <span className="desktop-icon__name">{item.label}</span>
                {item.detail && (
                  <>
                    {' '}
                    <span className="desktop-icon__detail">
                      <bdi dir="ltr">{item.detail}</bdi>
                    </span>
                  </>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {menu && (
        <ContextMenu
          label="Desktop"
          at={menu}
          focusFirst={menu.byKey}
          className={menu.byKey ? 'desktop-menu--key' : undefined}
          onClose={close}
          returnFocus={menu.byKey ? area : null}
          items={desktopMenuItems({
            arrangeByName: () => {
              close();
              setSorted(true);
            },
            refresh: () => {
              close();
              void refresh();
            },
            // #61 has two desktop entries (founder: "multiple ways"): this one and New ▸ Project.
            newProject: openNewProject,
            properties: () => {
              close();
              openApp(DISPLAY_PROPERTIES_APP);
            },
            newItems: newMenuItems({
              agents,
              project: openNewProject,
              chatWith: (profile) => {
                close();
                void chatWith(profile);
              },
            }),
          })}
        />
      )}
    </div>
  );
}

import { useState } from 'react';
import { MY_COMPUTER_APP } from '../apps/MyComputer';
import { PROJECT_FOLDER_APP, projectFolderWindow } from '../apps/projectFolderWindow';
import { isLauncher } from '../apps/types';
import { useProjects } from '../hermes/projectsContext';
import { iconUrl, type IconName } from '../icons';
import { useWindowManager } from '../wm/context';
import { ContextMenu } from './ContextMenu';

interface Icon {
  id: string;
  label: string;
  /** Second line under the label (a same-name project's folder path). */
  detail?: string;
  icon: IconName;
  open: () => void;
}

/**
 * One icon per registered app, then one folder per Hermes project (#21 snapshot, as is).
 * Click (or keyboard focus) selects, double-click or Enter opens. Clicking the empty desktop
 * clears the selection; right-clicking it offers Refresh (reads Hermes's projects again).
 */
export function DesktopIcons() {
  const { apps, openApp } = useWindowManager();
  const { snapshot, refresh } = useProjects();
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const myComputer = apps.find((app) => app.id === MY_COMPUTER_APP);
  const icons: Icon[] = [
    // My Computer first, as in XP (wireframe 06); it has no Start menu app entry (Places has it).
    ...(myComputer
      ? [
          {
            id: `app:${myComputer.id}`,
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
      icon: 'folder' as const,
      open: () => openApp(PROJECT_FOLDER_APP, projectFolderWindow(folder)),
    })),
  ];

  return (
    <div
      className="desktop-area"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setSelected(null);
      }}
      onContextMenu={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        const box = e.currentTarget.getBoundingClientRect();
        setMenu({ x: e.clientX - box.left, y: e.clientY - box.top });
      }}
    >
      <ul className="desktop-icons" aria-label="Desktop">
        {icons.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className={`xp-plain desktop-icon${selected === item.id ? ' desktop-icon--selected' : ''}`}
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
              <span className="desktop-icon__label">
                {item.label}
                {item.detail && (
                  <>
                    {' '}
                    <span className="desktop-icon__detail">{item.detail}</span>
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
          onClose={() => setMenu(null)}
          items={[
            {
              label: 'Refresh',
              onSelect: () => {
                setMenu(null);
                void refresh();
              },
            },
          ]}
        />
      )}
    </div>
  );
}

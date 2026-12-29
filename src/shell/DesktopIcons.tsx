import { useEffect, useRef, useState } from 'react';
import { PROJECT_FOLDER_APP, projectFolderWindow } from '../apps/projectFolderWindow';
import { isLauncher } from '../apps/types';
import { useProjects } from '../hermes/projectsContext';
import { iconUrl, type IconName } from '../icons';
import { useWindowManager } from '../wm/context';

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

  const icons: Icon[] = [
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
        <DesktopMenu
          at={menu}
          onClose={() => setMenu(null)}
          onRefresh={() => {
            setMenu(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

interface MenuProps {
  at: { x: number; y: number };
  onClose: () => void;
  onRefresh: () => void;
}

/** The desktop's right-click menu. Esc, Tab or a click elsewhere closes it. */
function DesktopMenu({ at, onClose, onRefresh }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, []);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Desktop"
      className="desktop-menu"
      style={{ left: at.x, top: at.y }}
    >
      <button
        type="button"
        role="menuitem"
        className="xp-plain desktop-menu__item"
        onClick={onRefresh}
      >
        Refresh
      </button>
    </div>
  );
}

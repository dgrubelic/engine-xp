import { isLauncher } from '../apps/types';
import { iconUrl } from '../icons';
import { useState } from 'react';
import { useWindowManager } from '../wm/context';

/**
 * One icon per registered app. Click (or keyboard focus) selects, double-click or
 * Enter opens. Clicking the empty desktop clears the selection.
 */
export function DesktopIcons() {
  const { apps, openApp } = useWindowManager();
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <div
      className="desktop-area"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setSelected(null);
      }}
    >
      <ul className="desktop-icons" aria-label="Desktop">
        {apps.filter(isLauncher).map((app) => (
          <li key={app.id}>
            <button
              type="button"
              className={`xp-plain desktop-icon${selected === app.id ? ' desktop-icon--selected' : ''}`}
              onClick={() => setSelected(app.id)}
              onFocus={() => setSelected(app.id)}
              onDoubleClick={() => openApp(app.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  openApp(app.id);
                }
              }}
            >
              <img
                className="desktop-icon__image"
                src={iconUrl(app.icon, 32)}
                alt=""
                width={32}
                height={32}
              />
              <span className="desktop-icon__label">{app.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

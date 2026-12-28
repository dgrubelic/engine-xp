import { apps } from './apps/registry';
import { APP_TITLE } from './config';
import { TempLauncher } from './launcher/TempLauncher';
import { WindowManager } from './wm/WindowManager';

/** The desktop. Wallpaper, desktop icons and the taskbar arrive in #4. */
export function App() {
  return (
    <main className="desktop">
      <h1 className="visually-hidden">{APP_TITLE}</h1>
      <WindowManager apps={apps}>
        <TempLauncher />
      </WindowManager>
    </main>
  );
}

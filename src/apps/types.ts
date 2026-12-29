import type { ComponentType } from 'react';
import type { IconName } from '../icons';
import type { Size } from '../wm/windowStore';
import type { AppMark } from './appMark';

/** Props every app component gets from its window. */
export interface AppProps {
  /** The window this instance runs in (several windows of one app can be open). */
  windowId: string;
  /** What this window shows, given by whoever opened it (empty for desktop launches). */
  params: Readonly<Record<string, string>>;
}

/** Apps with a desktop icon and a Start menu entry. */
export function isLauncher(app: AppDefinition): boolean {
  return app.launcher !== false;
}

/** One entry in the app registry (src/apps/registry.ts). */
export interface AppDefinition {
  /** Stable id, lowercase, used in state and later in saved layouts. */
  id: string;
  /** Shown in the title bar and launchers. */
  name: string;
  /** Icon name in the icon lookup (src/icons); shown at 32 px on the desktop and Start
   * menu, 16 px in title bars and the taskbar. */
  icon: IconName;
  /** A picture shown instead of `icon` in the title bar and taskbar (About: the app mark). */
  picture?: Readonly<Record<16 | 32, AppMark>>;
  component: ComponentType<AppProps>;
  defaultSize: Size;
  /** Larger than the window manager's own minimum, if the app needs it. */
  minSize?: Size;
  /** Opening it again focuses the existing window instead of a new one. */
  singleInstance?: boolean;
  /** `false` = no desktop icon or Start menu entry; another app opens it (e.g. an agent
   * window from Chats). */
  launcher?: boolean;
  /** `false` = never in Start ▸ All Programs (a settings dialog, e.g. Display Properties). */
  allPrograms?: boolean;
  /**
   * An XP dialog window (#138), like Display Properties (desk.cpl): only the ✕ button, no
   * resize edges, a title double-click does nothing, the system menu is Move and Close, and
   * Tab / Shift+Tab stay inside it. It keeps its taskbar button.
   */
  dialog?: boolean;
}

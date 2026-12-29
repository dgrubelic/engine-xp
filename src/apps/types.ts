import type { ComponentType } from 'react';
import type { IconName } from '../icons';
import type { Size } from '../wm/windowStore';

/** Props every app component gets from its window. */
export interface AppProps {
  /** The window this instance runs in (several windows of one app can be open). */
  windowId: string;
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
  component: ComponentType<AppProps>;
  defaultSize: Size;
  /** Larger than the window manager's own minimum, if the app needs it. */
  minSize?: Size;
  /** Opening it again focuses the existing window instead of a new one. */
  singleInstance?: boolean;
}

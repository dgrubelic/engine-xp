import type { ComponentType } from 'react';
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
  /** Image URL (our own or openly licensed artwork only; credit it in About). */
  icon: string;
  component: ComponentType<AppProps>;
  defaultSize: Size;
  /** Larger than the window manager's own minimum, if the app needs it. */
  minSize?: Size;
  /** Opening it again focuses the existing window instead of a new one. */
  singleInstance?: boolean;
}

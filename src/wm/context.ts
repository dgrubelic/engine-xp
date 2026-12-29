import { createContext, useContext, type Dispatch } from 'react';
import type { AppDefinition } from '../apps/types';
import type { WmAction, WmState } from './windowStore';

/** Per-window choices when opening an app; any left out come from the registry entry. */
export interface OpenOptions {
  title?: string;
  /** See `WindowSpec.titleTail`. */
  titleTail?: string;
  key?: string;
  params?: Readonly<Record<string, string>>;
}

export interface WindowManagerApi {
  state: WmState;
  dispatch: Dispatch<WmAction>;
  apps: readonly AppDefinition[];
  /** Opens a window for a registered app (or focuses it if the app is single-instance). */
  openApp: (appId: string, options?: OpenOptions) => void;
}

export const WindowManagerContext = createContext<WindowManagerApi | null>(null);

export function useWindowManager(): WindowManagerApi {
  const api = useContext(WindowManagerContext);
  if (!api) throw new Error('useWindowManager must be used inside <WindowManager>');
  return api;
}

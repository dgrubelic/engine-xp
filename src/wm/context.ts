import { createContext, useContext, type Dispatch } from 'react';
import type { AppDefinition } from '../apps/types';
import type { WmAction, WmState } from './windowStore';

export interface WindowManagerApi {
  state: WmState;
  dispatch: Dispatch<WmAction>;
  apps: readonly AppDefinition[];
  /** Opens a window for a registered app (or focuses it if the app is single-instance). */
  openApp: (appId: string) => void;
}

export const WindowManagerContext = createContext<WindowManagerApi | null>(null);

export function useWindowManager(): WindowManagerApi {
  const api = useContext(WindowManagerContext);
  if (!api) throw new Error('useWindowManager must be used inside <WindowManager>');
  return api;
}

/**
 * Shell state: which screen is up and whether the Start menu is open. Pure reducer,
 * no DOM. Window state lives in the window manager; it is dropped when the desktop
 * unmounts, so logging off or turning off closes every window. Nothing is stored.
 */

export type Phase = 'boot' | 'welcome' | 'desktop' | 'goodbye';

export interface ShellState {
  phase: Phase;
  startOpen: boolean;
}

export type ShellAction =
  | { type: 'bootDone' }
  | { type: 'logIn' }
  | { type: 'logOff' }
  | { type: 'turnOff' }
  | { type: 'startAgain' }
  | { type: 'toggleStart' }
  | { type: 'closeStart' };

export const initialShell: ShellState = { phase: 'boot', startOpen: false };

export function shellReducer(state: ShellState, action: ShellAction): ShellState {
  switch (action.type) {
    case 'bootDone':
      return state.phase === 'boot' ? { phase: 'welcome', startOpen: false } : state;
    case 'logIn':
      return state.phase === 'welcome' ? { phase: 'desktop', startOpen: false } : state;
    case 'logOff':
      return state.phase === 'desktop' ? { phase: 'welcome', startOpen: false } : state;
    case 'turnOff':
      return { phase: 'goodbye', startOpen: false };
    case 'startAgain':
      return state.phase === 'goodbye' ? { phase: 'boot', startOpen: false } : state;
    case 'toggleStart':
      return state.phase === 'desktop' ? { ...state, startOpen: !state.startOpen } : state;
    case 'closeStart':
      return state.startOpen ? { ...state, startOpen: false } : state;
  }
}

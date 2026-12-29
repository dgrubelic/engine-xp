import type { WmState } from '../../wm/windowStore';
import type { MenuSpec } from '../explorer/Explorer';
import type { DrawCount } from './klondike';
import type { PatienceAction, PatienceState } from './patienceState';

export const PATIENCE_APP = 'patience';
/** One second of play per tick, counted only while the window is in front. */
export const TICK_MS = 1000;

export type PatienceDialogName = 'backs' | 'help' | 'about';

/** This window is the active one and not minimised: the clock runs only then. */
export function isInFront(windowId: string, state: WmState): boolean {
  const win = state.windows.find((w) => w.id === windowId);
  return state.activeId === windowId && win !== undefined && !win.minimized;
}

/**
 * The Game and Help menus of the XP-era card game window, with only commands that work
 * (#155): no Options dialog, scoring styles or statistics until they exist.
 */
export function patienceMenus(
  state: PatienceState,
  act: (action: PatienceAction) => void,
  open: (dialog: PatienceDialogName) => void,
  exit: () => void,
): MenuSpec[] {
  const draw = (count: DrawCount, label: string) => ({
    label,
    checked: state.game.drawCount === count,
    radio: true,
    onSelect: () => act({ type: 'setDraw', drawCount: count }),
  });
  return [
    {
      label: 'Game',
      items: [
        { label: 'Deal', shortcut: 'F2', onSelect: () => act({ type: 'deal' }) },
        {
          label: 'Undo',
          shortcut: 'Ctrl+Z',
          disabled: state.game.history.length === 0,
          onSelect: () => act({ type: 'undo' }),
        },
        { ...draw(1, 'Draw One'), separatorBefore: true },
        draw(3, 'Draw Three'),
        { label: 'Card Back…', separatorBefore: true, onSelect: () => open('backs') },
        { label: 'Exit', separatorBefore: true, onSelect: exit },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'How to Play', onSelect: () => open('help') },
        { label: "About Wingy's Patience", separatorBefore: true, onSelect: () => open('about') },
      ],
    },
  ];
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Which accelerator a key press is: XP's F2 and Ctrl+Z (⌘Z too, the Mac's own undo key). */
export function accelerator(e: KeyLike): 'deal' | 'undo' | null {
  if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey) return 'deal';
  if ((e.key === 'z' || e.key === 'Z') && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
    return 'undo';
  }
  return null;
}

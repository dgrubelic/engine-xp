import type { CardBack } from './cardArt';
import {
  deal,
  draw,
  isWon,
  move,
  turnUp,
  undo,
  type DrawCount,
  type From,
  type Game,
  type To,
} from './klondike';

/**
 * The window's state around the pure game (#155): the deal, the player's two settings (draw
 * count, card back) and the clock. Every menu command and table click is an action of
 * `patienceReducer`, so they are tested without a window.
 */

export interface Settings {
  drawCount: DrawCount;
  back: CardBack;
}

export const DEFAULT_SETTINGS: Settings = { drawCount: 1, back: 'a' };

/** The two settings survive a restart, as XP kept its card game's options. Nothing else. */
export const SETTINGS_KEY = 'engine-xp.patience';

export function loadSettings(storage: Pick<Storage, 'getItem'> | undefined): Settings {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(SETTINGS_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return DEFAULT_SETTINGS;
    const { drawCount, back } = raw as Record<string, unknown>;
    return {
      drawCount: drawCount === 3 ? 3 : 1,
      back: back === 'b' ? 'b' : 'a',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(storage: Pick<Storage, 'setItem'> | undefined, settings: Settings) {
  try {
    storage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private mode or a full store: the settings just don't stick.
  }
}

export interface PatienceState {
  game: Game;
  back: CardBack;
  /** Whole seconds played in this deal. */
  seconds: number;
  /** The clock runs from the first action of a deal until it is won (as in XP's game). */
  started: boolean;
}

export type PatienceAction =
  | { type: 'deal'; seed?: number }
  | { type: 'undo' }
  | { type: 'setDraw'; drawCount: DrawCount; seed?: number }
  | { type: 'setBack'; back: CardBack }
  | { type: 'draw' }
  | { type: 'turnUp'; column: number }
  | { type: 'move'; from: From; to: To }
  | { type: 'tick' };

export function initialState(settings: Settings, seed?: number): PatienceState {
  return { game: deal(settings.drawCount, seed), back: settings.back, seconds: 0, started: false };
}

function played(state: PatienceState, game: Game | null): PatienceState {
  return game ? { ...state, game, started: true } : state;
}

export function patienceReducer(state: PatienceState, action: PatienceAction): PatienceState {
  switch (action.type) {
    case 'deal':
      return {
        ...state,
        game: deal(state.game.drawCount, action.seed),
        seconds: 0,
        started: false,
      };
    case 'setDraw':
      // A different draw count is a different game: XP dealt again when it changed.
      if (action.drawCount === state.game.drawCount) return state;
      return { ...state, game: deal(action.drawCount, action.seed), seconds: 0, started: false };
    case 'setBack':
      return action.back === state.back ? state : { ...state, back: action.back };
    case 'undo':
      return played(state, undo(state.game));
    case 'draw':
      return played(state, draw(state.game));
    case 'turnUp':
      return played(state, turnUp(state.game, action.column));
    case 'move':
      return played(state, move(state.game, action.from, action.to));
    case 'tick':
      return clockRuns(state) ? { ...state, seconds: state.seconds + 1 } : state;
  }
}

/** Whether a second of play counts (the window decides whether it is in front). */
export function clockRuns(state: PatienceState): boolean {
  return state.started && !isWon(state.game);
}

/** "Time: 3:27" (minutes and seconds; hours roll into minutes). */
export function clockText(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

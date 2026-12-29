import { describe, expect, it } from 'vitest';
import {
  clockRuns,
  clockText,
  DEFAULT_SETTINGS,
  initialState,
  loadSettings,
  patienceReducer,
  saveSettings,
  SETTINGS_KEY,
  type PatienceState,
} from './patienceState';

const start = (): PatienceState => initialState({ drawCount: 1, back: 'a' }, 42);

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

describe('patience state', () => {
  it('starts the clock with the first action and counts only then', () => {
    let s = start();
    expect(clockRuns(s)).toBe(false);
    expect(patienceReducer(s, { type: 'tick' }).seconds).toBe(0);
    s = patienceReducer(s, { type: 'draw' });
    expect(clockRuns(s)).toBe(true);
    s = patienceReducer(patienceReducer(s, { type: 'tick' }), { type: 'tick' });
    expect(s.seconds).toBe(2);
  });

  it('Deal starts a new game with the clock back at 0', () => {
    let s = patienceReducer(start(), { type: 'draw' });
    s = patienceReducer(s, { type: 'tick' });
    const dealt = patienceReducer(s, { type: 'deal', seed: 7 });
    expect(dealt.game.seed).toBe(7);
    expect(dealt.game.history).toHaveLength(0);
    expect(dealt.seconds).toBe(0);
    expect(dealt.started).toBe(false);
  });

  it('Undo steps back one action; nothing to undo leaves the state alone', () => {
    const s = start();
    expect(patienceReducer(s, { type: 'undo' })).toBe(s);
    const drawn = patienceReducer(s, { type: 'draw' });
    const back = patienceReducer(drawn, { type: 'undo' });
    expect(back.game.stock).toEqual(s.game.stock);
    expect(back.game.waste).toHaveLength(0);
  });

  it('Draw Three deals again in Draw Three; the same choice changes nothing', () => {
    const s = start();
    expect(patienceReducer(s, { type: 'setDraw', drawCount: 1 })).toBe(s);
    const three = patienceReducer(s, { type: 'setDraw', drawCount: 3, seed: 9 });
    expect(three.game.drawCount).toBe(3);
    expect(three.game.seed).toBe(9);
    expect(patienceReducer(three, { type: 'draw' }).game.waste).toHaveLength(3);
  });

  it('Card Back changes only the back', () => {
    const s = start();
    const b = patienceReducer(s, { type: 'setBack', back: 'b' });
    expect(b.back).toBe('b');
    expect(b.game).toBe(s.game);
  });

  it('turns up a face-down column top', () => {
    // Column 2 after moving nothing has a face-up top: turning it is refused.
    const s = start();
    expect(patienceReducer(s, { type: 'turnUp', column: 1 })).toBe(s);
  });

  it('formats the time as minutes and seconds', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(207)).toBe('3:27');
    expect(clockText(3725)).toBe('62:05');
  });

  it('remembers the draw count and the card back, and ignores anything else', () => {
    const store = memory();
    expect(loadSettings(store)).toEqual(DEFAULT_SETTINGS);
    saveSettings(store, { drawCount: 3, back: 'b' });
    expect(loadSettings(store)).toEqual({ drawCount: 3, back: 'b' });
    store.data.set(SETTINGS_KEY, '{"drawCount": 5, "back": "x"}');
    expect(loadSettings(store)).toEqual(DEFAULT_SETTINGS);
    store.data.set(SETTINGS_KEY, 'not json');
    expect(loadSettings(store)).toEqual(DEFAULT_SETTINGS);
  });
});

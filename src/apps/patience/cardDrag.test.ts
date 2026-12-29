import { describe, expect, it } from 'vitest';
import {
  dropTarget,
  foundationFor,
  inflate,
  moveRect,
  overlap,
  parseFrom,
  parseTo,
  type DropTarget,
  type Rect,
} from './cardDrag';
import { deal, type Card, type Game, type Rank, type Suit } from './klondike';
import { patienceReducer, initialState, DEFAULT_SETTINGS } from './patienceState';

const up = (rank: Rank, suit: Suit): Card => ({ rank, suit, faceUp: true });
const down = (rank: Rank, suit: Suit): Card => ({ rank, suit, faceUp: false });

/** A table set up by hand: column 0 = 9♠ 8♥ 7♣ (a run), column 1 = 10♦, column 2 = 10♣,
 *  column 3 empty, column 4 = a face-down card under K♥; waste A♥; foundation 1 = A♠. */
function table(): Game {
  return {
    ...deal(1, 1),
    stock: [],
    waste: [up(1, 'hearts')],
    foundations: [[], [up(1, 'spades')], [], []],
    tableau: [
      [down(4, 'clubs'), up(9, 'spades'), up(8, 'hearts'), up(7, 'clubs')],
      [up(10, 'diamonds')],
      [up(10, 'clubs')],
      [],
      [down(5, 'clubs'), up(13, 'hearts')],
      [up(2, 'spades')],
      [up(2, 'hearts')],
    ],
    history: [],
  };
}

const W = 52;
const H = 73;
const GAP = 12;
const rect = (left: number, top: number, height = H): Rect => ({
  left,
  top,
  right: left + W,
  bottom: top + height,
});
const colX = (c: number) => GAP + c * (W + GAP);

/** The seven columns side by side at the 52 px size, each one card tall. */
const columns: DropTarget[] = Array.from({ length: 7 }, (_, c) => ({
  to: { pile: 'tableau', index: c },
  rect: rect(colX(c), 100),
}));
const foundations: DropTarget[] = Array.from({ length: 4 }, (_, f) => ({
  to: { pile: 'foundation', index: f },
  rect: rect(colX(3 + f), 10),
}));
const targets = [...columns, ...foundations];

describe('data attributes', () => {
  it('reads the three kinds of source', () => {
    expect(parseFrom('waste')).toEqual({ pile: 'waste' });
    expect(parseFrom('foundation:2')).toEqual({ pile: 'foundation', index: 2 });
    expect(parseFrom('tableau:6:11')).toEqual({ pile: 'tableau', index: 6, card: 11 });
  });

  it('refuses anything else', () => {
    for (const bad of [
      null,
      undefined,
      '',
      'waste:1',
      'tableau:1',
      'tableau:x:1',
      'stock',
      'foundation:-1',
      'tableau:1:2:3',
    ]) {
      expect(parseFrom(bad)).toBeNull();
    }
  });

  it('reads drop targets', () => {
    expect(parseTo('tableau:3')).toEqual({ pile: 'tableau', index: 3 });
    expect(parseTo('foundation:0')).toEqual({ pile: 'foundation', index: 0 });
    for (const bad of [null, 'waste', 'tableau', 'tableau:1:2', 'stock:0']) {
      expect(parseTo(bad)).toBeNull();
    }
  });
});

describe('rectangles', () => {
  it('measures the shared area', () => {
    expect(overlap(rect(0, 0), rect(26, 0))).toBe(26 * H);
    expect(overlap(rect(0, 0), rect(W, 0))).toBe(0);
    expect(overlap(rect(0, 0), rect(0, 200))).toBe(0);
  });

  it('inflates and moves', () => {
    expect(inflate(rect(10, 10), 6)).toEqual({ left: 4, top: 4, right: 68, bottom: 89 });
    expect(moveRect(rect(10, 10), 5, -5)).toEqual(rect(15, 5));
  });
});

describe('drop target (hit testing)', () => {
  const run = { pile: 'tableau', index: 0, card: 1 } as const; // 9♠ 8♥ 7♣

  it('lands on the legal pile the card covers', () => {
    // 9♠ dropped right on column 1 (10♦).
    expect(dropTarget(table(), run, rect(colX(1), 100), targets)).toEqual({
      pile: 'tableau',
      index: 1,
    });
  });

  it('ignores illegal piles even when they are covered more', () => {
    // Mostly over column 2 (10♣, same colour), a little over column 1 (10♦): goes to 1.
    const card = rect(colX(2) - 20, 100);
    expect(dropTarget(table(), run, card, targets)).toEqual({ pile: 'tableau', index: 1 });
  });

  it('picks the legal pile covered most', () => {
    // A♥ from the waste: foundations 0, 2 and 3 are empty (all legal); 2 is covered most.
    const card = rect(colX(5) - 10, 10);
    expect(dropTarget(table(), { pile: 'waste' }, card, targets)).toEqual({
      pile: 'foundation',
      index: 2,
    });
  });

  it('goes back when no legal pile is covered', () => {
    expect(dropTarget(table(), run, rect(colX(2), 100), targets)).toBeNull();
    expect(dropTarget(table(), run, rect(colX(1), 300), targets)).toBeNull();
    // Its own column never counts.
    expect(dropTarget(table(), run, rect(colX(0), 100), targets)).toBeNull();
  });

  it('counts half a gap around each pile as the pile (a near miss lands)', () => {
    // Just below column 1's bottom card, touching no pile at all.
    const card = rect(colX(1), 100 + H + 2);
    expect(dropTarget(table(), run, card, targets)).toBeNull();
    expect(dropTarget(table(), run, card, targets, GAP / 2)).toEqual({
      pile: 'tableau',
      index: 1,
    });
  });

  it('never lands on a legal pile it does not touch while it lies on an illegal one', () => {
    // Over column 2 (10♣, illegal) and the gap, within the slack of column 1 (10♦, legal) but
    // not touching it: goes back.
    const card = rect(colX(2) - GAP / 2 - 1, 100);
    expect(overlap(card, columns[1]!.rect)).toBe(0);
    expect(overlap(card, inflate(columns[1]!.rect, GAP / 2))).toBeGreaterThan(0);
    expect(dropTarget(table(), run, card, targets, GAP / 2)).toBeNull();
    // Touching column 1 by a pixel while mostly on column 2: column 1 is the touched legal one.
    expect(dropTarget(table(), run, rect(colX(1) + W - 1, 100), targets, GAP / 2)).toEqual({
      pile: 'tableau',
      index: 1,
    });
  });

  it('lets only a King onto an empty column', () => {
    const king = { pile: 'tableau', index: 4, card: 1 } as const;
    expect(dropTarget(table(), king, rect(colX(3), 100), targets)).toEqual({
      pile: 'tableau',
      index: 3,
    });
    expect(dropTarget(table(), run, rect(colX(3), 100), targets)).toBeNull();
  });
});

describe('double-click to a foundation', () => {
  it('sends a legal top card to the first foundation that takes it', () => {
    expect(foundationFor(table(), { pile: 'waste' })).toEqual({ pile: 'foundation', index: 0 });
    expect(foundationFor(table(), { pile: 'tableau', index: 5, card: 0 })).toEqual({
      pile: 'foundation',
      index: 1,
    });
  });

  it('does nothing for a card that may not go, or is not a top card', () => {
    expect(foundationFor(table(), { pile: 'tableau', index: 6, card: 0 })).toBeNull();
    expect(foundationFor(table(), { pile: 'tableau', index: 0, card: 1 })).toBeNull();
    expect(foundationFor(table(), { pile: 'foundation', index: 1 })).toBeNull();
  });
});

describe('move dispatch', () => {
  const start = () => ({ ...initialState(DEFAULT_SETTINGS, 1), game: table() });

  it('moves the whole run and starts the clock', () => {
    const next = patienceReducer(start(), {
      type: 'move',
      from: { pile: 'tableau', index: 0, card: 1 },
      to: { pile: 'tableau', index: 1 },
    });
    expect(next.started).toBe(true);
    expect(next.game.tableau[0]).toEqual([down(4, 'clubs')]);
    expect(next.game.tableau[1]!.map((c) => c.rank)).toEqual([10, 9, 8, 7]);
    // Undo takes the whole move back.
    expect(patienceReducer(next, { type: 'undo' }).game.tableau).toEqual(table().tableau);
  });

  it('scores a card sent home', () => {
    const next = patienceReducer(start(), {
      type: 'move',
      from: { pile: 'waste' },
      to: { pile: 'foundation', index: 0 },
    });
    expect(next.game.foundations[0]).toEqual([up(1, 'hearts')]);
    expect(next.game.score).toBe(10);
  });

  it('changes nothing for an illegal move', () => {
    const before = start();
    const next = patienceReducer(before, {
      type: 'move',
      from: { pile: 'tableau', index: 0, card: 1 },
      to: { pile: 'tableau', index: 2 },
    });
    expect(next).toBe(before);
  });
});

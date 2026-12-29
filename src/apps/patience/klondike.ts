/**
 * Wingy's Patience: Klondike rules as plain data and pure functions (no React, no DOM).
 *
 * Every action takes a `Game` and returns the next `Game`, or `null` when the action is not
 * legal, so a window can render any state and only ever call these functions. The layout uses
 * the familiar names: `stock` and `waste` top left, four `foundations` top right, seven
 * `tableau` columns below. In every pile the LAST card of the array is the top card.
 *
 * Undo: unlimited within one deal. Every action (move, draw, recycle, turning a card) stores the
 * state before it; `undo` steps back one action at a time and puts the score back too. A new
 * deal starts with an empty history.
 *
 * Score (our own, see `POINTS`): +10 a card onto a foundation, +5 waste to tableau, +5 turning a
 * face-down tableau card, -10 a card from a foundation back to the tableau, -20 recycling the
 * waste in Draw One (free in Draw Three). The score never goes below 0. Undo is free.
 */

export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export type Suit = (typeof SUITS)[number];
/** 1 = Ace, 11 = Jack, 12 = Queen, 13 = King. */
export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13;
export type DrawCount = 1 | 3;

export interface Card {
  readonly suit: Suit;
  readonly rank: Rank;
  readonly faceUp: boolean;
}

/** Everything one undo step restores. */
export interface Table {
  readonly stock: readonly Card[];
  readonly waste: readonly Card[];
  readonly foundations: readonly (readonly Card[])[];
  readonly tableau: readonly (readonly Card[])[];
  readonly score: number;
}

export interface Game extends Table {
  readonly drawCount: DrawCount;
  /** The shuffle seed of this deal (the same seed always deals the same cards). */
  readonly seed: number;
  /** Earlier states, oldest first; `undo` pops the last one. */
  readonly history: readonly Table[];
}

/** Where a move picks cards up. `card` is the index in the column of the lowest card moved. */
export type From =
  | { readonly pile: 'waste' }
  | { readonly pile: 'foundation'; readonly index: number }
  | { readonly pile: 'tableau'; readonly index: number; readonly card: number };

/** Where a move puts cards down. */
export type To =
  | { readonly pile: 'foundation'; readonly index: number }
  | { readonly pile: 'tableau'; readonly index: number };

export const POINTS = {
  toFoundation: 10,
  wasteToTableau: 5,
  turnUp: 5,
  foundationToTableau: -10,
  recycleDrawOne: -20,
} as const;

export const COLUMNS = 7;
export const FOUNDATIONS = 4;
const KING: Rank = 13;
const ACE: Rank = 1;

export function isRed(card: Pick<Card, 'suit'>): boolean {
  return card.suit === 'hearts' || card.suit === 'diamonds';
}

/** A small seeded generator (mulberry32): returns floats in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fresh random seed for play. */
export function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
}

/** All 52 cards face down, shuffled by the seed (Fisher-Yates). */
export function shuffledDeck(seed: number): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 13; rank++) deck.push({ suit, rank: rank as Rank, faceUp: false });
  }
  const random = seededRandom(seed);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}

/**
 * A new deal: column n gets n cards (1 to 7), dealt row by row as at a real table, with the top
 * card of each column face up; the other 24 cards are the stock. Without a seed it is random.
 */
export function deal(drawCount: DrawCount, seed: number = randomSeed()): Game {
  const deck = shuffledDeck(seed);
  const tableau: Card[][] = Array.from({ length: COLUMNS }, () => []);
  for (let row = 0; row < COLUMNS; row++) {
    for (let col = row; col < COLUMNS; col++) {
      const card = deck.pop()!;
      tableau[col]!.push(col === row ? { ...card, faceUp: true } : card);
    }
  }
  return {
    stock: deck,
    waste: [],
    foundations: Array.from({ length: FOUNDATIONS }, () => []),
    tableau,
    score: 0,
    drawCount,
    seed,
    history: [],
  };
}

function top<T>(pile: readonly T[]): T | undefined {
  return pile[pile.length - 1];
}

function table(game: Game): Table {
  const { stock, waste, foundations, tableau, score } = game;
  return { stock, waste, foundations, tableau, score };
}

/** The next game after an action: the old table goes onto the undo history. */
function next(game: Game, changes: Partial<Table>, points: number): Game {
  return {
    ...game,
    ...changes,
    score: Math.max(0, game.score + points),
    history: [...game.history, table(game)],
  };
}

function replace<T>(list: readonly T[], index: number, value: T): T[] {
  return list.map((item, i) => (i === index ? value : item));
}

/**
 * Click on the stock: turns the next one or three cards onto the waste. When the stock is empty
 * the whole waste goes back face down as the new stock, in its original order. `null` when both
 * are empty.
 */
export function draw(game: Game): Game | null {
  if (game.stock.length === 0) {
    if (game.waste.length === 0) return null;
    const stock = [...game.waste].reverse().map((card) => ({ ...card, faceUp: false }));
    const points = game.drawCount === 1 ? POINTS.recycleDrawOne : 0;
    return next(game, { stock, waste: [] }, points);
  }
  const stock = [...game.stock];
  const waste = [...game.waste];
  for (let i = 0; i < game.drawCount && stock.length > 0; i++) {
    waste.push({ ...stock.pop()!, faceUp: true });
  }
  return next(game, { stock, waste }, 0);
}

/** Turns the face-down top card of a tableau column face up. */
export function turnUp(game: Game, column: number): Game | null {
  const cards = game.tableau[column];
  const card = cards && top(cards);
  if (!cards || !card || card.faceUp) return null;
  const turned = [...cards.slice(0, -1), { ...card, faceUp: true }];
  return next(game, { tableau: replace(game.tableau, column, turned) }, POINTS.turnUp);
}

/** The cards a move would pick up, or `null` when they cannot be picked up. */
function pickUp(game: Game, from: From): readonly Card[] | null {
  if (from.pile === 'waste') {
    const card = top(game.waste);
    return card ? [card] : null;
  }
  if (from.pile === 'foundation') {
    const card = game.foundations[from.index] && top(game.foundations[from.index]!);
    return card ? [card] : null;
  }
  const column = game.tableau[from.index];
  if (!column || from.card < 0 || from.card >= column.length) return null;
  const run = column.slice(from.card);
  for (let i = 0; i < run.length; i++) {
    const card = run[i]!;
    if (!card.faceUp) return null;
    const below = run[i - 1];
    if (below && !(below.rank === card.rank + 1 && isRed(below) !== isRed(card))) return null;
  }
  return run;
}

function canDrop(game: Game, cards: readonly Card[], to: To): boolean {
  const first = cards[0];
  if (!first) return false;
  if (to.pile === 'foundation') {
    const pile = game.foundations[to.index];
    if (!pile || cards.length !== 1) return false;
    const onto = top(pile);
    return onto ? onto.suit === first.suit && first.rank === onto.rank + 1 : first.rank === ACE;
  }
  const column = game.tableau[to.index];
  if (!column) return false;
  const onto = top(column);
  if (!onto) return first.rank === KING;
  return onto.faceUp && onto.rank === first.rank + 1 && isRed(onto) !== isRed(first);
}

function samePile(from: From, to: To): boolean {
  return from.pile === to.pile && 'index' in from && from.index === to.index;
}

/** Whether `move(game, from, to)` would succeed (for drag feedback). */
export function canMove(game: Game, from: From, to: To): boolean {
  if (samePile(from, to)) return false;
  if (from.pile === 'foundation' && to.pile === 'foundation') return false;
  const cards = pickUp(game, from);
  return cards !== null && canDrop(game, cards, to);
}

/**
 * Moves one card, or a face-up run from a tableau column, if the rules allow it:
 * tableau = one rank lower and the other colour, only a King (with its run) onto an empty
 * column; foundation = Ace first, then the same suit one rank up, one card at a time.
 */
export function move(game: Game, from: From, to: To): Game | null {
  if (!canMove(game, from, to)) return null;
  const cards = pickUp(game, from)!;

  let { waste, foundations, tableau } = game;
  if (from.pile === 'waste') waste = waste.slice(0, -1);
  else if (from.pile === 'foundation') {
    foundations = replace(foundations, from.index, foundations[from.index]!.slice(0, -1));
  } else tableau = replace(tableau, from.index, tableau[from.index]!.slice(0, from.card));

  if (to.pile === 'foundation') {
    foundations = replace(foundations, to.index, [...foundations[to.index]!, ...cards]);
  } else tableau = replace(tableau, to.index, [...tableau[to.index]!, ...cards]);

  let points = 0;
  if (to.pile === 'foundation') points = POINTS.toFoundation;
  else if (from.pile === 'waste') points = POINTS.wasteToTableau;
  else if (from.pile === 'foundation') points = POINTS.foundationToTableau;

  return next(game, { waste, foundations, tableau }, points);
}

/** Steps back one action (score included). `null` when nothing is left to undo in this deal. */
export function undo(game: Game): Game | null {
  const previous = top(game.history);
  if (!previous) return null;
  return { ...game, ...previous, history: game.history.slice(0, -1) };
}

/** Won when all 52 cards are on the foundations. */
export function isWon(game: Game): boolean {
  return game.foundations.every((pile) => pile.length === 13);
}

import { describe, expect, it } from 'vitest';
import {
  type Card,
  type Game,
  type Rank,
  type Suit,
  POINTS,
  canMove,
  deal,
  draw,
  isWon,
  move,
  shuffledDeck,
  SUITS,
  turnUp,
  undo,
} from './klondike';

const SUIT: Record<string, Suit> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
const RANK: Record<string, number> = { A: 1, T: 10, J: 11, Q: 12, K: 13 };

/** 'KS' = King of spades face up, '_7H' = seven of hearts face down; T = 10. */
function c(code: string): Card {
  const down = code.startsWith('_');
  const body = down ? code.slice(1) : code;
  const rankText = body.slice(0, -1);
  const rank = (RANK[rankText] ?? Number(rankText)) as Rank;
  return { suit: SUIT[body.slice(-1)]!, rank, faceUp: !down };
}

function cards(text: string): Card[] {
  return text.split(' ').filter(Boolean).map(c);
}

function game(parts: {
  stock?: string;
  waste?: string;
  foundations?: string[];
  tableau?: string[];
  drawCount?: 1 | 3;
  score?: number;
}): Game {
  return {
    stock: cards(parts.stock ?? ''),
    waste: cards(parts.waste ?? ''),
    foundations: [0, 1, 2, 3].map((i) => cards(parts.foundations?.[i] ?? '')),
    tableau: [0, 1, 2, 3, 4, 5, 6].map((i) => cards(parts.tableau?.[i] ?? '')),
    score: parts.score ?? 0,
    drawCount: parts.drawCount ?? 1,
    seed: 1,
    history: [],
  };
}

const key = (card: Card) => `${card.rank}${card.suit}`;

describe('shuffle and deal', () => {
  it('the same seed gives the same deck, another seed another one', () => {
    expect(shuffledDeck(42)).toEqual(shuffledDeck(42));
    expect(shuffledDeck(42)).not.toEqual(shuffledDeck(43));
  });

  it('a deck holds each of the 52 cards once, face down', () => {
    const deck = shuffledDeck(7);
    expect(deck).toHaveLength(52);
    expect(new Set(deck.map(key)).size).toBe(52);
    expect(deck.every((card) => !card.faceUp)).toBe(true);
    for (const suit of SUITS) expect(deck.filter((card) => card.suit === suit)).toHaveLength(13);
  });

  it('deals 1 to 7 cards per column with only the top card face up, 24 in the stock', () => {
    const g = deal(1, 123);
    expect(g.tableau.map((col) => col.length)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const col of g.tableau) {
      expect(col.map((card) => card.faceUp)).toEqual(col.map((_, i) => i === col.length - 1));
    }
    expect(g.stock).toHaveLength(24);
    expect(g.stock.every((card) => !card.faceUp)).toBe(true);
    expect(g.waste).toEqual([]);
    expect(g.foundations).toEqual([[], [], [], []]);
    expect(g.score).toBe(0);
    expect(g.history).toEqual([]);
    expect(g.seed).toBe(123);
    const all = [...g.stock, ...g.tableau.flat()];
    expect(new Set(all.map(key)).size).toBe(52);
  });

  it('deals deterministically by seed and randomly without one', () => {
    expect(deal(3, 99).tableau).toEqual(deal(3, 99).tableau);
    expect(deal(3, 99).drawCount).toBe(3);
    const seeds = new Set(Array.from({ length: 5 }, () => deal(1).seed));
    expect(seeds.size).toBeGreaterThan(1);
  });
});

describe('draw and recycle', () => {
  it('Draw One turns one card face up onto the waste', () => {
    const g = draw(game({ stock: '_2C _3D _4H' }))!;
    expect(g.stock).toEqual(cards('_2C _3D'));
    expect(g.waste).toEqual(cards('4H'));
    expect(g.score).toBe(0);
  });

  it('Draw Three turns three cards, the third one drawn on top; fewer when fewer are left', () => {
    let g = draw(game({ drawCount: 3, stock: '_AS _2C _3D _4H' }))!;
    expect(g.waste).toEqual(cards('4H 3D 2C'));
    expect(g.stock).toEqual(cards('_AS'));
    g = draw(g)!;
    expect(g.waste).toEqual(cards('4H 3D 2C AS'));
    expect(g.stock).toEqual([]);
  });

  it('an empty stock takes the waste back face down in the original order', () => {
    const start = game({ stock: '_2C _3D _4H' });
    let g = draw(draw(draw(start)!)!)!;
    expect(g.stock).toEqual([]);
    g = draw(g)!;
    expect(g.stock).toEqual(start.stock);
    expect(g.waste).toEqual([]);
    expect(g.score).toBe(0); // the -20 is floored at 0
  });

  it('recycling costs 20 in Draw One and nothing in Draw Three', () => {
    expect(draw(game({ waste: '2C', score: 50 }))!.score).toBe(50 + POINTS.recycleDrawOne);
    expect(draw(game({ waste: '2C', score: 50, drawCount: 3 }))!.score).toBe(50);
  });

  it('nothing to draw when stock and waste are both empty', () => {
    expect(draw(game({}))).toBeNull();
  });
});

describe('tableau moves', () => {
  it('one rank lower and the other colour', () => {
    const g = game({ tableau: ['9H', '8S', '8D', '7H'] });
    const ok = move(g, { pile: 'tableau', index: 1, card: 0 }, { pile: 'tableau', index: 0 })!;
    expect(ok.tableau[0]).toEqual(cards('9H 8S'));
    expect(ok.tableau[1]).toEqual([]);
    expect(ok.score).toBe(0);
    // same colour
    expect(
      move(g, { pile: 'tableau', index: 2, card: 0 }, { pile: 'tableau', index: 0 }),
    ).toBeNull();
    // wrong rank
    expect(
      move(g, { pile: 'tableau', index: 3, card: 0 }, { pile: 'tableau', index: 0 }),
    ).toBeNull();
  });

  it('moves a face-up run and leaves the cards under it', () => {
    const g = game({ tableau: ['_2C 9S 8H 7C', 'TD'] });
    const next = move(g, { pile: 'tableau', index: 0, card: 1 }, { pile: 'tableau', index: 1 })!;
    expect(next.tableau[1]).toEqual(cards('TD 9S 8H 7C'));
    expect(next.tableau[0]).toEqual(cards('_2C'));
  });

  it('never picks up face-down cards or a broken run', () => {
    const g = game({ tableau: ['_9S 8H', 'TD', '9S 8H 8C', 'TH'] });
    expect(canMove(g, { pile: 'tableau', index: 0, card: 0 }, { pile: 'tableau', index: 1 })).toBe(
      false,
    );
    expect(canMove(g, { pile: 'tableau', index: 2, card: 0 }, { pile: 'tableau', index: 3 })).toBe(
      false,
    );
  });

  it('only a King (with its run) goes into an empty column', () => {
    const g = game({ tableau: ['KH QS', 'QD', ''] });
    expect(canMove(g, { pile: 'tableau', index: 1, card: 0 }, { pile: 'tableau', index: 2 })).toBe(
      false,
    );
    const next = move(g, { pile: 'tableau', index: 0, card: 0 }, { pile: 'tableau', index: 2 })!;
    expect(next.tableau[2]).toEqual(cards('KH QS'));
  });

  it('never onto a face-down card, onto its own column, or with bad indexes', () => {
    const g = game({ tableau: ['_9S', '8H', 'KS'] });
    expect(canMove(g, { pile: 'tableau', index: 1, card: 0 }, { pile: 'tableau', index: 0 })).toBe(
      false,
    );
    expect(canMove(g, { pile: 'tableau', index: 1, card: 0 }, { pile: 'tableau', index: 1 })).toBe(
      false,
    );
    expect(canMove(g, { pile: 'tableau', index: 1, card: 5 }, { pile: 'tableau', index: 2 })).toBe(
      false,
    );
    expect(canMove(g, { pile: 'tableau', index: 9, card: 0 }, { pile: 'tableau', index: 2 })).toBe(
      false,
    );
    expect(canMove(g, { pile: 'tableau', index: 1, card: 0 }, { pile: 'tableau', index: 7 })).toBe(
      false,
    );
  });
});

describe('foundation moves', () => {
  it('an Ace starts a foundation, then the same suit one up, +10 each', () => {
    let g = game({ tableau: ['AH', '2H', '2S', '3H'] });
    expect(
      canMove(g, { pile: 'tableau', index: 1, card: 0 }, { pile: 'foundation', index: 0 }),
    ).toBe(false);
    g = move(g, { pile: 'tableau', index: 0, card: 0 }, { pile: 'foundation', index: 0 })!;
    expect(g.score).toBe(POINTS.toFoundation);
    expect(
      canMove(g, { pile: 'tableau', index: 2, card: 0 }, { pile: 'foundation', index: 0 }),
    ).toBe(false);
    expect(
      canMove(g, { pile: 'tableau', index: 3, card: 0 }, { pile: 'foundation', index: 0 }),
    ).toBe(false);
    g = move(g, { pile: 'tableau', index: 1, card: 0 }, { pile: 'foundation', index: 0 })!;
    expect(g.foundations[0]).toEqual(cards('AH 2H'));
    expect(g.score).toBe(2 * POINTS.toFoundation);
  });

  it('only one card at a time onto a foundation', () => {
    const g = game({ foundations: ['AS'], tableau: ['3D 2S'] });
    expect(
      canMove(g, { pile: 'tableau', index: 0, card: 0 }, { pile: 'foundation', index: 0 }),
    ).toBe(false);
    expect(
      canMove(g, { pile: 'tableau', index: 0, card: 1 }, { pile: 'foundation', index: 0 }),
    ).toBe(true);
  });

  it('a foundation card goes back to the tableau for -10, never to another foundation', () => {
    const g = game({ foundations: ['AS 2S 3S', '', 'AH'], tableau: ['4H'], score: 30 });
    const next = move(g, { pile: 'foundation', index: 0 }, { pile: 'tableau', index: 0 })!;
    expect(next.tableau[0]).toEqual(cards('4H 3S'));
    expect(next.foundations[0]).toEqual(cards('AS 2S'));
    expect(next.score).toBe(30 + POINTS.foundationToTableau);
    expect(move(g, { pile: 'foundation', index: 2 }, { pile: 'foundation', index: 1 })).toBeNull();
    expect(
      move(game({}), { pile: 'foundation', index: 0 }, { pile: 'tableau', index: 0 }),
    ).toBeNull();
  });
});

describe('waste moves', () => {
  it('the top waste card goes to the tableau (+5) or a foundation (+10)', () => {
    const g = game({ waste: 'AD 8D', tableau: ['9S'] });
    const toTableau = move(g, { pile: 'waste' }, { pile: 'tableau', index: 0 })!;
    expect(toTableau.tableau[0]).toEqual(cards('9S 8D'));
    expect(toTableau.waste).toEqual(cards('AD'));
    expect(toTableau.score).toBe(POINTS.wasteToTableau);
    const toFoundation = move(toTableau, { pile: 'waste' }, { pile: 'foundation', index: 3 })!;
    expect(toFoundation.foundations[3]).toEqual(cards('AD'));
    expect(toFoundation.waste).toEqual([]);
    expect(toFoundation.score).toBe(POINTS.wasteToTableau + POINTS.toFoundation);
  });

  it('nothing to move from an empty waste, and illegal targets are refused', () => {
    expect(
      move(game({ tableau: ['9S'] }), { pile: 'waste' }, { pile: 'tableau', index: 0 }),
    ).toBeNull();
    const g = game({ waste: '8S', tableau: ['9S'] });
    expect(move(g, { pile: 'waste' }, { pile: 'tableau', index: 0 })).toBeNull();
    expect(move(g, { pile: 'waste' }, { pile: 'foundation', index: 0 })).toBeNull();
  });
});

describe('turning a face-down card', () => {
  it('turns the top card for +5, only when it is face down', () => {
    const g = game({ tableau: ['_2C _9S', '8H'] });
    const next = turnUp(g, 0)!;
    expect(next.tableau[0]).toEqual(cards('_2C 9S'));
    expect(next.score).toBe(POINTS.turnUp);
    expect(turnUp(next, 0)).toBeNull();
    expect(turnUp(g, 1)).toBeNull();
    expect(turnUp(g, 2)).toBeNull(); // empty column
    expect(turnUp(g, 9)).toBeNull();
  });
});

describe('undo', () => {
  it('steps back through every action type, score included, down to the deal', () => {
    const start = game({ stock: '_7C', tableau: ['_2C AH', '8D'], waste: '' });
    const steps: Game[] = [start];
    const add = (g: Game | null) => {
      expect(g).not.toBeNull();
      steps.push(g!);
      return g!;
    };
    let g = add(
      move(start, { pile: 'tableau', index: 0, card: 1 }, { pile: 'foundation', index: 0 }),
    );
    g = add(turnUp(g, 0));
    g = add(draw(g));
    g = add(move(g, { pile: 'waste' }, { pile: 'tableau', index: 1 }));
    expect(g.score).toBe(POINTS.toFoundation + POINTS.turnUp + POINTS.wasteToTableau);
    expect(g.history).toHaveLength(steps.length - 1);

    for (let i = steps.length - 2; i >= 0; i--) {
      g = undo(g)!;
      expect(g).toEqual(steps[i]);
    }
    expect(undo(g)).toBeNull();
  });

  it('undoes a recycle', () => {
    const g = game({ waste: '2C 3D', score: 40 });
    const recycled = draw(g)!;
    expect(undo(recycled)).toEqual(g);
  });

  it('a new deal has nothing to undo', () => {
    expect(undo(deal(1, 5))).toBeNull();
  });
});

describe('win', () => {
  const full = (suit: string) =>
    ['A', 2, 3, 4, 5, 6, 7, 8, 9, 'T', 'J', 'Q', 'K'].map((r) => `${r}${suit}`).join(' ');

  it('won only when all 52 cards are on the foundations', () => {
    const almost = game({
      foundations: [full('S'), full('H'), full('D'), full('C').replace(' KC', '')],
      waste: 'KC',
      score: 510,
    });
    expect(isWon(almost)).toBe(false);
    const won = move(almost, { pile: 'waste' }, { pile: 'foundation', index: 3 })!;
    expect(isWon(won)).toBe(true);
    expect(won.score).toBe(520);
    expect(isWon(deal(1, 1))).toBe(false);
  });
});

describe('a whole deal played by the rules keeps all 52 cards', () => {
  it('random legal play never loses or duplicates a card', () => {
    let g = deal(3, 2026);
    for (let step = 0; step < 400; step++) {
      const options: (Game | null)[] = [draw(g)];
      for (let col = 0; col < 7; col++) options.push(turnUp(g, col));
      for (let col = 0; col < 7; col++) {
        for (let card = 0; card < g.tableau[col]!.length; card++) {
          for (let to = 0; to < 7; to++) {
            options.push(
              move(g, { pile: 'tableau', index: col, card }, { pile: 'tableau', index: to }),
            );
          }
          for (let f = 0; f < 4; f++) {
            options.push(
              move(g, { pile: 'tableau', index: col, card }, { pile: 'foundation', index: f }),
            );
          }
        }
      }
      for (let f = 0; f < 4; f++)
        options.push(move(g, { pile: 'waste' }, { pile: 'foundation', index: f }));
      for (let to = 0; to < 7; to++)
        options.push(move(g, { pile: 'waste' }, { pile: 'tableau', index: to }));
      const legal = options.filter((o): o is Game => o !== null);
      if (legal.length === 0) break;
      g = legal[(step * 7919) % legal.length]!;
      const all = [...g.stock, ...g.waste, ...g.foundations.flat(), ...g.tableau.flat()];
      expect(new Set(all.map(key)).size).toBe(52);
      expect(all).toHaveLength(52);
      expect(g.score).toBeGreaterThanOrEqual(0);
    }
  });
});

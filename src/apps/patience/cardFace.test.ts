import { describe, expect, it } from 'vitest';
import { courtUrl } from './cardArt';
import { BLACK, cardName, facePlan, RED, rankWidth } from './cardFace';

describe('card face plan', () => {
  it('shows the court letter below 64 px and the court picture from 64 px', () => {
    const small = facePlan({ rank: 12, suit: 'hearts' }, 63);
    expect(small.centre).toMatchObject({ kind: 'letter', letter: 'Q' });
    if (small.centre.kind !== 'letter') throw new Error('letter');
    // Art README: bold, 0.46 x the width, at about 74 % of the height.
    expect(small.centre.fontSize).toBeCloseTo(63 * 0.46);
    expect(small.centre.y).toBeCloseTo(small.height * 0.74);

    const full = facePlan({ rank: 12, suit: 'hearts' }, 64);
    expect(full.centre).toEqual({
      kind: 'picture',
      x: 64 * 0.2,
      y: 90 * 0.2,
      width: 64 * 0.6,
      height: 90 * 0.6,
    });
  });

  it('shows one big suit below 64 px and the pips from 64 px on number cards', () => {
    expect(facePlan({ rank: 7, suit: 'clubs' }, 63).centre.kind).toBe('suit');
    const full = facePlan({ rank: 7, suit: 'clubs' }, 64).centre;
    expect(full.kind).toBe('pips');
    if (full.kind !== 'pips') throw new Error('pips');
    expect(full.marks).toHaveLength(7);
    // The lower pips are drawn upside down, as on a real card.
    expect(full.marks.filter((m) => m.flipped)).toHaveLength(2);
  });

  it('shows one suit on an Ace at every size', () => {
    expect(facePlan({ rank: 1, suit: 'spades' }, 48).centre.kind).toBe('suit');
    expect(facePlan({ rank: 1, suit: 'spades' }, 100).centre.kind).toBe('suit');
  });

  it('keeps the rank at least 13 px bold and the suit beside it', () => {
    const plan = facePlan({ rank: 10, suit: 'diamonds' }, 48);
    expect(plan.index.fontSize).toBe(13);
    expect(plan.index.suit.x).toBeGreaterThan(rankWidth('10', 13));
  });

  it('places the index suit past the measured rank (#155 review)', () => {
    const fonts: string[] = [];
    const measure = (text: string, font: string) => {
      fonts.push(font);
      return text.length * 10;
    };
    // "10": two digits measured 20 px, less the -1 px letter spacing between them.
    expect(rankWidth('10', 20, measure)).toBe(19);
    expect(rankWidth('Q', 20, measure)).toBe(10);
    expect(fonts[0]).toMatch(/^bold 20px Verdana/);
    const plan = facePlan({ rank: 10, suit: 'hearts' }, 100, measure);
    expect(plan.index.suit.x).toBeCloseTo(19 + 21 * 0.52);
    // No canvas (null): the estimates below.
    expect(rankWidth('10', 20, () => null)).toBeCloseTo(25);
  });

  it('keeps the 9 and 10 pips apart (art README, #155 review)', () => {
    const plan = facePlan({ rank: 10, suit: 'clubs' }, 100);
    if (plan.centre.kind !== 'pips') throw new Error('pips');
    const { marks } = plan.centre;
    expect(marks[0]!.size).toBeCloseTo(24 * 0.0088 * 100);
    expect(Math.min(...marks.map((m) => m.x))).toBeCloseTo(28);
    expect(Math.max(...marks.map((m) => m.x))).toBeCloseTo(72);
    expect(Math.min(...marks.map((m) => m.y))).toBeCloseTo(140 * 0.24);
    expect(Math.max(...marks.map((m) => m.y))).toBeCloseTo(140 * 0.76);
  });

  it('gives Q more room than the other letters when nothing can measure', () => {
    expect(rankWidth('Q', 20)).toBeCloseTo(16);
    expect(rankWidth('K', 20)).toBeCloseTo(14.4);
    expect(rankWidth('10', 20)).toBeCloseTo(25);
  });

  it('colours hearts and diamonds red, spades and clubs near-black', () => {
    expect(facePlan({ rank: 3, suit: 'hearts' }, 80).colour).toBe(RED);
    expect(facePlan({ rank: 3, suit: 'diamonds' }, 80).colour).toBe(RED);
    expect(facePlan({ rank: 3, suit: 'spades' }, 80).colour).toBe(BLACK);
    expect(facePlan({ rank: 3, suit: 'clubs' }, 80).colour).toBe(BLACK);
  });

  it('names cards for screen readers and finds every court picture', () => {
    expect(cardName({ rank: 12, suit: 'hearts' })).toBe('Queen of hearts');
    expect(cardName({ rank: 7, suit: 'clubs' })).toBe('7 of clubs');
    for (const suit of ['spades', 'hearts', 'diamonds', 'clubs'] as const) {
      for (const rank of [11, 12, 13] as const) expect(courtUrl(rank, suit)).toBeTruthy();
    }
  });
});

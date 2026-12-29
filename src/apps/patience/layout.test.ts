import { describe, expect, it } from 'vitest';
import {
  CARD_MAX,
  CARD_MIN,
  cardHeightOf,
  cardWidthFor,
  columnHeight,
  columnSteps,
  faceVariant,
  indexBand,
  indexFontSize,
  MAX_GAP,
  MIN_DOWN_STEP,
  MIN_GAP,
  tableLayout,
  WORST_COLUMN,
} from './layout';

describe('card width', () => {
  it('is (table width - 8 gaps) / 7 in whole pixels', () => {
    // The table at the default window size is about 648 px wide.
    expect(cardWidthFor(648)).toBe(Math.floor((648 - 8 * MIN_GAP) / 7));
    expect(cardWidthFor(648)).toBe(78);
    expect(cardWidthFor(500)).toBe(57);
  });

  it('stays between 48 and 112 px', () => {
    expect(cardWidthFor(200)).toBe(CARD_MIN);
    expect(cardWidthFor(458)).toBe(CARD_MIN + 3);
    expect(cardWidthFor(3000)).toBe(CARD_MAX);
  });

  it('is 1.4 times as tall, rounded', () => {
    expect(cardHeightOf(78)).toBe(109);
    expect(cardHeightOf(48)).toBe(67);
    expect(cardHeightOf(112)).toBe(157);
  });
});

describe('table layout', () => {
  it('fills the width with seven columns and eight equal gaps', () => {
    const l = tableLayout(648, 1000);
    expect(l.cardWidth).toBe(78);
    expect(l.side).toBeCloseTo(l.gap);
    expect(2 * l.side + 7 * l.cardWidth + 6 * l.gap).toBeCloseTo(648);
  });

  it('turns extra width into even side margins once the gap is at its largest', () => {
    const l = tableLayout(1400, 700);
    expect(l.cardWidth).toBe(CARD_MAX);
    expect(l.gap).toBe(MAX_GAP);
    expect(l.side).toBeGreaterThan(MAX_GAP);
    expect(2 * l.side + 7 * l.cardWidth + 6 * l.gap).toBeCloseTo(1400);
  });

  it('puts the tableau one card plus a gap below the top row', () => {
    const l = tableLayout(648, 1000);
    expect(l.top).toBe(Math.min(18, l.gap));
    expect(l.tableauTop).toBeCloseTo(l.top + l.cardHeight + l.gap * 1.1);
    expect(l.tableauRoom).toBeCloseTo(1000 - l.tableauTop - l.gap);
  });
});

describe('column steps', () => {
  it('uses 10 % (face down) and 30 % (face up) of the card height when there is room', () => {
    const steps = columnSteps(6, 1, 78, 1000);
    expect(steps.down).toBeCloseTo(109 * 0.1);
    expect(steps.up).toBeCloseTo(109 * 0.3);
  });

  it('shrinks both to fit the height', () => {
    const w = 78;
    const room = 450;
    const steps = columnSteps(6, 13, w, room);
    expect(steps.up).toBeLessThan(109 * 0.3);
    expect(6 * steps.down + 12 * steps.up + cardHeightOf(w)).toBeCloseTo(room);
  });

  it('never goes below the rank-and-suit band (nor 4 px face down)', () => {
    const steps = columnSteps(6, 13, 52, 120);
    expect(steps.up).toBe(indexBand(52));
    expect(steps.down).toBe(MIN_DOWN_STEP);
    expect(indexBand(52)).toBe(16);
  });
});

describe('the longest column', () => {
  // Table sizes measured in WebKit for the 470x470 (smallest), 660x540 (default) and 1280x770
  // (maximised on a 1280x800 screen) windows.
  const tables = [
    { window: '470x470', width: 464, height: 389 },
    { window: '660x540', width: 654, height: 459 },
    { window: '1280x770', width: 1274, height: 689 },
    // A wide window at the smallest height (#156: 13 face-up cards must fit there too).
    { window: '1280x470', width: 1274, height: 389 },
  ];

  it.each(tables)('fits the table without a scrollbar at $window', ({ width, height }) => {
    const l = tableLayout(width, height);
    const { faceDown, faceUp } = WORST_COLUMN;
    const steps = columnSteps(faceDown, faceUp, l.cardWidth, l.tableauRoom);
    // Every face-up card still shows its corner index.
    expect(steps.up).toBeGreaterThanOrEqual(indexBand(l.cardWidth) - 1e-9);
    const bottom = l.tableauTop + columnHeight(faceDown, faceUp, l.cardWidth, l.tableauRoom);
    expect(bottom).toBeLessThanOrEqual(l.tableauTop + l.tableauRoom + 1e-6);
    // At least the smallest gap stays below it.
    expect(l.tableauTop + l.tableauRoom).toBeLessThanOrEqual(height - MIN_GAP + 1e-6);
    // And the card is as big as that allows: one pixel wider would run past the table.
    if (l.cardWidth < cardWidthFor(width)) {
      expect(tableLayout(width, 10_000).cardWidth).toBeGreaterThan(l.cardWidth);
    }
  });

  it('shrinks the cards at the default size, but keeps the full faces', () => {
    const l = tableLayout(654, 459);
    expect(l.cardWidth).toBeLessThan(cardWidthFor(654));
    expect(faceVariant(l.cardWidth)).toBe('full');
  });

  it('is six face-down cards and a King-to-Ace run', () => {
    expect(WORST_COLUMN).toEqual({ faceDown: 6, faceUp: 13 });
  });
});

describe('face variant', () => {
  it('is the small face below 64 px and the full face from 64 px', () => {
    expect(faceVariant(48)).toBe('small');
    expect(faceVariant(63)).toBe('small');
    expect(faceVariant(64)).toBe('full');
    expect(faceVariant(112)).toBe('full');
  });

  it('never sets the rank under 13 px', () => {
    expect(indexFontSize(48)).toBe(13);
    expect(indexFontSize(100)).toBeCloseTo(21);
  });
});

import type { Card, Rank } from './klondike';
import { isRed } from './klondike';
import { faceVariant, indexFontSize } from './layout';

/**
 * What a card face draws, as plain data (#155, art README "How to place them"). `CardView`
 * turns it into SVG; tests read it directly.
 */

export const RED = '#C4161C';
export const BLACK = '#1B1B1B';

const NAMES: Partial<Record<Rank, string>> = { 1: 'Ace', 11: 'Jack', 12: 'Queen', 13: 'King' };
const LETTERS: Partial<Record<Rank, string>> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };

export function rankLabel(rank: Rank): string {
  return LETTERS[rank] ?? String(rank);
}

/** "Queen of hearts", "7 of clubs": the card's name for screen readers. */
export function cardName(card: Pick<Card, 'rank' | 'suit'>): string {
  return `${NAMES[card.rank] ?? String(card.rank)} of ${card.suit}`;
}

export function suitColour(card: Pick<Card, 'suit'>): string {
  return isRed(card) ? RED : BLACK;
}

export function isCourt(rank: Rank): boolean {
  return rank > 10;
}

/** The corner index and court letter font (bold). */
export const FACE_FONT = "Verdana, Tahoma, 'DejaVu Sans', sans-serif";

/** Letter spacing of the corner index: -1 px between the two digits of "10", else none. */
export function indexLetterSpacing(label: string): number {
  return label.length > 1 ? -1 : 0;
}

/** Width of `text` in `font` (a CSS font string), or null when nothing can measure (jsdom). */
export type MeasureText = (text: string, font: string) => number | null;

function canvasMeasure(): MeasureText {
  let ctx: CanvasRenderingContext2D | null | undefined;
  return (text, font) => {
    if (ctx === undefined) {
      try {
        ctx =
          typeof document === 'undefined'
            ? null
            : document.createElement('canvas').getContext('2d');
      } catch {
        ctx = null;
      }
    }
    if (!ctx) return null;
    ctx.font = font;
    return ctx.measureText(text).width;
  };
}

const measured = new Map<string, number | null>();
let defaultMeasure: MeasureText | null = null;

/**
 * Width of the rank in the corner index (art README, corrected in the #155 review): measured in
 * the same bold font, less the -1 px letter spacing of "10". When nothing can measure (tests),
 * the old estimates: two digits 1.25 x the font size, Q 0.8, other letters 0.72.
 */
export function rankWidth(label: string, fontSize: number, measure?: MeasureText): number {
  const fallback = () => {
    if (label.length > 1) return fontSize * 1.25;
    return fontSize * (label === 'Q' ? 0.8 : 0.72);
  };
  const font = `bold ${fontSize}px ${FACE_FONT}`;
  let width: number | null;
  if (measure) {
    width = measure(label, font);
  } else {
    const key = `${label}|${fontSize}`;
    if (!measured.has(key)) {
      defaultMeasure ??= canvasMeasure();
      measured.set(key, defaultMeasure(label, font));
    }
    width = measured.get(key) ?? null;
  }
  if (width === null || !(width > 0)) return fallback();
  return width + indexLetterSpacing(label) * (label.length - 1);
}

/** Pip spots on a unit box (x and y from 0 to 1), the usual layouts for 2 to 10. */
export const PIPS: Readonly<Record<number, readonly (readonly [number, number])[]>> = {
  2: [
    [0.5, 0],
    [0.5, 1],
  ],
  3: [
    [0.5, 0],
    [0.5, 0.5],
    [0.5, 1],
  ],
  4: [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ],
  5: [
    [0, 0],
    [1, 0],
    [0.5, 0.5],
    [0, 1],
    [1, 1],
  ],
  6: [
    [0, 0],
    [1, 0],
    [0, 0.5],
    [1, 0.5],
    [0, 1],
    [1, 1],
  ],
  7: [
    [0, 0],
    [1, 0],
    [0.5, 0.25],
    [0, 0.5],
    [1, 0.5],
    [0, 1],
    [1, 1],
  ],
  8: [
    [0, 0],
    [1, 0],
    [0.5, 0.25],
    [0, 0.5],
    [1, 0.5],
    [0.5, 0.75],
    [0, 1],
    [1, 1],
  ],
  9: [
    [0, 0],
    [1, 0],
    [0, 1 / 3],
    [1, 1 / 3],
    [0.5, 0.5],
    [0, 2 / 3],
    [1, 2 / 3],
    [0, 1],
    [1, 1],
  ],
  10: [
    [0, 0],
    [1, 0],
    [0.5, 0.17],
    [0, 1 / 3],
    [1, 1 / 3],
    [0, 2 / 3],
    [1, 2 / 3],
    [0.5, 0.83],
    [0, 1],
    [1, 1],
  ],
};

/** One suit shape: centre, size (px, square) and whether it is drawn upside down. */
export interface SuitMark {
  x: number;
  y: number;
  size: number;
  flipped: boolean;
}

export type Centre =
  | { kind: 'pips'; marks: SuitMark[] }
  | { kind: 'suit'; mark: SuitMark }
  | { kind: 'letter'; letter: string; x: number; y: number; fontSize: number }
  | { kind: 'picture'; x: number; y: number; width: number; height: number };

export interface FacePlan {
  width: number;
  height: number;
  colour: string;
  label: string;
  /** Corner index: font size, where the suit sits next to the rank (relative to the index). */
  index: { fontSize: number; inset: number; suit: SuitMark };
  /** The mirrored index bottom-right (left out on the narrowest cards, as in the concept). */
  mirrored: boolean;
  centre: Centre;
}

/** The suit sprite's shapes are 24 units across; the concept scales them by these factors. */
const SPRITE = 24;
/** Pip size: SPRITE x this x the card width. */
export const PIP_SCALE = 0.0088;

/** Space from the rank's left edge to the index suit's centre, past the rank (x font size). */
export const INDEX_SUIT_OFFSET = 0.52;

export function facePlan(
  card: Pick<Card, 'rank' | 'suit'>,
  width: number,
  measure?: MeasureText,
): FacePlan {
  const height = Math.round(width * 1.4);
  const label = rankLabel(card.rank);
  const fontSize = indexFontSize(width);
  const inset = Math.max(3, width * 0.055);
  const suit: SuitMark = {
    x: rankWidth(label, fontSize, measure) + fontSize * INDEX_SUIT_OFFSET,
    y: fontSize * 0.45,
    size: SPRITE * fontSize * 0.034,
    flipped: false,
  };
  const small = faceVariant(width) === 'small';
  let centre: Centre;
  if (isCourt(card.rank)) {
    centre = small
      ? { kind: 'letter', letter: label, x: width / 2, y: height * 0.74, fontSize: width * 0.46 }
      : {
          kind: 'picture',
          x: width * 0.2,
          y: height * 0.2,
          width: width * 0.6,
          height: height * 0.6,
        };
  } else if (small || card.rank === 1) {
    const k = card.rank === 1 && !small ? 0.028 : 0.026;
    centre = {
      kind: 'suit',
      mark: { x: width / 2, y: height * 0.56, size: SPRITE * k * width, flipped: false },
    };
  } else {
    // Art README (corrected in the #155 review): smaller pips, wider apart, so 9 and 10 don't touch.
    const left = width * 0.28;
    const right = width * 0.72;
    const top = height * 0.24;
    const bottom = height * 0.76;
    centre = {
      kind: 'pips',
      marks: (PIPS[card.rank] ?? []).map(([px, py]) => ({
        x: left + (right - left) * px,
        y: top + (bottom - top) * py,
        size: SPRITE * PIP_SCALE * width,
        flipped: py > 0.55,
      })),
    };
  }
  return {
    width,
    height,
    colour: suitColour(card),
    label,
    index: { fontSize, inset, suit },
    mirrored: width >= 56,
    centre,
  };
}

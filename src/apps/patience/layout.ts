/**
 * Wingy's Patience: how the table scales with the window (#155, concept 02, art README).
 *
 * Plain numbers in, plain numbers out, so the maths is tested without a DOM. The window reads
 * its table's size from a ResizeObserver, calls `tableLayout` once per size and hands the
 * result to CSS as variables (`--card-w`, `--card-h`, `--gap`, `--side`).
 *
 * - Card width = (table width - 8 gaps) / 7, whole pixels, 48 to 112 px; height = round(w x 1.4).
 *   It shrinks further when the table is short, so the longest column (`WORST_COLUMN`) always
 *   fits without a scrollbar (#155 review).
 * - The gap is at least `MIN_GAP` and at most `MAX_GAP`; width left over after that becomes two
 *   even side margins.
 * - Column steps (face-down 10 %, face-up 30 % of the card height) shrink to fit the height, but
 *   a face-up step never goes below the rank-and-suit band, so every card in a column still
 *   shows its corner index.
 *
 * XP-era card games used one fixed card size and cut cards off in small windows; scaling is
 * the concept's deliberate departure from that form (flagged in the PR).
 */

export const CARD_MIN = 48;
export const CARD_MAX = 112;
export const MIN_GAP = 12;
export const MAX_GAP = 24;
/** From this width up a card shows its pips or court picture; below it the small face. */
export const FULL_FACE_FROM = 64;
/** The smallest face-down step, in px. */
export const MIN_DOWN_STEP = 4;

export interface TableLayout {
  cardWidth: number;
  cardHeight: number;
  gap: number;
  /** Left (and right) margin of the seven columns. */
  side: number;
  /** Top of the stock, waste and foundations row. */
  top: number;
  /** Top of the seven tableau columns. */
  tableauTop: number;
  /** Height the tableau columns may use (to the table's bottom edge less one gap). */
  tableauRoom: number;
}

export function cardHeightOf(width: number): number {
  return Math.round(width * 1.4);
}

/** Card width for a table this wide: (width - 8 gaps) / 7, held to 48-112 px. */
export function cardWidthFor(tableWidth: number): number {
  const fit = Math.floor((tableWidth - 8 * MIN_GAP) / 7);
  return Math.max(CARD_MIN, Math.min(CARD_MAX, fit));
}

/**
 * The longest column the table must always hold without a scrollbar (#155 review): the six
 * face-down cards of column 7 with a King-to-2 run on them (an Ace can always go home).
 */
export const WORST_COLUMN = { faceDown: 6, faceUp: 12 } as const;

/** Height of a column from the top of its first card to the bottom of its last. */
export function columnHeight(
  faceDown: number,
  faceUp: number,
  cardWidth: number,
  room: number,
): number {
  const steps = columnSteps(faceDown, faceUp, cardWidth, room);
  return faceDown * steps.down + Math.max(0, faceUp - 1) * steps.up + cardHeightOf(cardWidth);
}

/**
 * Table layout for a table this big. The card width comes from the width (see
 * `cardWidthFor`) and then shrinks, a pixel at a time, until `WORST_COLUMN` fits the height
 * too (never under `CARD_MIN`: a table too short even for that scrolls).
 */
export function tableLayout(width: number, height: number): TableLayout {
  let cardWidth = cardWidthFor(width);
  let layout = layoutAt(width, height, cardWidth);
  while (cardWidth > CARD_MIN && !holdsWorstColumn(layout)) {
    cardWidth -= 1;
    layout = layoutAt(width, height, cardWidth);
  }
  return layout;
}

function holdsWorstColumn(l: TableLayout): boolean {
  const { faceDown, faceUp } = WORST_COLUMN;
  return columnHeight(faceDown, faceUp, l.cardWidth, l.tableauRoom) <= l.tableauRoom + 0.001;
}

function layoutAt(width: number, height: number, cardWidth: number): TableLayout {
  const cardHeight = cardHeightOf(cardWidth);
  // At the 48 px floor a very narrow table can't hold the minimum gaps: keep them, let it clip.
  const gap = Math.max(MIN_GAP, Math.min(MAX_GAP, (width - 7 * cardWidth) / 8));
  const side = Math.max(gap, (width - 7 * cardWidth - 6 * gap) / 2);
  const top = Math.min(18, gap);
  const tableauTop = top + cardHeight + gap * 1.1;
  return {
    cardWidth,
    cardHeight,
    gap,
    side,
    top,
    tableauTop,
    tableauRoom: Math.max(0, height - tableauTop - gap),
  };
}

/** Corner index font size: never under 13 px (bold). */
export function indexFontSize(cardWidth: number): number {
  return Math.max(13, cardWidth * 0.21);
}

/** The visible band a face-up card needs so its rank and suit still read in a column. */
export function indexBand(cardWidth: number): number {
  return indexFontSize(cardWidth) + 3;
}

export type FaceVariant = 'small' | 'full';

/** Below 64 px: corner index plus one big suit or the court letter. From 64 px: pips/picture. */
export function faceVariant(cardWidth: number): FaceVariant {
  return cardWidth < FULL_FACE_FROM ? 'small' : 'full';
}

export interface ColumnSteps {
  /** Step after each face-down card. */
  down: number;
  /** Step after each face-up card (but the last). */
  up: number;
}

/**
 * Steps for one column of `faceDown` face-down cards and `faceUp` face-up cards: the natural
 * 10 % / 30 % of the card height, shrunk together when the column would run past `room`, with
 * floors of `MIN_DOWN_STEP` and the index band.
 */
export function columnSteps(
  faceDown: number,
  faceUp: number,
  cardWidth: number,
  room: number,
): ColumnSteps {
  const cardHeight = cardHeightOf(cardWidth);
  let down = cardHeight * 0.1;
  let up = cardHeight * 0.3;
  const upSteps = Math.max(0, faceUp - 1);
  const stepped = faceDown * down + upSteps * up;
  if (stepped > 0 && stepped + cardHeight > room) {
    const free = Math.max(0, room - cardHeight);
    const k = free / stepped;
    down = Math.max(MIN_DOWN_STEP, down * k);
    up = Math.max(indexBand(cardWidth), up * k);
    // When one kind hit its floor, the other gets only what is left (but not under its floor).
    if (faceDown > 0 && upSteps > 0) {
      if (down === MIN_DOWN_STEP)
        up = Math.max(indexBand(cardWidth), (free - faceDown * down) / upSteps);
      else if (up === indexBand(cardWidth))
        down = Math.max(MIN_DOWN_STEP, (free - upSteps * up) / faceDown);
    }
  }
  // Never larger than the natural steps (k > 1 can't happen above, but keep it explicit).
  return { down: Math.min(down, cardHeight * 0.1), up: Math.min(up, cardHeight * 0.3) };
}

import backA from './art/backs/back-a-blue-wing.svg?url';
import backB from './art/backs/back-b-green-feathers.svg?url';
import suitSprite from './art/suits-sprite.svg?raw';
import { rankLabel } from './cardFace';
import type { Rank, Suit } from './klondike';

/**
 * The one place Wingy's Patience's card art comes from (#153 files, copied unchanged into
 * `art/`). Card art is a picture, not an icon: it never comes from the own icon folder, so it
 * sits outside the icon lookup like the app mark (guard: src/icons/lookup.test.ts).
 */

export type CardBack = 'a' | 'b';

export const CARD_BACKS: readonly { id: CardBack; name: string }[] = [
  { id: 'a', name: 'Blue wing' },
  { id: 'b', name: 'Green feathers' },
];

const BACK_FILES: Record<CardBack, string> = { a: backA, b: backB };

export function cardBackUrl(back: CardBack): string {
  return BACK_FILES[back];
}

/** The suit shapes as `<symbol id="suit-…">` with `fill="currentColor"`. */
export const SUIT_SPRITE = suitSprite;

const courtFiles = import.meta.glob<string>('./art/courts/*.svg', {
  eager: true,
  import: 'default',
  query: '?url',
});

/** The court picture file for a Jack, Queen or King. */
export function courtUrl(rank: Rank, suit: Suit): string | undefined {
  const letter = rankLabel(rank).toLowerCase();
  return courtFiles[`./art/courts/court-${letter}-${suit}.svg`];
}

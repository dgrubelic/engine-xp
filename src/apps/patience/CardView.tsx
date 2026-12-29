import type { Card } from './klondike';
import { courtUrl } from './cardArt';
import { FACE_FONT, facePlan, indexLetterSpacing, type SuitMark } from './cardFace';
import { faceVariant } from './layout';

/**
 * One card face, drawn at its real pixel width so the corner index stays crisp (#155). The
 * suit shapes come from the art sprite (`<symbol id="suit-…">`, inlined once per window by
 * `SuitSprite`); court pictures are the #153 files as SVG `<image>`.
 */

function Suit({ suit, mark }: { suit: Card['suit']; mark: SuitMark }) {
  const half = mark.size / 2;
  return (
    <use
      href={`#suit-${suit}`}
      x={mark.x - half}
      y={mark.y - half}
      width={mark.size}
      height={mark.size}
      transform={mark.flipped ? `rotate(180 ${mark.x} ${mark.y})` : undefined}
    />
  );
}

export function CardFace({ card, width }: { card: Pick<Card, 'rank' | 'suit'>; width: number }) {
  const plan = facePlan(card, width);
  const { fontSize, inset, suit } = plan.index;
  const index = (
    <>
      <text
        x={0}
        y={fontSize * 0.82}
        fontSize={fontSize}
        fontFamily={FACE_FONT}
        fontWeight="bold"
        letterSpacing={indexLetterSpacing(plan.label)}
      >
        {plan.label}
      </text>
      <Suit suit={card.suit} mark={suit} />
    </>
  );
  const radius = width * 0.075;
  const { centre } = plan;
  return (
    <svg
      className="patience__face"
      data-variant={faceVariant(width)}
      width={plan.width}
      height={plan.height}
      viewBox={`0 0 ${plan.width} ${plan.height}`}
      aria-hidden="true"
      style={{ color: plan.colour }}
    >
      <rect
        x={0.5}
        y={0.5}
        width={plan.width - 1}
        height={plan.height - 1}
        rx={radius}
        fill="url(#patience-face)"
        stroke="#5B6B8C"
      />
      <g fill="currentColor" transform={`translate(${inset} ${inset * 0.6})`}>
        {index}
      </g>
      {plan.mirrored && (
        <g
          fill="currentColor"
          transform={`translate(${plan.width - inset} ${plan.height - inset * 0.6}) rotate(180)`}
        >
          {index}
        </g>
      )}
      {centre.kind === 'pips' &&
        centre.marks.map((mark, i) => <Suit key={i} suit={card.suit} mark={mark} />)}
      {centre.kind === 'suit' && <Suit suit={card.suit} mark={centre.mark} />}
      {centre.kind === 'letter' && (
        <text
          className="patience__court-letter"
          x={centre.x}
          y={centre.y}
          fontSize={centre.fontSize}
          fontFamily={FACE_FONT}
          fontWeight="bold"
          textAnchor="middle"
          fill="currentColor"
        >
          {centre.letter}
        </text>
      )}
      {centre.kind === 'picture' && (
        <image
          className="patience__court-picture"
          href={courtUrl(card.rank, card.suit)}
          x={centre.x}
          y={centre.y}
          width={centre.width}
          height={centre.height}
        />
      )}
    </svg>
  );
}

/** The face gradient and the suit symbols, once per window (ids are unique: one window). */
export function SuitSprite({ sprite }: { sprite: string }) {
  return (
    <>
      <svg className="patience__defs" aria-hidden="true" width={0} height={0}>
        <defs>
          <linearGradient id="patience-face" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFFFFF" />
            <stop offset="1" stopColor="#EEF3FF" />
          </linearGradient>
        </defs>
      </svg>
      <div
        className="patience__defs"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: sprite }}
      />
    </>
  );
}

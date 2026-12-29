import { useId, useRef, useState, type ReactNode } from 'react';
import { iconUrl } from '../../icons';
import { useModal } from '../newProject/useModal';
import { CARD_BACKS, cardBackUrl, type CardBack } from './cardArt';

/**
 * Wingy's Patience's three small dialogs (#155), owned by the game window like Add agent:
 * Card Back… (XP's "Select Card Back" form: the backs side by side, OK and Cancel), How to
 * Play and About Wingy's Patience (text and OK). Esc and the title bar's × cancel.
 */

interface ShellProps {
  title: string;
  className: string;
  onClose: () => void;
  first: React.RefObject<HTMLElement | null>;
  children: ReactNode;
  /** An alert dialog: announced on open with the text of `describedBy` (the win notice). */
  describedBy?: string;
}

function DialogShell({ title, className, onClose, first, children, describedBy }: ShellProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModal(ref, first, onClose, false);
  return (
    <div className="add-agent__backdrop">
      <div
        ref={ref}
        className={`window patience-dialog ${className}`}
        role={describedBy ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            {title}
          </div>
          <div className="title-bar-controls">
            <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} />
          </div>
        </div>
        <div className="window-body patience-dialog__body">{children}</div>
      </div>
    </div>
  );
}

export function CardBackDialog({
  back,
  onChoose,
  onClose,
}: {
  back: CardBack;
  onChoose: (back: CardBack) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState(back);
  const selected = useRef<HTMLInputElement>(null);
  const name = useId();
  return (
    <DialogShell
      title="Select Card Back"
      className="patience-backs"
      onClose={onClose}
      first={selected}
    >
      {/* A form, so Enter on a back presses OK (the default button), as in XP. */}
      <form
        className="patience-backs__form"
        onSubmit={(e) => {
          e.preventDefault();
          onChoose(picked);
        }}
      >
        <fieldset className="patience-backs__list">
          <legend className="visually-hidden">Card back</legend>
          {CARD_BACKS.map((b) => (
            <label key={b.id} className="patience-backs__choice">
              <input
                ref={b.id === picked ? selected : undefined}
                type="radio"
                name={name}
                value={b.id}
                checked={b.id === picked}
                onChange={() => setPicked(b.id)}
              />
              {/* Double-click = choose and close, as XP's card back dialog did. */}
              <img
                src={cardBackUrl(b.id)}
                alt=""
                width={71}
                height={99}
                draggable={false}
                onDoubleClick={() => onChoose(b.id)}
              />
              <span className="patience-backs__name">{b.name}</span>
            </label>
          ))}
        </fieldset>
        <div className="patience-dialog__buttons">
          <button type="submit" className="xp-default">
            OK
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

export function HowToPlayDialog({ onClose }: { onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  return (
    <DialogShell title="How to Play" className="patience-help" onClose={onClose} first={ok}>
      <div className="patience-help__text">
        <p>
          The aim is to move all 52 cards onto the four piles at the top right, one pile per suit,
          from the Ace up to the King.
        </p>
        <p>
          In the seven columns, build down in alternating colours: a red 6 goes on a black 7. Only a
          King, with any cards on it, can move into an empty column.
        </p>
        <p>
          Click the deck at the top left to turn over one card (Draw One) or three (Draw Three).
          When it is empty, click it again to turn the cards back over.
        </p>
        <p>Click a face-down card at the bottom of a column to turn it up.</p>
        <p>
          Game &gt; Deal (F2) starts a new game; Game &gt; Undo (Ctrl+Z) takes back the last action.
          The clock stops while another window is in front.
        </p>
      </div>
      <div className="patience-dialog__buttons">
        <button type="button" className="xp-default" ref={ok} onClick={onClose}>
          OK
        </button>
      </div>
    </DialogShell>
  );
}

/**
 * The plain win notice (#157): no celebration, just the result. Deal Again is the default
 * button and has focus, so Enter deals again; Esc, × and Close leave the finished table.
 */
export function WinDialog({
  score,
  time,
  onDealAgain,
  onClose,
}: {
  score: number;
  time: string;
  onDealAgain: () => void;
  onClose: () => void;
}) {
  const dealAgain = useRef<HTMLButtonElement>(null);
  const textId = useId();
  return (
    <DialogShell
      title="Wingy's Patience"
      className="patience-win"
      onClose={onClose}
      first={dealAgain}
      describedBy={textId}
    >
      <div id={textId}>
        <p className="patience-win__head">You won!</p>
        <p>
          Score: {score}. Time: {time}.
        </p>
      </div>
      <div className="patience-dialog__buttons">
        <button type="button" className="xp-default" ref={dealAgain} onClick={onDealAgain}>
          Deal Again
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </DialogShell>
  );
}

export function AboutPatienceDialog({ onClose }: { onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  return (
    <DialogShell
      title="About Wingy's Patience"
      className="patience-about"
      onClose={onClose}
      first={ok}
    >
      <div className="patience-about__head">
        <img src={iconUrl('patience', 32)} alt="" width={32} height={32} />
        <div>
          <p className="patience-about__name">Wingy&apos;s Patience</p>
          <p>Part of Engine XP. Klondike rules.</p>
        </div>
      </div>
      <p>
        The cards, both card backs and the court pictures were drawn for Engine XP. Nothing is taken
        from any other card game.
      </p>
      <p>Copyright &copy; 2026 Davor Grubelić. MIT License.</p>
      <div className="patience-dialog__buttons">
        <button type="button" className="xp-default" ref={ok} onClick={onClose}>
          OK
        </button>
      </div>
    </DialogShell>
  );
}

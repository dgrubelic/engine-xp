import {
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { useWindowManager } from '../../wm/context';
import { MenuBar, SizeGrip } from '../explorer/Explorer';
import type { AppProps } from '../types';
import './patience.css';
import { useAgentsWorking } from './agentsWorking';
import { cardBackUrl, SUIT_SPRITE, type CardBack } from './cardArt';
import { cardName } from './cardFace';
import { CardFace, SuitSprite } from './CardView';
import { isWon, type Game } from './klondike';
import { columnSteps, tableLayout, type TableLayout } from './layout';
import { useCardDrag } from './useCardDrag';
import { AboutPatienceDialog, CardBackDialog, HowToPlayDialog, WinDialog } from './PatienceDialog';
import {
  accelerator,
  isInFront,
  patienceMenus,
  TICK_MS,
  type PatienceDialogName,
} from './patienceMenus';
import {
  clockRuns,
  clockText,
  initialState,
  loadSettings,
  patienceReducer,
  saveSettings,
  type PatienceAction,
  type PatienceState,
} from './patienceState';

function init(): PatienceState {
  return initialState(loadSettings(globalThis.localStorage));
}

/**
 * Wingy's Patience (#155, epic #115): Klondike on our own felt table and cards, in the form of
 * an XP-era card game window: Game and Help menus, the table, Score and Time in the status
 * bar. Clicking the stock draws, clicking a face-down column top turns it up; cards move by
 * drag and drop and go home on a double-click (#156, `useCardDrag`).
 */
export function Patience({ windowId }: AppProps) {
  const { state: wm, dispatch: wmDispatch } = useWindowManager();
  const [state, act] = useReducer(patienceReducer, undefined, init);
  const [dialog, setDialog] = useState<PatienceDialogName | null>(null);
  // The win notice (#157) shows once per won deal; Close leaves the finished table.
  const [winClosed, setWinClosed] = useState<Game | null>(null);
  const winOpen = isWon(state.game) && winClosed !== state.game;
  const modal = dialog !== null || winOpen;
  const tableRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const inFront = isInFront(windowId, wm);
  const counting = inFront && dialog === null && clockRuns(state);
  useCardDrag(tableRef, state.game, act);
  const working = useAgentsWorking();

  // The settings stick (draw count and card back only).
  useEffect(() => {
    saveSettings(globalThis.localStorage, { drawCount: state.game.drawCount, back: state.back });
  }, [state.game.drawCount, state.back]);

  // Time counts only while this window is the active one, so answering an agent is free.
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => act({ type: 'tick' }), TICK_MS);
    return () => clearInterval(timer);
  }, [counting]);

  // Card size follows the table: measured once per size and handed to CSS as variables.
  useLayoutEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const update = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setSize((old) =>
        old && old.width === width && old.height === height ? old : { width, height },
      );
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Keyboard focus lands on the table when the window comes to the front, so F2 and Ctrl+Z
  // work at once (the window frame itself would otherwise hold it).
  useEffect(() => {
    if (!inFront || modal) return;
    const el = tableRef.current;
    if (el && !el.closest('.patience')?.contains(document.activeElement)) {
      el.focus({ preventScroll: true });
    }
  }, [inFront, modal]);

  // A chosen menu item or a turned-up card button unmounts with focus on it, so focus falls to
  // the page: put it back on the table (after every render, as both come with a state change).
  useEffect(() => {
    if (!inFront || modal) return;
    const active = document.activeElement;
    if (active === null || active === document.body)
      tableRef.current?.focus({ preventScroll: true });
  });

  // F2 and Ctrl+Z belong to the window while it is the active one: they are read on the
  // document, so they also work when focus is on the page itself (#155 review).
  useEffect(() => {
    if (!inFront || modal) return;
    const root = tableRef.current?.closest('.patience');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target;
      const inside = target instanceof Node && root?.contains(target);
      if (!inside && target !== document.body && target !== document) return;
      const command = accelerator(e);
      if (!command) return;
      e.preventDefault();
      act({ type: command });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [inFront, modal]);

  const exit = () => wmDispatch({ type: 'close', id: windowId });
  const menus = patienceMenus(state, act, setDialog, exit);

  const layout = size && size.width > 0 ? tableLayout(size.width, size.height) : null;
  const vars = layout
    ? ({
        '--card-w': `${layout.cardWidth}px`,
        '--card-h': `${layout.cardHeight}px`,
        '--gap': `${layout.gap}px`,
        '--side': `${layout.side}px`,
      } as CSSProperties)
    : undefined;

  return (
    <div className="patience">
      <MenuBar menus={menus} />
      <div
        ref={tableRef}
        className="patience__table"
        style={vars}
        tabIndex={-1}
        role="group"
        aria-label="Table"
      >
        <SuitSprite sprite={SUIT_SPRITE} />
        {layout && <TableCards state={state} layout={layout} act={act} />}
      </div>
      <div className="patience__statusbar xp-statusbar">
        {/* Score and Time sit at the right end, next to the grip, as in the XP-era game. */}
        <p className="patience__rest" aria-hidden="true" />
        <p className="patience__score">Score: {state.game.score}</p>
        <p className="patience__time">Time: {clockText(state.seconds)}</p>
        {working !== null && <p className="patience__agents">{working}</p>}
        <SizeGrip />
      </div>
      {dialog === 'backs' && (
        <CardBackDialog
          back={state.back}
          onClose={() => setDialog(null)}
          onChoose={(back: CardBack) => {
            act({ type: 'setBack', back });
            setDialog(null);
          }}
        />
      )}
      {dialog === 'help' && <HowToPlayDialog onClose={() => setDialog(null)} />}
      {dialog === 'about' && <AboutPatienceDialog onClose={() => setDialog(null)} />}
      {winOpen && dialog === null && (
        <WinDialog
          score={state.game.score}
          time={clockText(state.seconds)}
          onDealAgain={() => act({ type: 'deal' })}
          onClose={() => setWinClosed(state.game)}
        />
      )}
    </div>
  );
}

function Back({ back }: { back: CardBack }) {
  return (
    <img
      className="patience__back"
      src={cardBackUrl(back)}
      data-back={back}
      alt=""
      draggable={false}
    />
  );
}

interface CardsProps {
  state: PatienceState;
  layout: TableLayout;
  act: (action: PatienceAction) => void;
}

function TableCards({ state, layout, act }: CardsProps) {
  const { game, back } = state;
  const { cardWidth: w, gap, side, top, tableauTop, tableauRoom } = layout;
  const x = (i: number) => side + i * (w + gap);
  const pos = (left: number, topPx: number): CSSProperties => ({ left, top: topPx });
  const stockCount = game.stock.length;
  const shown = game.waste.slice(-(game.drawCount === 3 ? 3 : 1));
  const stockLabel =
    stockCount > 0
      ? `Stock, ${stockCount} ${stockCount === 1 ? 'card' : 'cards'}`
      : game.waste.length > 0
        ? 'Stock, empty: turn the cards back over'
        : 'Stock, empty';

  return (
    <>
      <button
        type="button"
        className="xp-plain patience__pile patience__stock"
        style={pos(x(0), top)}
        aria-label={stockLabel}
        disabled={stockCount === 0 && game.waste.length === 0}
        onClick={() => act({ type: 'draw' })}
      >
        {stockCount > 0 ? (
          <Back back={back} />
        ) : (
          <span
            className={`patience__empty ${game.waste.length > 0 ? 'patience__empty--again' : ''}`}
          />
        )}
      </button>

      <div
        className="patience__pile patience__waste"
        style={pos(x(1), top)}
        role="group"
        aria-label={`Waste, ${game.waste.length} ${game.waste.length === 1 ? 'card' : 'cards'}`}
      >
        {shown.map((card, i) => (
          <div
            key={`${card.suit}-${card.rank}`}
            className="patience__card"
            style={pos(i * w * 0.2, 0)}
            role="img"
            aria-label={cardName(card)}
            data-from={i === shown.length - 1 ? 'waste' : undefined}
          >
            <CardFace card={card} width={w} />
          </div>
        ))}
      </div>

      {game.foundations.map((pile, f) => {
        const topCard = pile[pile.length - 1];
        return (
          <div
            key={f}
            className="patience__pile patience__foundation"
            style={pos(x(3 + f), top)}
            role="group"
            aria-label={`Foundation ${f + 1}${topCard ? `, ${cardName(topCard)}` : ', empty'}`}
            data-drop={`foundation:${f}`}
          >
            {topCard ? (
              <div
                className="patience__card"
                role="img"
                aria-label={cardName(topCard)}
                data-from={`foundation:${f}`}
              >
                <CardFace card={topCard} width={w} />
              </div>
            ) : (
              <span className="patience__empty patience__empty--ace" aria-hidden="true">
                A
              </span>
            )}
          </div>
        );
      })}

      {game.tableau.map((column, c) => {
        const down = column.filter((card) => !card.faceUp).length;
        const steps = columnSteps(down, column.length - down, w, tableauRoom);
        let y = 0;
        const placed = column.map((card) => {
          const at = y;
          y += card.faceUp ? steps.up : steps.down;
          return at;
        });
        return (
          <div
            key={c}
            className="patience__pile patience__column"
            style={pos(x(c), tableauTop)}
            role="group"
            aria-label={`Column ${c + 1}`}
            data-drop={`tableau:${c}`}
          >
            {column.length === 0 && <span className="patience__empty" aria-hidden="true" />}
            {column.map((card, i) => {
              const isTop = i === column.length - 1;
              const key = `${card.suit}-${card.rank}`;
              if (!card.faceUp && isTop) {
                return (
                  <button
                    key={key}
                    type="button"
                    className="xp-plain patience__card patience__turn"
                    style={pos(0, placed[i]!)}
                    aria-label="Face-down card: turn it up"
                    onClick={() => act({ type: 'turnUp', column: c })}
                  >
                    <Back back={back} />
                  </button>
                );
              }
              return (
                <div
                  key={key}
                  className="patience__card"
                  style={pos(0, placed[i]!)}
                  role="img"
                  aria-label={card.faceUp ? cardName(card) : 'Face-down card'}
                  data-from={card.faceUp ? `tableau:${c}:${i}` : undefined}
                >
                  {card.faceUp ? <CardFace card={card} width={w} /> : <Back back={back} />}
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

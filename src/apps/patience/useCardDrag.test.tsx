import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWindowManager, type WindowManagerApi } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { findApp } from '../registry';
import type { AppDefinition } from '../types';
import type { Card, Game, Rank, Suit } from './klondike';
import { PATIENCE_APP } from './patienceMenus';
import { SETTINGS_KEY } from './patienceState';
import { LIFTED } from './useCardDrag';

/** Drag and drop and double-click in the real window, on a table set up by hand (#156). */

const up = (rank: Rank, suit: Suit): Card => ({ rank, suit, faceUp: true });
const down = (rank: Rank, suit: Suit): Card => ({ rank, suit, faceUp: false });

// Column 1 = 9♠ 8♥ (a run on a face-down card), column 2 = 10♦, column 3 = 10♣, column 6 = 2♠;
// waste A♥, foundation 2 = A♠.
const fake = vi.hoisted((): { game: unknown } => ({ game: null }));
vi.mock('./klondike', async (importOriginal) => {
  const real = await importOriginal<typeof import('./klondike')>();
  return {
    ...real,
    deal: (...args: Parameters<typeof real.deal>) =>
      (fake.game as Game | null) ?? real.deal(...args),
  };
});

function setUp(): Game {
  return {
    stock: [down(5, 'hearts')],
    waste: [up(1, 'hearts')],
    foundations: [[], [up(1, 'spades')], [], []],
    tableau: [
      [down(4, 'clubs'), up(9, 'spades'), up(8, 'hearts')],
      [up(10, 'diamonds')],
      [up(10, 'clubs')],
      [down(3, 'clubs')],
      [down(6, 'clubs')],
      [up(2, 'spades')],
      [down(7, 'clubs')],
    ],
    score: 0,
    drawCount: 1,
    seed: 1,
    history: [],
  };
}

const apps = [findApp(PATIENCE_APP), findApp('notepad')] as AppDefinition[];
let wm: WindowManagerApi | null = null;

function Grab() {
  const api = useWindowManager();
  useEffect(() => {
    wm = api;
  });
  return null;
}

const px = (value: string) => parseFloat(value) || 0;

/**
 * jsdom has no layout: an element's box = the sum of its inline `left`/`top` up to the table,
 * plus its own `translate(...)`, at the card size the table hands down.
 */
function fakeRect(this: Element): DOMRect {
  return boxOf(this);
}

function boxOf(start: Element): DOMRect {
  const table = start.closest<HTMLElement>('.patience__table');
  if (!table || !(start instanceof HTMLElement)) return new DOMRect();
  let x = 0;
  let y = 0;
  for (let el: HTMLElement | null = start; el && el !== table; el = el.parentElement) {
    x += px(el.style.left);
    y += px(el.style.top);
  }
  const shift = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(start.style.transform);
  if (shift) {
    x += Number(shift[1]);
    y += Number(shift[2]);
  }
  const w = px(table.style.getPropertyValue('--card-w'));
  const h = px(table.style.getPropertyValue('--card-h'));
  return new DOMRect(x, y, w, h);
}

beforeEach(() => {
  localStorage.removeItem(SETTINGS_KEY);
  fake.game = setUp();
  for (const [name, value] of [
    ['clientWidth', 654],
    ['clientHeight', 459],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('patience__table') ? value : 0;
      },
    });
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(fakeRect);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  fake.game = null;
  wm = null;
});

function openGame() {
  render(
    <WindowManager apps={apps}>
      <Grab />
    </WindowManager>,
  );
  act(() => wm!.openApp(PATIENCE_APP));
  const win = screen.getByRole('region', { name: "Wingy's Patience" });
  return { win, table: win.querySelector<HTMLElement>('.patience__table')! };
}

const column = (win: HTMLElement, n: number) =>
  within(win)
    .getByRole('group', { name: `Column ${n}` })
    .querySelectorAll<HTMLElement>('.patience__card');
const names = (win: HTMLElement, n: number) =>
  [...column(win, n)].map((el) => el.getAttribute('aria-label'));
const card = (win: HTMLElement, name: string) => within(win).getByRole('img', { name });
const score = (win: HTMLElement) => win.querySelector('.patience__score')!.textContent;

/** Press on `el`, move by (dx, dy) in a few steps, let go: all at the table, as with capture. */
function drag(table: HTMLElement, el: HTMLElement, dx: number, dy: number) {
  const box = el.getBoundingClientRect();
  const x = box.left + 10;
  const y = box.top + 10;
  fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: x, clientY: y });
  for (const k of [0.25, 0.5, 1]) {
    fireEvent.pointerMove(table, {
      pointerId: 1,
      buttons: 1,
      clientX: x + dx * k,
      clientY: y + dy * k,
    });
  }
  fireEvent.pointerUp(table, { pointerId: 1, button: 0, clientX: x + dx, clientY: y + dy });
}

describe('moving cards with the mouse', () => {
  it('drags a face-up run onto a legal column: the whole run moves', () => {
    const { win, table } = openGame();
    const nine = card(win, '9 of spades');
    const ten = card(win, '10 of diamonds');
    const from = nine.getBoundingClientRect();
    const to = ten.getBoundingClientRect();
    drag(table, nine, to.left - from.left, to.top - from.top + 20);
    expect(names(win, 2)).toEqual(['10 of diamonds', '9 of spades', '8 of hearts']);
    // The card left behind waits face down for its click, as in the XP-era game.
    expect(names(win, 1)).toEqual(['Face-down card: turn it up']);
    expect(score(win)).toBe('Score: 0');
    // Nothing is left lifted or shifted.
    expect(win.querySelectorAll(`.${LIFTED}`)).toHaveLength(0);
    expect(
      [...win.querySelectorAll<HTMLElement>('.patience__card')].every((el) => !el.style.transform),
    ).toBe(true);
  });

  it('moves the lifted cards by a transform while dragging, without changing the game', () => {
    const { win, table } = openGame();
    const nine = card(win, '9 of spades');
    const eight = card(win, '8 of hearts');
    const box = nine.getBoundingClientRect();
    fireEvent.pointerDown(nine, {
      pointerId: 1,
      button: 0,
      clientX: box.left + 5,
      clientY: box.top + 5,
    });
    // Under the threshold: still a click.
    fireEvent.pointerMove(table, {
      pointerId: 1,
      buttons: 1,
      clientX: box.left + 6,
      clientY: box.top + 6,
    });
    expect(nine.classList.contains(LIFTED)).toBe(false);
    fireEvent.pointerMove(table, {
      pointerId: 1,
      buttons: 1,
      clientX: box.left + 45,
      clientY: box.top + 35,
    });
    expect(nine.style.transform).toBe('translate(40px, 30px)');
    expect(eight.style.transform).toBe('translate(40px, 30px)');
    expect(nine.classList.contains(LIFTED) && eight.classList.contains(LIFTED)).toBe(true);
    // The same elements are still in column 1: React has not moved anything.
    expect(column(win, 1)[1]).toBe(nine);
    fireEvent.pointerCancel(table, { pointerId: 1 });
    expect(nine.style.transform).toBe('');
    expect(nine.classList.contains(LIFTED)).toBe(false);
  });

  it('stops the table from scrolling while a card is lifted (no scroll bar mid-drag)', () => {
    const { win, table } = openGame();
    const nine = card(win, '9 of spades');
    const box = nine.getBoundingClientRect();
    fireEvent.pointerDown(nine, { pointerId: 1, button: 0, clientX: box.left, clientY: box.top });
    expect(table.style.overflowY).toBe('');
    // Far below the table's bottom edge.
    fireEvent.pointerMove(table, {
      pointerId: 1,
      buttons: 1,
      clientX: box.left,
      clientY: box.top + 600,
    });
    expect(table.style.overflowY).toBe('hidden');
    fireEvent.pointerUp(table, { pointerId: 1, button: 0, clientX: box.left, clientY: 700 });
    expect(table.style.overflowY).toBe('');
    // A cancelled drag gives the scrolling back too.
    fireEvent.pointerDown(nine, { pointerId: 1, button: 0, clientX: box.left, clientY: box.top });
    fireEvent.pointerMove(table, {
      pointerId: 1,
      buttons: 1,
      clientX: box.left,
      clientY: box.top + 600,
    });
    fireEvent.pointerCancel(table, { pointerId: 1 });
    expect(table.style.overflowY).toBe('');
  });

  it('forgets a press that ended outside the table before it became a drag', () => {
    const { win, table } = openGame();
    // Pressed on 10♣ and released outside the table, under the threshold: no pointerup here.
    fireEvent.pointerDown(card(win, '10 of clubs'), { pointerId: 7, button: 0 });
    // The next press drags normally.
    const nine = card(win, '9 of spades');
    const to = card(win, '10 of diamonds').getBoundingClientRect();
    const from = nine.getBoundingClientRect();
    drag(table, nine, to.left - from.left, to.top - from.top + 20);
    expect(names(win, 2)).toEqual(['10 of diamonds', '9 of spades', '8 of hearts']);
  });

  it('never lifts a stale press when the pointer comes back with no button held', () => {
    const { win, table } = openGame();
    const tenClubs = card(win, '10 of clubs');
    const box = tenClubs.getBoundingClientRect();
    const x = box.left + 5;
    const y = box.top + 5;
    // Pressed on 10♣, moved under the threshold, released outside the table: the pointerup
    // never reaches us (not even the window).
    fireEvent.pointerDown(tenClubs, { pointerId: 1, button: 0, clientX: x, clientY: y });
    fireEvent.pointerMove(table, { pointerId: 1, buttons: 1, clientX: x + 1, clientY: y + 1 });
    // Hovering back over the table with no button held, well past the threshold.
    fireEvent.pointerMove(table, { pointerId: 1, buttons: 0, clientX: x + 80, clientY: y + 60 });
    expect(tenClubs.classList.contains(LIFTED)).toBe(false);
    expect(tenClubs.style.transform).toBe('');
    fireEvent.pointerUp(table, { pointerId: 1, button: 0, clientX: x + 80, clientY: y + 60 });
    expect(names(win, 3)).toEqual(['10 of clubs']);
    // A fresh press and drag moves the card it pressed.
    const nine = card(win, '9 of spades');
    const to = card(win, '10 of diamonds').getBoundingClientRect();
    const from = nine.getBoundingClientRect();
    drag(table, nine, to.left - from.left, to.top - from.top + 20);
    expect(names(win, 2)).toEqual(['10 of diamonds', '9 of spades', '8 of hearts']);
    expect(names(win, 3)).toEqual(['10 of clubs']);
  });

  it('puts a lifted card down when its button is released outside the table', () => {
    const { win, table } = openGame();
    const nine = card(win, '9 of spades');
    const box = nine.getBoundingClientRect();
    const lift = () => {
      fireEvent.pointerDown(nine, { pointerId: 1, button: 0, clientX: box.left, clientY: box.top });
      fireEvent.pointerMove(table, {
        pointerId: 1,
        buttons: 1,
        clientX: box.left + 40,
        clientY: box.top + 30,
      });
      expect(nine.classList.contains(LIFTED)).toBe(true);
    };
    const isDown = () => {
      expect(nine.classList.contains(LIFTED)).toBe(false);
      expect(nine.style.transform).toBe('');
      expect(table.style.overflowY).toBe('');
      expect(names(win, 1)).toEqual(['Face-down card', '9 of spades', '8 of hearts']);
    };
    // Released elsewhere on the page.
    lift();
    fireEvent.pointerUp(document.body, { pointerId: 1, button: 0 });
    isDown();
    // Released where not even the window saw it: the next move with no button puts it down.
    lift();
    fireEvent.pointerMove(table, { pointerId: 1, buttons: 0, clientX: 0, clientY: 0 });
    isDown();
  });

  it('snaps an illegal drop back', () => {
    const { win, table } = openGame();
    const nine = card(win, '9 of spades');
    const tenClubs = card(win, '10 of clubs').getBoundingClientRect();
    const from = nine.getBoundingClientRect();
    drag(table, nine, tenClubs.left - from.left, tenClubs.top - from.top);
    expect(names(win, 1)).toEqual(['Face-down card', '9 of spades', '8 of hearts']);
    expect(names(win, 3)).toEqual(['10 of clubs']);
    expect(nine.style.transform).toBe('');
    expect(nine.classList.contains(LIFTED)).toBe(false);
  });

  it('drags the waste card onto a foundation', () => {
    const { win, table } = openGame();
    const ace = card(win, 'Ace of hearts');
    const home = within(win).getByRole('group', { name: 'Foundation 1, empty' });
    const from = ace.getBoundingClientRect();
    const to = home.getBoundingClientRect();
    drag(table, ace, to.left - from.left, to.top - from.top);
    expect(within(win).getByRole('group', { name: 'Foundation 1, Ace of hearts' })).toBeTruthy();
    expect(score(win)).toBe('Score: 10');
  });

  it('sends a card home on a double-click, when the rules allow it', () => {
    const { win } = openGame();
    const two = card(win, '2 of spades');
    fireEvent.pointerDown(two, { pointerId: 1, button: 0 });
    fireEvent.pointerUp(two, { pointerId: 1, button: 0 });
    fireEvent.pointerDown(two, { pointerId: 1, button: 0 });
    fireEvent.pointerUp(two, { pointerId: 1, button: 0 });
    fireEvent.doubleClick(two);
    expect(within(win).getByRole('group', { name: 'Foundation 2, 2 of spades' })).toBeTruthy();
    expect(names(win, 6)).toEqual([]);

    // 8♥ cannot go home: nothing happens.
    const eight = card(win, '8 of hearts');
    fireEvent.pointerDown(eight, { pointerId: 1, button: 0 });
    fireEvent.pointerDown(eight, { pointerId: 1, button: 0 });
    fireEvent.doubleClick(eight);
    expect(names(win, 1)).toEqual(['Face-down card', '9 of spades', '8 of hearts']);
  });

  it('keeps focus in the game, so Ctrl+Z undoes a drop', () => {
    const { win, table } = openGame();
    const nine = card(win, '9 of spades');
    const to = card(win, '10 of diamonds').getBoundingClientRect();
    const from = nine.getBoundingClientRect();
    drag(table, nine, to.left - from.left, to.top - from.top + 20);
    expect(names(win, 2)).toHaveLength(3);
    expect(win.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(names(win, 1)).toEqual(['Face-down card', '9 of spades', '8 of hearts']);
    expect(names(win, 2)).toEqual(['10 of diamonds']);
  });

  it('still draws on a click of the stock', () => {
    const { win } = openGame();
    fireEvent.click(within(win).getByRole('button', { name: /^Stock/ }));
    expect(
      within(win)
        .getByRole('group', { name: /^Waste/ })
        .getAttribute('aria-label'),
    ).toBe('Waste, 2 cards');
  });
});

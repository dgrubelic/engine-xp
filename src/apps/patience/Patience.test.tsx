import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWindowManager, type WindowManagerApi } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { findApp } from '../registry';
import type { AppDefinition } from '../types';
import { PATIENCE_APP, TICK_MS } from './patienceMenus';
import { SETTINGS_KEY } from './patienceState';

/** The game window inside a window manager, with Notepad as the "other window" (#155). */

// Moving cards comes with #156, so no real game reaches a face-down column top yet: with this
// flag set, a deal hands column 2 back with its face-up card taken off.
// `wonDeal` (#157): the next deal comes with all 52 cards already home, straight from the game
// state (no UI move exists for a win yet); later deals are real again.
const fake = vi.hoisted(() => ({ faceDownTop: false, wonDeal: false }));
vi.mock('./klondike', async (importOriginal) => {
  const real = await importOriginal<typeof import('./klondike')>();
  return {
    ...real,
    deal: (...args: Parameters<typeof real.deal>) => {
      const game = real.deal(...args);
      if (fake.wonDeal) {
        fake.wonDeal = false;
        const ranks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const;
        return {
          ...game,
          stock: [],
          waste: [],
          tableau: game.tableau.map(() => []),
          foundations: real.SUITS.map((suit) =>
            ranks.map((rank) => ({ suit, rank, faceUp: true })),
          ),
          score: 120,
        };
      }
      if (!fake.faceDownTop) return game;
      return { ...game, tableau: game.tableau.map((col, i) => (i === 1 ? col.slice(0, -1) : col)) };
    },
  };
});

const apps = [findApp(PATIENCE_APP), findApp('notepad')] as AppDefinition[];
let wm: WindowManagerApi | null = null;

function Grab() {
  const api = useWindowManager();
  useEffect(() => {
    wm = api;
  });
  return null;
}

// jsdom has no layout: give the felt table the size it has at the default window size.
const sizes = { width: 654, height: 459 };

beforeEach(() => {
  localStorage.removeItem(SETTINGS_KEY);
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('patience__table') ? sizes.width : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('patience__table') ? sizes.height : 0;
    },
  });
});

afterEach(() => {
  cleanup();
  fake.faceDownTop = false;
  fake.wonDeal = false;
  vi.useRealTimers();
  // The stubs shadow Element.prototype's own getters; removing them brings those back.
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  wm = null;
});

function openGame() {
  render(
    <WindowManager apps={apps}>
      <Grab />
    </WindowManager>,
  );
  act(() => wm!.openApp(PATIENCE_APP));
  return screen.getByRole('region', { name: "Wingy's Patience" });
}

/** A menu item's name without its shortcut column. */
function itemName(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('.desktop-menu__shortcut, [aria-hidden="true"]').forEach((n) => n.remove());
  return (copy.textContent ?? '').trim();
}

function openMenu(win: HTMLElement, name: string): HTMLElement {
  fireEvent.click(within(win).getByRole('menuitem', { name }));
  return within(win).getByRole('menu');
}

function items(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].filter(
    (el) => el.closest('[role="menu"]') === menu,
  );
}

function choose(win: HTMLElement, menu: string, item: string) {
  const list = openMenu(win, menu);
  const target = items(list).find((el) => itemName(el) === item);
  if (!target) throw new Error(`no ${item}`);
  fireEvent.click(target);
}

const stock = (win: HTMLElement) => within(win).getByRole('button', { name: /^Stock/ });
const waste = (win: HTMLElement) => within(win).getByRole('group', { name: /^Waste/ });
const time = (win: HTMLElement) => win.querySelector('.patience__time')!.textContent;

describe("Wingy's Patience window", () => {
  it('is a launcher app with the sizes from the ticket', () => {
    const app = findApp(PATIENCE_APP)!;
    expect(app.name).toBe("Wingy's Patience");
    expect(app.launcher).not.toBe(false);
    expect(app.defaultSize).toEqual({ width: 660, height: 540 });
    expect(app.minSize).toEqual({ width: 470, height: 470 });
  });

  it('has a Game menu and a Help menu with only the commands that work', () => {
    const win = openGame();
    const bar = within(win).getByRole('menubar');
    expect(
      within(bar)
        .getAllByRole('menuitem')
        .map((el) => el.textContent),
    ).toEqual(['Game', 'Help']);
    const game = openMenu(win, 'Game');
    expect(items(game).map(itemName)).toEqual([
      'Deal',
      'Undo',
      'Draw One',
      'Draw Three',
      'Card Back…',
      'Exit',
    ]);
    const shortcuts = items(game).map((el) => el.getAttribute('aria-keyshortcuts'));
    expect(shortcuts.slice(0, 2)).toEqual(['F2', 'Ctrl+Z']);
    fireEvent.keyDown(game, { key: 'Escape' });
    const help = openMenu(win, 'Help');
    expect(items(help).map(itemName)).toEqual(['How to Play', "About Wingy's Patience"]);
  });

  it('shows Score and Time at the right end of the status bar', () => {
    const win = openGame();
    const panes = [...win.querySelectorAll('.patience__statusbar > p')].map((p) => p.className);
    expect(panes).toEqual(['patience__rest', 'patience__score', 'patience__time']);
    expect(win.querySelector('.patience__score')!.textContent).toBe('Score: 0');
    expect(time(win)).toBe('Time: 0:00');
  });

  it('draws from the stock on a click, and Undo (menu or Ctrl+Z) takes it back', () => {
    const win = openGame();
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');
    const undo = items(openMenu(win, 'Game')).find((el) => itemName(el) === 'Undo')!;
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(undo, { key: 'Escape' });

    fireEvent.click(stock(win));
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 23 cards');
    expect(within(waste(win)).getAllByRole('img')).toHaveLength(1);
    choose(win, 'Game', 'Undo');
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');

    fireEvent.click(stock(win));
    fireEvent.keyDown(win.querySelector('.patience__table')!, { key: 'z', ctrlKey: true });
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');
  });

  it('keeps F2 and Ctrl+Z working after a menu pick (mouse or keyboard)', () => {
    const win = openGame();
    const table = win.querySelector<HTMLElement>('.patience__table')!;
    // Mouse: Game > Deal. The menu item unmounts; focus comes back to the table.
    fireEvent.click(stock(win));
    choose(win, 'Game', 'Deal');
    expect(document.activeElement).toBe(table);
    fireEvent.click(stock(win));
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');

    // Keyboard: Enter on Deal in the open Game menu.
    fireEvent.click(stock(win));
    const deal = items(openMenu(win, 'Game')).find((el) => itemName(el) === 'Deal')!;
    deal.focus();
    fireEvent.keyDown(deal, { key: 'Enter' });
    fireEvent.click(deal);
    expect(document.activeElement).toBe(table);
    fireEvent.click(stock(win));
    fireEvent.keyDown(document.activeElement!, { key: 'F2' });
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');
  });

  it('reads F2 and Ctrl+Z on the page itself while the game is the active window', () => {
    const win = openGame();
    fireEvent.click(stock(win));
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');
    fireEvent.click(stock(win));
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: 'F2' });
    expect(waste(win).getAttribute('aria-label')).toBe('Waste, 0 cards');

    // Not while another window is in front.
    fireEvent.click(stock(win));
    act(() => wm!.openApp('notepad'));
    fireEvent.keyDown(document.body, { key: 'F2' });
    expect(waste(win).getAttribute('aria-label')).toBe('Waste, 1 card');
  });

  it('keeps Ctrl+Z working after a face-down card is turned up', () => {
    fake.faceDownTop = true;
    const win = openGame();
    const turn = within(win).getByRole('button', { name: 'Face-down card: turn it up' });
    turn.focus();
    fireEvent.click(turn);
    expect(within(win).queryByRole('button', { name: 'Face-down card: turn it up' })).toBeNull();
    expect(win.querySelector('.patience__score')!.textContent).toBe('Score: 5');
    // The focused button is gone: focus is back on the table, and Ctrl+Z undoes the turn.
    expect(document.activeElement).toBe(win.querySelector('.patience__table'));
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    expect(within(win).getByRole('button', { name: 'Face-down card: turn it up' })).toBeTruthy();
  });

  it('Deal (menu or F2) starts a new game', () => {
    const win = openGame();
    fireEvent.click(stock(win));
    choose(win, 'Game', 'Deal');
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');
    fireEvent.click(stock(win));
    fireEvent.keyDown(win.querySelector('.patience__table')!, { key: 'F2' });
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');
    expect(waste(win).getAttribute('aria-label')).toBe('Waste, 0 cards');
  });

  it('won: shows the win notice, and Deal Again (the focused default) deals a new game', () => {
    fake.wonDeal = true;
    const win = openGame();
    const notice = within(win).getByRole('alertdialog', { name: "Wingy's Patience" });
    const text = document.getElementById(notice.getAttribute('aria-describedby')!)!;
    expect(text.textContent).toBe('You won!Score: 120. Time: 0:00.');
    const dealAgain = within(notice).getByRole('button', { name: 'Deal Again' });
    expect(dealAgain.className).toBe('xp-default');
    expect(document.activeElement).toBe(dealAgain);
    fireEvent.click(dealAgain);
    expect(within(win).queryByRole('alertdialog')).toBeNull();
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');
    expect(document.activeElement).toBe(win.querySelector('.patience__table'));
  });

  it('won: Esc closes the notice and leaves the finished table', () => {
    fake.wonDeal = true;
    const win = openGame();
    const notice = within(win).getByRole('alertdialog');
    fireEvent.keyDown(within(notice).getByRole('button', { name: 'Deal Again' }), {
      key: 'Escape',
    });
    expect(within(win).queryByRole('alertdialog')).toBeNull();
    expect(within(win).getByRole('group', { name: /^Foundation 1, King/ })).toBeTruthy();
    expect(document.activeElement).toBe(win.querySelector('.patience__table'));
    // F2 works on the finished table again.
    fireEvent.keyDown(win.querySelector('.patience__table')!, { key: 'F2' });
    expect(stock(win).getAttribute('aria-label')).toBe('Stock, 24 cards');
  });

  it('Draw Three deals again, turns three cards and shows the top three', () => {
    const win = openGame();
    choose(win, 'Game', 'Draw Three');
    const game = openMenu(win, 'Game');
    const three = items(game).find((el) => itemName(el) === 'Draw Three')!;
    expect(three.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(game, { key: 'Escape' });
    fireEvent.click(stock(win));
    fireEvent.click(stock(win));
    expect(waste(win).getAttribute('aria-label')).toBe('Waste, 6 cards');
    expect(within(waste(win)).getAllByRole('img')).toHaveLength(3);
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({ drawCount: 3 });
  });

  it('Card Back… picks the green feathers back', () => {
    const win = openGame();
    const backs = () =>
      [...win.querySelectorAll<HTMLImageElement>('.patience__table .patience__back')].map(
        (img) => img.dataset.back ?? '',
      );
    expect(backs().every((src) => src === 'a')).toBe(true);
    choose(win, 'Game', 'Card Back…');
    const dialog = within(win).getByRole('dialog', { name: 'Select Card Back' });
    expect(document.activeElement).toBe(within(dialog).getByRole('radio', { name: 'Blue wing' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Green feathers' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    expect(within(win).queryByRole('dialog')).toBeNull();
    expect(backs().length).toBeGreaterThan(0);
    expect(backs().every((src) => src === 'b')).toBe(true);
  });

  it('Card Back…: Enter presses OK (the dialog is a form)', () => {
    const win = openGame();
    choose(win, 'Game', 'Card Back…');
    const dialog = within(win).getByRole('dialog', { name: 'Select Card Back' });
    expect(within(dialog).getByRole('button', { name: 'OK' }).getAttribute('type')).toBe('submit');
    const green = within(dialog).getByRole('radio', { name: 'Green feathers' });
    fireEvent.click(green);
    // Enter in a form with a submit button submits it (jsdom does not do that implicit step).
    fireEvent.submit(green.closest('form')!);
    expect(within(win).queryByRole('dialog')).toBeNull();
    const backs = [...win.querySelectorAll<HTMLImageElement>('.patience__table .patience__back')];
    expect(backs.every((img) => img.dataset.back === 'b')).toBe(true);
  });

  it('Card Back… Cancel and Esc change nothing', () => {
    const win = openGame();
    choose(win, 'Game', 'Card Back…');
    let dialog = within(win).getByRole('dialog', { name: 'Select Card Back' });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Green feathers' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    choose(win, 'Game', 'Card Back…');
    dialog = within(win).getByRole('dialog', { name: 'Select Card Back' });
    expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Blue wing' }).checked).toBe(
      true,
    );
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(within(win).queryByRole('dialog')).toBeNull();
  });

  it('How to Play and About open their dialogs', () => {
    const win = openGame();
    choose(win, 'Help', 'How to Play');
    let dialog = within(win).getByRole('dialog', { name: 'How to Play' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    choose(win, 'Help', "About Wingy's Patience");
    dialog = within(win).getByRole('dialog', { name: "About Wingy's Patience" });
    expect(dialog.textContent).toContain('Davor Grubelić');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(within(win).queryByRole('dialog')).toBeNull();
  });

  it('Exit closes the window', () => {
    const win = openGame();
    choose(win, 'Game', 'Exit');
    expect(win.isConnected).toBe(false);
    expect(screen.queryByRole('region', { name: "Wingy's Patience" })).toBeNull();
  });

  it('counts time only while the game window is the active window', () => {
    vi.useFakeTimers();
    const win = openGame();
    // The clock starts with the first action, as in the XP-era game.
    act(() => {
      vi.advanceTimersByTime(5 * TICK_MS);
    });
    expect(time(win)).toBe('Time: 0:00');
    fireEvent.click(stock(win));
    act(() => {
      vi.advanceTimersByTime(3 * TICK_MS);
    });
    expect(time(win)).toBe('Time: 0:03');

    // Another window in front (answering an agent): the clock stands still.
    act(() => wm!.openApp('notepad'));
    expect(win.classList.contains('wm-window--inactive')).toBe(true);
    act(() => {
      vi.advanceTimersByTime(10 * TICK_MS);
    });
    expect(time(win)).toBe('Time: 0:03');

    // Back in front: it runs on.
    fireEvent.pointerDown(win);
    act(() => {
      vi.advanceTimersByTime(2 * TICK_MS);
    });
    expect(time(win)).toBe('Time: 0:05');

    // Minimised counts as not in front too.
    const id = wm!.state.windows.find((w) => w.appId === PATIENCE_APP)!.id;
    act(() => wm!.dispatch({ type: 'minimize', id }));
    act(() => {
      vi.advanceTimersByTime(4 * TICK_MS);
    });
    expect(time(win)).toBe('Time: 0:05');
  });

  it('sets the card size on the table as CSS variables', () => {
    const win = openGame();
    const table = win.querySelector<HTMLElement>('.patience__table')!;
    expect(table.style.getPropertyValue('--card-w')).toBe('65px');
    expect(table.style.getPropertyValue('--card-h')).toBe('91px');
    // 65 px at the default size (the longest column must fit the height): still the full faces.
    const faces = [...table.querySelectorAll('.patience__face')];
    expect(faces.length).toBeGreaterThan(0);
    expect(faces.every((f) => f.getAttribute('data-variant') === 'full')).toBe(true);
  });

  it('draws the small faces in a narrow window', () => {
    sizes.width = 460;
    try {
      const win = openGame();
      const table = win.querySelector<HTMLElement>('.patience__table')!;
      expect(table.style.getPropertyValue('--card-w')).toBe('52px');
      const faces = [...table.querySelectorAll('.patience__face')];
      expect(faces.every((f) => f.getAttribute('data-variant') === 'small')).toBe(true);
    } finally {
      sizes.width = 654;
    }
  });
});

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { App } from './App';
import { APP_MARK } from './apps/appMark';
import { apps } from './apps/registry';
import { isLauncher } from './apps/types';
import { APP_TITLE } from './config';
import { BOOT_MS } from './shell/Boot';
import { msToNextMinute } from './shell/time';
import { ONE_BOARD } from './test/boards';

const desktop = globalThis as { isTauri?: boolean };

// The desktop reads Hermes's projects on start, and Wingy the profiles and the board (#31):
// a Hermes with no projects, profiles or tasks.
beforeEach(() => {
  desktop.isTauri = true;
  mockIPC(
    (cmd) => {
      if (cmd === 'projects') return { folders: [], chats: [], errors: [] };
      if (cmd === 'kanban_boards') return ONE_BOARD;
      if (cmd === 'kanban_list' || cmd === 'profile_list') return [];
      return null;
    },
    { shouldMockEvents: true },
  );
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await act(() => new Promise((r) => setTimeout(r, 0))); // Wingy stops listening first
  clearMocks();
  delete desktop.isTauri;
  vi.useRealTimers();
});

function skipBoot() {
  fireEvent.keyDown(window, { key: 'Enter' });
  fireEvent.keyUp(window, { key: 'Enter' });
}

/** Renders the app and goes through boot and welcome to the desktop. */
function toDesktop() {
  render(<App />);
  skipBoot();
  fireEvent.click(screen.getByRole('button', { name: 'Guest' }));
}

function startButton() {
  return screen.getByRole('button', { name: 'start' });
}

function openFromStart(name: string) {
  fireEvent.click(startButton());
  fireEvent.click(screen.getByRole('menuitem', { name }));
}

function windows(name: string) {
  return screen.queryAllByRole('region', { name });
}

function onlyWindow(name: string) {
  const all = windows(name);
  expect(all).toHaveLength(1);
  return all[0] as HTMLElement;
}

function taskbarButton(name: string) {
  const list = screen.getByRole('list', { name: 'Open windows' });
  return within(list).getByRole('button', { name });
}

describe('app registry', () => {
  test('every app has a unique id and the fields the shell needs', () => {
    const ids = apps.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const app of apps) {
      expect(app.name).not.toBe('');
      expect(app.icon).not.toBe('');
      expect(app.defaultSize.width).toBeGreaterThan(0);
      expect(app.defaultSize.height).toBeGreaterThan(0);
    }
  });

  test('no app name uses Microsoft product names', () => {
    for (const app of apps) expect(app.name).not.toMatch(/\bwin(dows|xp)?\b/i);
  });
});

describe('boot and welcome', () => {
  test('boot ends by itself, then the welcome tile has focus', () => {
    vi.useFakeTimers();
    render(<App />);
    expect(screen.getByRole('status', { name: 'Starting up' })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(BOOT_MS);
    });

    expect(screen.queryByRole('status', { name: 'Starting up' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Guest' }));
  });

  test('a click skips the boot screen', () => {
    render(<App />);
    fireEvent.pointerDown(window);
    expect(screen.getByText('To begin, click your user name')).toBeTruthy();
  });

  test('a key skips on its keyup; a keyup without its keydown does not', () => {
    render(<App />);
    fireEvent.keyUp(window, { key: 'Enter' });
    expect(screen.getByRole('status', { name: 'Starting up' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('status', { name: 'Starting up' })).toBeTruthy();
    fireEvent.keyUp(window, { key: 'Enter' });
    expect(screen.queryByRole('status', { name: 'Starting up' })).toBeNull();
  });

  test('clicking the user tile logs in to an empty desktop with the page heading', () => {
    toDesktop();
    expect(screen.getByRole('heading', { level: 1, name: APP_TITLE })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Taskbar' })).toBeTruthy();
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });
});

describe('desktop icons', () => {
  test('one icon per registered app', () => {
    toDesktop();
    const desk = screen.getByRole('list', { name: 'Desktop' });
    for (const app of apps.filter(isLauncher))
      expect(within(desk).getByRole('button', { name: app.name })).toBeTruthy();
  });

  test('click selects, a click on the empty desktop clears it, double-click opens', () => {
    toDesktop();
    const icon = within(screen.getByRole('list', { name: 'Desktop' })).getByRole('button', {
      name: 'Notepad',
    });

    fireEvent.click(icon);
    expect(icon.className).toContain('desktop-icon--selected');
    expect(windows('Notepad')).toHaveLength(0);

    fireEvent.pointerDown(document.querySelector('.desktop-area') as HTMLElement);
    expect(icon.className).not.toContain('desktop-icon--selected');

    fireEvent.doubleClick(icon);
    expect(windows('Notepad')).toHaveLength(1);
  });

  test('Enter on a focused icon opens the app', () => {
    toDesktop();
    const icon = within(screen.getByRole('list', { name: 'Desktop' })).getByRole('button', {
      name: 'About Engine XP',
    });
    act(() => icon.focus());
    expect(icon.className).toContain('desktop-icon--selected');

    fireEvent.keyDown(icon, { key: 'Enter' });
    expect(document.activeElement).toBe(onlyWindow('About Engine XP'));
  });
});

describe('Start menu', () => {
  test('lists every app, All Programs, places, Log Off and Turn Off Computer; focuses the first', () => {
    toDesktop();
    fireEvent.click(startButton());

    expect(startButton().getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu', { name: 'Start menu' });
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(names).toEqual([
      ...apps.filter(isLauncher).map((a) => a.name),
      'New Project',
      'All Programs',
      'My Computer',
      'Control Panel',
      'Log Off',
      'Turn Off Computer',
    ]);
    expect(names).toContain('Chats');
    expect(names).not.toContain('Agent');
    expect(document.activeElement).toBe(within(menu).getAllByRole('menuitem')[0]);
  });

  test('the Start button toggles it', () => {
    toDesktop();
    fireEvent.click(startButton());
    fireEvent.click(startButton());
    expect(screen.queryByRole('menu')).toBeNull();
    expect(startButton().getAttribute('aria-expanded')).toBe('false');
  });

  test('arrow keys move through the items and wrap', () => {
    toDesktop();
    fireEvent.click(startButton());
    const items = screen.getAllByRole('menuitem');

    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[items.length - 1]);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[0]);
  });

  test('Esc closes it and returns focus to Start', () => {
    toDesktop();
    fireEvent.click(startButton());
    fireEvent.keyDown(screen.getAllByRole('menuitem')[0] as HTMLElement, { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(startButton());
  });

  test('a click outside closes it', () => {
    toDesktop();
    fireEvent.click(startButton());
    fireEvent.pointerDown(document.querySelector('.desktop-area') as HTMLElement);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  test('choosing an app opens it, closes the menu and focuses the window', () => {
    toDesktop();
    openFromStart('Notepad');

    expect(screen.queryByRole('menu')).toBeNull();
    const win = onlyWindow('Notepad');
    expect(document.activeElement).toBe(win);
    expect(within(win).getByRole('textbox', { name: 'Text' })).toBeTruthy();
  });

  test('Log off closes every window and goes back to welcome; logging in again puts them back', () => {
    toDesktop();
    openFromStart('Notepad');
    openFromStart('About Engine XP');
    expect(screen.getAllByRole('region')).toHaveLength(2);

    openFromStart('Log Off');
    expect(screen.queryAllByRole('region')).toHaveLength(0);
    expect(screen.getByText('To begin, click your user name')).toBeTruthy();

    // The saved desktop comes back after the welcome (#82), like after a new start.
    fireEvent.click(screen.getByRole('button', { name: 'Guest' }));
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([
      'Notepad',
      'About Engine XP',
    ]);
    expect(screen.getByRole('list', { name: 'Open windows' }).children).toHaveLength(2);
  });

  test('a window closed before quitting does not come back', () => {
    toDesktop();
    openFromStart('Notepad');
    openFromStart('About Engine XP');
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Notepad' })).getByRole('button', {
        name: 'Close',
      }),
    );
    openFromStart('Log Off');
    fireEvent.click(screen.getByRole('button', { name: 'Guest' }));
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([
      'About Engine XP',
    ]);
  });

  test('Turn off shows the goodbye screen, and Start again boots', () => {
    toDesktop();
    openFromStart('Notepad');
    openFromStart('Turn Off Computer');

    expect(screen.queryAllByRole('region')).toHaveLength(0);
    const again = screen.getByRole('button', { name: 'Start again' });
    expect(document.activeElement).toBe(again);

    fireEvent.click(again);
    expect(screen.getByRole('status', { name: 'Starting up' })).toBeTruthy();
  });
});

describe('taskbar', () => {
  test('one button per open window, pressed for the active one', () => {
    toDesktop();
    openFromStart('Notepad');
    openFromStart('Notepad');

    expect(taskbarButton('Notepad').getAttribute('aria-pressed')).toBe('false');
    expect(taskbarButton('Notepad (2)').getAttribute('aria-pressed')).toBe('true');
  });

  test('click focuses a back window; click on the active one minimises; again restores', () => {
    toDesktop();
    openFromStart('Notepad');
    openFromStart('About Engine XP');
    const notepad = onlyWindow('Notepad');

    fireEvent.click(taskbarButton('Notepad'));
    expect(notepad.className).not.toContain('wm-window--inactive');
    expect(document.activeElement).toBe(notepad);

    fireEvent.click(taskbarButton('Notepad'));
    expect(notepad.hidden).toBe(true);
    expect(taskbarButton('Notepad').getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(taskbarButton('Notepad'));
    expect(notepad.hidden).toBe(false);
    expect(document.activeElement).toBe(notepad);
  });

  test('the title-bar Minimize button and the taskbar work together', () => {
    toDesktop();
    openFromStart('Notepad');
    const win = onlyWindow('Notepad');

    fireEvent.click(within(win).getByRole('button', { name: 'Minimize' }));
    expect(win.hidden).toBe(true);

    fireEvent.click(taskbarButton('Notepad'));
    expect(win.hidden).toBe(false);
  });

  test('shows the local time', () => {
    toDesktop();
    const clock = document.querySelector('time.taskbar__clock') as HTMLTimeElement;
    expect(clock.textContent).toMatch(/\d{1,2}.\d{2}/);
  });

  test('the clock waits for the next full minute', () => {
    expect(msToNextMinute(new Date(2026, 0, 1, 10, 15, 0, 0))).toBe(60_000);
    expect(msToNextMinute(new Date(2026, 0, 1, 10, 15, 45, 500))).toBe(14_500);
  });
});

describe('windows', () => {
  test('Notepad has real labelled title-bar buttons', () => {
    toDesktop();
    openFromStart('Notepad');
    const win = onlyWindow('Notepad');
    for (const name of ['Minimize', 'Maximize', 'Close']) {
      expect(within(win).getByRole('button', { name }).tagName).toBe('BUTTON');
    }
  });

  test('several Notepads can be open; About stays single-instance', () => {
    toDesktop();
    openFromStart('Notepad');
    openFromStart('Notepad');
    openFromStart('About Engine XP');
    openFromStart('About Engine XP');

    expect(windows('Notepad')).toHaveLength(1);
    expect(windows('Notepad (2)')).toHaveLength(1);
    expect(windows('About Engine XP')).toHaveLength(1);
  });

  test('About says what it is, that it is not Microsoft, and lists the credits', () => {
    toDesktop();
    openFromStart('About Engine XP');

    const about = onlyWindow('About Engine XP');
    expect(about.textContent).toMatch(/not affiliated with, endorsed or sponsored by Microsoft/);
    expect(within(about).getByRole('link', { name: 'XP.css' })).toBeTruthy();
    expect(about.textContent).toMatch(/MIT licence/);
    expect(about.textContent).toMatch(/Icons: our own XP-style colour set/);
    // #97: the wallpaper is a credited Unsplash photo, no longer "drawn for" us.
    expect(about.textContent).toContain(
      'Default wallpaper: ‘Rolling green hills under a bright blue sky’ by Shibin Joseph on Unsplash (https://unsplash.com/@shibinjoseph), Unsplash License. Resized, compressed and colour-adjusted.',
    );
    expect(about.textContent).toMatch(/not the repository’s licence/);
    expect(about.textContent).not.toMatch(/Wallpaper[^.]*drawn for/);
    expect(
      within(about).getByRole('link', { name: 'https://unsplash.com/@shibinjoseph' }),
    ).toBeTruthy();
  });

  test('About shows the app icon: 32 px in its header, 16 px in its title bar and taskbar button', () => {
    toDesktop();
    openFromStart('About Engine XP');

    const about = onlyWindow('About Engine XP');
    const head = about.querySelector<HTMLImageElement>('.about__head img');
    expect(head?.getAttribute('src')).toBe(APP_MARK[32].src);
    expect(head?.getAttribute('srcset')).toBe(APP_MARK[32].srcSet);
    const bar = about.querySelector<HTMLImageElement>('.wm-window__icon');
    expect(bar?.getAttribute('src')).toBe(APP_MARK[16].src);
    expect(bar?.getAttribute('srcset')).toBe(APP_MARK[16].srcSet);
    const button = screen.getByRole('button', { name: 'About Engine XP', pressed: true });
    expect(button.querySelector('img')?.getAttribute('src')).toBe(APP_MARK[16].src);
    expect(APP_MARK[16].src).not.toBe(APP_MARK[32].src);
  });

  test('clicking a back window makes it active and puts it in front', () => {
    toDesktop();
    openFromStart('Notepad');
    openFromStart('About Engine XP');
    const notepad = onlyWindow('Notepad');
    const about = onlyWindow('About Engine XP');
    expect(notepad.className).toContain('wm-window--inactive');

    fireEvent.pointerDown(within(notepad).getByRole('textbox'));

    expect(notepad.className).not.toContain('wm-window--inactive');
    expect(about.className).toContain('wm-window--inactive');
    expect(Number(notepad.style.zIndex)).toBeGreaterThan(Number(about.style.zIndex));
  });

  test('dragging the title bar moves the window', () => {
    toDesktop();
    openFromStart('Notepad');
    const win = onlyWindow('Notepad');
    const bar = win.querySelector('.title-bar') as HTMLElement;
    const { left, top } = win.style;

    // false = default prevented: no text selection or native drag can start (WebKit).
    expect(fireEvent.pointerDown(bar, { button: 0, pointerId: 1, clientX: 100, clientY: 40 })).toBe(
      false,
    );
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 150, clientY: 90 });
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 150, clientY: 90 });

    expect(win.style.left).toBe(`${parseFloat(left) + 50}px`);
    expect(win.style.top).toBe(`${parseFloat(top) + 50}px`);
  });

  test('dragging the corner resizes the window', () => {
    toDesktop();
    openFromStart('Notepad');
    const win = onlyWindow('Notepad');
    const corner = win.querySelector('[data-edge="se"]') as HTMLElement;
    const { width, height } = win.style;

    expect(
      fireEvent.pointerDown(corner, { button: 0, pointerId: 2, clientX: 500, clientY: 400 }),
    ).toBe(false);
    fireEvent.pointerMove(corner, { pointerId: 2, clientX: 530, clientY: 420 });
    fireEvent.pointerUp(corner, { pointerId: 2 });

    expect(win.style.width).toBe(`${parseFloat(width) + 30}px`);
    expect(win.style.height).toBe(`${parseFloat(height) + 20}px`);
  });

  test('system menu: the title-bar icon and Alt+Space; double-click on the icon closes (E-1, #65)', () => {
    toDesktop();
    openFromStart('Notepad');
    const win = onlyWindow('Notepad');
    const icon = within(win).getByRole('button', { name: 'System menu' });
    const menuItems = () =>
      [...within(win).getByRole('menu').querySelectorAll('[role^="menuitem"]')].map((el) => [
        el.firstChild?.textContent,
        el.getAttribute('aria-disabled') === 'true',
      ]);

    fireEvent.click(icon);
    // A normal window: Restore greyed, as in XP.
    expect(menuItems()).toEqual([
      ['Restore', true],
      ['Minimize', false],
      ['Maximize', false],
      ['Close', false],
    ]);
    fireEvent.click(within(within(win).getByRole('menu')).getByText('Maximize'));
    expect(within(win).queryByRole('menu')).toBeNull();
    expect(within(win).getByRole('button', { name: 'Restore' })).toBeTruthy();

    // Alt+Space opens it from the keyboard with the first item focused.
    fireEvent.keyDown(win, { key: ' ', code: 'Space', altKey: true });
    const first = within(win).getByRole('menu').querySelector('[role^="menuitem"]');
    expect(document.activeElement).toBe(first);
    fireEvent.click(within(within(win).getByRole('menu')).getByText('Restore'));
    expect(within(win).getByRole('button', { name: 'Maximize' })).toBeTruthy();

    fireEvent.doubleClick(icon);
    expect(screen.queryByRole('region', { name: 'Notepad' })).toBeNull();
  });

  test('system menu: Close is the bold default with Alt+F4, and Alt+F4 closes (#67)', () => {
    toDesktop();
    openFromStart('Notepad');
    const win = onlyWindow('Notepad');
    fireEvent.click(within(win).getByRole('button', { name: 'System menu' }));
    const close = within(within(win).getByRole('menu')).getByRole('menuitem', { name: 'Close' });
    expect(close.classList.contains('desktop-menu__item--default')).toBe(true);
    expect(close.getAttribute('aria-keyshortcuts')).toBe('Alt+F4');
    expect(close.querySelector('.desktop-menu__shortcut')?.textContent).toBe('Alt+F4');
    fireEvent.keyDown(close, { key: 'Escape' });

    // Option+F4 on the Mac keyboard: the window closes, from anywhere inside it.
    const text = within(win).getByRole('textbox', { name: 'Text' });
    fireEvent.keyDown(text, { key: 'F4', altKey: true, shiftKey: true });
    expect(screen.getByRole('region', { name: 'Notepad' })).toBeTruthy();
    fireEvent.keyDown(text, { key: 'F4' });
    expect(screen.getByRole('region', { name: 'Notepad' })).toBeTruthy();
    fireEvent.keyDown(text, { key: 'F4', altKey: true });
    expect(screen.queryByRole('region', { name: 'Notepad' })).toBeNull();
  });

  test('click the desktop, then the title bar: Alt+F4 closes the window (#67)', () => {
    toDesktop();
    openFromStart('Notepad');
    const win = onlyWindow('Notepad');
    const icon = within(screen.getByRole('list', { name: 'Desktop' })).getByRole('button', {
      name: 'Notepad',
    });
    fireEvent.pointerDown(icon);
    act(() => icon.focus());
    expect(win.contains(document.activeElement)).toBe(false);

    const bar = win.querySelector('.wm-window__bar') as HTMLElement;
    fireEvent.pointerDown(bar, { button: 0, pointerId: 1, clientX: 100, clientY: 40 });
    fireEvent.pointerUp(bar, { button: 0, pointerId: 1, clientX: 100, clientY: 40 });
    expect(win.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement as Element, { key: 'F4', altKey: true });
    expect(screen.queryByRole('region', { name: 'Notepad' })).toBeNull();
  });

  test('Notepad has XP’s menu bar; Format › Word Wrap and View › Status Bar toggle (H-5, #65)', () => {
    toDesktop();
    openFromStart('Notepad');
    const win = onlyWindow('Notepad');
    const bar = within(win).getByRole('menubar');
    expect(
      within(bar)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['File', 'Edit', 'Format', 'View', 'Help']);
    const text = within(win).getByRole('textbox', { name: 'Text' });
    expect(text.getAttribute('wrap')).toBe('soft');
    fireEvent.click(within(bar).getByRole('menuitem', { name: 'Format' }));
    fireEvent.click(within(within(win).getByRole('menu')).getByRole('menuitemcheckbox'));
    expect(text.getAttribute('wrap')).toBe('off');
    fireEvent.click(within(bar).getByRole('menuitem', { name: 'View' }));
    fireEvent.click(within(within(win).getByRole('menu')).getByRole('menuitemcheckbox'));
    expect(within(win).queryByText('Nothing you type here is saved.')).toBeNull();
  });

  test('double-clicking the title bar maximises and restores', () => {
    toDesktop();
    openFromStart('Notepad');
    const win = onlyWindow('Notepad');
    const bar = win.querySelector('.title-bar') as HTMLElement;

    fireEvent.doubleClick(bar);
    expect(within(win).getByRole('button', { name: 'Restore' })).toBeTruthy();
    expect(win.style.left).toBe('0px');

    fireEvent.doubleClick(bar);
    expect(within(win).getByRole('button', { name: 'Maximize' })).toBeTruthy();
  });

  test('close removes the window and its taskbar button; focus moves to the next one', () => {
    toDesktop();
    openFromStart('Notepad');
    openFromStart('About Engine XP');

    fireEvent.click(within(onlyWindow('About Engine XP')).getByRole('button', { name: 'Close' }));

    expect(windows('About Engine XP')).toHaveLength(0);
    expect(screen.getByRole('list', { name: 'Open windows' }).children).toHaveLength(1);
    expect(document.activeElement).toBe(onlyWindow('Notepad'));
  });

  test('Escape does not close a window', () => {
    toDesktop();
    openFromStart('Notepad');
    const text = within(onlyWindow('Notepad')).getByRole('textbox');

    fireEvent.keyDown(text, { key: 'Escape' });

    expect(windows('Notepad')).toHaveLength(1);
  });
});

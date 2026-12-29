import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Connection, HermesFailure } from '../hermes/bridge';
import type { ProjectFolder, ProjectsSnapshot } from '../hermes/projects';
import type { WindowState } from '../wm/windowStore';
import { Clock } from './Clock';
import { Desktop } from './Desktop';
import { byName, windowMenuItems } from './desktopMenu';
import { shortVersion, trayText } from './trayText';
import { ONE_BOARD } from '../test/boards';

const desktop = globalThis as { isTauri?: boolean };

// Made-up projects and agents only.
function folder(name: string, path: string): ProjectFolder {
  return {
    key: path,
    name,
    path,
    alsoCalled: [],
    sameName: false,
    projects: [{ profile: 'ann', id: 'p_1', slug: name, name, primary: path, folders: [path] }],
  };
}

let snapshot: ProjectsSnapshot;
let connections: Partial<Connection>[];
let version: () => string | Promise<never>;
let profiles: { name: string }[];

beforeEach(() => {
  snapshot = {
    folders: [folder('zebra-shop', '/w/zebra-shop'), folder('bakery-site', '/w/bakery-site')],
    chats: [],
    errors: [],
  };
  connections = [{ id: 'this-mac', version: 'Hermes Agent v1.1.0' }];
  version = () => 'Hermes Agent v1.1.0';
  profiles = [];
  desktop.isTauri = true;
  mockIPC(
    (cmd) => {
      if (cmd === 'connections') return connections;
      if (cmd === 'hermes_version') return version();
      if (cmd === 'profile_list') return profiles;
      if (cmd === 'kanban_boards') return ONE_BOARD;
      if (cmd === 'kanban_list') return [];
      if (cmd === 'board_watch' || cmd === 'hermes_pause_state') return null;
      if (cmd === 'projects') return snapshot;
      throw new Error(`unexpected command ${cmd}`);
    },
    { shouldMockEvents: true },
  );
});

afterEach(async () => {
  cleanup();
  await act(() => new Promise((r) => setTimeout(r, 0)));
  clearMocks();
  delete desktop.isTauri;
});

const noop = () => {};

function renderDesktop(startOpen = false) {
  return render(
    <Desktop
      startOpen={startOpen}
      onToggleStart={noop}
      onCloseStart={noop}
      onLogOff={noop}
      onTurnOff={noop}
    />,
  );
}

function names(menu: HTMLElement): (string | null)[] {
  return [...menu.querySelectorAll('[role^="menuitem"]')]
    .filter((el) => el.closest('[role="menu"]') === menu)
    .map((el) => {
      // The name only: drop the grey shortcut column ("Alt+F4").
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelector('.desktop-menu__shortcut')?.remove();
      return copy.textContent;
    });
}

describe('Start menu All Programs (#66)', () => {
  test('click opens the fly-out: every app that opens on its own, then the project folders', async () => {
    renderDesktop(true);
    const menu = screen.getByRole('menu', { name: 'Start menu' });
    await within(menu).findByRole('menuitem', { name: 'bakery-site' });
    const all = within(menu).getByRole('menuitem', { name: 'All Programs' });
    expect(all.getAttribute('aria-haspopup')).toBe('menu');

    fireEvent.click(all, { detail: 1 });
    expect(all.getAttribute('aria-expanded')).toBe('true');
    const flyout = screen.getByRole('menu', { name: 'All Programs' });
    expect(names(flyout)).toEqual([
      'About Engine XP',
      'Board',
      'Chats',
      'Control Panel',
      'My Computer',
      'Notepad',
      'Wingy',
      "Wingy's Patience",
      'zebra-shop',
      'bakery-site',
    ]);
    // Opened by the pointer: nothing inside is focused.
    expect(flyout.contains(document.activeElement)).toBe(false);

    await act(async () => {
      fireEvent.click(within(flyout).getByRole('menuitem', { name: 'bakery-site' }));
      await Promise.resolve();
    });
    expect(screen.getAllByRole('region', { name: 'bakery-site' })).toHaveLength(1);
  });

  test('→ opens it with the first item focused, ← goes back to All Programs', async () => {
    renderDesktop(true);
    const menu = screen.getByRole('menu', { name: 'Start menu' });
    const all = within(menu).getByRole('menuitem', { name: 'All Programs' });
    all.focus();
    fireEvent.keyDown(all, { key: 'ArrowRight' });
    const flyout = await screen.findByRole('menu', { name: 'All Programs' });
    expect(document.activeElement?.textContent).toBe('About Engine XP');

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowLeft' });
    expect(flyout.isConnected).toBe(false);
    expect(document.activeElement).toBe(all);
  });

  test('14 projects: the left column shows the first 6, All Programs lists all 14', async () => {
    snapshot.folders = Array.from({ length: 14 }, (_, i) =>
      folder(`project-${i + 1}`, `/w/project-${i + 1}`),
    );
    renderDesktop(true);
    const menu = screen.getByRole('menu', { name: 'Start menu' });
    await within(menu).findByRole('menuitem', { name: 'project-1' });
    const left = within(menu).getByRole('group', { name: 'Projects' });
    expect(
      within(left)
        .getAllByRole('menuitem')
        .map((el) => el.textContent),
    ).toEqual(['1', '2', '3', '4', '5', '6'].map((n) => `project-${n}`));

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'All Programs' }), { detail: 1 });
    const flyout = screen.getByRole('menu', { name: 'All Programs' });
    const projects = names(flyout).filter((n) => n?.startsWith('project-'));
    expect(projects).toHaveLength(14);
    expect(projects.at(-1)).toBe('project-14');
  });

  test('arrow keys in the Start menu skip the fly-out items', () => {
    renderDesktop(true);
    const menu = screen.getByRole('menu', { name: 'Start menu' });
    const all = within(menu).getByRole('menuitem', { name: 'All Programs' });
    fireEvent.click(all, { detail: 1 });
    all.focus();
    fireEvent.keyDown(all, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('My Computer');
  });
});

describe('desktop right-click (#66)', () => {
  function area(container: HTMLElement) {
    return container.querySelector('.desktop-area') as HTMLElement;
  }

  test('Arrange Icons By ▸, Refresh, New ▸, New Project...; a right-click highlights nothing', async () => {
    profiles = [{ name: 'ann' }, { name: 'bob' }];
    const { container } = renderDesktop();
    fireEvent.contextMenu(area(container));
    const menu = screen.getByRole('menu', { name: 'Desktop' });
    expect(names(menu)).toEqual([
      'Arrange Icons By',
      'Refresh',
      'New',
      'New Project...',
      'Properties',
    ]);
    expect(document.activeElement).toBe(menu);
    expect(menu.classList.contains('desktop-menu--key')).toBe(false);
    expect(within(menu).getAllByRole('separator')).toHaveLength(2);

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'New' }), { detail: 1 });
    const newMenu = await screen.findByRole('menu', { name: 'New' });
    await within(newMenu).findByRole('menuitem', { name: 'Chat with ann' });
    expect(names(newMenu)).toEqual(['Project', 'Chat with ann', 'Chat with bob']);
    expect(within(newMenu).getAllByRole('separator')).toHaveLength(1);
  });

  test('Shift+F10 on the desktop opens it with the first item focused', () => {
    const { container } = renderDesktop();
    const desk = area(container);
    desk.focus();
    fireEvent.keyDown(desk, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Desktop' });
    expect(document.activeElement?.textContent).toBe('Arrange Icons By');
    // The key-open marker drives the `:focus` highlight (WebKit skips :focus-visible here).
    expect(menu.classList.contains('desktop-menu--key')).toBe(true);

    // → opens Arrange Icons By with Name focused; Esc goes back to the parent item only.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' });
    expect(document.activeElement?.textContent).toBe('Name');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(menu.isConnected).toBe(true);
    expect(document.activeElement?.textContent).toBe('Arrange Icons By');
  });

  test('hovering an item moves the keyboard position: ↓ goes on from it (#67)', () => {
    const { container } = renderDesktop();
    const desk = area(container);
    desk.focus();
    fireEvent.keyDown(desk, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Desktop' });
    const own = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].filter(
      (el) => el.closest('[role="menu"]') === menu,
    );
    const refresh = own.find((el) => el.textContent === 'Refresh') as HTMLElement;
    fireEvent.pointerEnter(refresh);
    expect(document.activeElement).toBe(refresh);
    fireEvent.keyDown(refresh, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(own[own.indexOf(refresh) + 1]);
  });

  test('same-name folders: name and path on their own lines, full path as tooltip', async () => {
    snapshot.folders = [
      { ...folder('site', '/Users/ann/a/site'), sameName: true },
      { ...folder('site', '/Users/ann/b/site'), sameName: true },
      folder('bakery-site', '/w/bakery-site'),
    ];
    renderDesktop();
    const icon = await screen.findByRole('button', { name: 'site /Users/ann/b/site' });
    expect(icon.getAttribute('data-tip')).toBe('/Users/ann/b/site');
    expect(icon.querySelector('.desktop-icon__name')?.textContent).toBe('site');
    expect(icon.querySelector('.desktop-icon__detail')?.textContent).toBe('/Users/ann/b/site');
    expect(icon.querySelector('.desktop-icon__label--detail')).not.toBeNull();
    const plain = screen.getByRole('button', { name: 'bakery-site' });
    expect(plain.getAttribute('data-tip')).toBe('/w/bakery-site');
    expect(plain.querySelector('.desktop-icon__detail')).toBeNull();
  });

  test('Arrange Icons By ▸ Name sorts the icons, My Computer stays first', async () => {
    const { container } = renderDesktop();
    const list = screen.getByRole('list', { name: 'Desktop' });
    await within(list).findByRole('button', { name: 'zebra-shop' });
    fireEvent.contextMenu(area(container));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Arrange Icons By' }), { detail: 1 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Name' }));
    expect(screen.queryByRole('menu', { name: 'Desktop' })).toBeNull();
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      'My Computer',
      'About Engine XP',
      'bakery-site',
      'Board',
      'Chats',
      'Notepad',
      "Wingy's Patience",
      'zebra-shop',
    ]);
  });
});

describe('taskbar (#66)', () => {
  test('a window button right-click: Restore / Minimize / Maximize / Close via the WM', async () => {
    renderDesktop();
    const icon = await within(screen.getByRole('list', { name: 'Desktop' })).findByRole('button', {
      name: 'Notepad',
    });
    fireEvent.doubleClick(icon);
    const bar = screen.getByRole('list', { name: 'Open windows' });
    const button = within(bar).getByRole('button', { name: 'Notepad' });

    fireEvent.contextMenu(button);
    let menu = screen.getByRole('menu', { name: 'Notepad' });
    expect(names(menu)).toEqual(['Restore', 'Minimize', 'Maximize', 'Close']);
    expect(
      within(menu).getByRole('menuitem', { name: 'Restore' }).getAttribute('aria-disabled'),
    ).toBe('true');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Minimize' }));
    expect(button.getAttribute('aria-pressed')).toBe('false');

    fireEvent.contextMenu(button);
    menu = screen.getByRole('menu', { name: 'Notepad' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Restore' }));
    expect(button.getAttribute('aria-pressed')).toBe('true');

    fireEvent.contextMenu(button);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close' }));
    expect(screen.queryAllByRole('region', { name: 'Notepad' })).toHaveLength(0);
  });

  test('tray: green with "Hermes 1.1.0 on this Mac"; click opens Chats', async () => {
    renderDesktop();
    const tray = await screen.findByRole('button', { name: 'Hermes 1.1.0 on this Mac' });
    expect(tray.classList.contains('tray-icon--found')).toBe(true);
    expect(tray.getAttribute('data-tip')).toBe('Hermes 1.1.0 on this Mac');
    await act(async () => {
      fireEvent.click(tray);
      await Promise.resolve();
    });
    expect(screen.getAllByRole('region', { name: 'Chats' })).toHaveLength(1);
  });

  test('tray: red when Hermes is not found', async () => {
    connections = [{ id: 'this-mac', version: null }];
    const failure: HermesFailure = { kind: 'not_found', message: 'hermes is not on PATH' };
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Tauri rejects with the failure object
    version = () => Promise.reject(failure);
    renderDesktop();
    const tray = await screen.findByRole('button', { name: 'Hermes not found on this Mac' });
    expect(tray.classList.contains('tray-icon--missing')).toBe(true);
    // Quiet: the tray never opens the error dialog.
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('clock tooltip is the long date', () => {
    render(<Clock />);
    const clock = document.querySelector('time') as HTMLElement;
    const expected = new Date().toLocaleDateString([], {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    expect(clock.getAttribute('data-tip')).toBe(expected);
  });
});

describe('pure helpers (#66)', () => {
  test('tray text', () => {
    expect(shortVersion('Hermes Agent v1.1.0')).toBe('1.1.0');
    expect(shortVersion('something odd')).toBe('something odd');
    expect(trayText({ status: 'found', version: 'Hermes Agent v1.2.3-rc.1' })).toBe(
      'Hermes 1.2.3-rc.1 on this Mac',
    );
    expect(trayText({ status: 'found', version: null })).toBe('Hermes on this Mac');
    expect(trayText({ status: 'missing' })).toBe('Hermes not found on this Mac');
  });

  test('byName keeps the first icon and sorts the rest, case-insensitively', () => {
    const icons = [
      { id: 'mc', label: 'My Computer' },
      { id: 'b', label: 'beta' },
      { id: 'a', label: 'Alpha' },
    ];
    expect(byName(icons, 'mc').map((i) => i.id)).toEqual(['mc', 'a', 'b']);
  });

  test('window menu enables what fits the window state', () => {
    const win = { id: 'w1', minimized: false, maximized: true } as WindowState;
    const items = windowMenuItems(win, noop, noop);
    expect(items.map((i) => [i.label, !!i.disabled])).toEqual([
      ['Restore', false],
      ['Minimize', false],
      ['Maximize', true],
      ['Close', false],
    ]);
    // XP: Close is the default (bold) item and shows its accelerator (#67).
    expect(items.find((i) => i.label === 'Close')).toMatchObject({
      isDefault: true,
      shortcut: 'Alt+F4',
    });
    expect(items.filter((i) => i.isDefault)).toHaveLength(1);
  });
});

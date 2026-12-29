import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { HermesFailure } from '../hermes/bridge';
import type { ProjectFolder, ProjectsSnapshot } from '../hermes/projects';
import { Desktop } from './Desktop';
import { ONE_BOARD } from '../test/boards';

const desktop = globalThis as { isTauri?: boolean };

// Made-up projects only.
function folder(name: string, path: string, sameName = false): ProjectFolder {
  return {
    key: path,
    name,
    path,
    alsoCalled: [],
    sameName,
    projects: [{ profile: 'ann', id: 'p_1', slug: name, name, primary: path, folders: [path] }],
  };
}

const bakery = folder('bakery-site', '/w/bakery-site');
const homeLab = folder('home-lab', '/w/home-lab');
const site = folder('Site', '~/Sites/site', true);
const otherSite = folder('Site', '~/Sites/other', true);

let snapshot: ProjectsSnapshot;
let reply: () => ProjectsSnapshot | Promise<never>;

beforeEach(() => {
  snapshot = { folders: [bakery, homeLab, site, otherSite], chats: [], errors: [] };
  reply = () => snapshot;
  desktop.isTauri = true;
  mockIPC(
    (cmd) => {
      // Folder windows show the connection's Hermes version in their status bar.
      if (cmd === 'connections') return [{ id: 'this-mac', version: 'Hermes Agent v1.1.0' }];
      // Wingy (#31): no profiles, an empty board, the board watch.
      if (cmd === 'kanban_boards') return ONE_BOARD;
      if (cmd === 'profile_list' || cmd === 'kanban_list') return [];
      if (cmd === 'board_watch') return null;
      if (cmd !== 'projects') throw new Error(`unexpected command ${cmd}`);
      return reply();
    },
    { shouldMockEvents: true },
  );
});

afterEach(async () => {
  cleanup();
  await act(() => new Promise((r) => setTimeout(r, 0))); // Wingy stops listening first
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

function icons() {
  return screen.getByRole('list', { name: 'Desktop' });
}

function windows(name: string) {
  return screen.queryAllByRole('region', { name });
}

describe('desktop project folders', () => {
  test('one folder per project; same-name projects show their path, unique names only the name', async () => {
    renderDesktop();
    const list = icons();
    expect(await within(list).findByRole('button', { name: 'bakery-site' })).toBeTruthy();
    within(list).getByRole('button', { name: 'home-lab' });
    within(list).getByRole('button', { name: 'Site ~/Sites/site' });
    within(list).getByRole('button', { name: 'Site ~/Sites/other' });
    expect(within(list).queryByText('/w/bakery-site')).toBeNull();
  });

  test('right-click Refresh reads Hermes again: new projects appear, gone ones go', async () => {
    const { container } = renderDesktop();
    await within(icons()).findByRole('button', { name: 'bakery-site' });

    snapshot = { folders: [homeLab, folder('garden', '/w/garden')], chats: [], errors: [] };
    fireEvent.contextMenu(container.querySelector('.desktop-area') as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Refresh' }));

    expect(await within(icons()).findByRole('button', { name: 'garden' })).toBeTruthy();
    expect(within(icons()).queryByRole('button', { name: 'bakery-site' })).toBeNull();
    expect(within(icons()).queryByRole('button', { name: /^Site/ })).toBeNull();
    expect(screen.queryByRole('menu', { name: 'Desktop' })).toBeNull();
  });

  test('double-click or Enter opens one folder window per project', async () => {
    renderDesktop();
    const bakeryIcon = await within(icons()).findByRole('button', { name: 'bakery-site' });

    fireEvent.doubleClick(bakeryIcon);
    fireEvent.doubleClick(bakeryIcon);
    expect(windows('bakery-site')).toHaveLength(1);
    const bakeryWindow = windows('bakery-site')[0] as HTMLElement;
    expect(within(bakeryWindow).getByRole('region', { name: 'Details' }).textContent).toContain(
      '/w/bakery-site',
    );

    // Same name, other project: its own window, the path under the name.
    fireEvent.keyDown(within(icons()).getByRole('button', { name: 'Site ~/Sites/other' }), {
      key: 'Enter',
    });
    const siteWindow = windows('Site')[0] as HTMLElement;
    expect(
      within(siteWindow).getByRole<HTMLInputElement>('combobox', { name: 'Address' }).value,
    ).toBe('Site (~/Sites/other)');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  test('Hermes failures go to the error dialog as Hermes wrote them', async () => {
    const failure: HermesFailure = {
      kind: 'exit',
      command: 'hermes project list',
      code: 1,
      stdout: 'Error: profile broken',
      stderr: '',
    };
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Tauri rejects with the failure object
    reply = () => Promise.reject(failure);
    renderDesktop();
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Error: profile broken');
    expect(within(icons()).queryByRole('button', { name: 'bakery-site' })).toBeNull();
  });

  test('a profile Hermes could not read is reported too', async () => {
    snapshot = {
      folders: [bakery],
      chats: [],
      errors: [
        {
          profile: 'bob',
          error: {
            kind: 'timeout',
            command: 'hermes -p bob sessions export',
            seconds: 30,
            stderr: 'slow',
          },
        },
      ],
    };
    renderDesktop();
    expect(await within(icons()).findByRole('button', { name: 'bakery-site' })).toBeTruthy();
    expect((await screen.findByRole('alertdialog')).textContent).toContain(
      'hermes -p bob sessions export',
    );
  });
});

describe('Start menu', () => {
  test('lists the projects and opens their folder; places on the right', async () => {
    renderDesktop(true);
    const menu = screen.getByRole('menu', { name: 'Start menu' });
    const projects = await within(menu).findByRole('group', { name: 'Projects' });
    expect(
      within(projects)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['bakery-site', 'home-lab', 'Site ~/Sites/site', 'Site ~/Sites/other']);

    const places = within(menu).getByRole('group', { name: 'Places' });
    expect(
      within(places)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['My Computer', 'Control Panel']);
    // Control Panel is live since its app is registered (#68); no "later" badge, no
    // My Network Places, no "Projects" subheading (#66).
    expect(
      within(places).getByRole('menuitem', { name: 'Control Panel' }).getAttribute('aria-disabled'),
    ).not.toBe('true');
    expect(menu.textContent).not.toMatch(/later|My Network Places|Projects/);

    await act(async () => {
      fireEvent.click(within(projects).getByRole('menuitem', { name: 'home-lab' }));
      await Promise.resolve();
    });
    expect(windows('home-lab')).toHaveLength(1);
  });

  test('My Computer in Places opens My Computer (#30)', async () => {
    renderDesktop(true);
    const places = within(screen.getByRole('menu', { name: 'Start menu' })).getByRole('group', {
      name: 'Places',
    });
    const item = within(places).getByRole('menuitem', { name: 'My Computer' });
    expect(item.getAttribute('aria-disabled')).toBe('false');
    await act(async () => {
      fireEvent.click(item);
      await Promise.resolve();
    });
    expect(windows('My Computer')).toHaveLength(1);
  });
});

describe('My Computer desktop icon (#30)', () => {
  test('comes first and opens one My Computer window', async () => {
    renderDesktop();
    const first = within(icons()).getAllByRole('button')[0] as HTMLElement;
    expect(first.textContent).toBe('My Computer');
    await act(async () => {
      fireEvent.doubleClick(first);
      fireEvent.doubleClick(first);
      await Promise.resolve();
    });
    expect(windows('My Computer')).toHaveLength(1);
  });
});

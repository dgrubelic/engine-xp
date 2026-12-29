import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { HermesFailure } from '../hermes/bridge';
import { ErrorDialogProvider } from '../hermes/ErrorDialog';
import type { Chat, ProjectsSnapshot } from '../hermes/projects';
import { ProjectsProvider } from '../hermes/ProjectsProvider';
import { useWindowManager } from '../wm/context';
import { WindowManager } from '../wm/WindowManager';
import { MY_COMPUTER_APP } from './MyComputer';
import { apps } from './registry';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

afterEach(async () => {
  // Chat windows close their session one tick after unmount.
  cleanup();
  await tick();
  clearMocks();
  delete desktop.isTauri;
});

/** Tauri rejects with the Rust error value as is (an object), not an Error. */
function reject(value: unknown) {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

// Made-up profiles, paths and titles only.
const chat = (
  profile: string,
  id: string,
  title: string,
  folder: string | null,
  at: number,
  source = 'cli',
) =>
  ({
    profile,
    id,
    title,
    source,
    cwd: folder ?? '/Users/someone',
    gitRepoRoot: null,
    lastActive: at,
    startedAt: at - 100,
    pinned: false,
    projectId: folder ? 'p_1' : null,
    folder,
  }) satisfies Chat;

const SNAPSHOT: ProjectsSnapshot = {
  folders: [
    {
      key: '/w/bakery',
      name: 'bakery-site',
      path: '/w/bakery',
      alsoCalled: [],
      sameName: false,
      projects: [
        {
          profile: 'coder',
          id: 'p_1',
          slug: 'bakery-site',
          name: 'bakery-site',
          primary: '/w/bakery',
          folders: ['/w/bakery'],
        },
      ],
    },
  ],
  // Newest first.
  chats: [
    chat('coder', 's-regex', 'Regex for postcodes', null, 1798500400, 'telegram'),
    chat('default', 's-lisbon', 'Flights to Lisbon in March', null, 1798500300, 'telegram'),
    chat('coder', 's-fix', 'Fix the checkout form', '/w/bakery', 1798500250),
    chat('coder', 's-acp', 'What is ACP?', null, 1798500200, 'local'),
    chat('helper', 's-hello', 'Hello', null, 1798500100, 'local'),
  ],
  errors: [],
};

/** A `hermes --version` first line; the double space is made up, to prove nothing is trimmed. */
const VERSION = 'Hermes Agent v1.1.0 (2026.9.24) · stable  · local 064c0c9df2d1';

interface Bridge {
  /** `version` of the connection; null = not asked yet (then `hermes_version`). */
  known?: string | null;
  failVersion?: HermesFailure;
}

function fakeBridge(state: Bridge = {}) {
  const calls: string[] = [];
  desktop.isTauri = true;
  mockIPC((cmd) => {
    calls.push(cmd);
    switch (cmd) {
      case 'projects':
        return SNAPSHOT;
      case 'connections':
        return [
          {
            id: 'this-mac',
            name: 'This Mac',
            hermesPath: '/Users/someone/.local/bin/hermes',
            pathSource: 'probed',
            version: state.known === undefined ? VERSION : state.known,
          },
        ];
      case 'hermes_version':
        return state.failVersion ? reject(state.failVersion) : VERSION;
      default:
        return null;
    }
  });
  return calls;
}

function OpenMyComputer() {
  const { openApp } = useWindowManager();
  useEffect(() => openApp(MY_COMPUTER_APP), [openApp]);
  return null;
}

async function renderMyComputer() {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <OpenMyComputer />
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
  const win = screen.getAllByRole('region', { name: 'My Computer' })[0] as HTMLElement;
  await within(win).findByText('Regex for postcodes');
  return win;
}

/** File › Properties (#64: off the toolbar, as in XP). */
function openProperties(win: HTMLElement) {
  fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
  fireEvent.click(within(win).getByRole('menuitem', { name: 'Properties' }));
}

const groupTitles = (win: HTMLElement) =>
  [...win.querySelectorAll('.explorer__group-title')].map((h) => h.textContent);

describe('My Computer', () => {
  it('lists only Hermes’s “No project” chats, grouped by agent', async () => {
    fakeBridge();
    const win = await renderMyComputer();
    expect(groupTitles(win)).toEqual(['coder', 'default', 'helper']);
    const coder = within(win).getByRole('region', { name: /^coder/ });
    expect(
      within(coder)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      expect.stringMatching(/^Regex for postcodes coder .* telegram$/),
      expect.stringMatching(/^What is ACP\? coder .* local$/),
    ]);
    // A chat inside a project folder stays in that folder.
    expect(within(win).queryByText('Fix the checkout form')).toBeNull();
    expect(within(win).getByRole('status').textContent).toBe(
      "4 chats in Hermes's “No project” · archived, hidden and automated (cron, board) chats left out, as in hermes sessions list",
    );
    expect(win.querySelector('.explorer__status-version')?.textContent).toBe(VERSION);
  });

  it('double-click opens the chat’s own window', async () => {
    fakeBridge();
    const win = await renderMyComputer();
    fireEvent.doubleClick(within(win).getByText('Hello').closest('button') as HTMLElement);
    expect(screen.getAllByRole('region', { name: /^Hello/ })).toHaveLength(1);
  });

  it('Properties shows the Hermes version exactly as Hermes printed it, the path and This Mac', async () => {
    fakeBridge();
    const win = await renderMyComputer();
    openProperties(win);
    const dialog = within(win).getByRole('dialog', { name: 'System Properties' });
    expect(await within(dialog).findByText('This Mac')).toBeTruthy();
    expect(dialog.querySelector('.system-props__version')?.textContent).toBe(VERSION);
    expect(dialog.querySelector('.system-props__path')?.textContent).toBe(
      '/Users/someone/.local/bin/hermes',
    );
    const ok = within(dialog).getByRole('button', { name: 'OK' });
    expect(document.activeElement).toBe(ok);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(within(win).queryByRole('dialog')).toBeNull();

    // The task pane's "View system information" opens the same dialog.
    fireEvent.click(within(win).getByRole('button', { name: 'View system information' }));
    fireEvent.click(within(win).getByRole('button', { name: 'OK' }));
    expect(within(win).queryByRole('dialog')).toBeNull();
  });

  it('a failed version call: XP error dialog with Hermes’s text, the field says not known', async () => {
    const calls = fakeBridge({
      known: null,
      failVersion: {
        kind: 'exit',
        command: 'hermes --version',
        code: 1,
        stdout: '',
        stderr: 'made-up failure',
      },
    });
    const win = await renderMyComputer();
    // The status bar asked once: its error dialog first.
    const first = await screen.findByRole('alertdialog');
    expect(first.textContent).toContain('made-up failure');
    fireEvent.click(within(first).getByRole('button', { name: 'OK' }));
    expect(win.querySelector('.explorer__status-version')?.textContent).toBe(
      'Hermes version: not known',
    );

    // Properties after a failure asks again: ONE read, so ONE error dialog (#50 item 6).
    openProperties(win);
    const again = await screen.findByRole('alertdialog');
    expect(again.textContent).toContain('made-up failure');
    fireEvent.click(within(again).getByRole('button', { name: 'OK' }));
    await tick();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const dialog = within(win).getByRole('dialog', { name: 'System Properties' });
    expect(dialog.querySelector('.system-props__version')?.textContent).toBe('not known');
    // The connection list itself answered: path and name are shown.
    expect(within(dialog).getByText('This Mac')).toBeTruthy();
    expect(calls.filter((c) => c === 'hermes_version')).toHaveLength(2);
    expect(calls.filter((c) => c === 'connections')).toHaveLength(2);
  });

  it('a failing connection list: one error dialog per Properties open, not two (#50 item 6)', async () => {
    const calls = fakeBridge();
    mockIPC((cmd) => {
      calls.push(cmd);
      if (cmd === 'projects') return SNAPSHOT;
      if (cmd === 'connections') return reject({ kind: 'no_desktop' });
      return null;
    });
    const win = await renderMyComputer();
    const first = await screen.findByRole('alertdialog');
    fireEvent.click(within(first).getByRole('button', { name: 'OK' }));
    await tick();
    expect(screen.queryByRole('alertdialog')).toBeNull();

    openProperties(win);
    const once = await screen.findByRole('alertdialog');
    fireEvent.click(within(once).getByRole('button', { name: 'OK' }));
    await tick();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const dialog = within(win).getByRole('dialog', { name: 'System Properties' });
    expect(dialog.querySelector('.system-props__version')?.textContent).toBe('not known');
    expect(dialog.querySelector('.system-props__path')?.textContent).toBe('not known');
    expect(calls.filter((c) => c === 'connections')).toHaveLength(2);
  });

  it('a known version is not asked again when Properties opens', async () => {
    const calls = fakeBridge();
    const win = await renderMyComputer();
    await within(win).findByText(VERSION, { normalizer: (t) => t });
    openProperties(win);
    const dialog = within(win).getByRole('dialog', { name: 'System Properties' });
    expect(dialog.querySelector('.system-props__version')?.textContent).toBe(VERSION);
    expect(calls.filter((c) => c === 'connections')).toHaveLength(1);
  });

  it('address: just “My Computer” (the version is in the status bar, #64)', async () => {
    fakeBridge();
    const win = await renderMyComputer();
    await within(win).findByText(VERSION, { normalizer: (t) => t });
    const address = within(win).getByRole<HTMLInputElement>('combobox', { name: 'Address' });
    expect(address.value).toBe('My Computer');
    // No path of a project is reachable from here: any path is not found.
    fireEvent.change(address, { target: { value: '/Users/someone' } });
    fireEvent.keyDown(address, { key: 'Enter' });
    const dialog = await screen.findByRole('alertdialog', { name: 'Engine XP' });
    expect(dialog.textContent).toContain("Engine XP cannot find '/Users/someone'.");
  });

  it('same toolbar as a folder: Back, Forward and Up greyed at the top; Other places', async () => {
    fakeBridge();
    const win = await renderMyComputer();
    const bar = within(win).getByRole('toolbar', { name: 'Standard Buttons' });
    expect(
      [...bar.querySelectorAll<HTMLButtonElement>('[data-tb-stop]')].map(
        (b) => `${b.getAttribute('aria-label') ?? b.textContent}:${b.disabled}`,
      ),
    ).toEqual(['Back:true', 'Forward:true', 'Up:true', 'Views:false']);
    // The ▾ parts stay, greyed: the toolbar is as wide as a folder's (fix 8).
    for (const name of ['Back menu', 'Forward menu']) {
      expect(within(bar).getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
    // No icon can be dragged away as an image (fix 2): toolbar, Address band, task pane.
    const imgs = [...win.querySelectorAll('.xp-band img, .explorer__task img')];
    expect(imgs.length).toBeGreaterThan(5);
    expect(imgs.filter((i) => i.getAttribute('draggable') !== 'false')).toEqual([]);
    const places = within(win).getByRole('region', { name: 'Other places' });
    expect([...places.querySelectorAll('.explorer__task')].map((b) => b.textContent)).toEqual([
      'Desktop',
      'Control Panel',
    ]);
    // The round chevron collapses the box (A-4, #65); its links leave the Tab order.
    const toggle = within(places).getByRole('button', { name: 'Hide Other places' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Show Other places');
    expect(places.querySelector('.explorer__task-slide')?.hasAttribute('inert')).toBe(true);
    fireEvent.click(toggle);
    expect(places.querySelector('.explorer__task-slide')?.hasAttribute('inert')).toBe(false);
    // XP's Details box (A-10, #65).
    expect(within(win).getByRole('region', { name: 'Details' }).textContent).toBe(
      'DetailsMy ComputerSystem Folder',
    );
    // Control Panel has its window since #68.
    expect(
      within(places).getByRole<HTMLButtonElement>('button', { name: 'Control Panel' }).disabled,
    ).toBe(false);
  });

  it('File › New ▸ Chat with …: any agent; the chat starts in the home folder', async () => {
    const calls: { cmd: string; args: Record<string, unknown> }[] = [];
    const seen = fakeBridge();
    mockIPC((cmd, args) => {
      seen.push(cmd);
      calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
      switch (cmd) {
        case 'projects':
          return SNAPSHOT;
        case 'connections':
          return [{ id: 'this-mac', name: 'This Mac', version: VERSION }];
        case 'profile_list':
          return [
            { name: 'default', model: '—', gateway: 'stopped', active: true },
            { name: 'newbie', model: '—', gateway: 'stopped', active: false },
          ];
        case 'plugin:path|resolve_directory':
          return '/Users/someone';
        case 'acp_new_session':
          return 'sess-new-1';
        default:
          return null;
      }
    });
    const win = await renderMyComputer();
    // Nothing asked before the submenu opens.
    fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
    expect(seen).not.toContain('profile_list');
    fireEvent.click(within(win).getByRole('menuitem', { name: 'New' }));
    const menu = await within(win).findByRole('menu', { name: 'New' });
    // Every agent, also one without chats.
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['Chat with default', 'Chat with newbie']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Chat with newbie' }));
    expect(await screen.findAllByRole('region', { name: 'New chat · newbie' })).toHaveLength(1);
    expect(calls.find((c) => c.cmd === 'acp_new_session')?.args).toEqual({
      connectionId: 'this-mac',
      profile: 'newbie',
      cwd: '/Users/someone',
    });
  });

  it('File › New ▸: pointing twice while the agents load asks Hermes once', async () => {
    const seen = fakeBridge();
    let answer: (v: unknown) => void = () => {};
    mockIPC((cmd) => {
      seen.push(cmd);
      switch (cmd) {
        case 'projects':
          return SNAPSHOT;
        case 'connections':
          return [{ id: 'this-mac', name: 'This Mac', version: VERSION }];
        case 'profile_list':
          return new Promise((resolve) => {
            answer = resolve;
          });
        default:
          return null;
      }
    });
    const win = await renderMyComputer();
    fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
    const entry = within(win).getByRole('menuitem', { name: 'New' });
    fireEvent.pointerEnter(entry);
    fireEvent.click(entry);
    await act(async () => {});
    expect(seen.filter((c) => c === 'profile_list')).toHaveLength(1);
    act(() => answer([{ name: 'default', model: '—', gateway: 'stopped', active: true }]));
    expect(await within(win).findByRole('menu', { name: 'New' })).toBeTruthy();
  });

  it('View › Arrange Icons by › Show in Groups off: one list, newest first', async () => {
    fakeBridge();
    const win = await renderMyComputer();
    fireEvent.click(within(win).getByRole('menuitem', { name: 'View' }));
    fireEvent.click(within(win).getByRole('menuitem', { name: 'Arrange Icons by' }));
    fireEvent.click(within(win).getByRole('menuitemcheckbox', { name: 'Show in Groups' }));
    expect(groupTitles(win)).toEqual([]);
    expect([...win.querySelectorAll('.explorer__name-text')].map((n) => n.textContent)).toEqual([
      'Regex for postcodes',
      'Flights to Lisbon in March',
      'What is ACP?',
      'Hello',
    ]);
  });
});

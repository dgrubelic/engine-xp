import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HermesFailure } from '../hermes/bridge';
import { ErrorDialogProvider } from '../hermes/ErrorDialog';
import type { FileEntry } from '../hermes/files';
import type { Chat, ProjectsSnapshot } from '../hermes/projects';
import { ProjectsProvider } from '../hermes/ProjectsProvider';
import { useWindowManager } from '../wm/context';
import { WindowManager } from '../wm/WindowManager';
import { PROJECT_FOLDER_APP, projectFolderWindow } from './projectFolderWindow';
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

// Made-up profiles, paths, titles and files only.
const chat = (profile: string, id: string, title: string, folder: string | null, at: number) =>
  ({
    profile,
    id,
    title,
    source: profile === 'writer' ? 'telegram' : 'cli',
    cwd: folder ?? '/Users/someone',
    gitRepoRoot: null,
    lastActive: at,
    startedAt: at - 100,
    pinned: false,
    projectId: folder ? 'p' : null,
    folder,
  }) satisfies Chat;

const SNAPSHOT: ProjectsSnapshot = {
  folders: [
    {
      key: '/w/bakery',
      name: 'bakery-site',
      path: '/w/bakery',
      alsoCalled: [{ name: 'Bakery', profiles: ['writer'] }],
      sameName: false,
      projects: [
        {
          profile: 'coder',
          id: 'p_1',
          slug: 'bakery-site',
          name: 'bakery-site',
          primary: '/w/bakery',
          folders: ['/w/bakery', '/w/photos'],
        },
        {
          profile: 'writer',
          id: 'p_7',
          slug: 'bakery',
          name: 'Bakery',
          primary: '/w/bakery',
          folders: ['/w/bakery'],
        },
      ],
    },
  ],
  // Newest first.
  chats: [
    chat('coder', 's-fix', 'Fix the checkout form', '/w/bakery', 1798500300),
    chat('writer', 's-menu', 'Winter menu in English', '/w/bakery', 1798500200),
    chat('coder', 's-lab', 'Pi-hole', '/w/lab', 1798500150),
    chat('coder', 's-hours', 'Opening hours bug', '/w/bakery', 1798500100),
    chat('researcher', 's-loose', 'Which payment provider?', null, 1798500000),
  ],
  errors: [],
};

const LISTINGS: Record<string, FileEntry[]> = {
  '/w/bakery': [
    { name: 'src', path: '/w/bakery/src', isDir: true, modified: 1798500000 },
    {
      name: 'menu winter $(x).pdf',
      path: '/w/bakery/menu winter $(x).pdf',
      isDir: false,
      modified: 1798500000,
    },
  ],
  '/w/bakery/src': [
    { name: 'index.html', path: '/w/bakery/src/index.html', isDir: false, modified: null },
  ],
};

interface Bridge {
  /** `version` of the connection; null = not asked yet (then `hermes_version`). */
  known?: string | null;
  failVersion?: HermesFailure;
}

function fakeBridge(state: Bridge = {}) {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    switch (cmd) {
      case 'projects':
        return SNAPSHOT;
      case 'connections':
        return [
          {
            id: 'this-mac',
            version: state.known === undefined ? 'Hermes Agent v1.1.0 (2026.9.24)' : state.known,
          },
        ];
      case 'hermes_version':
        return state.failVersion ? reject(state.failVersion) : 'Hermes Agent v1.2.0 (2027.1.5)';
      case 'project_files':
        return LISTINGS[a.path as string] ?? [];
      case 'acp_new_session':
        return 'sess-new-1';
      default:
        return null;
    }
  });
  return calls;
}

function OpenFolder() {
  const { openApp } = useWindowManager();
  useEffect(
    () =>
      openApp(PROJECT_FOLDER_APP, projectFolderWindow({ key: '/w/bakery', name: 'bakery-site' })),
    [openApp],
  );
  return null;
}

async function renderFolder() {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <OpenFolder />
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
  const win = screen.getAllByRole('region', { name: 'bakery-site' })[0] as HTMLElement;
  await within(win).findByText('Fix the checkout form');
  return win;
}

const groupTitles = (win: HTMLElement) =>
  [...win.querySelectorAll('.explorer__group-title')].map((h) => h.textContent);

const row = (win: HTMLElement, name: string) =>
  within(win).getByText(name).closest('button') as HTMLButtonElement;

describe('project folder window', () => {
  it('shows the project’s chats grouped by agent across every agent, then its real folders', async () => {
    fakeBridge();
    const win = await renderFolder();
    expect(groupTitles(win)).toEqual([
      'coder · 2 chats',
      'writer · 1 chat',
      "Files in this project · the project's real folders",
    ]);
    const coder = within(win).getByRole('region', { name: /^coder/ });
    expect(
      within(coder)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      expect.stringMatching(/^Fix the checkout form coder .* cli$/),
      expect.stringMatching(/^Opening hours bug coder .* cli$/),
    ]);
    // Chats of other folders and of no project stay out.
    expect(within(win).queryByText('Pi-hole')).toBeNull();
    expect(within(win).queryByText('Which payment provider?')).toBeNull();
    const files = within(win).getByRole('region', { name: /^Files in this project/ });
    expect(
      within(files)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['bakery —  folder (primary)', 'photos —  folder']); // no last-active for the roots
  });

  it('status bar: item count, Also called and the Hermes version of the connection', async () => {
    const calls = fakeBridge();
    const win = await renderFolder();
    expect(within(win).getByRole('status').textContent).toBe(
      '3 chats, 2 folders · Also called: “Bakery” (writer)',
    );
    expect(await within(win).findByText('Hermes Agent v1.1.0 (2026.9.24)')).toBeTruthy();
    // Known on the connection: Hermes is not asked again.
    expect(calls.some((c) => c.cmd === 'hermes_version')).toBe(false);
  });

  it('asks `hermes --version` when the connection has no version yet', async () => {
    const calls = fakeBridge({ known: null });
    const win = await renderFolder();
    expect(await within(win).findByText('Hermes Agent v1.2.0 (2027.1.5)')).toBeTruthy();
    expect(calls.find((c) => c.cmd === 'hermes_version')?.args).toEqual({
      connectionId: 'this-mac',
    });
  });

  it('a failed version read goes to the error dialog as Hermes wrote it', async () => {
    fakeBridge({
      known: null,
      failVersion: {
        kind: 'exit',
        command: 'hermes --version',
        code: 2,
        stdout: '',
        stderr: 'made-up boom',
      },
    });
    const win = await renderFolder();
    expect((await screen.findByRole('alertdialog')).textContent).toContain('made-up boom');
    expect(within(win).getByText('Hermes version: not known')).toBeTruthy();
  });

  it('double-click a chat opens its own chat window', async () => {
    const calls = fakeBridge();
    const win = await renderFolder();
    fireEvent.doubleClick(row(win, 'Winter menu in English'));
    const chatWin = screen.getAllByRole('region', { name: 'Winter menu in English · writer' });
    expect(chatWin).toHaveLength(1);
    expect(
      within(chatWin[0] as HTMLElement).getByText(/^bakery-site · started in telegram/),
    ).toBeTruthy();
    await tick();
    expect(calls.find((c) => c.cmd === 'acp_load_session')?.args).toMatchObject({
      profile: 'writer',
      sessionId: 's-menu',
    });
  });

  it('browses the real folders; a file opens through `open_path` with only its path', async () => {
    const calls = fakeBridge();
    const win = await renderFolder();
    fireEvent.doubleClick(row(win, 'bakery'));
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
    expect(within(win).getByText('Desktop ▸ bakery-site ▸ bakery')).toBeTruthy();
    expect(within(win).getByRole('status').textContent).toBe(
      '2 items · Also called: “Bakery” (writer)',
    );
    expect(calls.find((c) => c.cmd === 'project_files')?.args).toEqual({
      connectionId: 'this-mac',
      folder: '/w/bakery',
      path: '/w/bakery',
    });

    const regions = screen.queryAllByRole('region').length;
    fireEvent.doubleClick(row(win, 'menu winter $(x).pdf'));
    await tick();
    const opens = calls.filter((c) => c.cmd === 'open_path');
    // One command, the path as one plain string: no shell line, no extra arguments.
    expect(opens.map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', folder: '/w/bakery', path: '/w/bakery/menu winter $(x).pdf' },
    ]);
    // Opening a file never shows anything of ours.
    expect(screen.queryAllByRole('region')).toHaveLength(regions);

    // Into a sub folder, Up, then Back.
    fireEvent.doubleClick(row(win, 'src'));
    expect(await within(win).findByText('index.html')).toBeTruthy();
    expect(within(win).getByText('Desktop ▸ bakery-site ▸ bakery ▸ src')).toBeTruthy();
    fireEvent.click(within(win).getByRole('button', { name: '▲ Up' }));
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
    fireEvent.click(within(win).getByRole('button', { name: '▲ Up' }));
    expect(await within(win).findByText('Fix the checkout form')).toBeTruthy();
    fireEvent.click(within(win).getByRole('button', { name: '◀ Back' }));
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
  });

  it('Show in Finder opens the primary folder through the same command', async () => {
    const calls = fakeBridge();
    const win = await renderFolder();
    fireEvent.click(within(win).getByRole('button', { name: 'Show in Finder' }));
    await tick();
    expect(calls.filter((c) => c.cmd === 'open_path').map((c) => c.args.path)).toEqual([
      '/w/bakery',
    ]);
  });

  it('a refused path shows the error in the dialog', async () => {
    fakeBridge();
    mockIPC((cmd) => {
      if (cmd === 'projects') return SNAPSHOT;
      if (cmd === 'connections') return [{ id: 'this-mac', version: 'v' }];
      if (cmd === 'open_path') {
        return reject({
          kind: 'file',
          command: 'open',
          message: '/w/x is not inside this project’s folders',
        });
      }
      return null;
    });
    const win = await renderFolder();
    fireEvent.click(within(win).getByRole('button', { name: 'Show in Finder' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('is not inside this project’s folders');
    // macOS text, not Hermes's: the dialog is titled with the folder's name (#50 item 3).
    expect(screen.getByRole('alertdialog', { name: 'bakery' })).toBe(dialog);
  });

  it('New chat here: pick the agent; the chat starts in its project folder', async () => {
    const calls = fakeBridge();
    const win = await renderFolder();
    fireEvent.click(within(win).getByRole('button', { name: '+ New chat here ▾' }));
    const menu = within(win).getByRole('menu', { name: 'New chat here' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['New chat with coder', 'New chat with writer']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'New chat with writer' }));
    const created = await screen.findAllByRole('region', { name: 'New chat · writer' });
    expect(created).toHaveLength(1);
    expect(calls.find((c) => c.cmd === 'acp_new_session')?.args).toEqual({
      connectionId: 'this-mac',
      profile: 'writer',
      cwd: '/w/bakery',
    });
    expect(calls.some((c) => c.cmd === 'acp_load_session')).toBe(false);
  });

  it('the task pane’s “+ New chat here…” opens the same agent menu', async () => {
    fakeBridge();
    const win = await renderFolder();
    fireEvent.click(within(win).getByRole('button', { name: /^\+ New chat here…/ }));
    const menu = within(win).getByRole('menu', { name: 'New chat here' });
    expect(document.activeElement).toBe(
      within(menu).getByRole('menuitem', { name: 'New chat with coder' }),
    );
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(within(win).queryByRole('menu')).toBeNull();
  });

  it('Other places: My Computer opens My Computer, Desktop minimises every window', async () => {
    fakeBridge();
    const win = await renderFolder();
    const places = within(win).getByRole('region', { name: 'Other places' });
    fireEvent.click(within(places).getByRole('button', { name: 'My Computer' }));
    const myComputer = screen.getAllByRole('region', { name: 'My Computer' })[0] as HTMLElement;
    fireEvent.click(within(places).getByRole('button', { name: 'Desktop' }));
    expect(win.closest('[hidden]')).not.toBeNull();
    expect(myComputer.closest('[hidden]')).not.toBeNull();
  });

  it('Views ▾ › Show in Groups off: one list, chats newest first, then the folders', async () => {
    fakeBridge();
    const win = await renderFolder();
    fireEvent.click(within(win).getByRole('button', { name: 'Views: Details ▾' }));
    const item = within(win).getByRole('menuitemcheckbox', { name: 'Show in Groups' });
    expect(item.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(item);
    expect(groupTitles(win)).toEqual([]);
    expect([...win.querySelectorAll('.explorer__name-text')].map((n) => n.textContent)).toEqual([
      'Fix the checkout form',
      'Winter menu in English',
      'Opening hours bug',
      'bakery',
      'photos',
    ]);
    fireEvent.click(within(win).getByRole('button', { name: 'Views: Details ▾' }));
    const off = within(win).getByRole('menuitemcheckbox', { name: 'Show in Groups' });
    expect(off.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(off);
    expect(groupTitles(win)).toHaveLength(3);
  });
});

describe('project folder menu bar (#50)', () => {
  const names = (menu: HTMLElement) =>
    [...menu.querySelectorAll('[role^="menuitem"]')].map((m) => m.textContent);

  it('has File, Edit, View and Help with only entries that work; one Tab stop', async () => {
    fakeBridge();
    const win = await renderFolder();
    const bar = within(win).getByRole('menubar');
    const top = within(bar).getAllByRole('menuitem');
    expect(top.map((b) => b.textContent)).toEqual(['File', 'Edit', 'View', 'Help']);
    expect(top.map((b) => b.tabIndex)).toEqual([0, -1, -1, -1]);

    fireEvent.click(within(bar).getByRole('menuitem', { name: 'File' }));
    expect(names(within(win).getByRole('menu', { name: 'File' }))).toEqual([
      'New chat with coder',
      'New chat with writer',
      'Show in Finder',
      'Close',
    ]);
    fireEvent.click(within(bar).getByRole('menuitem', { name: 'View' }));
    // Top level: no Back/Up yet (nothing to go back to).
    expect(names(within(win).getByRole('menu', { name: 'View' }))).toEqual([
      '✓Show in Groups',
      'Refresh',
    ]);
  });

  it('keyboard: ←/→ between names, ↓ opens, ←/→ switch the open menu, Esc goes back', async () => {
    fakeBridge();
    const win = await renderFolder();
    const bar = within(win).getByRole('menubar');
    const file = within(bar).getByRole('menuitem', { name: 'File' });
    file.focus();
    fireEvent.keyDown(file, { key: 'ArrowRight' });
    const edit = within(bar).getByRole('menuitem', { name: 'Edit' });
    expect(document.activeElement).toBe(edit);
    expect(edit.tabIndex).toBe(0);

    fireEvent.keyDown(edit, { key: 'ArrowDown' });
    let menu = within(win).getByRole('menu', { name: 'Edit' });
    expect(edit.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.textContent).toBe('Copy folder path');

    fireEvent.keyDown(menu, { key: 'ArrowRight' });
    menu = within(win).getByRole('menu', { name: 'View' });
    expect(document.activeElement?.textContent).toBe('✓Show in Groups');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Refresh');

    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(within(win).queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(within(bar).getByRole('menuitem', { name: 'View' }));
  });

  it('hover: with a menu open another name switches to its menu; closed, hover opens nothing', async () => {
    fakeBridge();
    const win = await renderFolder();
    const bar = within(win).getByRole('menubar');
    const file = within(bar).getByRole('menuitem', { name: 'File' });
    const edit = within(bar).getByRole('menuitem', { name: 'Edit' });

    fireEvent.pointerEnter(edit);
    expect(within(win).queryByRole('menu')).toBeNull();
    expect(edit.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(file);
    expect(within(win).getByRole('menu', { name: 'File' })).toBeTruthy();
    fireEvent.pointerEnter(edit);
    expect(
      within(win)
        .getAllByRole('menu')
        .map((m) => m.getAttribute('aria-label')),
    ).toEqual(['Edit']);
    expect(edit.getAttribute('aria-expanded')).toBe('true');
    expect(file.getAttribute('aria-expanded')).toBe('false');
  });

  it('a second press on an open menu’s name closes it', async () => {
    fakeBridge();
    const win = await renderFolder();
    const help = within(win).getByRole('menuitem', { name: 'Help' });
    fireEvent.click(help);
    expect(within(win).getByRole('menu', { name: 'Help' })).toBeTruthy();
    fireEvent.pointerDown(help);
    fireEvent.click(help);
    expect(within(win).queryByRole('menu')).toBeNull();
  });

  it('Help › About opens About; File › Close closes the window', async () => {
    fakeBridge();
    const win = await renderFolder();
    fireEvent.click(within(win).getByRole('menuitem', { name: 'Help' }));
    fireEvent.click(within(win).getByRole('menuitem', { name: 'About Engine XP' }));
    expect(screen.getAllByRole('region', { name: 'About Engine XP' })).toHaveLength(1);
    expect(within(win).queryByRole('menu')).toBeNull();

    fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
    fireEvent.click(within(win).getByRole('menuitem', { name: 'Close' }));
    expect(screen.queryAllByRole('region', { name: 'bakery-site' })).toHaveLength(0);
  });

  it('Edit › Copy folder path copies the folder the window is in', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    try {
      fakeBridge();
      const win = await renderFolder();
      fireEvent.click(within(win).getByRole('menuitem', { name: 'Edit' }));
      fireEvent.click(within(win).getByRole('menuitem', { name: 'Copy folder path' }));
      fireEvent.doubleClick(row(win, 'bakery'));
      expect(await within(win).findByText('src')).toBeTruthy();
      fireEvent.doubleClick(row(win, 'src'));
      expect(await within(win).findByText('index.html')).toBeTruthy();
      fireEvent.click(within(win).getByRole('menuitem', { name: 'Edit' }));
      fireEvent.click(within(win).getByRole('menuitem', { name: 'Copy folder path' }));
      expect(writeText.mock.calls).toEqual([['/w/bakery'], ['/w/bakery/src']]);

      // Inside a folder View has Back and Up (and no groups to show).
      fireEvent.click(within(win).getByRole('menuitem', { name: 'View' }));
      expect(names(within(win).getByRole('menu', { name: 'View' }))).toEqual([
        'Back',
        'Up',
        'Refresh',
      ]);
      fireEvent.click(within(win).getByRole('menuitem', { name: 'Up' }));
      expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a failed folder listing: dialog titled with the folder name, not “Hermes”', async () => {
    fakeBridge();
    mockIPC((cmd) => {
      if (cmd === 'projects') return SNAPSHOT;
      if (cmd === 'connections') return [{ id: 'this-mac', version: 'v' }];
      if (cmd === 'project_files') {
        return reject({
          kind: 'file',
          command: 'list',
          message: 'Permission denied (os error 13)',
        });
      }
      return null;
    });
    const win = await renderFolder();
    fireEvent.doubleClick(row(win, 'photos'));
    const dialog = await screen.findByRole('alertdialog', { name: 'photos' });
    expect(dialog.textContent).toContain('Permission denied');
  });
});

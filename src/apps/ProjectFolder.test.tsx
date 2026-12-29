import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    compressed: false,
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

/** A menu entry's name without its tick, dot, shortcut or ▸ (all aria-hidden). */
function label(el: Element | null): string {
  if (!el) return '';
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  return copy.textContent ?? '';
}

const address = (win: HTMLElement) =>
  within(win).getByRole<HTMLInputElement>('combobox', { name: 'Address' });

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
    // XP group headers carry the name only (A-5, #65); the count is the tooltip.
    expect(groupTitles(win)).toEqual(['coder', 'writer', 'Files in this project']);
    expect(win.querySelector('.explorer__group-title')?.getAttribute('data-tip')).toBe('2 chats');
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
    const chatWin = screen.getAllByRole('region', { name: 'Winter menu in English - writer' });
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
    expect(address(win).value).toBe('/w/bakery');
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

    // Into a sub folder, Up, then Back and Forward.
    fireEvent.doubleClick(row(win, 'src'));
    expect(await within(win).findByText('index.html')).toBeTruthy();
    expect(address(win).value).toBe('/w/bakery/src');
    fireEvent.click(within(win).getByRole('button', { name: 'Up' }));
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
    fireEvent.click(within(win).getByRole('button', { name: 'Up' }));
    expect(await within(win).findByText('Fix the checkout form')).toBeTruthy();
    // At the top: Up is greyed, Forward has nothing yet.
    expect(within(win).getByRole('button', { name: 'Up' }).hasAttribute('disabled')).toBe(true);
    expect(within(win).getByRole('button', { name: 'Forward' }).hasAttribute('disabled')).toBe(
      true,
    );
    fireEvent.click(within(win).getByRole('button', { name: 'Back' }));
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
    const forward = within(win).getByRole('button', { name: 'Forward' });
    expect(forward.getAttribute('data-tip')).toBe('Forward to bakery-site');
    fireEvent.click(forward);
    expect(await within(win).findByText('Fix the checkout form')).toBeTruthy();
    // A new place clears Forward.
    fireEvent.click(within(win).getByRole('button', { name: 'Back' }));
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
    fireEvent.doubleClick(row(win, 'src'));
    expect(await within(win).findByText('index.html')).toBeTruthy();
    expect(within(win).getByRole('button', { name: 'Forward' }).hasAttribute('disabled')).toBe(
      true,
    );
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

  it('File › New ▸ Chat with …: pick the agent; the chat starts in its project folder', async () => {
    const calls = fakeBridge();
    const win = await renderFolder();
    fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
    fireEvent.click(within(win).getByRole('menuitem', { name: 'New' }));
    const menu = within(win).getByRole('menu', { name: 'New' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['Chat with coder', 'Chat with writer']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Chat with writer' }));
    const created = await screen.findAllByRole('region', { name: 'New chat - writer' });
    expect(created).toHaveLength(1);
    expect(calls.find((c) => c.cmd === 'acp_new_session')?.args).toEqual({
      connectionId: 'this-mac',
      profile: 'writer',
      cwd: '/w/bakery',
    });
    expect(calls.some((c) => c.cmd === 'acp_load_session')).toBe(false);
  });

  it('the task pane’s “Start a new chat here” opens the same agent menu', async () => {
    fakeBridge();
    const win = await renderFolder();
    fireEvent.click(within(win).getByRole('button', { name: 'Start a new chat here' }));
    const menu = within(win).getByRole('menu', { name: 'Start a new chat here' });
    expect(document.activeElement).toBe(
      within(menu).getByRole('menuitem', { name: 'Chat with coder' }),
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

  it('View › Arrange Icons by › Show in Groups off: one list, chats newest first, then the folders', async () => {
    fakeBridge();
    const win = await renderFolder();
    const openArrange = () => {
      fireEvent.click(within(win).getByRole('menuitem', { name: 'View' }));
      fireEvent.click(within(win).getByRole('menuitem', { name: 'Arrange Icons by' }));
    };
    openArrange();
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
    openArrange();
    const off = within(win).getByRole('menuitemcheckbox', { name: 'Show in Groups' });
    expect(off.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(off);
    expect(groupTitles(win)).toHaveLength(3);
  });
});

describe('project folder menu bar (#50)', () => {
  const names = (menu: HTMLElement) =>
    [...menu.querySelectorAll('[role^="menuitem"]')]
      .filter((el) => el.closest('[role="menu"]') === menu)
      .map(label);

  it('has File, Edit, View and Help with only entries that work; one Tab stop', async () => {
    fakeBridge();
    const win = await renderFolder();
    const bar = within(win).getByRole('menubar');
    const top = within(bar).getAllByRole('menuitem');
    expect(top.map((b) => b.textContent)).toEqual(['File', 'Edit', 'View', 'Help']);
    expect(top.map((b) => b.tabIndex)).toEqual([0, -1, -1, -1]);

    fireEvent.click(within(bar).getByRole('menuitem', { name: 'File' }));
    const file = within(win).getByRole('menu', { name: 'File' });
    expect(names(file)).toEqual(['New', 'Show in Finder', 'Close']);
    expect(file.querySelectorAll('[role="separator"]')).toHaveLength(2);
    fireEvent.click(within(bar).getByRole('menuitem', { name: 'View' }));
    // XP's order: Views radio, Arrange Icons by ▸, Go To ▸, Refresh F5.
    const view = within(win).getByRole('menu', { name: 'View' });
    expect(names(view)).toEqual([
      'Icons',
      'List',
      'Details',
      'Arrange Icons by',
      'Go To',
      'Refresh',
    ]);
    expect(
      within(view)
        .getAllByRole('menuitemradio')
        .map((m) => m.getAttribute('aria-checked')),
    ).toEqual(['false', 'false', 'true']);
    const refresh = within(view).getByRole('menuitem', { name: 'Refresh' });
    expect(refresh.getAttribute('aria-keyshortcuts')).toBe('F5');
    expect(refresh.querySelector('.desktop-menu__shortcut')?.textContent).toBe('F5');
    // Top level: Go To has nothing to go to yet (greyed).
    fireEvent.click(within(view).getByRole('menuitem', { name: 'Go To' }));
    const goTo = within(win).getByRole('menu', { name: 'Go To' });
    expect(names(goTo)).toEqual(['Back', 'Forward', 'Up One Level']);
    expect(
      within(goTo)
        .getAllByRole('menuitem')
        .map((m) => m.getAttribute('aria-disabled')),
    ).toEqual(['true', 'true', 'true']);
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
    expect(label(document.activeElement)).toBe('Icons');
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(label(document.activeElement)).toBe('Refresh');
    // → on a submenu entry opens it (first entry focused), ← closes it again.
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(label(document.activeElement)).toBe('Arrange Icons by');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' });
    expect(label(document.activeElement)).toBe('Name');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowLeft' });
    expect(within(win).queryByRole('menu', { name: 'Arrange Icons by' })).toBeNull();
    expect(label(document.activeElement)).toBe('Arrange Icons by');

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

      // Inside a folder: View › Go To has Back and Up One Level; nothing to group.
      fireEvent.click(within(win).getByRole('menuitem', { name: 'View' }));
      fireEvent.click(within(win).getByRole('menuitem', { name: 'Arrange Icons by' }));
      expect(within(win).queryByRole('menuitemcheckbox', { name: 'Show in Groups' })).toBeNull();
      fireEvent.click(within(win).getByRole('menuitem', { name: 'Go To' }));
      const goTo = within(win).getByRole('menu', { name: 'Go To' });
      expect(
        within(goTo)
          .getAllByRole('menuitem')
          .map((m) => `${label(m)}:${m.getAttribute('aria-disabled') ?? 'on'}`),
      ).toEqual(['Back:on', 'Forward:true', 'Up One Level:on']);
      fireEvent.click(within(goTo).getByRole('menuitem', { name: 'Up One Level' }));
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

describe('project folder toolbar and Address band (#64)', () => {
  it('Standard Buttons: Back, Forward, Up, Refresh, Views; one Tab stop, ←/→ move, tooltips', async () => {
    fakeBridge();
    const win = await renderFolder();
    const bar = within(win).getByRole('toolbar', { name: 'Standard Buttons' });
    const stops = [...bar.querySelectorAll<HTMLButtonElement>('[data-tb-stop]')];
    expect(stops.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'Back',
      'Forward',
      'Up',
      'Refresh',
      'Views',
    ]);
    // Nothing to go back to at first: Refresh (never greyed, as in XP) and Views are
    // enabled, and Refresh is the one Tab stop.
    expect(stops.map((b) => b.disabled)).toEqual([true, true, true, false, false]);
    expect(stops.map((b) => b.tabIndex)).toEqual([-1, -1, -1, 0, -1]);
    expect(within(bar).getByRole('button', { name: 'Refresh' }).getAttribute('data-tip')).toBe(
      'Refresh',
    );
    expect(within(bar).getByRole('button', { name: 'Up' }).getAttribute('data-tip')).toBe(
      'Up one level',
    );

    fireEvent.doubleClick(row(win, 'bakery'));
    await within(win).findByText('src');
    expect(within(bar).getByRole('button', { name: 'Back' }).getAttribute('data-tip')).toBe(
      'Back to bakery-site',
    );
    const back = within(bar).getByRole('button', { name: 'Back' });
    back.focus();
    fireEvent.keyDown(back, { key: 'ArrowRight' });
    // Forward is greyed, so → lands on Up.
    expect(document.activeElement).toBe(within(bar).getByRole('button', { name: 'Up' }));
    expect(within(bar).getByRole('button', { name: 'Up' }).tabIndex).toBe(0);
    expect(back.tabIndex).toBe(-1);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(within(bar).getByRole('button', { name: 'Refresh' }));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(within(bar).getByRole('button', { name: 'Views' }));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(back);
  });

  it('Refresh button and F5 read Hermes again (and the open folder), like View › Refresh (#122)', async () => {
    const calls = fakeBridge();
    const win = await renderFolder();
    const count = (cmd: string) => calls.filter((c) => c.cmd === cmd).length;
    const bar = within(win).getByRole('toolbar', { name: 'Standard Buttons' });
    const refresh = within(bar).getByRole('button', { name: 'Refresh' });

    const projects = count('projects');
    fireEvent.click(refresh);
    await tick();
    expect(count('projects')).toBe(projects + 1);
    fireEvent.keyDown(row(win, 'bakery'), { key: 'F5' });
    await tick();
    expect(count('projects')).toBe(projects + 2);
    // F5 has no typing meaning, so it refreshes from the Address box too, as in XP (#67).
    fireEvent.keyDown(address(win), { key: 'F5' });
    await tick();
    expect(count('projects')).toBe(projects + 3);

    // Inside a folder the button re-reads the listing too.
    fireEvent.doubleClick(row(win, 'bakery'));
    await within(win).findByText('src');
    const files = count('project_files');
    fireEvent.click(refresh);
    await within(win).findByText('src');
    expect(count('project_files')).toBe(files + 1);
  });

  it('Back ▾ lists earlier places, the current one ticked; picking one jumps there', async () => {
    fakeBridge();
    const win = await renderFolder();
    fireEvent.doubleClick(row(win, 'bakery'));
    await within(win).findByText('src');
    fireEvent.doubleClick(row(win, 'src'));
    await within(win).findByText('index.html');
    fireEvent.click(within(win).getByRole('button', { name: 'Back menu' }));
    const menu = within(win).getByRole('menu', { name: 'Back' });
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items.map((m) => `${label(m)}:${m.getAttribute('aria-checked')}`)).toEqual([
      'src:true',
      'bakery:false',
      'bakery-site:false',
    ]);
    fireEvent.click(items[2] as HTMLElement);
    expect(await within(win).findByText('Fix the checkout form')).toBeTruthy();
    // Both places jumped over are on Forward now, nearest first.
    fireEvent.click(within(win).getByRole('button', { name: 'Forward menu' }));
    const fwd = within(win).getByRole('menu', { name: 'Forward' });
    expect(within(fwd).getAllByRole('menuitemradio').map(label)).toEqual([
      'bakery-site',
      'bakery',
      'src',
    ]);
  });

  it('keys: Backspace = Up, Option+← = Back, Option+→ = Forward; never while typing', async () => {
    const calls = fakeBridge();
    const win = await renderFolder();
    fireEvent.doubleClick(row(win, 'bakery'));
    await within(win).findByText('src');
    fireEvent.doubleClick(row(win, 'src'));
    const file = await within(win).findByText('index.html');

    // Typing in the address box: Backspace edits the text, nothing navigates.
    fireEvent.keyDown(address(win), { key: 'Backspace' });
    fireEvent.keyDown(address(win), { key: 'ArrowLeft', altKey: true });
    expect(within(win).getByText('index.html')).toBe(file);

    fireEvent.keyDown(file, { key: 'Backspace' });
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
    fireEvent.keyDown(row(win, 'src'), { key: 'ArrowLeft', altKey: true });
    expect(await within(win).findByText('index.html')).toBeTruthy();
    fireEvent.keyDown(row(win, 'index.html'), { key: 'ArrowRight', altKey: true });
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();

    // F5 reads the folder and Hermes again.
    const before = calls.filter((c) => c.cmd === 'project_files').length;
    fireEvent.keyDown(row(win, 'src'), { key: 'F5' });
    await tick();
    expect(calls.filter((c) => c.cmd === 'project_files').length).toBe(before + 1);
  });

  it('focus stays in the window after each navigation, so Backspace keeps going Up (fix 1)', async () => {
    fakeBridge();
    const win = await renderFolder();
    const active = () => document.activeElement as HTMLElement;
    // Double-click into a folder: the clicked row goes away with the old listing.
    row(win, 'bakery').focus();
    fireEvent.doubleClick(row(win, 'bakery'));
    await within(win).findByText('src');
    await tick();
    expect(win.contains(active())).toBe(true);
    expect(active()).toBe(row(win, 'src'));
    fireEvent.doubleClick(row(win, 'src'));
    await within(win).findByText('index.html');
    await tick();
    expect(active()).toBe(row(win, 'index.html'));

    // Backspace twice climbs two levels; each time the folder we came from has the focus.
    fireEvent.keyDown(active(), { key: 'Backspace' });
    await within(win).findByText('menu winter $(x).pdf');
    await tick();
    expect(active()).toBe(row(win, 'src'));
    fireEvent.keyDown(active(), { key: 'Backspace' });
    await within(win).findByText('Fix the checkout form');
    await tick();
    expect(active()).toBe(row(win, 'bakery'));
    // Option+← (Back) still works from there.
    fireEvent.keyDown(active(), { key: 'ArrowLeft', altKey: true });
    await within(win).findByText('menu winter $(x).pdf');
    await tick();
    expect(win.contains(active())).toBe(true);

    // Address Go rebuilds the Address box: focus moves to the new listing.
    fireEvent.change(address(win), { target: { value: '/w/bakery/src' } });
    const go = within(win).getByRole('button', { name: 'Go' });
    go.focus();
    fireEvent.click(go);
    await within(win).findByText('index.html');
    await tick();
    expect(active()).toBe(row(win, 'index.html'));
    fireEvent.keyDown(active(), { key: 'Backspace' });
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
  });

  it('a typed path to a file opens the file like a double-click; never lists it (fix 3)', async () => {
    const calls = fakeBridge();
    const win = await renderFolder();
    const box = address(win);
    box.focus();
    fireEvent.change(box, { target: { value: '/w/bakery/menu winter $(x).pdf' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(calls.some((c) => c.cmd === 'open_path')).toBe(true));
    expect(calls.filter((c) => c.cmd === 'open_path').map((c) => c.args.path)).toEqual([
      '/w/bakery/menu winter $(x).pdf',
    ]);
    // Only the parent folder was read; the window stays where it was.
    expect(calls.filter((c) => c.cmd === 'project_files').map((c) => c.args.path)).toEqual([
      '/w/bakery',
    ]);
    expect(within(win).getByText('Fix the checkout form')).toBeTruthy();
    // The Address box shows the current place again, not the file's path.
    await waitFor(() => expect(address(win).value).toBe('bakery-site'));
    // The same box, still focused: F5 / Backspace / Option+← keep working (#65 item 0).
    expect(address(win)).toBe(box);
    expect(document.activeElement).toBe(box);

    // A name that is not in its folder is not found.
    fireEvent.change(address(win), { target: { value: '/w/bakery/missing' } });
    fireEvent.keyDown(address(win), { key: 'Enter' });
    const dialog = await screen.findByRole('alertdialog', { name: 'Engine XP' });
    expect(dialog.textContent).toContain("Engine XP cannot find '/w/bakery/missing'.");
  });

  it('Views ▾: Icons / List / Details radio, also in a real-files listing', async () => {
    fakeBridge();
    const win = await renderFolder();
    const views = within(win).getByRole('button', { name: 'Views' });
    fireEvent.click(views);
    const menu = within(win).getByRole('menu', { name: 'Views' });
    expect(
      within(menu)
        .getAllByRole('menuitemradio')
        .map((m) => `${label(m)}:${m.getAttribute('aria-checked')}`),
    ).toEqual(['Icons:false', 'List:false', 'Details:true']);
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Icons' }));
    expect(win.querySelector('.explorer__details--icons')).not.toBeNull();
    // Icons show no columns, only the names.
    expect(win.querySelector('.explorer__cols')).toBeNull();

    fireEvent.doubleClick(row(win, 'bakery'));
    await within(win).findByText('src');
    expect(views.hasAttribute('disabled')).toBe(false);
    fireEvent.click(views);
    fireEvent.click(within(win).getByRole('menuitemradio', { name: 'List' }));
    expect(win.querySelector('.explorer__details--list')).not.toBeNull();
  });

  it('the view picked in one window is used by windows opened later; open ones keep theirs (#109)', async () => {
    fakeBridge();
    let openApp: ReturnType<typeof useWindowManager>['openApp'] | null = null;
    function Grab() {
      const wm = useWindowManager();
      useEffect(() => {
        openApp = wm.openApp;
      }, [wm.openApp]);
      return null;
    }
    const openCopy = async (key: string) => {
      act(() => {
        openApp?.(PROJECT_FOLDER_APP, {
          title: key,
          key,
          params: { folder: '/w/bakery' },
        });
      });
      const win = screen.getByRole('region', { name: key });
      await within(win).findByText('Fix the checkout form');
      return win;
    };
    render(
      <ErrorDialogProvider>
        <ProjectsProvider>
          <WindowManager apps={apps}>
            <OpenFolder />
            <Grab />
          </WindowManager>
        </ProjectsProvider>
      </ErrorDialogProvider>,
    );
    const first = screen.getAllByRole('region', { name: 'bakery-site' })[0] as HTMLElement;
    await within(first).findByText('Fix the checkout form');
    const second = await openCopy('second');
    expect(second.querySelector('.explorer__details--details')).not.toBeNull();

    // Icons in the first window, from its View menu.
    fireEvent.click(within(first).getByRole('menuitem', { name: 'View' }));
    fireEvent.click(within(first).getByRole('menuitemradio', { name: 'Icons' }));
    expect(first.querySelector('.explorer__details--icons')).not.toBeNull();
    // The already-open window is not forced along.
    expect(second.querySelector('.explorer__details--details')).not.toBeNull();
    // A window opened now follows the choice.
    const third = await openCopy('third');
    expect(third.querySelector('.explorer__details--icons')).not.toBeNull();

    // List in the second window (Views ▾): saved too, the first and third keep Icons.
    fireEvent.click(within(second).getByRole('button', { name: 'Views' }));
    fireEvent.click(within(second).getByRole('menuitemradio', { name: 'List' }));
    expect(second.querySelector('.explorer__details--list')).not.toBeNull();
    expect(first.querySelector('.explorer__details--icons')).not.toBeNull();
    expect(third.querySelector('.explorer__details--icons')).not.toBeNull();
    const fourth = await openCopy('fourth');
    expect(fourth.querySelector('.explorer__details--list')).not.toBeNull();
    // Show in Groups stays per window: the new window still groups.
    expect(groupTitles(fourth).length).toBeGreaterThan(0);
  });

  it('Address: names our places, full paths for real folders; Go accepts a path inside the project', async () => {
    fakeBridge();
    const win = await renderFolder();
    expect(address(win).value).toBe('bakery-site');
    fireEvent.change(address(win), { target: { value: '/w/bakery/src/' } });
    fireEvent.click(within(win).getByRole('button', { name: 'Go' }));
    expect(await within(win).findByText('index.html')).toBeTruthy();
    expect(address(win).value).toBe('/w/bakery/src');

    // Enter with the project's own name goes back to the top level.
    fireEvent.change(address(win), { target: { value: 'Bakery-Site' } });
    fireEvent.keyDown(address(win), { key: 'Enter' });
    expect(await within(win).findByText('Fix the checkout form')).toBeTruthy();
  });

  it.each([['/etc'], ['/w/bakery/../secrets'], ['/w/bakery-old'], ['nonsense']])(
    'Address: %s is not found (nothing outside the project is opened)',
    async (typed) => {
      const calls = fakeBridge();
      const win = await renderFolder();
      fireEvent.change(address(win), { target: { value: typed } });
      fireEvent.keyDown(address(win), { key: 'Enter' });
      const dialog = await screen.findByRole('alertdialog', { name: 'Engine XP' });
      expect(dialog.textContent).toContain(
        `Engine XP cannot find '${typed}'. Check the spelling and try again.`,
      );
      expect(calls.some((c) => c.cmd === 'project_files' || c.cmd === 'open_path')).toBe(false);
    },
  );

  it('Address drop-down: a tree of Desktop, My Computer, the projects and the folders down to here', async () => {
    fakeBridge();
    const win = await renderFolder();
    fireEvent.doubleClick(row(win, 'bakery'));
    await within(win).findByText('src');
    fireEvent.doubleClick(row(win, 'src'));
    await within(win).findByText('index.html');
    fireEvent.click(within(win).getByRole('button', { name: 'Show the address list' }));
    const list = within(win).getByRole('listbox', { name: 'Address' });
    const options = within(list).getAllByRole('option');
    expect(options.map((o) => `${o.textContent}@${o.style.paddingLeft}`)).toEqual([
      'Desktop@3px',
      'My Computer@13px',
      'bakery-site@13px',
      'bakery@23px',
      'src@33px',
    ]);
    // Folder names in the tree; the full path only in the field (and the tooltip).
    expect(options[4]?.getAttribute('data-tip')).toBe('/w/bakery/src');
    expect(address(win).value).toBe('/w/bakery/src');
    expect(options[4]?.getAttribute('aria-selected')).toBe('true');
    // Keyboard: ↑ then Enter picks the folder above.
    fireEvent.keyDown(address(win), { key: 'ArrowUp' });
    fireEvent.keyDown(address(win), { key: 'Enter' });
    expect(await within(win).findByText('menu winter $(x).pdf')).toBeTruthy();
    expect(within(win).queryByRole('listbox')).toBeNull();
  });

  it('right-click on the empty list area: View, Arrange Icons by, Refresh, New', async () => {
    fakeBridge();
    const win = await renderFolder();
    fireEvent.contextMenu(win.querySelector('.explorer__body') as HTMLElement, {
      clientX: 400,
      clientY: 300,
    });
    const menu = within(win).getByRole('menu', { name: 'Folder' });
    const own = [...menu.querySelectorAll('[role^="menuitem"]')].filter(
      (el) => el.closest('[role="menu"]') === menu,
    );
    expect(own.map(label)).toEqual(['View', 'Arrange Icons by', 'Refresh', 'New']);
  });
});

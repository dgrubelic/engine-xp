import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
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
    expect((await screen.findByRole('alertdialog')).textContent).toContain(
      'is not inside this project’s folders',
    );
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
});

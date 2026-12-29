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

const groupTitles = (win: HTMLElement) =>
  [...win.querySelectorAll('.explorer__group-title')].map((h) => h.textContent);

describe('My Computer', () => {
  it('lists only Hermes’s “No project” chats, grouped by agent', async () => {
    fakeBridge();
    const win = await renderMyComputer();
    expect(groupTitles(win)).toEqual(['coder · 2 chats', 'default · 1 chat', 'helper · 1 chat']);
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
    fireEvent.click(within(win).getByRole('button', { name: 'Properties' }));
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

    fireEvent.click(within(win).getByRole('button', { name: 'Properties' }));
    const again = await screen.findByRole('alertdialog');
    expect(again.textContent).toContain('made-up failure');
    const dialog = within(win).getByRole('dialog', { name: 'System Properties' });
    expect(dialog.querySelector('.system-props__version')?.textContent).toBe('not known');
    expect(calls.filter((c) => c === 'hermes_version')).toHaveLength(2);
  });
});

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { apps } from '../registry';
import board from './fixtures/kanban-list.json';
import { BOARD_POLL_MS } from './useBoard';

const desktop = globalThis as { isTauri?: boolean };

afterEach(() => {
  cleanup();
  clearMocks();
  delete desktop.isTauri;
});

/** Tauri rejects with the Rust error value as is (an object or a string), not an Error. */
function reject(value: unknown) {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

const profile = (name: string, model = 'claude-sonnet-5') => ({
  name,
  model,
  gateway: 'stopped',
  active: name === 'default',
});

const FAILED = {
  kind: 'exit',
  command: 'hermes profile list',
  code: 1,
  stdout: '',
  stderr: 'Error: profiles directory is not readable\n',
};

const BOARD_FAILED = {
  kind: 'exit',
  command: 'hermes kanban list --json',
  code: 1,
  stdout: '',
  stderr: 'Error: kanban database is locked\n',
};

interface BridgeState {
  profiles: unknown[];
  fail?: boolean;
  /** What `hermes kanban list --json` answers (an empty board if left out). */
  board?: unknown;
  boardFail?: boolean;
}

/** A fake bridge (the Rust commands behind the one spawn function). The state is read on
 * every call, so a test can change what Hermes answers before a refresh or the next poll. */
function fakeBridge(state: BridgeState) {
  const calls: string[] = [];
  desktop.isTauri = true;
  mockIPC((cmd) => {
    calls.push(cmd);
    switch (cmd) {
      case 'kanban_list':
        return state.boardFail ? reject(BOARD_FAILED) : (state.board ?? []);
      case 'hermes_version':
        return 'Hermes Agent v1.1.0';
      case 'connections':
        return [
          { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
        ];
      case 'profile_list':
        return state.fail ? reject(FAILED) : state.profiles;
      case 'projects':
        return { folders: [], chats: [], errors: [] };
      default:
        return null;
    }
  });
  return calls;
}

function OpenChats() {
  const { openApp } = useWindowManager();
  useEffect(() => openApp('chats'), [openApp]);
  return null;
}

function renderChats() {
  render(
    <ErrorDialogProvider>
      {/* As on the desktop: agent windows read the shared projects store. */}
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <OpenChats />
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
}

function windowNamed(name: string) {
  return screen.queryAllByRole('region', { name });
}

describe('Chats contact list', () => {
  it('lists every Hermes profile under Online, with Needs you and Working on top', async () => {
    const calls = fakeBridge({
      profiles: [profile('default'), profile('coder'), profile('ops', '—')],
    });
    renderChats();

    const online = await screen.findByRole('list', { name: 'Online (3)' });
    const rows = within(online).getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual([
      'default claude-sonnet-5',
      'coder claude-sonnet-5',
      'ops ',
    ]);
    const header = screen.getByText('This Mac · Hermes Agent v1.1.0');
    expect(header.getAttribute('title')).toBe('This Mac · Hermes Agent v1.1.0');
    expect(screen.getByText('connected · 3 agents')).toBeTruthy();

    const toggles = screen
      .getAllByRole('button', { expanded: true })
      .map((b) => b.textContent?.trim());
    expect(toggles).toEqual(['▼ Needs you (0)', '▼ Working (0)', '▼ Online (3)']);
    expect(screen.getByText('Nothing is waiting for you.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Add an agent' }).hasAttribute('disabled')).toBe(
      false,
    );
    expect(calls).toContain('profile_list');
  });

  it('collapses a section from its heading', async () => {
    fakeBridge({ profiles: [profile('default')] });
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });

    fireEvent.click(screen.getByRole('button', { name: /Online \(1\)/ }));
    expect(screen.queryByRole('list', { name: 'Online (1)' })).toBeNull();
    expect(screen.getByRole('button', { name: /Online \(1\)/ }).getAttribute('aria-expanded')).toBe(
      'false',
    );
  });

  it('double-click opens the agent window, once per profile', async () => {
    fakeBridge({ profiles: [profile('default'), profile('coder')] });
    renderChats();
    const coder = await screen.findByRole('button', { name: 'coder claude-sonnet-5' });

    fireEvent.click(coder);
    expect(windowNamed('coder')).toHaveLength(0);
    fireEvent.doubleClick(coder);
    expect(windowNamed('coder')).toHaveLength(1);
    const agentWindow = windowNamed('coder')[0] as HTMLElement;
    expect(agentWindow.querySelector('.agent-window__name')?.textContent).toBe('coder');

    fireEvent.doubleClick(coder);
    expect(windowNamed('coder')).toHaveLength(1);
  });

  it('Enter on a focused contact opens its agent window', async () => {
    fakeBridge({ profiles: [profile('default')] });
    renderChats();
    const row = await screen.findByRole('button', { name: 'default claude-sonnet-5' });

    act(() => row.focus());
    expect(row.className).toContain('chats__contact--selected');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(windowNamed('default')).toHaveLength(1);
  });

  it('Refresh asks Hermes again and shows the new list', async () => {
    const state = { profiles: [profile('default')] };
    fakeBridge(state);
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });

    state.profiles = [profile('default'), profile('helper')];
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('list', { name: 'Online (2)' })).toBeTruthy();
    expect(screen.getByText('connected · 2 agents')).toBeTruthy();
  });

  it("shows a Hermes failure in the error dialog, Hermes's text verbatim", async () => {
    const state = { profiles: [profile('default')], fail: false };
    fakeBridge(state);
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });

    state.fail = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('hermes profile list failed (exit code 1).');
    expect(dialog.querySelector('pre')?.textContent).toBe(FAILED.stderr);
    // The last list stays on screen.
    expect(screen.getByRole('list', { name: 'Online (1)' })).toBeTruthy();
  });

  it('shows the error dialog when the first load fails', async () => {
    fakeBridge({ profiles: [], fail: true });
    renderChats();
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText('No answer from Hermes')).toBeTruthy();
  });
});

/** Counts `kanban_list` calls so far. */
const boardReads = (calls: string[]) => calls.filter((c) => c === 'kanban_list').length;

/** Lets the fake 10 s poll timer fire and the answer land. */
async function nextPoll() {
  await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS));
}

describe('Chats status from the Hermes board', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('puts each agent where the board says, and says what it reads and how often', async () => {
    fakeBridge({
      profiles: [profile('default'), profile('coder'), profile('ops'), profile('writer')],
      board,
    });
    renderChats();

    const working = await screen.findByRole('list', { name: 'Working (1)' });
    expect(
      within(working)
        .getAllByRole('button')
        .map((r) => r.textContent),
    ).toEqual(['coder Fix the login page']);
    const needsYou = screen.getByRole('list', { name: 'Needs you (1)' });
    expect(
      within(needsYou)
        .getAllByRole('button')
        .map((r) => r.textContent),
    ).toEqual(['ops Blocked: Which colour for the logo?']);
    expect(screen.getByText('ops · blocked task')).toBeTruthy();
    const online = screen.getByRole('list', { name: 'Online (2)' });
    expect(
      within(online)
        .getAllByRole('button')
        .map((r) => r.textContent),
    ).toEqual(['default claude-sonnet-5', 'writer claude-sonnet-5']);
    expect(
      screen.getByText(
        'Status reads the Hermes board (hermes kanban list) every 10 s while Chats is open.',
      ),
    ).toBeTruthy();
  });

  it('reads the board every 10 s while Chats is open and stops when it closes', async () => {
    const state: BridgeState = { profiles: [profile('default'), profile('coder')] };
    const calls = fakeBridge(state);
    renderChats();
    await screen.findByRole('list', { name: 'Online (2)' });
    expect(boardReads(calls)).toBe(1);

    state.board = board;
    await nextPoll();
    expect(boardReads(calls)).toBe(2);
    expect(await screen.findByRole('list', { name: 'Working (1)' })).toBeTruthy();
    await nextPoll();
    expect(boardReads(calls)).toBe(3);

    const chats = windowNamed('Chats')[0] as HTMLElement;
    fireEvent.click(within(chats).getByRole('button', { name: 'Close' }));
    expect(windowNamed('Chats')).toHaveLength(0);
    await nextPoll();
    await nextPoll();
    expect(boardReads(calls)).toBe(3);
  });

  it("a failing poll shows Hermes's error once, and again only after a read worked", async () => {
    const state: BridgeState = { profiles: [profile('coder')], board, boardFail: true };
    const calls = fakeBridge(state);
    renderChats();

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('hermes kanban list --json failed (exit code 1).');
    expect(dialog.querySelector('pre')?.textContent).toBe(BOARD_FAILED.stderr);
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    await nextPoll();
    await nextPoll();
    expect(boardReads(calls)).toBe(3);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    state.boardFail = false;
    await nextPoll();
    expect(await screen.findByRole('list', { name: 'Working (1)' })).toBeTruthy();

    state.boardFail = true;
    await nextPoll();
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    // The last board answer stays on screen.
    expect(screen.getByRole('list', { name: 'Working (1)' })).toBeTruthy();
  });
});

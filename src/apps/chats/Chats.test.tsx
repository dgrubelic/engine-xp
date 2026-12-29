import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcpPayload } from '../../hermes/acp';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { iconUrl } from '../../icons';
import { openChatWindow } from '../chat/openChatWindow';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { apps } from '../registry';
import board from './fixtures/kanban-list.json';
import { BOARD_POLL_MS } from './useBoard';
import { onDefault, ONE_BOARD } from '../../test/boards';

const desktop = globalThis as { isTauri?: boolean };

afterEach(async () => {
  cleanup();
  await act(() => new Promise((r) => setTimeout(r, 0))); // closed chats let go first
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
  /** Hermes's pause line from `hermes status` (null = not paused). */
  paused?: string | null;
  /** What `hermes pause` fails with, if it fails. */
  pauseFail?: unknown;
}

const PAUSED_LINE = '⏸️  PAUSED (global emergency stop; `hermes resume` to lift)';

/** A fake bridge (the Rust commands behind the one spawn function). The state is read on
 * every call, so a test can change what Hermes answers before a refresh or the next poll. */
function fakeBridge(state: BridgeState) {
  const calls: string[] = [];
  desktop.isTauri = true;
  mockIPC((cmd, payload) => {
    calls.push(cmd);
    switch (cmd) {
      case 'plugin:path|resolve_directory':
        return '/Users/someone';
      case 'acp_new_session': {
        const args = payload as { profile: string; cwd: string };
        calls.push(`new chat: ${args.profile} in ${args.cwd}`);
        return 's-new';
      }
      case 'kanban_boards':
        return ONE_BOARD;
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
      case 'board_places':
        return [];
      case 'hermes_pause_state':
        return state.paused ?? null;
      case 'hermes_pause':
        if (state.pauseFail) return reject(state.pauseFail);
        state.paused = PAUSED_LINE;
        return '⏸️  Hermes paused\n';
      case 'hermes_resume':
        state.paused = null;
        return '▶️  Hermes resumed — dispatch picks up on the next tick.\n';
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

/** Refresh moved to Actions › Refresh and F5 (F-3, #65). */
const pressF5 = () =>
  fireEvent.keyDown(document.querySelector('.chats') as HTMLElement, { key: 'F5' });
function windowNamed(name: string) {
  return screen.queryAllByRole('region', { name });
}

/** The always-present, visually hidden status line that announces Needs you changes (#83). */
function waitingStatus() {
  const line = document.querySelector('.chats > p.visually-hidden[role="status"]');
  if (line === null) throw new Error('no Needs-you status line');
  return line;
}

describe('Chats contact list', () => {
  it('lists every Hermes profile under Online, Working on top, no Needs you while empty', async () => {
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
    // Messenger header (F-3, #65): the connection and its state; the version in the tooltip
    // and the status bar.
    const header = screen.getByText('This Mac (Connected)');
    expect(header.getAttribute('data-tip')).toBe('This Mac · Hermes Agent v1.1.0');
    expect(screen.getByText('3 agents')).toBeTruthy();
    expect(document.querySelector('.chats__status-version')?.textContent).toBe(
      'Hermes Agent v1.1.0',
    );

    const toggles = screen
      .getAllByRole('button', { expanded: true })
      .map((b) => b.textContent?.trim());
    // Nothing waiting (#83): no Needs you heading, no box, no empty text, nothing announced.
    expect(toggles).toEqual(['▼ Working (0)', '▼ Online (3)']);
    expect(screen.queryByText(/Needs you/)).toBeNull();
    expect(document.querySelector('.chats__needs')).toBeNull();
    expect(screen.queryByText('Nothing is waiting for you.')).toBeNull();
    expect(waitingStatus().textContent).toBe('');
    expect(screen.getByRole('button', { name: 'Add an agent' }).hasAttribute('disabled')).toBe(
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
    pressF5();
    expect(await screen.findByRole('list', { name: 'Online (2)' })).toBeTruthy();
    expect(screen.getByText('2 agents')).toBeTruthy();
  });

  it('menu bar (F-1, #65): Actions › Refresh (F5) and File › Add an agent…', async () => {
    const state = { profiles: [profile('default')] };
    fakeBridge(state);
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });
    const bar = screen.getByRole('menubar');
    const pick = (menu: string, item: string) => {
      fireEvent.click(within(bar).getByRole('menuitem', { name: menu }));
      const list = screen.getByRole('menu');
      const entry = [...list.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (el) => el.firstChild?.textContent === item || el.textContent?.startsWith(item),
      );
      if (!entry) throw new Error(`no ${item}`);
      fireEvent.click(entry);
    };

    state.profiles = [profile('default'), profile('helper')];
    pick('Actions', 'Refresh');
    expect(await screen.findByRole('list', { name: 'Online (2)' })).toBeTruthy();
    // No Refresh push button any more: the menu and F5 do it.
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();

    pick('File', 'Add an agent…');
    expect(screen.getByRole('dialog', { name: 'Add an agent' })).toBeTruthy();
  });

  it("shows a Hermes failure in the error dialog, Hermes's text verbatim", async () => {
    const state = { profiles: [profile('default')], fail: false };
    fakeBridge(state);
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });

    state.fail = true;
    pressF5();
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

describe('Pause all (#26)', () => {
  const pauseButton = () =>
    screen.getByRole<HTMLButtonElement>('button', { name: 'Pause all agents…' });
  const banner = () => document.querySelector('.chats__paused');

  it('asks first in Hermes’s words, runs hermes pause, then shows Hermes is paused', async () => {
    const state: BridgeState = { profiles: [profile('default')] };
    const calls = fakeBridge(state);
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });
    expect(calls).toContain('hermes_pause_state');
    expect(banner()).toBeNull();

    fireEvent.click(pauseButton());
    const confirm = screen.getByRole('alertdialog', { name: 'Pause all of Hermes?' });
    // XP's warning message box (#139): the 32 px warning icon before the text.
    const icon = confirm.querySelector('.pause-all__message > img');
    expect(icon?.getAttribute('src')).toBe(iconUrl('warning', 32));
    expect(icon?.getAttribute('alt')).toBe('');
    // Plain words first, in bold; Hermes's help text below, quieter.
    const lead = within(confirm).getByText('New work stops. Work already running finishes.');
    expect(lead.tagName).toBe('STRONG');
    const help = within(confirm).getByText(/^Engage the global emergency stop\./);
    expect(help.className).toBe('pause-all__source');
    expect(lead.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(confirm.textContent).toContain('Text from hermes pause --help.');
    expect(confirm.textContent).toContain(
      'Halts NEW work only — cron dispatch, kanban dispatch, and new gateway turns — until `hermes resume`.',
    );
    expect(confirm.textContent).toContain(
      'Turns already running finish; in-flight work is never killed.',
    );
    // Nothing runs until the click; focus starts on Cancel.
    expect(calls).not.toContain('hermes_pause');
    expect(document.activeElement?.textContent).toBe('Cancel');

    fireEvent.click(within(confirm).getByRole('button', { name: 'Pause all' }));
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(calls.filter((c) => c === 'hermes_pause')).toHaveLength(1);
    // Line 1: plain words; line 2: Hermes's own line unchanged, quieter. Nothing parsed.
    const lines = [...(banner()?.querySelectorAll('p') ?? [])];
    expect(lines.map((p) => p.textContent)).toEqual([
      'Hermes is paused. New work waits until you resume. Work already running finishes.',
      PAUSED_LINE,
    ]);
    expect(lines[1]?.className).toBe('chats__paused-source');
    expect(pauseButton().disabled).toBe(true);
    // Focus does not fall to the page: it moves to Resume once the bar shows.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Resume' }));
  });

  it('Cancel or Esc pauses nothing', async () => {
    const calls = fakeBridge({ profiles: [profile('default')] });
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });
    fireEvent.click(pauseButton());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(pauseButton());
    fireEvent.keyDown(screen.getByRole('alertdialog', { name: 'Pause all of Hermes?' }), {
      key: 'Escape',
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls).not.toContain('hermes_pause');
  });

  it('a pause made outside Chats shows; Resume runs hermes resume and clears it', async () => {
    const state: BridgeState = { profiles: [profile('default')], paused: PAUSED_LINE };
    const calls = fakeBridge(state);
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(banner()?.textContent).toContain(PAUSED_LINE);

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(calls.filter((c) => c === 'hermes_resume')).toHaveLength(1);
    expect(banner()).toBeNull();
    expect(pauseButton().disabled).toBe(false);
    // Resume is gone: focus moves to Pause all…, not to the page.
    expect(document.activeElement).toBe(pauseButton());

    // Paused again elsewhere: Refresh reads it from Hermes.
    state.paused = PAUSED_LINE;
    pressF5();
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(banner()?.textContent).toContain(PAUSED_LINE);
  });

  it('a failed pause shows Hermes’s error as is and no paused state', async () => {
    const fail = {
      kind: 'exit',
      command: 'hermes pause',
      code: 1,
      stdout: '',
      stderr: 'PermissionError: [Errno 13] Permission denied: ESTOP\n',
    };
    fakeBridge({ profiles: [profile('default')], pauseFail: fail });
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });
    fireEvent.click(pauseButton());
    fireEvent.click(screen.getByRole('button', { name: 'Pause all' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('hermes pause failed (exit code 1).');
    expect(dialog.querySelector('pre')?.textContent).toBe(fail.stderr);
    expect(banner()).toBeNull();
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
    // The heading counts what waits: 2 box items (ops's task and one of a removed profile),
    // over 1 contact (#96).
    const needsYou = screen.getByRole('list', { name: 'Needs you (2)' });
    expect(
      within(needsYou)
        .getAllByRole('button')
        .map((r) => r.textContent),
    ).toEqual(['ops Blocked: Which colour for the logo?']);
    expect(screen.getByText('ops · blocked task')).toBeTruthy();
    expect(document.querySelectorAll('.chats__need')).toHaveLength(2);
    const online = screen.getByRole('list', { name: 'Online (2)' });
    expect(
      within(online)
        .getAllByRole('button')
        .map((r) => r.textContent),
    ).toEqual(['default claude-sonnet-5', 'writer claude-sonnet-5']);
    // #184: short status bar text, the long form as XP tooltip and screen-reader description.
    const source = screen.getByText('Status from Hermes boards');
    const longForm =
      'Agent status comes from your Hermes boards (hermes kanban list). The current board is read every 10 seconds and other boards every minute, so a task on another board can show up to a minute late. Wingy uses the same read.';
    expect(source.getAttribute('data-tip')).toBe(longForm);
    expect(source.getAttribute('aria-description')).toBe(longForm);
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

  it('an approval waiting in an open chat puts that agent in Needs you until answered', async () => {
    const answered: unknown[] = [];
    desktop.isTauri = true;
    mockIPC(
      (cmd, args) => {
        switch (cmd) {
          case 'kanban_boards':
            return ONE_BOARD;
          case 'kanban_list':
            return [];
          case 'hermes_version':
            return 'Hermes Agent v1.1.0';
          case 'connections':
            return [
              { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
            ];
          case 'profile_list':
            return [profile('default'), profile('coder')];
          case 'projects':
            return { folders: [], chats: [], errors: [] };
          case 'acp_answer_permission':
            answered.push(args);
            return null;
          default:
            return null;
        }
      },
      { shouldMockEvents: true },
    );
    function OpenBoth() {
      const { openApp } = useWindowManager();
      useEffect(() => {
        openApp('chats');
        openChatWindow(openApp, {
          profile: 'coder',
          sessionId: 's1',
          title: 'Fix it',
          cwd: '/tmp/x',
          place: 'No project',
          source: null,
          fresh: true,
        });
      }, [openApp]);
      return null;
    }
    render(
      <ErrorDialogProvider>
        <WindowManager apps={apps}>
          <OpenBoth />
        </WindowManager>
      </ErrorDialogProvider>,
    );
    await screen.findByRole('list', { name: 'Online (2)' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
      await emit('acp', {
        connectionId: 'this-mac',
        profile: 'coder',
        event: {
          type: 'permission_request',
          generation: 1,
          requestId: 0,
          sessionId: 's1',
          toolCall: { title: 'Run: ls' },
          options: [
            { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
          ],
        },
      } satisfies AcpPayload);
    });
    const needsYou = await screen.findByRole('list', { name: 'Needs you (1)' });
    expect(within(needsYou).getByRole('button').textContent).toBe(
      'coder Waiting for your approval',
    );
    expect(answered).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    expect(await screen.findByRole('list', { name: 'Online (2)' })).toBeTruthy();
    expect(answered).toHaveLength(1);
  });

  it('the Needs-you box shows each open approval until it is answered or gone', async () => {
    const answered: unknown[] = [];
    let endTurn: (r: unknown) => void = () => {};
    desktop.isTauri = true;
    mockIPC(
      (cmd, args) => {
        switch (cmd) {
          case 'kanban_boards':
            return ONE_BOARD;
          case 'kanban_list':
            return [];
          case 'hermes_version':
            return 'Hermes Agent v1.1.0';
          case 'connections':
            return [
              { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
            ];
          case 'profile_list':
            return [profile('default'), profile('coder')];
          case 'projects':
            return { folders: [], chats: [], errors: [] };
          case 'acp_prompt':
            return new Promise((r) => (endTurn = r));
          case 'acp_answer_permission':
            answered.push(args);
            return null;
          default:
            return null;
        }
      },
      { shouldMockEvents: true },
    );
    function OpenBoth() {
      const { openApp } = useWindowManager();
      useEffect(() => {
        openApp('chats');
        openChatWindow(openApp, {
          profile: 'coder',
          sessionId: 's1',
          title: 'Fix it',
          cwd: '/tmp/x',
          place: 'No project',
          source: null,
          fresh: true,
        });
      }, [openApp]);
      return null;
    }
    render(
      <ErrorDialogProvider>
        <WindowManager apps={apps}>
          <OpenBoth />
        </WindowManager>
      </ErrorDialogProvider>,
    );
    await screen.findByRole('list', { name: 'Online (2)' });
    const ask = (requestId: number, title: string) =>
      act(async () => {
        await new Promise((r) => setTimeout(r, 0));
        await emit('acp', {
          connectionId: 'this-mac',
          profile: 'coder',
          event: {
            type: 'permission_request',
            generation: 1,
            requestId,
            sessionId: 's1',
            toolCall: { title },
            options: [
              { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
              { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
            ],
          },
        } satisfies AcpPayload);
      });
    const box = () => document.querySelector('.chats__needs') as HTMLElement;
    const boxItems = () =>
      [...box().querySelectorAll('.chats__need-text')].map((e) => e.textContent);
    const needsHeading = () => screen.queryByRole('button', { name: /Needs you/ });
    // Nothing waiting: the whole group is hidden (#83), nothing announced on load.
    expect(box()).toBeNull();
    expect(needsHeading()).toBeNull();
    expect(waitingStatus().textContent).toBe('');

    await ask(0, 'Run: ls');
    await screen.findByText('coder · asks: Run: ls');
    expect(boxItems()).toEqual(['coder · asks: Run: ls Fix it']);
    expect(needsHeading()?.textContent?.trim()).toBe('▼ Needs you (1)');
    expect(waitingStatus().textContent).toBe('1 item needs you');
    // The group comes back on top.
    const firstSection = document.querySelector('.chats__list > section');
    expect(firstSection?.className).toContain('chats__section--needs_you');

    // The item leads to the chat (brings its window to the front) and answers nothing.
    const chats = windowNamed('Chats')[0] as HTMLElement;
    const chatWindow = windowNamed('Fix it - coder')[0] as HTMLElement;
    fireEvent.pointerDown(chats);
    expect(chatWindow.className).toContain('wm-window--inactive');
    fireEvent.click(within(chats).getByRole('button', { name: 'Go to chat: Fix it' }));
    expect(chatWindow.className).not.toContain('wm-window--inactive');
    expect(chats.className).toContain('wm-window--inactive');
    expect(answered).toEqual([]);
    expect(boxItems()).toHaveLength(1);

    // Answered on the card: the item goes and the whole group with it.
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(needsHeading()).toBeNull());
    expect(box()).toBeNull();
    expect(screen.queryByText('Nothing is waiting for you.')).toBeNull();
    expect(waitingStatus().textContent).toBe('Nothing is waiting');
    expect(answered).toHaveLength(1);

    // Gone: Hermes's turn ends with the card unanswered, while focus is on Go to chat.
    fireEvent.change(within(chatWindow).getByRole('textbox'), { target: { value: 'again' } });
    fireEvent.submit(within(chatWindow).getByRole('textbox').closest('form') as HTMLFormElement);
    await ask(1, 'Run: rm x');
    await screen.findByText('coder · asks: Run: rm x');
    expect(waitingStatus().textContent).toBe('1 item needs you');
    const go = within(chats).getByRole('button', { name: 'Go to chat: Fix it' });
    act(() => go.focus());
    expect(document.activeElement).toBe(go);
    await act(async () => {
      endTurn({ stopReason: 'cancelled' });
      await new Promise((r) => setTimeout(r, 0));
    });
    await waitFor(() => expect(needsHeading()).toBeNull());
    expect(waitingStatus().textContent).toBe('Nothing is waiting');
    // Focus does not fall to the page: it moves to the first contact in the list.
    expect(document.activeElement).toBe(
      within(chats).getByRole('button', { name: 'default claude-sonnet-5' }),
    );
    expect(answered).toHaveLength(1);

    // Focus left the group before it goes (#85): focus stays put, no window comes forward.
    fireEvent.change(within(chatWindow).getByRole('textbox'), { target: { value: 'third' } });
    fireEvent.submit(within(chatWindow).getByRole('textbox').closest('form') as HTMLFormElement);
    await ask(2, 'Run: pwd');
    await screen.findByText('coder · asks: Run: pwd');
    const go2 = within(chats).getByRole('button', { name: 'Go to chat: Fix it' });
    act(() => go2.focus());
    await act(async () => {
      go2.blur();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(document.activeElement).toBe(document.body);
    // The chat window is in front, and focus is on the page (the case #83 got wrong).
    fireEvent.pointerDown(chatWindow);
    act(() => (document.activeElement as HTMLElement).blur());
    expect(document.activeElement).toBe(document.body);
    expect(chats.className).toContain('wm-window--inactive');
    await act(async () => {
      endTurn({ stopReason: 'cancelled' });
      await new Promise((r) => setTimeout(r, 0));
    });
    await waitFor(() => expect(needsHeading()).toBeNull());
    // Chats takes nothing (the chat window may move focus to its own card; that is its job).
    expect(chats.contains(document.activeElement)).toBe(false);
    expect(chats.className).toContain('wm-window--inactive');
    expect(chatWindow.className).not.toContain('wm-window--inactive');
  });
});

describe('Chats contact right-click menu (#94)', () => {
  const contact = async (name: string) =>
    (await screen.findAllByRole('button')).find(
      (b) => b.querySelector('.chats__name')?.textContent === name,
    ) as HTMLElement;
  const menuItems = (label: string) =>
    [...screen.getByRole('menu', { name: label }).querySelectorAll('[role="menuitem"]')].map(
      (i) => i.textContent,
    );

  it('working agent: open window, its board tasks, and the task it works on', async () => {
    fakeBridge({ profiles: [profile('coder'), profile('writer')], board });
    renderChats();
    await screen.findByRole('list', { name: 'Working (1)' });
    fireEvent.contextMenu(await contact('coder'), { clientX: 40, clientY: 80 });
    // Title Case for our commands, Hermes's names and ids as given; the default bold (#96).
    expect(menuItems('coder')).toEqual([
      "Open coder's Window",
      'New Chat with coder',
      "Show coder's Board Tasks",
      'Show Task t_a1b2c3d4',
    ]);
    const first = screen.getByRole('menuitem', { name: "Open coder's Window" });
    expect(first.classList.contains('desktop-menu__item--default')).toBe(true);
    fireEvent.click(screen.getByRole('menuitem', { name: "Show coder's Board Tasks" }));
    expect(await screen.findByRole('region', { name: 'coder - Board' })).toBeTruthy();
    expect(screen.queryByRole('menu', { name: 'coder' })).toBeNull();
  });

  it('an agent with no board tasks gets no board entries; Shift+F10 opens it from the keyboard', async () => {
    fakeBridge({ profiles: [profile('coder'), profile('writer')], board });
    renderChats();
    await screen.findByRole('list', { name: 'Working (1)' });
    const writer = await contact('writer');
    act(() => writer.focus());
    fireEvent.keyDown(writer, { key: 'F10', shiftKey: true });
    expect(menuItems('writer')).toEqual(["Open writer's Window", 'New Chat with writer']);
    fireEvent.click(screen.getByRole('menuitem', { name: "Open writer's Window" }));
    expect(await screen.findByRole('region', { name: 'writer' })).toBeTruthy();
  });

  it('New Chat with <agent> starts a chat with no project in the home folder (#96)', async () => {
    const calls = fakeBridge({ profiles: [profile('coder'), profile('writer')], board });
    renderChats();
    await screen.findByRole('list', { name: 'Working (1)' });
    fireEvent.contextMenu(await contact('writer'), { clientX: 40, clientY: 80 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'New Chat with writer' }));
    expect(await screen.findByRole('region', { name: 'New chat - writer' })).toBeTruthy();
    expect(calls.filter((c) => c.startsWith('new chat:'))).toEqual([
      'new chat: writer in /Users/someone',
    ]);
    expect(screen.queryByRole('menu', { name: 'writer' })).toBeNull();
  });

  it('Show task t_… opens the Board with that task selected', async () => {
    fakeBridge({ profiles: [profile('coder')], board });
    renderChats();
    await screen.findByRole('list', { name: 'Working (1)' });
    fireEvent.contextMenu(await contact('coder'), { clientX: 40, clientY: 80 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show Task t_a1b2c3d4' }));
    await screen.findByRole('region', { name: 'coder - Board' });
    await waitFor(() =>
      expect(document.querySelector('.board__row--selected')?.getAttribute('data-task')).toBe(
        onDefault('t_a1b2c3d4'),
      ),
    );
  });
});

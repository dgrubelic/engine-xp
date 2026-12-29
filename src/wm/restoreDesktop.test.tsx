import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { openChatWindow } from '../apps/chat/openChatWindow';
import { apps } from '../apps/registry';
import type { AcpEvent, AcpPayload } from '../hermes/acp';
import { THIS_MAC } from '../hermes/bridge';
import { ErrorDialogProvider } from '../hermes/ErrorDialog';
import { useWindowManager, type WindowManagerApi } from './context';
import { LAYOUT_KEY, LAYOUT_VERSION, type SavedLayout, type SavedWindow } from './desktopLayout';
import { SAVE_DELAY_MS, WindowManager } from './WindowManager';

/** The desktop puts its saved windows back on start and reconnects every chat (#82). */

const desktop = globalThis as { isTauri?: boolean };

interface Call {
  cmd: string;
  args: Record<string, unknown>;
}

interface Load {
  profile: string;
  sessionId: string;
  settled: boolean;
  resolve: () => void;
  reject: (e: unknown) => void;
}

interface Bridge {
  calls: Call[];
  loads: Load[];
  most: Map<string, number>;
  running: () => string[];
  load: (sessionId: string) => Load;
}

let bridge: Bridge | null = null;

/** Quit, hide or reload of the app's page. */
const appGoesAway = () =>
  act(() => {
    window.dispatchEvent(new Event('pagehide'));
  });

afterEach(async () => {
  cleanup();
  // Let held loads end, so no agent's queue waits into the next test.
  for (const load of bridge?.loads ?? []) if (!load.settled) load.resolve();
  await tick();
  await tick();
  clearMocks();
  bridge = null;
  delete desktop.isTauri;
});

const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

/** Tauri rejects with the Rust error value as is (an object), not an Error. */
const notFound = {
  kind: 'acp',
  command: 'session/load',
  message: 'Internal error',
  output: '{"details":"not_found"}',
};

/** The desktop app's commands; every `acp_load_session` waits until the test ends it.
 * `failHome`: the system's home-folder lookup fails with this (Tauri sends a string). */
function fakeBridge({ failHome }: { failHome?: string } = {}): Bridge {
  const calls: Call[] = [];
  const loads: Load[] = [];
  /** Most loads running at once on one agent's process. */
  const most = new Map<string, number>();
  desktop.isTauri = true;
  mockIPC(
    (cmd, raw) => {
      const args = (raw ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args });
      if (cmd === 'acp_load_session') {
        const profile = String(args.profile);
        return new Promise((resolve, reject) => {
          const load: Load = {
            profile,
            sessionId: String(args.sessionId),
            settled: false,
            resolve: () => {
              load.settled = true;
              resolve({});
            },
            reject: (e) => {
              load.settled = true;
              // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
              reject(e);
            },
          };
          loads.push(load);
          const running = loads.filter((l) => l.profile === profile && !l.settled).length;
          most.set(profile, Math.max(most.get(profile) ?? 0, running));
        });
      }
      if (cmd === 'plugin:path|resolve_directory') {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        return failHome === undefined ? '/Users/someone' : Promise.reject(failHome);
      }
      return null;
    },
    { shouldMockEvents: true },
  );
  bridge = {
    calls,
    loads,
    most,
    /** Session ids whose load is running now. */
    running: () => loads.filter((l) => !l.settled).map((l) => l.sessionId),
    load: (sessionId: string) => {
      const found = loads.find((l) => l.sessionId === sessionId && !l.settled);
      if (!found) throw new Error(`no running load for ${sessionId}`);
      return found;
    },
  };
  return bridge;
}

function chat(profile: string, sessionId: string, z: number, over: Partial<SavedWindow> = {}) {
  return {
    appId: 'chat',
    title: `Chat ${sessionId}`,
    titleTail: ` · ${profile}`,
    key: `${THIS_MAC}/${profile}/${sessionId}`,
    params: { profile, sessionId, place: 'No project', cwd: '/tmp/xp82', source: 'local' },
    rect: { x: 100 + z * 10, y: 40 + z * 10, width: 480, height: 400 },
    minimized: false,
    maximized: false,
    z,
    ...over,
  } satisfies SavedWindow;
}

function save(windows: SavedWindow[], active: number | null = null) {
  localStorage.setItem(
    LAYOUT_KEY,
    JSON.stringify({ v: LAYOUT_VERSION, windows, active } satisfies SavedLayout),
  );
}

const saved = () => JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null') as SavedLayout | null;

let wm: WindowManagerApi | null = null;
function Grab() {
  const api = useWindowManager();
  useEffect(() => {
    wm = api;
  });
  return null;
}

async function start() {
  render(
    <ErrorDialogProvider>
      <WindowManager apps={apps} persist>
        <Grab />
      </WindowManager>
    </ErrorDialogProvider>,
  );
  await tick();
}

const windowOf = (name: string) => screen.getByRole('region', { name });
const statusOf = (name: string) => within(windowOf(name)).getByRole('status').textContent;

async function hermesSends(profile: string, event: AcpEvent) {
  await act(async () => {
    await emit('acp', { connectionId: THIS_MAC, profile, event } satisfies AcpPayload);
  });
}

async function finish(sessionId: string, error?: unknown) {
  const load = bridge?.load(sessionId);
  await act(async () => {
    if (error === undefined) load?.resolve();
    else load?.reject(error);
    await Promise.resolve();
  });
  await tick();
}

describe('restoring the desktop', () => {
  it('reopens the windows at once, in place, stacked as saved, the focused one active', async () => {
    fakeBridge();
    save(
      [
        { ...chat('coder', 'a1', 2), rect: { x: 300, y: 120, width: 500, height: 420 } },
        {
          appId: 'notepad',
          title: 'Notepad',
          params: {},
          rect: { x: 20, y: 30, width: 400, height: 300 },
          minimized: true,
          maximized: false,
          z: 5,
        },
        { ...chat('writer', 'b1', 3), maximized: true },
      ],
      0,
    );
    await start();
    const state = (wm as WindowManagerApi).state;
    expect(state.windows.map((w) => [w.label, w.minimized, w.maximized])).toEqual([
      ['Chat a1 · coder', false, false],
      ['Notepad', true, false],
      ['Chat b1 · writer', false, true],
    ]);
    expect(state.windows[0]?.rect).toEqual({ x: 300, y: 120, width: 500, height: 420 });
    // The focused chat is in front and active (z 1-3 renumbered, its own the highest).
    expect(state.windows.map((w) => w.z)).toEqual([3, 2, 1]);
    expect(state.activeId).toBe(state.windows[0]?.id);
    expect(windowOf('Chat a1 · coder').classList.contains('wm-window--inactive')).toBe(false);
    expect(windowOf('Chat b1 · writer').classList.contains('wm-window--inactive')).toBe(true);
    // Every chat shows Loading… until its load is done; typing is possible meanwhile.
    expect(statusOf('Chat a1 · coder')).toBe('Loading…');
    expect(statusOf('Chat b1 · writer')).toBe('Loading…');
    await finish('a1');
    expect(statusOf('Chat a1 · coder')).toBe('');
    expect(statusOf('Chat b1 · writer')).toBe('Loading…');
  });

  it("loads each agent's chats one at a time, top window first, agents side by side", async () => {
    const b = fakeBridge();
    // Stacking (back to front): a3, b2, a2, b1, a1. Saved in another (opening) order.
    save([
      chat('coder', 'a3', 1),
      chat('coder', 'a1', 5),
      chat('writer', 'b2', 2),
      chat('coder', 'a2', 3),
      chat('writer', 'b1', 4),
    ]);
    await start();
    // One load per agent at a time, the top window of each first.
    expect(b.running()).toEqual(['a1', 'b1']);
    await finish('a1');
    expect(b.running()).toEqual(['b1', 'a2']);
    await finish('a2');
    await finish('b1');
    expect(b.running()).toEqual(['a3', 'b2']);
    await finish('b2');
    await finish('a3');
    const order = (profile: string) =>
      b.loads.filter((l) => l.profile === profile).map((l) => l.sessionId);
    expect(order('coder')).toEqual(['a1', 'a2', 'a3']);
    expect(order('writer')).toEqual(['b1', 'b2']);
    expect(b.most.get('coder')).toBe(1);
    expect(b.most.get('writer')).toBe(1);
    // Reconnecting only loads: no prompt, no new chat, nothing answered.
    expect(b.calls.map((c) => c.cmd).filter((c) => c.startsWith('acp_'))).toEqual(
      Array<string>(5).fill('acp_load_session'),
    );
  });

  it("a chat that cannot be loaded stays in place with Hermes's error and Close; the others load", async () => {
    const b = fakeBridge();
    save([chat('coder', 'a1', 3), chat('coder', 'gone', 2), chat('coder', 'a3', 1)]);
    await start();
    await finish('a1');
    await finish('gone', notFound);
    // The next chat still loads.
    expect(b.running()).toEqual(['a3']);
    const win = windowOf('Chat gone · coder');
    const failed = within(win).getByRole('alert');
    expect(failed.textContent).toContain('session/load: Internal error');
    expect(failed.textContent).toContain('{"details":"not_found"}');
    // In the window only: no error dialog per chat at start.
    expect(screen.queryAllByRole('alertdialog')).toHaveLength(0);
    await finish('a3');
    // Never retried.
    expect(b.loads.filter((l) => l.sessionId === 'gone')).toHaveLength(1);
    // Close takes it away (and Hermes never had it open: no session/close).
    fireEvent.click(within(failed).getByRole('button', { name: 'Close' }));
    await tick();
    expect(screen.queryByRole('region', { name: 'Chat gone · coder' })).toBeNull();
    expect(b.calls.some((c) => c.cmd === 'acp_close_session')).toBe(false);
    appGoesAway();
    expect(saved()?.windows.map((w) => w.params.sessionId)).toEqual(['a1', 'a3']);
  });

  it('a chat without a folder whose home folder is not found fails the same way, in the window', async () => {
    const b = fakeBridge({ failHome: 'unknown path: home directory not found' });
    const noFolder = chat('coder', 'h1', 2);
    save([{ ...noFolder, params: { profile: 'coder', sessionId: 'h1', place: 'No project' } }]);
    await start();
    await tick();
    const win = windowOf('Chat h1 · coder');
    const failed = within(win).getByRole('alert');
    // The system's text as it sent it, with Close; no dialog, nothing sent to Hermes.
    expect(failed.textContent).toContain('unknown path: home directory not found');
    expect(within(failed).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(statusOf('Chat h1 · coder')).toBe(
      'The home folder was not found, so the chat was not opened.',
    );
    expect(screen.queryAllByRole('alertdialog')).toHaveLength(0);
    expect(b.loads).toHaveLength(0);
    // Never retried.
    await tick();
    expect(b.calls.filter((c) => c.cmd === 'plugin:path|resolve_directory')).toHaveLength(1);
  });

  it('an approval Hermes asks again during the load shows as a card, unanswered', async () => {
    const b = fakeBridge();
    save([chat('coder', 'a1', 1)]);
    await start();
    await hermesSends('coder', {
      type: 'permission_request',
      generation: 1,
      requestId: 0,
      sessionId: 'a1',
      toolCall: { title: 'Approve edit: /tmp/xp82/note.txt', toolCallId: 'edit-approval-1' },
      options: [
        { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
      ],
    });
    await finish('a1');
    const win = windowOf('Chat a1 · coder');
    const card = win.querySelector('.chat-approval') as HTMLElement;
    expect(card.classList.contains('chat-approval--open')).toBe(true);
    expect(within(card).getByRole('button', { name: 'Allow once' })).toBeTruthy();
    expect(statusOf('Chat a1 · coder')).toBe('Waiting for your approval');
    expect(b.calls.some((c) => c.cmd === 'acp_answer_permission')).toBe(false);
    expect(b.calls.some((c) => c.cmd === 'acp_prompt')).toBe(false);
  });

  it('a corrupt or old saved desktop starts empty and is not a crash', async () => {
    fakeBridge();
    localStorage.setItem(LAYOUT_KEY, '{"v":1,"windows":[{"appId":3}]}');
    await start();
    expect(screen.queryAllByRole('region')).toHaveLength(0);
    // Left alone until the desktop changes.
    expect(localStorage.getItem(LAYOUT_KEY)).toBe('{"v":1,"windows":[{"appId":3}]}');
    act(() => (wm as WindowManagerApi).openApp('notepad'));
    appGoesAway();
    expect(saved()?.windows.map((w) => w.appId)).toEqual(['notepad']);
  });
});

describe('saving the desktop', () => {
  it('saves a short pause after every change, and at once when the app goes away', async () => {
    fakeBridge();
    await start();
    expect(localStorage.getItem(LAYOUT_KEY)).toBeNull();
    act(() => (wm as WindowManagerApi).openApp('notepad'));
    await act(() => new Promise((r) => setTimeout(r, SAVE_DELAY_MS + 50)));
    expect(saved()?.windows.map((w) => w.appId)).toEqual(['notepad']);
    const id = (wm as WindowManagerApi).state.windows[0]?.id ?? '';
    act(() => (wm as WindowManagerApi).dispatch({ type: 'move', id, x: 333, y: 44 }));
    appGoesAway();
    expect(saved()?.windows[0]?.rect).toMatchObject({ x: 333, y: 44 });
  });

  it('a new chat is saved without `fresh`, and comes back replaying its history', async () => {
    const b = fakeBridge();
    await start();
    act(() =>
      openChatWindow((wm as WindowManagerApi).openApp, {
        profile: 'coder',
        sessionId: 'new-1',
        title: 'New chat',
        cwd: '/tmp/xp82',
        place: 'No project',
        fresh: true,
      }),
    );
    await tick();
    expect(b.loads).toHaveLength(0);
    appGoesAway();
    expect(saved()?.windows[0]?.params).toEqual({
      profile: 'coder',
      sessionId: 'new-1',
      place: 'No project',
      cwd: '/tmp/xp82',
    });
    // Next start.
    cleanup();
    await tick();
    await start();
    expect(b.running()).toEqual(['new-1']);
  });

  it('a closed window does not come back', async () => {
    fakeBridge();
    save([chat('coder', 'a1', 2), chat('coder', 'a2', 1)]);
    await start();
    fireEvent.click(within(windowOf('Chat a2 · coder')).getByRole('button', { name: 'Close' }));
    // Closing the desktop saves what is pending.
    cleanup();
    await tick();
    expect(saved()?.windows.map((w) => w.params.sessionId)).toEqual(['a1']);
  });
});

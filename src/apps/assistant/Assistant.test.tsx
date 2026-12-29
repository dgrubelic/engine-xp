import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcpPayload } from '../../hermes/acp';
import type { WatchPayload } from '../../hermes/board';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { iconUrl } from '../../icons';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { openChatWindow } from '../chat/openChatWindow';
import { approvalItems } from '../chats/contacts';
import { BOARD_POLL_MS } from '../chats/useBoard';
import { apps } from '../registry';
import { AssistantAgent, FINISHED_MS } from './AssistantAgent';
import {
  ANNOUNCED_KEY,
  ANNOUNCED_MAX,
  OLD_ANNOUNCED_KEY,
  assistant,
  AssistantStore,
} from './assistantStore';
import { boardJson, ONE_BOARD } from '../../test/boards';

const notifier = vi.hoisted(() => ({ background: false, sent: [] as [string, string][] }));
vi.mock('../../hermes/notify', () => ({
  askNotifyPermission: () => Promise.resolve(true),
  appInBackground: () => notifier.background,
  notify: (title: string, body: string) => {
    notifier.sent.push([title, body]);
    return Promise.resolve();
  },
}));

const desktop = globalThis as { isTauri?: boolean };

const profile = (name: string) => ({ name, model: 'm', gateway: 'stopped', active: false });

interface Hermes {
  board: unknown[];
  /** `boards list` (#128); ONE_BOARD when unset. */
  boards?: unknown[];
  /** Tasks per board slug; `board` for a board not listed here. */
  lists?: Record<string, unknown[]>;
  runs: Record<string, unknown[]>;
  calls: { cmd: string; args: unknown }[];
  answered: unknown[];
}

/** A fake bridge; `state` is read on every call, so a test can change Hermes's answers. */
function fakeHermes(state: Hermes) {
  desktop.isTauri = true;
  mockIPC(
    (cmd, args) => {
      state.calls.push({ cmd, args });
      switch (cmd) {
        case 'profile_list':
          return [profile('coder'), profile('ops')];
        case 'kanban_boards':
          return state.boards ?? ONE_BOARD;
        case 'kanban_list':
          return state.lists?.[(args as { board: string }).board] ?? state.board;
        case 'kanban_runs':
          return state.runs[(args as { taskId: string }).taskId] ?? [];
        case 'acp_prompt':
          return { stopReason: 'end_turn' };
        case 'acp_answer_permission':
          state.answered.push(args);
          return null;
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
}

function hermesState(): Hermes {
  return { board: [], runs: {}, calls: [], answered: [] };
}

function Desktop({ chats = [] as { sessionId: string; title: string }[] }) {
  return (
    <ErrorDialogProvider>
      <WindowManager apps={apps}>
        <OpenChats chats={chats} />
        <AssistantAgent />
      </WindowManager>
    </ErrorDialogProvider>
  );
}

function OpenChats({ chats }: { chats: { sessionId: string; title: string }[] }) {
  const { openApp } = useWindowManager();
  useEffect(() => {
    for (const c of chats) {
      openChatWindow(openApp, {
        profile: 'coder',
        sessionId: c.sessionId,
        title: c.title,
        cwd: '/tmp/x',
        place: 'No project',
        source: null,
        fresh: true,
      });
    }
    // Opened once, like a user would.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openApp]);
  return null;
}

const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

const balloon = () => screen.queryByRole('status', { name: 'Wingy says' });

const windowNamed = (name: string) => screen.getAllByRole('region', { name })[0] as HTMLElement;

const blocked = (id: string, title: string) => ({
  id,
  title,
  assignee: 'ops',
  status: 'blocked',
  started_at: 1_798_500_000,
  completed_at: null,
});

/** Hermes asks for an approval in chat `s1` (again after `session/load`: same tool call). */
function askApproval(toolCallId: string, title: string) {
  return act(async () => {
    await emit('acp', {
      connectionId: 'this-mac',
      profile: 'coder',
      event: {
        type: 'permission_request',
        generation: 1,
        requestId: 0,
        sessionId: 's1',
        toolCall: { toolCallId, title },
        options: [
          { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
          { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
        ],
      },
    } satisfies AcpPayload);
  });
}

beforeEach(() => {
  localStorage.clear();
  assistant.reset();
  notifier.background = false;
  notifier.sent = [];
});

afterEach(async () => {
  cleanup();
  // Closed chats let go on a timer: run it before the fake clock goes.
  if (vi.isFakeTimers()) await act(() => vi.runOnlyPendingTimersAsync());
  vi.useRealTimers();
  await tick(); // closed chats and Wingy let go first
  clearMocks();
  delete desktop.isTauri;
});

describe('Wingy on every board (#128)', () => {
  it('the watch runs on the current board and follows it; other boards finish from the 60 s read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const state = hermesState();
    state.boards = [boardJson('default', { is_current: true }), boardJson('lab')];
    const job = { id: 't_7', title: 'Lab job', assignee: 'ops', status: 'running' };
    state.lists = { default: [], lab: [job] };
    state.runs = {
      t_7: [
        {
          id: 1,
          profile: 'ops',
          status: 'done',
          outcome: 'completed',
          started_at: 1_798_500_000,
          ended_at: 1_798_500_600,
          summary: 'Lab job done.',
          error: null,
        },
      ],
    };
    fakeHermes(state);
    render(<Desktop />);
    for (let i = 0; i < 6; i += 1) await tick();
    const watches = () => state.calls.filter((c) => c.cmd === 'board_watch').map((c) => c.args);
    expect(watches()).toEqual([{ connectionId: 'this-mac', board: 'default' }]);

    // lab has no watch: its task finishing shows up in lab's next read, about a minute later.
    state.lists.lab = [{ ...job, status: 'done' }];
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(await screen.findByText("Agent 'ops': board task completed.")).toBeTruthy();
    const runs = state.calls.filter((c) => c.cmd === 'kanban_runs').map((c) => c.args);
    expect(runs).toContainEqual({ connectionId: 'this-mac', board: 'lab', taskId: 't_7' });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    // `boards switch lab` in Hermes: the next boards list says so and the watch moves.
    state.boards = [boardJson('default'), boardJson('lab', { is_current: true })];
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(watches().at(-1)).toEqual({ connectionId: 'this-mac', board: 'lab' });
    // A watch line from the new current board is that board's task.
    await act(async () => {
      await emit('board-watch', {
        connectionId: 'this-mac',
        board: 'lab',
        event: {
          type: 'task',
          taskId: 't_7',
          kind: 'completed',
          assignee: 'ops',
          line: "[2026-12-29 07:41] t_7 completed (@ops) {'summary': 'Lab job done.'}",
        },
      } satisfies WatchPayload);
    });
    expect(state.calls.filter((c) => c.cmd === 'kanban_runs').at(-1)?.args).toEqual({
      connectionId: 'this-mac',
      board: 'lab',
      taskId: 't_7',
    });
    expect(JSON.stringify(state.calls)).not.toMatch(/switch/);
  });
});

describe('Wingy', () => {
  it('announces each new Needs-you item once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const state = hermesState();
    state.board = [blocked('t_1', 'Which logo colour?')];
    fakeHermes(state);
    render(<Desktop />);

    expect(await screen.findByText("Agent 'ops': board task blocked.")).toBeTruthy();
    expect(within(balloon() as HTMLElement).getByText('“Which logo colour?”')).toBeTruthy();
    const figure = screen.getByRole('button', { name: /^Wingy: 1 waiting/ });
    // While the balloon is open: the announcing pose (#148); after it, the idle figure.
    const img = figure.querySelector('img') as HTMLImageElement;
    expect(figure.classList.contains('is-announcing')).toBe(true);
    expect(img.getAttribute('src')).toBe(iconUrl('assistant-figure-announcing'));
    expect(img.getAttribute('alt')).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(balloon()).toBeNull();
    expect(figure.classList.contains('is-announcing')).toBe(false);
    expect(img.getAttribute('src')).toBe(iconUrl('assistant-figure'));
    expect(iconUrl('assistant-figure')).not.toBe(iconUrl('assistant-figure-announcing'));

    // The next board read has the same item: no second balloon.
    await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS));
    expect(state.calls.filter((c) => c.cmd === 'kanban_list').length).toBeGreaterThan(1);
    expect(balloon()).toBeNull();

    // A new item: one balloon, for it only. "Later" left the first one waiting.
    state.board = [blocked('t_1', 'Which logo colour?'), blocked('t_2', 'Approve the font?')];
    await act(() => vi.advanceTimersByTimeAsync(BOARD_POLL_MS));
    expect(await screen.findByText('“Approve the font?”')).toBeTruthy();
    expect(screen.queryByText('“Which logo colour?”')).toBeNull();
    expect(screen.getByRole('button', { name: /^Wingy: 2 waiting/ })).toBeTruthy();
    // The app was in front: no macOS notification.
    expect(notifier.sent).toEqual([]);
  });

  it('never announces a still-waiting item again after a reload or restart', async () => {
    const state = hermesState();
    state.board = [blocked('t_1', 'Which logo colour?')];
    fakeHermes(state);
    notifier.background = true;
    const chats = [{ sessionId: 's1', title: 'Fix it' }];
    render(<Desktop chats={chats} />);
    expect(await screen.findByText("Agent 'ops': board task blocked.")).toBeTruthy();
    await askApproval('tc-1', 'Approve edit: note.txt');
    await screen.findByRole('button', { name: /^Wingy: 2 waiting/ });
    expect(notifier.sent.map(([title]) => title)).toEqual([
      "Agent 'ops': board task blocked.",
      "Agent 'coder' asks for your approval.",
    ]);
    expect(localStorage.getItem(ANNOUNCED_KEY)).not.toContain('note.txt');
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(balloon()).toBeNull();

    // Reload: the task is still blocked and Hermes asks the same approval again.
    cleanup();
    await tick();
    assistant.reset();
    render(<Desktop chats={chats} />);
    await tick();
    await askApproval('tc-1', 'Approve edit: note.txt');
    await screen.findByRole('button', { name: /^Wingy: 2 waiting/ });
    await tick();
    expect(balloon()).toBeNull();
    expect(notifier.sent).toHaveLength(2);
    // Only Wingy keeps quiet: the card is in the chat and both wait in the Waiting tab.
    expect(within(windowNamed('Fix it - coder')).getByText('Approve edit: note.txt')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Wingy: 2 waiting/ }));
    expect(within(windowNamed('Wingy')).getByRole('tab', { name: 'Waiting (2)' })).toBeTruthy();

    // A new request is still announced.
    await askApproval('tc-2', 'Approve edit: menu.txt');
    expect(await screen.findByText("Agent 'coder' asks for your approval.")).toBeTruthy();
    expect(within(balloon() as HTMLElement).getByText('Approve edit: menu.txt')).toBeTruthy();
    expect(notifier.sent).toHaveLength(3);
  });

  it('keeps quiet about an approval in the chat the user is looking at (#58)', async () => {
    const state = hermesState();
    fakeHermes(state);
    // "Menu" opened last is active; open "Fix it" again to bring it to the front.
    render(
      <Desktop
        chats={[
          { sessionId: 's2', title: 'Menu' },
          { sessionId: 's1', title: 'Fix it' },
        ]}
      />,
    );
    await tick();
    const fixIt = windowNamed('Fix it - coder');
    expect(fixIt.className).not.toContain('wm-window--inactive');

    await askApproval('tc-1', 'Approve edit: note.txt');
    await screen.findByRole('button', { name: /^Wingy: 1 waiting/ });
    await tick();
    expect(balloon()).toBeNull();
    expect(notifier.sent).toEqual([]);
    // It waits in the Waiting tab and is in the log.
    fireEvent.click(screen.getByRole('button', { name: /^Wingy: 1 waiting/ }));
    const assistantWindow = windowNamed('Wingy');
    expect(within(assistantWindow).getByRole('tab', { name: 'Waiting (1)' })).toBeTruthy();
    fireEvent.click(within(assistantWindow).getByRole('tab', { name: 'Log' }));
    expect(
      within(assistantWindow).getByText('asks for approval in “Fix it”', { exact: false }),
    ).toBeTruthy();

    // Switching away (Wingy's window is active now): no late balloon for it. A new approval
    // in "Fix it", now in the background, is announced, and only that one.
    expect(fixIt.className).toContain('wm-window--inactive');
    await askApproval('tc-2', 'Approve edit: menu.txt');
    expect(await screen.findByText("Agent 'coder' asks for your approval.")).toBeTruthy();
    expect(within(balloon() as HTMLElement).getByText('Approve edit: menu.txt')).toBeTruthy();
    expect(screen.queryByText('+1 more')).toBeNull();
    expect(screen.queryByText('Approve edit: note.txt', { selector: 'p' })).toBeNull();
  });

  it('a quiet item counts as announced and keeps its log line', () => {
    const store = new AssistantStore();
    const item = {
      id: 'approval:a1',
      once: 'approval:this-mac/coder/s1/tc-1',
      kind: 'approval' as const,
      profile: 'coder',
      title: 'asks: Approve edit: note.txt',
      detail: '',
      chatKey: 'this-mac/coder/s1',
      chat: 'Fix it',
    };
    expect(store.announce([item], 1, () => true)).toEqual([]);
    expect(store.get().balloons).toEqual([]);
    expect(store.get().log).toHaveLength(1);
    // Later (the chat no longer in front): not announced again, also not after a restart.
    expect(store.announce([item], 2)).toEqual([]);
    expect(new AssistantStore().announce([item], 3)).toEqual([]);
    // A quiet "finished": the log line, no balloon.
    expect(
      store.finished(
        { headline: 'h', text: 't' },
        { at: 4, profile: 'coder', text: 'x' },
        undefined,
        true,
      ),
    ).toBeNull();
    expect(store.get().balloons).toEqual([]);
    expect(store.get().log).toHaveLength(2);
  });

  it('keeps the newest announced keys only', () => {
    const store = new AssistantStore();
    const item = (n: number) => ({
      id: `task:t_${n}`,
      once: `task:t_${n}`,
      kind: 'task' as const,
      profile: 'ops',
      title: 'blocked task',
      detail: `Task ${n}`,
    });
    store.announce(Array.from({ length: ANNOUNCED_MAX + 1 }, (_, n) => item(n)));
    const kept = JSON.parse(localStorage.getItem(ANNOUNCED_KEY) ?? '[]') as string[];
    expect(kept).toHaveLength(ANNOUNCED_MAX);
    expect(kept[0]).toBe('task:t_1');
    // After a restart the oldest one, no longer kept, is announced again; the others not.
    const restarted = new AssistantStore();
    expect(restarted.announce([item(0), item(1), item(ANNOUNCED_MAX)]).map((b) => b.id)).toEqual([
      'task:t_0',
    ]);
  });

  it('takes over the list stored under the old name once, then deletes it (#148)', () => {
    const item = (n: number) => ({
      id: `task:t_${n}`,
      once: `task:t_${n}`,
      kind: 'task' as const,
      profile: 'ops',
      title: 'blocked task',
      detail: `Task ${n}`,
    });
    localStorage.setItem(OLD_ANNOUNCED_KEY, JSON.stringify(['task:t_1']));
    const store = new AssistantStore();
    // t_1 was announced before the rename: not again.
    expect(store.announce([item(1), item(2)]).map((b) => b.id)).toEqual(['task:t_2']);
    expect(JSON.parse(localStorage.getItem(ANNOUNCED_KEY) ?? '[]')).toEqual([
      'task:t_1',
      'task:t_2',
    ]);
    expect(localStorage.getItem(OLD_ANNOUNCED_KEY)).toBeNull();
    // Read without anything new to note: moved over and deleted all the same.
    localStorage.clear();
    localStorage.setItem(OLD_ANNOUNCED_KEY, JSON.stringify(['task:t_3']));
    expect(new AssistantStore().announce([item(3)])).toEqual([]);
    expect(JSON.parse(localStorage.getItem(ANNOUNCED_KEY) ?? '[]')).toEqual(['task:t_3']);
    expect(localStorage.getItem(OLD_ANNOUNCED_KEY)).toBeNull();
    // The new key wins when both exist; the old one goes on the next write.
    localStorage.setItem(ANNOUNCED_KEY, JSON.stringify(['task:t_4']));
    localStorage.setItem(OLD_ANNOUNCED_KEY, JSON.stringify(['task:t_5']));
    expect(new AssistantStore().announce([item(5)]).map((b) => b.id)).toEqual(['task:t_5']);
    expect(localStorage.getItem(OLD_ANNOUNCED_KEY)).toBeNull();
  });

  it('stores only ids for approvals, never what Hermes asks', () => {
    const asks = 'Run: deploy --token SECRET_LOOKING_ARG';
    const approval = (id: string, call?: string) => ({
      id,
      profile: 'coder',
      asks,
      ...(call !== undefined ? { call } : {}),
      chatKey: 'chat:s1:coder',
      chat: 'Fix it',
    });
    // An older stored approval key (with the asked text) and a current one.
    localStorage.setItem(
      ANNOUNCED_KEY,
      JSON.stringify(['approval:chat:s1:coder/tc-0\nRun: old --token X', 'task:t_9']),
    );
    const store = new AssistantStore();
    const balloons = store.announce(approvalItems([approval('a1', 'tc-1'), approval('a2')]));
    expect(balloons).toHaveLength(2); // Both announced in this run.
    const raw = localStorage.getItem(ANNOUNCED_KEY) ?? '';
    expect(raw).not.toContain('SECRET_LOOKING_ARG');
    expect(raw).not.toContain('--token');
    // Without a tool call id nothing is stored; the old-shape key is dropped.
    expect(JSON.parse(raw)).toEqual(['task:t_9', 'approval:chat:s1:coder/tc-1']);
  });

  it('Esc closes the balloon; focus goes to Wingy only from inside it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const state = hermesState();
    state.board = [blocked('t_1', 'Which logo colour?')];
    fakeHermes(state);
    render(<Desktop chats={[{ sessionId: 's1', title: 'Fix it' }]} />);
    await screen.findByText("Agent 'ops': board task blocked.");
    const figure = screen.getByRole('button', { name: /^Wingy: / });

    // Esc on Later: closed, and focus is on Wingy, not lost on <body>.
    const later = screen.getByRole('button', { name: 'Later' });
    act(() => later.focus());
    fireEvent.keyDown(later, { key: 'Escape' });
    expect(balloon()).toBeNull();
    expect(document.activeElement).toBe(figure);

    // Typing in a chat: the "finished" balloon goes after 10 s and focus stays in the chat.
    // (The app is in the background, so the chat is not "in front" and Wingy speaks, #58.)
    notifier.background = true;
    const chat = windowNamed('Fix it - coder');
    const box = within(chat).getByRole('textbox');
    act(() => box.focus());
    fireEvent.change(box, { target: { value: 'hi' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await screen.findByText("Agent 'coder' finished a reply.");
    await act(() => vi.advanceTimersByTimeAsync(FINISHED_MS));
    expect(balloon()).toBeNull();
    expect(document.activeElement).toBe(box);

    // The timer waits while the mouse is over the balloon or focus is in it.
    fireEvent.change(box, { target: { value: 'again' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await screen.findByText("Agent 'coder' finished a reply.");
    fireEvent.mouseEnter(balloon() as HTMLElement);
    await act(() => vi.advanceTimersByTimeAsync(FINISHED_MS * 2));
    expect(balloon()).not.toBeNull();
    const ok = screen.getByRole('button', { name: 'OK' });
    act(() => ok.focus());
    fireEvent.mouseLeave(balloon() as HTMLElement);
    await act(() => vi.advanceTimersByTimeAsync(FINISHED_MS * 2));
    expect(balloon()).not.toBeNull();
    fireEvent.click(ok);
    expect(balloon()).toBeNull();
    expect(document.activeElement).toBe(figure);
  });

  it('Go to chat opens the chat window the item is in, and answers nothing', async () => {
    const state = hermesState();
    fakeHermes(state);
    render(
      <Desktop
        chats={[
          { sessionId: 's1', title: 'Fix it' },
          { sessionId: 's2', title: 'Menu' },
        ]}
      />,
    );
    await tick();
    notifier.background = true;
    await act(async () => {
      await emit('acp', {
        connectionId: 'this-mac',
        profile: 'coder',
        event: {
          type: 'permission_request',
          generation: 1,
          requestId: 0,
          sessionId: 's1',
          toolCall: { toolCallId: 'clarify-7', title: 'Kaffee or Café on the menu?' },
          options: [
            { optionId: 'choice-0', name: 'Kaffee', kind: 'allow_once' },
            { optionId: 'skip', name: 'Skip', kind: 'reject_once' },
          ],
        },
      } satisfies AcpPayload);
    });
    expect(await screen.findByText("Agent 'coder' asks a question.")).toBeTruthy();
    expect(within(balloon() as HTMLElement).getByText('Kaffee or Café on the menu?')).toBeTruthy();
    // Not in front: the same words as a macOS notification.
    expect(notifier.sent).toEqual([
      ["Agent 'coder' asks a question.", 'Kaffee or Café on the menu?'],
    ]);

    const fixIt = windowNamed('Fix it - coder');
    const menu = windowNamed('Menu - coder');
    expect(fixIt.className).toContain('wm-window--inactive'); // Menu opened last
    fireEvent.click(screen.getByRole('button', { name: 'Go to chat: Fix it' }));
    expect(fixIt.className).not.toContain('wm-window--inactive');
    expect(menu.className).toContain('wm-window--inactive');
    expect(balloon()).toBeNull();
    expect(state.answered).toEqual([]);

    // Clicking Wingy: the Waiting tab has the same item, with the same way to the chat.
    fireEvent.pointerDown(menu);
    fireEvent.click(screen.getByRole('button', { name: /^Wingy: 1 waiting/ }));
    const assistantWindow = windowNamed('Wingy');
    expect(within(assistantWindow).getByRole('tab', { name: 'Waiting (1)' })).toBeTruthy();
    expect(
      within(assistantWindow).getByText('coder · asks: Kaffee or Café on the menu?'),
    ).toBeTruthy();
    fireEvent.click(within(assistantWindow).getByRole('button', { name: 'Go to chat: Fix it' }));
    expect(fixIt.className).not.toContain('wm-window--inactive');
    expect(state.answered).toEqual([]);
  });

  it('rebuilds the log from Hermes records after a restart, summaries word for word', async () => {
    const state = hermesState();
    state.board = [
      {
        id: 't_9',
        title: 'Rotate logs',
        assignee: 'ops',
        status: 'done',
        started_at: 1_798_500_000,
        completed_at: 1_798_500_600,
      },
      { id: 't_8', title: 'Never ran', assignee: 'ops', status: 'todo', started_at: null },
    ];
    state.runs = {
      t_9: [
        {
          id: 1,
          profile: 'ops',
          status: 'crashed',
          outcome: 'crashed',
          started_at: 1_798_499_000,
          ended_at: 1_798_499_100,
          summary: null,
          error: 'worker exited 137',
        },
        {
          id: 2,
          profile: 'ops',
          status: 'done',
          outcome: 'completed',
          started_at: 1_798_500_000,
          ended_at: 1_798_500_600,
          summary: 'Rotated 4 logs, freed 1.2 GB.\nDetails in the task.',
          error: null,
        },
      ],
    };
    fakeHermes(state);

    async function openLog() {
      fireEvent.click(await screen.findByRole('button', { name: /^Wingy: / }));
      const win = windowNamed('Wingy');
      fireEvent.click(within(win).getByRole('tab', { name: 'Log' }));
      await within(win).findByText('Hermes summary: “Rotated 4 logs, freed 1.2 GB.”');
      return [...win.querySelectorAll('.assistant-window__log > li')].map((li) =>
        (li.querySelector('.assistant-window__text')?.textContent ?? '').trim(),
      );
    }

    render(<Desktop />);
    const before = await openLog();
    expect(before).toEqual([
      "Agent 'ops' board task “Rotate logs” · completedHermes summary: “Rotated 4 logs, freed 1.2 GB.”",
      "Agent 'ops' board task “Rotate logs” · crashedHermes error: “worker exited 137”",
    ]);
    const runsCalls = () => state.calls.filter((c) => c.cmd === 'kanban_runs');
    expect(runsCalls().map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', board: 'default', taskId: 't_9' },
    ]);

    // Restart: Wingy knows nothing, reads Hermes again, and shows the same list.
    cleanup();
    await tick();
    assistant.reset();
    render(<Desktop />);
    expect(await openLog()).toEqual(before);
    expect(runsCalls()).toHaveLength(2);
  });

  it('says when an agent finished: board tasks from kanban watch, chats from the turn end', async () => {
    const state = hermesState();
    fakeHermes(state);
    render(<Desktop chats={[{ sessionId: 's1', title: 'Fix it' }]} />);
    await tick();
    expect(state.calls.filter((c) => c.cmd === 'board_watch')).not.toHaveLength(0);

    // Board task: Hermes's watch line, then its runs.
    state.board = [{ id: 't_5', title: 'Rotate logs', assignee: 'ops', status: 'done' }];
    state.runs = {
      t_5: [
        {
          id: 3,
          profile: 'ops',
          status: 'done',
          outcome: 'completed',
          started_at: 1_798_500_000,
          ended_at: 1_798_500_600,
          summary: 'Rotated 4 logs.',
          error: null,
        },
      ],
    };
    notifier.background = true;
    await act(async () => {
      await emit('board-watch', {
        connectionId: 'this-mac',
        board: 'default',
        event: {
          type: 'task',
          taskId: 't_5',
          kind: 'completed',
          assignee: 'ops',
          line: "[2026-12-29 07:41] t_5 completed (@ops) {'summary': 'Rotated 4 logs.'}",
        },
      } satisfies WatchPayload);
    });
    expect(await screen.findByText("Agent 'ops': board task completed.")).toBeTruthy();
    expect(balloon()?.textContent).toContain('Hermes summary: “Rotated 4 logs.”');
    expect(notifier.sent[0]?.[0]).toBe("Agent 'ops': board task completed.");
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));

    // A chat opened here: its turn ends while the user looks at it (#58): log line only.
    notifier.background = false;
    const chat = windowNamed('Fix it - coder');
    const send = async (text: string) => {
      fireEvent.change(within(chat).getByRole('textbox'), { target: { value: text } });
      fireEvent.submit(within(chat).getByRole('textbox').closest('form') as HTMLFormElement);
      await tick();
      await tick();
    };
    await send('hi');
    expect(balloon()).toBeNull();
    expect(notifier.sent).toHaveLength(1);

    // Another window active (Wingy's): the balloon as before (app in front: no notification).
    fireEvent.click(screen.getByRole('button', { name: /^Wingy: / }));
    expect(chat.className).toContain('wm-window--inactive');
    await send('again');
    expect(await screen.findByText("Agent 'coder' finished a reply.")).toBeTruthy();
    expect(within(balloon() as HTMLElement).getByText('In “Fix it”')).toBeTruthy();
    expect(notifier.sent).toHaveLength(1);

    // Both are in the log.
    fireEvent.click(screen.getByRole('button', { name: /^Wingy: / }));
    const win = windowNamed('Wingy');
    fireEvent.click(within(win).getByRole('tab', { name: 'Log' }));
    // Both chat turns, the quiet one too.
    expect(
      within(win).getAllByText('finished a reply in “Fix it” (this app)', { exact: false }),
    ).toHaveLength(2);
    expect(within(win).getByText('Hermes summary: “Rotated 4 logs.”')).toBeTruthy();
  });

  it('a stopped board watch shows Hermes error text as Hermes wrote it', async () => {
    fakeHermes(hermesState());
    render(<Desktop />);
    await tick();
    await act(async () => {
      await emit('board-watch', {
        connectionId: 'this-mac',
        board: 'default',
        event: {
          type: 'ended',
          command: 'hermes kanban watch --kinds completed,blocked,gave_up,crashed,timed_out',
          code: 1,
          stderr: "kanban: board 'default' not found\n",
        },
      } satisfies WatchPayload);
    });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain("kanban: board 'default' not found");
  });
});

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AcpEvent, AcpPayload } from '../../hermes/acp';
import { THIS_MAC } from '../../hermes/bridge';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { useWindowManager, type WindowManagerApi } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import type { WmAction } from '../../wm/windowStore';
import { apps } from '../registry';
import recorded from './fixtures/acp-events.json';
import { openChatWindow, type ChatToOpen } from './openChatWindow';

const desktop = globalThis as { isTauri?: boolean };

afterEach(async () => {
  cleanup();
  await tick(); // let closed windows send session/close before the mocks go
  clearMocks();
  delete desktop.isTauri;
});

const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

// Recorded from a throwaway Hermes profile `xptest` (see the fixture's "about").
interface Turn {
  prompt: string;
  events: AcpEvent[];
  result: { stopReason: string };
}
const SID = recorded.sessionId;
const [streamTurn, toolTurn, permTurn] = recorded.turns as unknown as [Turn, Turn, Turn];
const reloadEvents = recorded.reload.events as unknown as AcpEvent[];

/** Tauri rejects with the Rust error value as is (an object or a string), not an Error. */
function reject(value: unknown) {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

interface Call {
  cmd: string;
  args: Record<string, unknown>;
}

/** The desktop app's commands; `acp_prompt` waits until the test ends the turn. */
function fakeBridge(
  opts: {
    failPrompt?: unknown;
    failLoad?: unknown;
    failAnswer?: unknown;
    failCancel?: unknown;
    /** `acp_load_session` waits until the test ends it (`endLoad`). */
    holdLoad?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const turns: ((result: unknown) => void)[] = [];
  const loads: ((result: unknown) => void)[] = [];
  desktop.isTauri = true;
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
      switch (cmd) {
        case 'acp_prompt':
          if (opts.failPrompt) return reject(opts.failPrompt);
          return new Promise((resolve) => turns.push(resolve));
        case 'acp_answer_permission':
          return opts.failAnswer ? reject(opts.failAnswer) : null;
        case 'acp_cancel':
          return opts.failCancel ? reject(opts.failCancel) : null;
        case 'acp_load_session':
          if (opts.failLoad) return reject(opts.failLoad);
          if (opts.holdLoad) return new Promise((resolve) => loads.push(resolve));
          return {};
        case 'plugin:path|resolve_directory':
          return '/Users/someone';
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
  return {
    calls,
    endTurn: (result: unknown) => turns.shift()?.(result),
    endLoad: () => loads.shift()?.({}),
  };
}

/** jsdom has no layout: give the transcript a size and a scroll position. */
function layout(el: HTMLElement, scrollTop: number) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1000 });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 100 });
  Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: scrollTop });
}

const frames = () => act(() => new Promise((r) => setTimeout(r, 50)));

const xptest = (over: Partial<ChatToOpen> = {}): ChatToOpen => ({
  profile: 'xptest',
  sessionId: SID,
  title: 'xp17-stream hi',
  cwd: recorded.cwd,
  place: 'No project',
  source: 'local',
  ...over,
});

function Open({ chats }: { chats: ChatToOpen[] }) {
  const { openApp } = useWindowManager();
  useEffect(() => {
    for (const c of chats) openChatWindow(openApp, c);
  }, [openApp, chats]);
  return null;
}

async function renderChats(chats: ChatToOpen[]) {
  render(
    <ErrorDialogProvider>
      <WindowManager apps={apps}>
        <Open chats={chats} />
      </WindowManager>
    </ErrorDialogProvider>,
  );
  await tick();
}

async function hermesSends(events: AcpEvent[], profile = 'xptest') {
  await act(async () => {
    for (const event of events) {
      await emit('acp', { connectionId: THIS_MAC, profile, event } satisfies AcpPayload);
    }
  });
}

const windowOf = (name: string) => screen.getByRole('region', { name });
const log = (win: HTMLElement) => within(win).getByRole('log');
const bubbles = (win: HTMLElement) =>
  [...log(win).querySelectorAll('.chat-msg, .chat-tool__title, .chat-note')].map(
    (el) => el.textContent,
  );

describe('chat window', () => {
  it('replays the history on open (session/load) and shows who and where', async () => {
    const { calls } = fakeBridge();
    await renderChats([xptest()]);
    const win = windowOf('xp17-stream hi - xptest');
    expect(calls.find((c) => c.cmd === 'acp_load_session')?.args).toEqual({
      connectionId: THIS_MAC,
      profile: 'xptest',
      sessionId: SID,
      cwd: '/tmp/xp17test',
    });
    expect(within(win).getByText('To: xptest')).toBeTruthy();
    expect(within(win).getByText('No project · started in local')).toBeTruthy();
    // The replay as Hermes sends it during session/load (recorded after a restart).
    await hermesSends(reloadEvents.slice(1, 7));
    expect(bubbles(win)).toEqual([
      'xp17-stream hi',
      'Hello from the xp17 mock model. Streaming works.',
      'xp17-tool please',
      'terminal: echo xp17',
      'The command printed xp17.',
    ]);
    // Messenger lines (G-1, #65): "<name> says:" before each message, no bubbles.
    expect([...log(win).querySelectorAll('.chat-line__who')].map((el) => el.textContent)).toEqual([
      'Guest says:',
      'xptest says:',
      'Guest says:',
      'xptest says:',
    ]);
  });

  it('menu bar: Actions › Stop reply only while a reply runs; File › Close closes (G-3, #65)', async () => {
    const { calls } = fakeBridge();
    await renderChats([xptest({ fresh: true, source: null, title: 'New chat' })]);
    const win = windowOf('New chat - xptest');
    const bar = within(win).getByRole('menubar');
    const stopItem = () => {
      fireEvent.click(within(bar).getByRole('menuitem', { name: 'Actions' }));
      const menu = within(win).getByRole('menu');
      return within(menu).getByRole('menuitem', { name: 'Stop reply' });
    };
    expect(stopItem().getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(within(win).getByRole('menu'), { key: 'Escape' });

    const box = within(win).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message xptest' });
    fireEvent.change(box, { target: { value: 'xp17-stream hi' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await tick();
    const item = stopItem();
    expect(item.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(item);
    await tick();
    expect(calls.some((c) => c.cmd === 'acp_cancel')).toBe(true);

    fireEvent.click(within(bar).getByRole('menuitem', { name: 'File' }));
    fireEvent.click(within(within(win).getByRole('menu')).getByRole('menuitem', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'New chat - xptest' })).toBeNull();
  });

  it('Enter sends, Shift+Enter does not; the reply streams in by messageId', async () => {
    const { calls, endTurn } = fakeBridge();
    await renderChats([xptest({ fresh: true, source: null, title: 'New chat' })]);
    const win = windowOf('New chat - xptest');
    expect(calls.some((c) => c.cmd === 'acp_load_session')).toBe(false);
    const box = within(win).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message xptest' });
    // The window opens ready to type.
    expect(document.activeElement).toBe(box);

    fireEvent.change(box, { target: { value: 'xp17-stream hi' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(calls.some((c) => c.cmd === 'acp_prompt')).toBe(false);
    fireEvent.keyDown(box, { key: 'Enter' });
    await tick();
    expect(calls.find((c) => c.cmd === 'acp_prompt')?.args).toMatchObject({
      sessionId: SID,
      text: 'xp17-stream hi',
    });
    expect(box.value).toBe('');
    expect(within(win).getByRole('status').textContent).toBe('replying…');
    // Stop reply is there while the reply runs.
    const stop = within(win).getByRole<HTMLButtonElement>('button', { name: '■ Stop reply' });
    expect(stop.disabled).toBe(false);

    await hermesSends(streamTurn.events);
    expect(bubbles(win)).toEqual([
      'xp17-stream hi',
      'Hello from the xp17 mock model. Streaming works. ',
    ]);
    // Hermes titled the chat: the title bar follows (agent + chat title).
    expect(screen.getByRole('region', { name: 'ESCALATE #4 - xptest' })).toBe(win);
    // Only the chat title shortens; the agent part is its own span (wireframe "… - agent").
    expect(win.querySelector('.wm-window__title-main')?.textContent).toBe('ESCALATE #4');
    expect(win.querySelector('.wm-window__title-tail')?.textContent).toBe(' - xptest');

    await act(async () => {
      endTurn(streamTurn.result);
      await Promise.resolve();
    });
    // Idle again: Messenger's line with the time the reply came in (#138).
    expect(within(win).getByRole('status').textContent).toMatch(
      /^Last message received at .+ on .+\.$/,
    );
    expect(within(win).queryByRole('button', { name: '■ Stop reply' })).toBeNull();
  });

  it('shows one tool card per tool call with its details collapsed', async () => {
    fakeBridge();
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    await hermesSends(toolTurn.events);
    const cards = log(win).querySelectorAll('.chat-tool');
    expect(cards).toHaveLength(1);
    const card = cards[0] as HTMLElement;
    expect(within(card).getByRole('img', { name: 'completed' }).textContent).toBe('✓');
    const details = card.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('- **exit_code:** 0');
    // The title line itself opens the details: one line, "details" at its end.
    const summary = details.querySelector('summary') as HTMLElement;
    expect(summary.querySelector('.chat-tool__title')?.textContent).toBe('terminal: echo xp17');
    expect(summary.querySelector('.chat-tool__more')?.textContent).toBe('details ▸');
  });

  it('sending after scrolling up brings the view back to the bottom', async () => {
    fakeBridge();
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    const el = log(win);
    // jsdom has no layout: the user scrolls up from the bottom.
    layout(el, 900);
    fireEvent.scroll(el);
    el.scrollTop = 200;
    fireEvent.scroll(el);
    await hermesSends(toolTurn.events);
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(el.scrollTop).toBe(200); // scrolled up: the reply does not pull the view down

    const box = within(win).getByRole('textbox', { name: 'Message xptest' });
    fireEvent.change(box, { target: { value: 'hi' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(el.scrollTop).toBe(1000);
  });

  it('a long history opens at the newest message once session/load ends (#74)', async () => {
    const { endLoad } = fakeBridge({ holdLoad: true });
    await renderChats([xptest()]);
    const win = windowOf('xp17-stream hi - xptest');
    const el = log(win);
    await hermesSends(reloadEvents.slice(1, 7));
    await frames();
    // The replayed history is laid out after its last event, with the view still at the top,
    // and WebKit sends a scroll event from there (this used to leave the chat at its start).
    layout(el, 0);
    fireEvent.scroll(el);
    await act(async () => {
      endLoad();
      await Promise.resolve();
    });
    await frames();
    expect(el.scrollTop).toBe(1000);
    expect(within(win).getByRole('status').textContent).toBe('');
  });

  it('reopening a minimised chat lands at the newest message again (#74)', async () => {
    // jsdom has no ResizeObserver: a fake one the test fires for the transcript.
    const observed = new Map<Element, () => void>();
    const real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(private readonly cb: () => void) {}
      observe(target: Element) {
        observed.set(target, this.cb);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      fakeBridge();
      const ui = (chats: ChatToOpen[]) => (
        <ErrorDialogProvider>
          <WindowManager apps={apps}>
            <Open chats={chats} />
          </WindowManager>
        </ErrorDialogProvider>
      );
      const { rerender } = render(ui([xptest()]));
      await tick();
      const win = windowOf('xp17-stream hi - xptest');
      const el = log(win);
      layout(el, 0);
      await hermesSends(reloadEvents.slice(1, 7));
      await frames();
      expect(el.scrollTop).toBe(1000);

      fireEvent.click(within(win).getByRole('button', { name: 'Minimize' }));
      expect(win.hidden).toBe(true);
      // A display: none box has no size (its observer fires), and WebKit drops its scroll position.
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: 0 });
      el.scrollTop = 0;
      act(() => observed.get(el)?.());
      // Opening the chat again (agent window, Needs you, ...) restores its window.
      rerender(ui([xptest()]));
      await tick();
      expect(win.hidden).toBe(false);
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: 100 });
      act(() => observed.get(el)?.());
      expect(el.scrollTop).toBe(1000);
    } finally {
      globalThis.ResizeObserver = real;
    }
  });

  describe('the history follows every addition while at the bottom (#121)', () => {
    // jsdom has no layout or ResizeObserver: the content is 1 px per character plus `extra`
    // (an opened details box), the box is `client` px tall, scrollTop is clamped like a
    // browser's, and the test fires the observers where a browser would after layout.
    const observed = new Map<Element, () => void>();
    const real = globalThis.ResizeObserver;
    afterEach(() => {
      globalThis.ResizeObserver = real;
      observed.clear();
    });

    async function open() {
      globalThis.ResizeObserver = class {
        constructor(private readonly cb: () => void) {}
        observe(target: Element) {
          observed.set(target, this.cb);
        }
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
      const bridge = fakeBridge();
      await renderChats([xptest({ fresh: true })]);
      const win = windowOf('xp17-stream hi - xptest');
      const el = log(win);
      const rows = el.querySelector('.chat-window__rows') as HTMLElement;
      const g = { client: 100, extra: 0, top: 0 };
      const height = () => Math.max(g.client, 100 + (rows.textContent?.length ?? 0) + g.extra);
      const max = () => height() - g.client;
      Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => g.client });
      Object.defineProperty(el, 'scrollHeight', { configurable: true, get: height });
      Object.defineProperty(el, 'scrollTop', {
        configurable: true,
        get: () => Math.min(g.top, max()),
        set: (v: number) => {
          g.top = Math.max(0, Math.min(v, max()));
        },
      });
      /** Layout ran: the observers of what changed size fire, then a frame passes. */
      const laidOut = async (...targets: Element[]) => {
        act(() => {
          for (const t of targets.length ? targets : [el, rows]) observed.get(t)?.();
        });
        await frames();
      };
      const gap = () => el.scrollHeight - el.scrollTop - el.clientHeight;
      const box = within(win).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message xptest' });
      return { ...bridge, win, el, rows, g, laidOut, gap, box };
    }

    const thought = (text: string): AcpEvent => ({
      type: 'thought_chunk',
      sessionId: SID,
      messageId: 'th-1',
      text,
    });
    const reply = (text: string): AcpEvent => ({
      type: 'message_chunk',
      sessionId: SID,
      messageId: 'm-1',
      text,
    });
    const LONG = 'The postcode check only accepted five digits, so four-digit codes failed. ';

    it('reply, thinking, tool cards (also growing later), approval, end of turn, send box', async () => {
      const { win, el, g, laidOut, gap, box, endTurn } = await open();
      fireEvent.change(box, { target: { value: 'fix the postcode check' } });
      fireEvent.keyDown(box, { key: 'Enter' });
      await laidOut();
      expect(gap()).toBe(0);

      await hermesSends([thought(LONG), thought(LONG), thought(LONG)]);
      await laidOut();
      expect(gap()).toBe(0); // thinking

      await hermesSends([
        {
          type: 'tool_call',
          sessionId: SID,
          toolCallId: 't1',
          title: 'read_file',
          kind: 'read',
          status: 'pending',
          content: null,
        },
      ]);
      await laidOut();
      expect(gap()).toBe(0); // a new tool card

      await hermesSends([
        {
          type: 'tool_call_update',
          sessionId: SID,
          toolCallId: 't1',
          title:
            'read_file: /Users/dana/Sites/bakery-site/src/checkout/validation/postcode-helpers.ts',
          status: 'completed',
          content: [
            {
              type: 'content',
              content: { type: 'text', text: 'export function checkPostcode() {}' },
            },
          ],
        },
      ]);
      await laidOut();
      expect(gap()).toBe(0); // the card grew: status and a long title

      // The card's details open: it grows with no store update at all; only the content's
      // observer sees it (the box keeps its size).
      const details = el.querySelector('.chat-tool details') as HTMLDetailsElement;
      details.open = true;
      g.extra += 200;
      await laidOut(el.querySelector('.chat-window__rows') as Element);
      expect(gap()).toBe(0);

      await hermesSends([
        {
          type: 'permission_request',
          generation: 1,
          requestId: 0,
          sessionId: SID,
          toolCall: { title: 'patch: src/checkout/validation/postcode-helpers.ts' },
          options: [
            { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' },
          ],
        },
      ]);
      await laidOut();
      expect(win.querySelector('.chat-approval')).not.toBeNull();
      expect(gap()).toBe(0); // approval card

      await hermesSends([reply(LONG)]);
      await laidOut();
      expect(gap()).toBe(0); // reply text

      // The scroll event of our own follow arrives late, after more text made the history
      // taller: far from the bottom, but the view did not move up. Following stays on.
      await hermesSends([reply(LONG)]);
      fireEvent.scroll(el);
      await laidOut();
      expect(gap()).toBe(0);

      await act(async () => {
        endTurn({ stopReason: 'max_tokens' });
        await Promise.resolve();
      });
      await laidOut();
      expect(within(win).getByText('Reply ended: max_tokens')).toBeTruthy();
      expect(gap()).toBe(0); // end-of-turn line

      // The send box grows (the history gets shorter), then shrinks (taller again; the browser
      // clamps the position and sends a scroll event).
      g.client = 60;
      await laidOut(el);
      expect(gap()).toBe(0);
      g.client = 100;
      fireEvent.scroll(el);
      await laidOut(el);
      expect(gap()).toBe(0);
    });

    it('scrolled up it stays put; back at the bottom it follows again', async () => {
      const { el, laidOut, gap, box } = await open();
      fireEvent.change(box, { target: { value: 'fix it' } });
      fireEvent.keyDown(box, { key: 'Enter' });
      await hermesSends([reply(LONG), reply(LONG), reply(LONG)]);
      await laidOut();
      expect(gap()).toBe(0);

      // The user scrolls up to read.
      el.scrollTop -= 100;
      fireEvent.scroll(el);
      const top = el.scrollTop;
      await hermesSends([thought(LONG), reply(LONG)]);
      await laidOut();
      expect(el.scrollTop).toBe(top);
      expect(gap()).toBeGreaterThan(100);

      // A move up that the browser has not reported yet when the content grows still counts.
      el.scrollTop = el.scrollHeight;
      fireEvent.scroll(el);
      await laidOut();
      el.scrollTop -= 80;
      await hermesSends([reply(LONG)]);
      await laidOut();
      expect(gap()).toBeGreaterThan(80);

      // Back at the bottom: following again.
      el.scrollTop = el.scrollHeight;
      fireEvent.scroll(el);
      await hermesSends([reply(LONG), reply(LONG)]);
      await laidOut();
      expect(gap()).toBe(0);
    });
  });

  describe('the message box grows as you type (#100)', () => {
    // jsdom has no layout or ResizeObserver: 15 px lines, a 58 px start (the fallback without
    // layout), no padding or border, and a fake observer the test fires per element.
    const observed = new Map<Element, () => void>();
    const real = globalThis.ResizeObserver;
    const lines = (value: string) => Math.max(1, value.split('\n').length);

    async function open() {
      globalThis.ResizeObserver = class {
        constructor(private readonly cb: () => void) {}
        observe(target: Element) {
          observed.set(target, this.cb);
        }
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
      fakeBridge();
      await renderChats([xptest({ fresh: true })]);
      const win = windowOf('xp17-stream hi - xptest');
      const chat = win.querySelector('.chat-window') as HTMLElement;
      Object.defineProperty(chat, 'clientHeight', { configurable: true, value: 600 });
      const box = within(win).getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Message xptest',
      });
      box.style.lineHeight = '15px';
      Object.defineProperty(box, 'scrollHeight', {
        configurable: true,
        get: () => lines(box.value) * 15,
      });
      const type = (value: string) => fireEvent.change(box, { target: { value } });
      const resize = (height: number) => {
        Object.defineProperty(chat, 'clientHeight', { configurable: true, value: height });
        act(() => observed.get(chat)?.());
      };
      return { win, box, type, resize, transcript: log(win) };
    }

    afterEach(() => {
      globalThis.ResizeObserver = real;
      observed.clear();
    });

    it('grows line by line, stops at 8 lines and scrolls, shrinks, and resets on send', async () => {
      const { box, type } = await open();
      type('one line');
      expect(box.style.height).toBe('58px');
      expect(box.style.overflowY).toBe('hidden');
      type('1\n2\n3\n4\n5');
      expect(box.style.height).toBe('75px');
      type('1\n2\n3\n4\n5\n6');
      expect(box.style.height).toBe('90px');
      // 8 lines of 15 px is less than a third of the window (200 px): the cap.
      type(Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n'));
      expect(box.style.height).toBe('120px');
      expect(box.style.overflowY).toBe('auto');
      // Typing at the end keeps the caret (the end) in view.
      expect(box.scrollTop).toBe(box.scrollHeight);
      type('1\n2\n3\n4');
      expect(box.style.height).toBe('60px');
      expect(box.style.overflowY).toBe('hidden');

      type('1\n2\n3\n4\n5\n6');
      fireEvent.keyDown(box, { key: 'Enter' });
      await tick();
      expect(box.value).toBe('');
      expect(box.style.height).toBe('58px');
    });

    it('Shift+Enter makes a new line that grows the box; Enter still sends', async () => {
      const { box, type } = await open();
      type('1\n2\n3\n4');
      fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
      type('1\n2\n3\n4\n5');
      expect(box.style.height).toBe('75px');
      fireEvent.keyDown(box, { key: 'Enter', nativeEvent: { isComposing: true } });
      fireEvent.keyDown(box, { key: 'Enter' });
      await tick();
      expect(box.value).toBe('');
    });

    it('the cap is a third of the window when smaller, recomputed on resize', async () => {
      const { box, type, resize } = await open();
      type(Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n'));
      expect(box.style.height).toBe('120px');
      resize(240);
      expect(box.style.height).toBe('80px');
      expect(box.style.overflowY).toBe('auto');
      resize(900);
      expect(box.style.height).toBe('120px');
    });

    it('at the bottom the messages stay on the newest one; scrolled up they do not jump', async () => {
      const { type, transcript } = await open();
      await hermesSends(toolTurn.events);
      await frames();
      // At the bottom: the box grows, the transcript gets shorter, its observer (#74) re-pins.
      layout(transcript, 900);
      fireEvent.scroll(transcript);
      type('1\n2\n3\n4\n5\n6');
      act(() => observed.get(transcript)?.());
      expect(transcript.scrollTop).toBe(1000);
      type('1');
      act(() => observed.get(transcript)?.());
      expect(transcript.scrollTop).toBe(1000);

      // Scrolled up to read: growing and shrinking leave the view where it is.
      transcript.scrollTop = 200;
      fireEvent.scroll(transcript);
      type('1\n2\n3\n4\n5\n6');
      act(() => observed.get(transcript)?.());
      expect(transcript.scrollTop).toBe(200);
      type('');
      act(() => observed.get(transcript)?.());
      expect(transcript.scrollTop).toBe(200);
    });
  });

  it('closing a chat that could not be opened sends no session/close', async () => {
    const { calls } = fakeBridge({
      failLoad: { kind: 'acp', command: 'session/load', message: 'Session not found', output: '' },
    });
    await renderChats([xptest()]);
    const win = windowOf('xp17-stream hi - xptest');
    expect(await screen.findAllByRole('alertdialog')).toHaveLength(1);
    // The window stays and says why, with Hermes's words and its own Close (#82).
    const failed = within(win).getByRole('alert');
    expect(failed.textContent).toContain('session/load: Session not found');
    fireEvent.click(within(failed).getByRole('button', { name: 'Close' }));
    await tick();
    expect(screen.queryByRole('region', { name: 'xp17-stream hi - xptest' })).toBeNull();
    expect(calls.some((c) => c.cmd === 'acp_close_session')).toBe(false);
    expect(calls.filter((c) => c.cmd === 'acp_load_session')).toHaveLength(1);
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
  });

  it('two chat windows at once each show only their own chat', async () => {
    fakeBridge();
    await renderChats([
      xptest({ fresh: true, title: 'First' }),
      xptest({ fresh: true, title: 'Second', sessionId: 'other-session' }),
    ]);
    const first = windowOf('First - xptest');
    const second = windowOf('Second - xptest');
    await hermesSends(toolTurn.events);
    await hermesSends(
      streamTurn.events
        .filter((e) => e.type === 'message_chunk')
        .map((e) => ({ ...e, sessionId: 'other-session' })),
    );
    expect(bubbles(first)).toEqual(['terminal: echo xp17', 'The command printed xp17. ']);
    expect(bubbles(second)).toEqual(['Hello from the xp17 mock model. Streaming works. ']);
  });

  it('closing the window sends session/close for that chat only', async () => {
    const { calls } = fakeBridge();
    await renderChats([
      xptest({ fresh: true, title: 'First' }),
      xptest({ fresh: true, title: 'Second', sessionId: 'other-session' }),
    ]);
    const first = windowOf('First - xptest');
    fireEvent.click(within(first).getByRole('button', { name: 'Close' }));
    await tick();
    expect(calls.filter((c) => c.cmd === 'acp_close_session').map((c) => c.args)).toEqual([
      { connectionId: THIS_MAC, profile: 'xptest', sessionId: SID },
    ]);
    expect(screen.getByRole('region', { name: 'Second - xptest' })).toBeTruthy();
  });

  it('after an acp restart: cleared, "Reconnecting…", then the replayed chat', async () => {
    fakeBridge();
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    await hermesSends(streamTurn.events);
    await hermesSends([
      { type: 'exited', generation: 1, code: null, stderr: '', restarting: true },
      { type: 'restarted', generation: 2 },
    ]);
    expect(bubbles(win)).toEqual([]);
    expect(within(win).getByRole('status').textContent).toBe('Reconnecting…');
    expect(within(win).getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(
      true,
    );
    await hermesSends(reloadEvents.slice(1));
    expect(bubbles(win)).toHaveLength(12);
    expect(within(win).getByRole('status').textContent).toBe('Waiting for your approval');
  });

  it('a failed prompt shows Hermes’s error text verbatim', async () => {
    fakeBridge({
      failPrompt: {
        kind: 'acp',
        command: 'session/prompt',
        message: 'Internal error',
        output: '{"code":-32603,"message":"Claude login expired: run hermes model"}',
      },
    });
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    const box = within(win).getByRole('textbox', { name: 'Message xptest' });
    fireEvent.change(box, { target: { value: 'hi' } });
    fireEvent.click(within(win).getByRole('button', { name: 'Send' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('session/prompt: Internal error');
    expect(dialog.textContent).toContain(
      '{"code":-32603,"message":"Claude login expired: run hermes model"}',
    );
  });
});

describe('Stop reply (#26)', () => {
  async function replying(opts: { failCancel?: unknown } = {}) {
    const bridge = fakeBridge(opts);
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    const box = within(win).getByRole('textbox', { name: 'Message xptest' });
    fireEvent.change(box, { target: { value: 'xp17-stream hi' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await tick();
    return { ...bridge, win };
  }

  it('sends session/cancel for this chat, then shows how Hermes ended the turn', async () => {
    const { calls, endTurn, win } = await replying();
    const stop = within(win).getByRole<HTMLButtonElement>('button', { name: '■ Stop reply' });
    fireEvent.click(stop);
    await tick();
    expect(calls.filter((c) => c.cmd === 'acp_cancel').map((c) => c.args)).toEqual([
      { connectionId: THIS_MAC, profile: 'xptest', sessionId: SID },
    ]);
    // Until Hermes ends the turn: "Stopping…", and a second click sends nothing more.
    expect(within(win).getByRole('status').textContent).toBe('Stopping…');
    expect(stop.disabled).toBe(true);
    fireEvent.click(stop);
    await tick();
    expect(calls.filter((c) => c.cmd === 'acp_cancel')).toHaveLength(1);

    await act(async () => {
      endTurn({ stopReason: 'cancelled' });
      await Promise.resolve();
    });
    expect(bubbles(win)).toEqual(['xp17-stream hi', 'Reply ended: cancelled']);
    expect(within(win).queryByRole('button', { name: '■ Stop reply' })).toBeNull();
    expect(within(win).getByRole('status').textContent).toBe('');
    // The chat stays open: the user can write again.
    expect(calls.some((c) => c.cmd === 'acp_close_session')).toBe(false);
  });

  it('a refused cancel shows Hermes’s error as is and the reply goes on', async () => {
    const { win } = await replying({
      failCancel: {
        kind: 'acp',
        command: 'session/cancel',
        message: 'hermes acp is not running',
        output: '',
      },
    });
    fireEvent.click(within(win).getByRole('button', { name: '■ Stop reply' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('session/cancel: hermes acp is not running');
    expect(within(win).getByRole('status').textContent).toBe('replying…');
    expect(
      within(win).getByRole<HTMLButtonElement>('button', { name: '■ Stop reply' }).disabled,
    ).toBe(false);
  });
});

describe('approval card', () => {
  const card = (win: HTMLElement) =>
    within(log(win)).getByRole('group', {
      name: 'The agent asks: Approve edit: /tmp/xp17test/note.txt',
    });
  const answers = (calls: Call[]) => calls.filter((c) => c.cmd === 'acp_answer_permission');

  it('shows exactly Hermes’s options, verbatim, nothing preselected or sent', async () => {
    const { calls } = fakeBridge();
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    const box = within(win).getByRole('textbox', { name: 'Message xptest' });
    await hermesSends(permTurn.events);
    const c = card(win);
    // Hermes's options in Hermes's order, labels as sent; no others.
    const buttons = within(c).getAllByRole<HTMLButtonElement>('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Allow once', 'Deny']);
    expect(c.querySelector('pre')?.textContent).toContain('/tmp/xp17test/note.txt');
    expect(c.querySelector('.chat-approval__hint')?.textContent).toBe(
      'The agent waits until you click.',
    );
    // Nothing preselected: no default, no pressed state, and focus stays in the message box,
    // so Enter while typing cannot answer it.
    for (const b of buttons) {
      expect(b.getAttribute('aria-pressed')).toBeNull();
      expect(b.getAttribute('type')).toBe('button');
    }
    expect(document.activeElement).toBe(box);
    expect(within(win).getByRole('status').textContent).toBe('Waiting for your approval');
    await tick();
    expect(answers(calls)).toEqual([]);
  });

  it('sends the clicked option only, then shows the answer instead of the buttons', async () => {
    const { calls } = fakeBridge();
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    await hermesSends(permTurn.events);
    const ask = permTurn.events.find((e) => e.type === 'permission_request');
    fireEvent.click(within(card(win)).getByRole('button', { name: 'Deny' }));
    await tick();
    expect(answers(calls).map((c) => c.args)).toEqual([
      {
        connectionId: THIS_MAC,
        profile: 'xptest',
        generation: ask?.type === 'permission_request' ? ask.generation : -1,
        requestId: 0,
        optionId: 'deny',
      },
    ]);
    const c = card(win);
    expect(within(c).queryAllByRole('button')).toEqual([]);
    expect(c.textContent).toContain('You answered: Deny');
    // The turn is over: idle line with the time of the reply (#138).
    expect(within(win).getByRole('status').textContent).toMatch(/^Last message received at /);
  });

  it('a refused answer shows Hermes’s error and keeps the buttons', async () => {
    fakeBridge({
      failAnswer: {
        kind: 'acp',
        command: 'session/request_permission',
        message: 'stale',
        output: '',
      },
    });
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    await hermesSends(permTurn.events);
    fireEvent.click(within(card(win)).getByRole('button', { name: 'Allow once' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('session/request_permission: stale');
    expect(
      within(card(win))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Allow once', 'Deny']);
  });

  it('buttons are keyboard reachable native buttons; focus stays on the card after', async () => {
    fakeBridge();
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    await hermesSends(permTurn.events);
    const c = card(win);
    const allow = within(c).getByRole<HTMLButtonElement>('button', { name: 'Allow once' });
    expect(allow.tagName).toBe('BUTTON');
    expect(allow.disabled).toBe(false);
    expect(allow.tabIndex).toBe(0);
    allow.focus();
    expect(document.activeElement).toBe(allow);
    fireEvent.click(allow);
    await tick();
    // The button is gone; the keyboard user is left on the card, not on the page.
    expect(document.activeElement).toBe(card(win));
  });

  it('after a reconnect the open approval is shown again, unanswered', async () => {
    const { calls } = fakeBridge();
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    await hermesSends(permTurn.events);
    await hermesSends([
      { type: 'exited', generation: 1, code: null, stderr: '', restarting: true },
      ...reloadEvents,
    ]);
    const cards = [...log(win).querySelectorAll<HTMLElement>('.chat-approval')];
    expect(cards).toHaveLength(1);
    expect(
      within(cards[0] as HTMLElement)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Allow once', 'Deny']);
    await tick();
    expect(answers(calls)).toEqual([]);
    // The click answers the NEW request (generation 2).
    fireEvent.click(within(cards[0] as HTMLElement).getByRole('button', { name: 'Allow once' }));
    await tick();
    expect(answers(calls).map((c) => c.args.generation)).toEqual([2]);
  });

  it('a question Hermes sends as a permission request gets the same card', async () => {
    const { calls } = fakeBridge();
    await renderChats([xptest({ fresh: true })]);
    const win = windowOf('xp17-stream hi - xptest');
    // The shape Hermes's acp_adapter/elicitation.py would send (one option per choice + Skip).
    await hermesSends([
      {
        type: 'permission_request',
        generation: 1,
        requestId: 7,
        sessionId: SID,
        toolCall: { toolCallId: 'clarify-1', title: 'Which colour?', kind: 'other' },
        options: [
          { optionId: 'choice_0', name: 'Red', kind: 'allow_once' },
          { optionId: 'choice_1', name: 'Blue', kind: 'allow_once' },
          { optionId: 'skip', name: 'Skip', kind: 'reject_once' },
        ],
      },
    ]);
    const c = within(log(win)).getByRole('group', { name: 'The agent asks: Which colour?' });
    expect(
      within(c)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Red', 'Blue', 'Skip']);
    fireEvent.click(within(c).getByRole('button', { name: 'Blue' }));
    await tick();
    expect(answers(calls).map((x) => [x.args.requestId, x.args.optionId])).toEqual([
      [7, 'choice_1'],
    ]);
    expect(c.textContent).toContain('You answered: Blue');
  });
});

describe('focusing a chat window puts the cursor in its message box (#77)', () => {
  const TWO = [
    xptest({ fresh: true, title: 'First' }),
    xptest({ fresh: true, title: 'Second', sessionId: 'other-session' }),
  ];
  const wm: { api?: WindowManagerApi } = {};
  function Grab() {
    const api = useWindowManager();
    useEffect(() => {
      wm.api = api;
    });
    return null;
  }
  function api(): WindowManagerApi {
    if (!wm.api) throw new Error('no window manager');
    return wm.api;
  }
  function idOf(title: string): string {
    const win = api().state.windows.find((w) => w.title === title);
    if (!win) throw new Error(`no window ${title}`);
    return win.id;
  }
  const dispatch = (action: WmAction) => act(() => api().dispatch(action));
  const boxOf = (win: HTMLElement) => within(win).getByRole('textbox', { name: 'Message xptest' });
  const inactive = (win: HTMLElement) => win.classList.contains('wm-window--inactive');

  /** First and Second open; Second is in front with the cursor in its box. */
  async function twoChats(opts: Parameters<typeof fakeBridge>[0] = {}) {
    const bridge = fakeBridge(opts);
    render(
      <ErrorDialogProvider>
        <WindowManager apps={apps}>
          <Open chats={TWO} />
          <Grab />
        </WindowManager>
      </ErrorDialogProvider>,
    );
    await tick();
    const first = windowOf('First - xptest');
    const second = windowOf('Second - xptest');
    expect(inactive(first)).toBe(true);
    expect(document.activeElement).toBe(boxOf(second));
    return { ...bridge, first, second };
  }

  afterEach(() => {
    document.getSelection()?.removeAllRanges();
  });

  it('Go to chat, the taskbar, restoring and opening the chat again', async () => {
    const { first, second } = await twoChats();
    // "Go to chat" (assistant, Chats) = the window manager's focus.
    dispatch({ type: 'focus', id: idOf('First') });
    expect(document.activeElement).toBe(boxOf(first));
    dispatch({ type: 'taskbarClick', id: idOf('Second') });
    expect(document.activeElement).toBe(boxOf(second));
    // Minimised: the window below comes to the front, ready to type.
    fireEvent.click(within(second).getByRole('button', { name: 'Minimize' }));
    expect(document.activeElement).toBe(boxOf(first));
    // Restored from the taskbar.
    dispatch({ type: 'taskbarClick', id: idOf('Second') });
    expect(second.hidden).toBe(false);
    expect(document.activeElement).toBe(boxOf(second));
    // Opening the same chat again (agent window, Needs you) brings its window to the front.
    act(() => openChatWindow(api().openApp, TWO[0] as ChatToOpen));
    expect(document.activeElement).toBe(boxOf(first));
  });

  it('a click on the title bar of an inactive chat', async () => {
    const { first } = await twoChats();
    fireEvent.pointerDown(within(first).getByRole('heading'));
    expect(inactive(first)).toBe(false);
    expect(document.activeElement).toBe(boxOf(first));
  });

  it('a click in the history: the cursor moves on the click, not on the press', async () => {
    const { first } = await twoChats();
    await hermesSends(streamTurn.events);
    const msg = log(first).querySelector('.chat-msg');
    if (!msg) throw new Error('no message');
    fireEvent.pointerDown(msg);
    expect(inactive(first)).toBe(false);
    // Nothing moves on the press, so a drag selection can start (WebKit).
    expect(document.activeElement).not.toBe(boxOf(first));
    fireEvent.click(msg);
    expect(document.activeElement).toBe(boxOf(first));
  });

  it('a drag selection in the history stays: no focus move while text is selected', async () => {
    const { first } = await twoChats();
    await hermesSends(streamTurn.events);
    const msg = log(first).querySelector('.chat-msg');
    if (!msg) throw new Error('no message');
    fireEvent.pointerDown(msg);
    document.getSelection()?.selectAllChildren(msg);
    fireEvent.click(msg);
    expect(document.activeElement).not.toBe(boxOf(first));
    expect(document.getSelection()?.toString()).toContain('Streaming works.');
  });

  it('one click on an approval button of an inactive chat answers; focus stays off the box', async () => {
    const { first, calls } = await twoChats();
    await hermesSends(permTurn.events);
    const deny = within(log(first)).getByRole('button', { name: 'Deny' });
    fireEvent.pointerDown(deny);
    expect(document.activeElement).not.toBe(boxOf(first));
    fireEvent.click(deny);
    await tick();
    expect(calls.filter((c) => c.cmd === 'acp_answer_permission')).toHaveLength(1);
    expect(log(first).querySelector('.chat-approval')?.textContent).toContain('You answered: Deny');
    expect(document.activeElement).not.toBe(boxOf(first));
  });

  it('an open dialog keeps focus when the chat comes to the front', async () => {
    const { second } = await twoChats({
      failPrompt: { kind: 'acp', command: 'session/prompt', message: 'nope', output: '' },
    });
    const box = boxOf(second);
    fireEvent.change(box, { target: { value: 'hi' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
    dispatch({ type: 'focus', id: idOf('First') });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});

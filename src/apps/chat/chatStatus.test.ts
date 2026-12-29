import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AcpPayload } from '../../hermes/acp';
import { THIS_MAC } from '../../hermes/bridge';
import { ChatSession, type Agent, type Status } from './chatSession';
import { lastMessageAt, lastMessageText, statusText } from './chatStatus';

afterEach(() => {
  vi.useRealTimers();
});

const US = { locales: 'en-US', timeZone: 'UTC' };
// 2026-12-29 15:35 UTC
const AT = Date.UTC(2026, 11, 29, 15, 35);

const idle: Status = {
  phase: 'ready',
  replying: 0,
  waiting: 0,
  stopping: false,
  title: null,
  ended: null,
  turns: 0,
  stopReason: null,
  failure: null,
  loadError: null,
  lastMessageAt: null,
};

describe('chat status bar (#138, Windows Messenger 4.7)', () => {
  it('writes Messenger’s line in the given locale formats', () => {
    expect(lastMessageText(AT, US)).toBe('Last message received at 3:35 PM on 12/29/2026.');
    expect(lastMessageText(AT, { locales: 'en-GB', timeZone: 'UTC' })).toBe(
      'Last message received at 15:35 on 29/12/2026.',
    );
    expect(lastMessageText(null)).toBe('');
  });

  it('time source: the last live agent message, else Hermes’s last_active, else nothing', () => {
    expect(lastMessageAt({ ...idle, lastMessageAt: AT }, 1_000)).toBe(AT);
    expect(lastMessageAt(idle, AT / 1000)).toBe(AT);
    expect(lastMessageAt(idle, null)).toBeNull();
    // Never a time of our own: nothing known = an empty bar.
    expect(statusText(idle, null, US)).toBe('');
    expect(statusText(idle, AT / 1000, US)).toBe('Last message received at 3:35 PM on 12/29/2026.');
  });

  it('only when idle: loading, replying, waiting and ended keep their own text', () => {
    const t = AT / 1000;
    expect(statusText({ ...idle, phase: 'loading' }, t, US)).toBe('Loading…');
    expect(statusText({ ...idle, replying: 1 }, t, US)).toBe('replying…');
    expect(statusText({ ...idle, waiting: 1 }, t, US)).toBe('Waiting for your approval');
    expect(statusText({ ...idle, stopping: true, replying: 1 }, t, US)).toBe('Stopping…');
    expect(statusText({ ...idle, phase: 'ended', ended: 'Gone.' }, t, US)).toBe('Gone.');
  });
});

describe('chat session: lastMessageAt (#138)', () => {
  const SID = 's1';
  const chunk = (text: string, messageId = 'm1'): AcpPayload => ({
    connectionId: THIS_MAC,
    profile: 'xptest',
    event: { type: 'message_chunk', sessionId: SID, messageId, text },
  });

  function chat(phase: 'ready' | 'loading', prompt?: () => Promise<{ stopReason: string }>) {
    const agent = {
      loadSession: vi.fn(() => Promise.resolve({})),
      prompt: vi.fn(prompt ?? (() => Promise.resolve({ stopReason: 'end_turn' }))),
      closeSession: vi.fn(() => Promise.resolve(null)),
    };
    const session = new ChatSession(
      { connectionId: THIS_MAC, profile: 'xptest', sessionId: SID },
      agent as unknown as Agent,
      phase,
    );
    return session;
  }

  it('replayed history sets no time', async () => {
    const session = chat('loading');
    const loading = session.load('/tmp');
    session.handle(chunk('old reply'));
    await loading;
    expect(session.getStatus().lastMessageAt).toBeNull();
  });

  it('a live reply: the time its last chunk arrived, set when the turn ends', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AT);
    let end: (v: { stopReason: string }) => void = () => {};
    const session = chat('ready', () => new Promise((r) => (end = r)));
    const sent = session.send('hi');
    session.handle(chunk('Hel'));
    vi.setSystemTime(AT + 60_000);
    session.handle(chunk('lo'));
    // Not per chunk: the status bar says "replying…" meanwhile anyway.
    expect(session.getStatus().lastMessageAt).toBeNull();
    vi.setSystemTime(AT + 120_000);
    end({ stopReason: 'end_turn' });
    await sent;
    expect(session.getStatus().lastMessageAt).toBe(AT + 60_000);
  });

  it('a turn with no agent message gives no time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AT);
    const session = chat('ready');
    await session.send('nothing back');
    expect(session.getStatus().lastMessageAt).toBeNull();
  });
});

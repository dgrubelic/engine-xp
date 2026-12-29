import { describe, expect, it, vi } from 'vitest';
import type { AcpEvent, AcpPayload } from '../../hermes/acp';
import { HermesError, THIS_MAC } from '../../hermes/bridge';
import { ChatSession, type Agent } from './chatSession';
import recorded from './fixtures/acp-events.json';

// Recorded from a throwaway Hermes profile (see the fixture's "about").
const SID = recorded.sessionId;
interface Turn {
  prompt: string;
  events: AcpEvent[];
  result: { stopReason: string };
}
const [streamTurn, toolTurn, permTurn] = recorded.turns as unknown as [Turn, Turn, Turn];
const reloadEvents = recorded.reload.events as unknown as AcpEvent[];

const at = (event: AcpEvent, profile = 'xptest'): AcpPayload => ({
  connectionId: THIS_MAC,
  profile,
  event,
});

function fakeAgent(over: Partial<Record<keyof Agent, unknown>> = {}) {
  const agent = {
    open: vi.fn(),
    newSession: vi.fn(),
    listSessions: vi.fn(),
    loadSession: vi.fn(() => Promise.resolve({})),
    prompt: vi.fn(() => Promise.resolve({ stopReason: 'end_turn' })),
    cancel: vi.fn(),
    closeSession: vi.fn(() => Promise.resolve(null)),
    answerPermission: vi.fn(),
    close: vi.fn(),
    ...over,
  };
  return agent;
}

function chat(agent = fakeAgent()) {
  const session = new ChatSession(
    { connectionId: THIS_MAC, profile: 'xptest', sessionId: SID },
    agent as unknown as Agent,
    'ready',
  );
  return { session, agent };
}

const items = (s: ChatSession) => s.getOrder().map((id) => s.item(id));
const texts = (s: ChatSession) =>
  items(s).map((i) => (i && 'text' in i ? `${i.kind}: ${i.text}` : `${i?.kind}: ${i?.id}`));

describe('chat session', () => {
  it('assembles a streamed reply by messageId, replacing only that message per chunk', () => {
    const { session } = chat();
    const chunks = streamTurn.events.filter((e) => e.type === 'message_chunk');
    session.handle(at(chunks[0] as AcpEvent));
    const order = session.getOrder();
    const first = session.item(order[0] as string);
    for (const e of chunks.slice(1)) session.handle(at(e));
    // Still one message, the list of ids untouched: the transcript itself does not re-render.
    expect(session.getOrder()).toBe(order);
    expect(texts(session)).toEqual(['agent: Hello from the xp17 mock model. Streaming works. ']);
    expect(session.item(order[0] as string)).not.toBe(first);
  });

  it('a chunk changes only its own message; others keep their object', () => {
    const { session } = chat();
    for (const e of [...streamTurn.events, ...toolTurn.events]) session.handle(at(e));
    const before = items(session);
    const last = toolTurn.events.filter((e) => e.type === 'message_chunk').at(-1) as AcpEvent;
    session.handle(at(last));
    const after = items(session);
    expect(after.slice(0, -1)).toEqual(before.slice(0, -1));
    after.slice(0, -1).forEach((item, i) => expect(item).toBe(before[i]));
    expect(after.at(-1)).not.toBe(before.at(-1));
  });

  it('shows the same text twice when Hermes sends it twice (no de-dup, #13)', () => {
    const { session } = chat();
    const chunk = {
      type: 'message_chunk',
      sessionId: SID,
      messageId: 'm1',
      text: 'done ',
    } as const;
    session.handle(at(chunk));
    session.handle(at(chunk));
    expect(texts(session)).toEqual(['agent: done done ']);
  });

  it('keeps one tool card per toolCallId, updated in place', () => {
    const { session } = chat();
    for (const e of toolTurn.events) session.handle(at(e));
    const tools = items(session).filter((i) => i?.kind === 'tool');
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({
      toolCallId: 'call_t0',
      title: 'terminal: echo xp17',
      status: 'completed',
    });
    expect(JSON.stringify(tools[0])).toContain('exit_code');
    // Text before and after the card stays in order.
    expect(texts(session)).toEqual(['tool: tool:call_t0', 'agent: \n\nThe command printed xp17. ']);
  });

  it('keeps a permission request for #24 and never answers it', () => {
    const { session, agent } = chat();
    for (const e of permTurn.events) session.handle(at(e));
    expect(session.permissions).toHaveLength(1);
    expect(session.permissions[0]?.options.map((o) => o.name)).toEqual(['Allow once', 'Deny']);
    expect(session.getStatus().waiting).toBe(1);
    expect(agent.answerPermission).not.toHaveBeenCalled();
  });

  it('on restart clears the window, shows reconnecting, then the replayed history', () => {
    const { session } = chat();
    for (const e of streamTurn.events) session.handle(at(e));
    const [restarted, ...rest] = reloadEvents;
    session.handle(at(restarted as AcpEvent));
    expect(session.getOrder()).toEqual([]);
    expect(session.getStatus().phase).toBe('reconnecting');
    for (const e of rest.slice(0, -1)) session.handle(at(e));
    expect(session.getStatus().phase).toBe('reconnecting');
    session.handle(at(rest.at(-1) as AcpEvent));
    expect(session.getStatus().phase).toBe('ready');
    expect(texts(session)).toEqual([
      'user: xp17-stream hi',
      'agent: Hello from the xp17 mock model. Streaming works.',
      'user: xp17-tool please',
      'tool: tool:call_t0',
      'agent: The command printed xp17.',
      'user: xp17-perm please',
      'tool: tool:call_p0',
      'agent: done',
      'user: xp17-slow please',
      'agent: word0 word1 word2',
      'user: xp17-perm again',
      'tool: tool:call_p0_d2',
    ]);
    // The still-open approval is asked again (new generation) and kept for #24.
    expect(session.permissions.map((p) => p.generation)).toEqual([2]);
  });

  it('a failed reload ends the chat and shows Hermes’s error', () => {
    const { session } = chat();
    const onError = vi.fn();
    session.setOnError(onError);
    const failure = {
      kind: 'acp',
      command: 'session/load',
      message: 'Session not found',
      output: '',
    };
    session.handle(at({ type: 'restarted', generation: 2 }));
    session.handle(at({ type: 'reload_failed', sessionId: SID, error: failure } as AcpEvent));
    expect(session.getStatus().phase).toBe('ended');
    expect((onError.mock.calls[0]?.[0] as HermesError).failure).toEqual(failure);
  });

  it('ignores other chats and other agents', () => {
    const { session } = chat();
    const e = streamTurn.events.find((x) => x.type === 'message_chunk') as AcpEvent;
    session.handle(at({ ...e, sessionId: 'someone-else' } as AcpEvent));
    session.handle(at(e, 'writer'));
    session.handle(at({ type: 'restarted', generation: 2 }, 'writer'));
    expect(session.getOrder()).toEqual([]);
    expect(session.getStatus().phase).toBe('ready');
  });

  it('send shows the user’s words at once, prompts Hermes, and notes a reply that did not end normally', async () => {
    const agent = fakeAgent({ prompt: vi.fn(() => Promise.resolve({ stopReason: 'cancelled' })) });
    const { session } = chat(agent);
    const sent = session.send('xp17-slow please');
    expect(texts(session)).toEqual(['user: xp17-slow please']);
    expect(session.getStatus().replying).toBe(1);
    await sent;
    expect(agent.prompt).toHaveBeenCalledWith(SID, 'xp17-slow please');
    expect(texts(session)).toEqual(['user: xp17-slow please', 'note: Reply ended: cancelled']);
    expect(session.getStatus().replying).toBe(0);
  });

  it('load replays the chat through session/load; a failure goes to the error dialog', async () => {
    const failure = {
      kind: 'acp',
      command: 'session/load',
      message: 'boom',
      output: 'Hermes said',
    };
    const agent = fakeAgent({
      loadSession: vi.fn(() => Promise.reject(new HermesError(failure as never))),
    });
    const { session } = chat(agent);
    const onError = vi.fn();
    session.setOnError(onError);
    await session.load('/tmp/xp17test');
    expect(agent.loadSession).toHaveBeenCalledWith(SID, '/tmp/xp17test');
    expect(session.getStatus().phase).toBe('ended');
    expect((onError.mock.calls[0]?.[0] as HermesError).failure).toEqual(failure);
  });

  it('close sends session/close', async () => {
    const { session, agent } = chat();
    await session.close();
    expect(agent.closeSession).toHaveBeenCalledWith(SID);
  });

  it('a chat Hermes never opened (session/load failed) is not closed', async () => {
    const agent = fakeAgent({
      loadSession: vi.fn(() => Promise.reject(new HermesError({ kind: 'acp' } as never))),
    });
    const { session } = chat(agent);
    const onError = vi.fn();
    session.setOnError(onError);
    await session.load('/tmp/xp17test');
    expect(onError).toHaveBeenCalledTimes(1);
    await session.close();
    expect(agent.closeSession).not.toHaveBeenCalled();
    // Only the load failure was reported: no second error box for the close.
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('after an acp restart, close is sent only once Hermes reloaded the chat', async () => {
    const restarted: AcpEvent = { type: 'restarted', generation: 2 };
    const failed = chat();
    failed.session.handle(at(restarted));
    failed.session.handle(
      at({ type: 'reload_failed', sessionId: SID, error: { kind: 'acp' } } as unknown as AcpEvent),
    );
    await failed.session.close();
    expect(failed.agent.closeSession).not.toHaveBeenCalled();

    const reloaded = chat();
    reloaded.session.handle(at(restarted));
    reloaded.session.handle(at({ type: 'reloaded', sessionId: SID } as unknown as AcpEvent));
    await reloaded.session.close();
    expect(reloaded.agent.closeSession).toHaveBeenCalledWith(SID);
  });
});

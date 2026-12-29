import { describe, expect, it, vi } from 'vitest';
import type { AcpEvent, AcpPayload } from '../../hermes/acp';
import { HermesError, THIS_MAC } from '../../hermes/bridge';
import { ChatSession, type Agent, type ApprovalItem } from './chatSession';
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
const approvals = (s: ChatSession) =>
  items(s).filter((i): i is ApprovalItem => i?.kind === 'approval');
const texts = (s: ChatSession) =>
  items(s).map((i) =>
    i?.kind === 'approval'
      ? 'approval'
      : i && 'text' in i
        ? `${i.kind}: ${i.text}`
        : `${i?.kind}: ${i?.id}`,
  );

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

  it('turns a permission request into an open card and never answers it by itself', () => {
    const { session, agent } = chat();
    for (const e of permTurn.events) session.handle(at(e));
    expect(session.permissions).toHaveLength(1);
    const card = approvals(session)[0];
    expect(card?.state).toBe('open');
    expect(card?.answer).toBeNull();
    expect(card?.request.options.map((o) => o.name)).toEqual(['Allow once', 'Deny']);
    expect(session.getStatus().waiting).toBe(1);
    expect(agent.answerPermission).not.toHaveBeenCalled();
  });

  it('answer() sends exactly the clicked option, then the card shows it', async () => {
    const agent = fakeAgent({ answerPermission: vi.fn(() => Promise.resolve(null)) });
    const { session } = chat(agent);
    for (const e of permTurn.events) session.handle(at(e));
    const card = approvals(session)[0] as ApprovalItem;
    const sent = session.answer(card.id, 'deny');
    expect(approvals(session)[0]?.state).toBe('sending');
    await sent;
    expect(agent.answerPermission).toHaveBeenCalledTimes(1);
    expect(agent.answerPermission).toHaveBeenCalledWith(card.request, 'deny');
    expect(approvals(session)[0]).toMatchObject({ state: 'answered', answer: 'Deny' });
    expect(session.permissions).toEqual([]);
    expect(session.getStatus().waiting).toBe(0);
    // A second click (or an option Hermes never sent) sends nothing more.
    await session.answer(card.id, 'allow_once');
    expect(agent.answerPermission).toHaveBeenCalledTimes(1);
  });

  it('answer() ignores an option Hermes did not send', async () => {
    const { session, agent } = chat();
    for (const e of permTurn.events) session.handle(at(e));
    await session.answer((approvals(session)[0] as ApprovalItem).id, 'allow_always');
    expect(agent.answerPermission).not.toHaveBeenCalled();
    expect(approvals(session)[0]?.state).toBe('open');
  });

  it('a refused answer shows Hermes’s error and leaves the card open', async () => {
    const failure = { kind: 'acp', command: 'session/request_permission', message: 'gone' };
    // Tauri rejects with the Rust error value as is, not an Error.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    const agent = fakeAgent({ answerPermission: vi.fn(() => Promise.reject(failure)) });
    const { session } = chat(agent);
    const onError = vi.fn();
    session.setOnError(onError);
    for (const e of permTurn.events) session.handle(at(e));
    await session.answer((approvals(session)[0] as ApprovalItem).id, 'allow_once');
    expect(onError).toHaveBeenCalledWith(failure);
    expect(approvals(session)[0]?.state).toBe('open');
    expect(session.getStatus().waiting).toBe(1);
  });

  it('a refused answer does not revive a card Hermes dropped while it was sending', async () => {
    let refuse: (e: unknown) => void = () => {};
    let end: (r: unknown) => void = () => {};
    const agent = fakeAgent({
      prompt: vi.fn(() => new Promise((r) => (end = r))),
      answerPermission: vi.fn(() => new Promise((_, r) => (refuse = r))),
    });
    const { session } = chat(agent);
    session.setOnError(vi.fn());
    const turn = session.send('xp17-perm please');
    for (const e of permTurn.events) session.handle(at(e));
    const sent = session.answer((approvals(session)[0] as ApprovalItem).id, 'allow_once');
    end({ stopReason: 'cancelled' });
    await turn;
    expect(approvals(session)[0]?.state).toBe('gone');
    refuse({ kind: 'acp', command: 'session/request_permission', message: 'gone' });
    await sent;
    expect(approvals(session)[0]?.state).toBe('gone');
    expect(session.getStatus().waiting).toBe(0);
  });

  it('Stop reply: stopping ends with the cancelled turn, so a later turn can be stopped', async () => {
    const ends: ((r: unknown) => void)[] = [];
    const agent = fakeAgent({
      prompt: vi.fn(() => new Promise((r) => ends.push(r))),
      cancel: vi.fn(() => Promise.resolve(null)),
    });
    const { session } = chat(agent);
    const first = session.send('one');
    const second = session.send('two');
    await session.stop();
    expect(session.getStatus().stopping).toBe(true);
    await session.stop();
    expect(agent.cancel).toHaveBeenCalledTimes(1);

    ends[0]?.({ stopReason: 'cancelled' });
    await first;
    expect(session.getStatus()).toMatchObject({ replying: 1, stopping: false });
    await session.stop();
    expect(agent.cancel).toHaveBeenCalledTimes(2);

    ends[1]?.({ stopReason: 'cancelled' });
    await second;
    expect(session.getStatus()).toMatchObject({ replying: 0, stopping: false });
  });

  it('a turn that ends with the card unanswered marks it gone, nothing sent', async () => {
    let end: (r: unknown) => void = () => {};
    const agent = fakeAgent({ prompt: vi.fn(() => new Promise((r) => (end = r))) });
    const { session } = chat(agent);
    const turn = session.send('xp17-perm please');
    for (const e of permTurn.events) session.handle(at(e));
    end({ stopReason: 'cancelled' });
    await turn;
    expect(approvals(session)[0]?.state).toBe('gone');
    expect(session.getStatus().waiting).toBe(0);
    expect(agent.answerPermission).not.toHaveBeenCalled();
  });

  it('the old turn ending after a restart leaves the re-asked card open', async () => {
    let fail: (e: unknown) => void = () => {};
    const agent = fakeAgent({ prompt: vi.fn(() => new Promise((_, r) => (fail = r))) });
    const { session } = chat(agent);
    const turn = session.send('xp17-perm again');
    for (const e of reloadEvents) session.handle(at(e));
    fail({ kind: 'acp', command: 'session/prompt', message: 'acp exited' });
    await turn;
    expect(approvals(session).map((a) => [a.request.generation, a.state])).toEqual([[2, 'open']]);
    expect(session.getStatus().waiting).toBe(1);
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
      'approval',
    ]);
    // The still-open approval is asked again (new generation) as a new open card.
    expect(session.permissions.map((p) => p.generation)).toEqual([2]);
    expect(approvals(session).map((a) => a.state)).toEqual(['open']);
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

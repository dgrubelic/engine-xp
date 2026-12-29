import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it } from 'vitest';
import { acpAgent, onAcpEvent, type AcpEvent, type AcpPayload } from './acp';
import { HermesError, THIS_MAC } from './bridge';

/** `isTauri()` reads this flag, which the desktop app sets; `mockIPC` does not. */
const desktop = globalThis as { isTauri?: boolean };

afterEach(() => {
  clearMocks();
  delete desktop.isTauri;
});

function mockDesktop(handler: Parameters<typeof mockIPC>[0]) {
  desktop.isTauri = true;
  mockIPC(handler, { shouldMockEvents: true });
}

const ask: Extract<AcpEvent, { type: 'permission_request' }> = {
  type: 'permission_request',
  generation: 2,
  requestId: 0,
  sessionId: 's1',
  toolCall: { title: 'Approve edit: /tmp/xp17test/note.txt' },
  options: [
    { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
  ],
};

describe('acp client', () => {
  it('calls the acp commands with connection, profile and arguments', async () => {
    const calls: [string, unknown][] = [];
    mockDesktop((cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === 'acp_new_session') return 'local-abc';
      if (cmd === 'acp_prompt') return { stopReason: 'end_turn' };
      return null;
    });
    const agent = acpAgent(THIS_MAC, 'xptest');
    expect(await agent.newSession('/tmp/xp17test')).toBe('local-abc');
    expect((await agent.prompt('local-abc', 'hi')).stopReason).toBe('end_turn');
    await agent.listSessions();
    await agent.loadSession('local-abc', '/tmp/xp17test');
    await agent.cancel('local-abc');
    await agent.closeSession('local-abc');
    await agent.close();
    const at = { connectionId: THIS_MAC, profile: 'xptest' };
    expect(calls).toEqual([
      ['acp_new_session', { ...at, cwd: '/tmp/xp17test' }],
      ['acp_prompt', { ...at, sessionId: 'local-abc', text: 'hi' }],
      ['acp_list_sessions', { ...at, cwd: null, cursor: null }],
      ['acp_load_session', { ...at, sessionId: 'local-abc', cwd: '/tmp/xp17test' }],
      ['acp_cancel', { ...at, sessionId: 'local-abc' }],
      ['acp_close_session', { ...at, sessionId: 'local-abc' }],
      ['acp_close', at],
    ]);
  });

  it('lists one page at a time and passes the cursor through unchanged', async () => {
    const calls: [string, unknown][] = [];
    const page1 = { sessions: [{ sessionId: 'a' }], nextCursor: 'opaque/50==' };
    const page2 = { sessions: [{ sessionId: 'b' }], nextCursor: null };
    mockDesktop((cmd, args) => {
      calls.push([cmd, args]);
      return (args as { cursor: string | null }).cursor ? page2 : page1;
    });
    const agent = acpAgent(THIS_MAC, 'xptest');
    const first = await agent.listSessions('/tmp/xp17test');
    expect(first).toEqual(page1);
    expect(await agent.listSessions('/tmp/xp17test', first.nextCursor ?? undefined)).toEqual(page2);
    const at = { connectionId: THIS_MAC, profile: 'xptest', cwd: '/tmp/xp17test' };
    expect(calls).toEqual([
      ['acp_list_sessions', { ...at, cursor: null }],
      ['acp_list_sessions', { ...at, cursor: 'opaque/50==' }],
    ]);
  });

  it('answers a permission request with its generation, request id and the clicked option', async () => {
    const calls: [string, unknown][] = [];
    mockDesktop((cmd, args) => {
      calls.push([cmd, args]);
      return null;
    });
    await acpAgent(THIS_MAC, 'xptest').answerPermission(ask, 'deny');
    expect(calls).toEqual([
      [
        'acp_answer_permission',
        {
          connectionId: THIS_MAC,
          profile: 'xptest',
          generation: 2,
          requestId: 0,
          optionId: 'deny',
        },
      ],
    ]);
  });

  it('passes Hermes errors through as HermesError', async () => {
    const failure = {
      kind: 'acp',
      command: 'session/request_permission',
      message: 'This question is no longer open. If Hermes still needs an answer, it asks again.',
      output: '',
    };
    mockDesktop(() => Promise.reject(failure as unknown as Error));
    const error: unknown = await acpAgent(THIS_MAC, 'xptest')
      .answerPermission(ask, 'allow_once')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HermesError);
    expect((error as HermesError).failure).toEqual(failure);
  });

  it('delivers acp events in order, unchanged', async () => {
    mockDesktop(() => null);
    const got: AcpPayload[] = [];
    const stop = await onAcpEvent((p) => got.push(p));
    const chunk = (text: string): AcpPayload => ({
      connectionId: THIS_MAC,
      profile: 'xptest',
      event: { type: 'message_chunk', sessionId: 's1', messageId: 'm1', text },
    });
    // The same text twice stays twice: no de-dup of our own (#13).
    for (const p of [chunk('done '), chunk('done '), { ...chunk(''), event: ask }]) {
      await emit('acp', p);
    }
    stop();
    await emit('acp', chunk('after unlisten'));
    expect(got).toEqual([chunk('done '), chunk('done '), { ...chunk(''), event: ask }]);
  });

  it('does nothing in the browser', async () => {
    const stop = await onAcpEvent(() => {
      throw new Error('no events outside the desktop app');
    });
    stop();
    const error: unknown = await acpAgent(THIS_MAC, 'xptest')
      .open()
      .catch((e: unknown) => e);
    expect((error as HermesError).failure.kind).toBe('no_desktop');
  });
});

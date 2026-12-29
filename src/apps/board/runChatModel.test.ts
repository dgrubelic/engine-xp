import { describe, expect, it } from 'vitest';
import type { ExportMessage } from '../../hermes/board';
import { task } from './fixtures/bigBoard';
import { admitted, detail, run } from './fixtures/taskDetail';
import { chatChoices, defaultChat } from './paneModel';
import { viewItems } from './runChatModel';

const msg = (over: Partial<ExportMessage>): ExportMessage => ({
  role: 'assistant',
  content: null,
  toolCalls: [],
  toolName: null,
  toolCallId: null,
  timestamp: null,
  ...over,
});

describe('run viewer lines (#94)', () => {
  it('user and agent text, a card per tool call with its result, other roles left out', () => {
    const items = viewItems(
      {
        title: null,
        cwd: null,
        endedAt: null,
        messages: [
          msg({ role: 'system', content: 'You are a worker' }),
          msg({ role: 'user', content: '\n\nWork the task' }),
          msg({ toolCalls: [{ id: 'c1', name: 'read_file', arguments: '{"path":"a.txt"}' }] }),
          msg({ role: 'tool', toolCallId: 'c1', toolName: 'read_file', content: 'hello' }),
          msg({ role: 'tool', toolCallId: 'gone', toolName: 'terminal', content: 'orphan' }),
          msg({ toolCalls: [{ id: 'c2', name: 'terminal', arguments: 'not json' }] }),
          msg({ content: 'Done so far.' }),
        ],
      },
      'coder',
    );
    expect(items.map((i) => (i.kind === 'said' ? `${i.who}: ${i.text}` : `[${i.title}]`))).toEqual([
      'Guest: Work the task',
      '[read_file]',
      '[terminal]',
      '[terminal]',
      'coder: Done so far.',
    ]);
    const [, read, orphan, running] = items;
    expect(read).toMatchObject({ done: true, details: '{\n  "path": "a.txt"\n}\n\nhello' });
    expect(orphan).toMatchObject({ done: true, details: 'orphan' });
    // No result stored yet: the call is still going.
    expect(running).toMatchObject({ done: false, details: 'not json' });
  });
});

describe('Open chat choices (#94)', () => {
  const t = task(9, { status: 'running', assignee: 'coder' });

  it('a chat id Hermes would not make is treated as no chat (never reaches argv)', () => {
    const choices = chatChoices(detail(t, { runs: [run(1)], events: [admitted(1, '--all')] }), []);
    expect(choices).toEqual([
      expect.objectContaining({
        label: 'Run 1 (completed): no chat for this run',
        sessionId: null,
      }),
    ]);
    expect(defaultChat(choices)).toBeNull();
  });

  it('the chat it was made in is offered only when the desktop knows it', () => {
    const d = detail({ ...t, session_id: 'local-made-here' }, { runs: [] });
    expect(chatChoices(d, [])).toEqual([]);
    const known = [{ id: 'local-made-here', profile: 'pm', title: null, cwd: null, source: 'cli' }];
    expect(chatChoices(d, known)).toEqual([
      expect.objectContaining({ label: 'Chat it was created in', profile: 'pm', run: 0 }),
    ]);
  });

  it('the main part opens the newest run that has a chat', () => {
    const d = detail(t, {
      runs: [run(1), run(2, { outcome: 'crashed' })],
      events: [admitted(1, 'local-one')],
    });
    expect(defaultChat(chatChoices(d, []))).toMatchObject({ sessionId: 'local-one', run: 1 });
  });
});

/**
 * Pure parts of the Board's run viewer (#94): one exported chat (`sessions export
 * --session-id`, the Rust `ChatExport`) as the lines the viewer draws, in the chat window's
 * own form: "<name> says:" lines and one card per tool call. Hermes's text stays word for word.
 */
import type { ChatExport } from '../../hermes/board';
import { THIS_MAC } from '../../hermes/bridge';
import type { OpenOptions } from '../../wm/context';

export const RUN_CHAT_APP = 'board-run-chat';

/** The user's name in chats (as in the chat window and on the welcome tile). */
export const USER_NAME = 'Guest';

export type ViewItem =
  | { kind: 'said'; key: string; who: string; side: 'user' | 'agent'; text: string }
  | {
      kind: 'tool';
      key: string;
      title: string;
      /** The arguments, then (once Hermes stored it) the result. */
      details: string;
      done: boolean;
    };

/** A JSON text pretty-printed; anything else as it came. */
function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** The chat's lines in Hermes's order: user and assistant text, one card per tool call (its
 * result joined to it by `tool_call_id`). System and other roles are not shown. */
export function viewItems(chat: ChatExport, profile: string): ViewItem[] {
  const items: ViewItem[] = [];
  const calls = new Map<string, Extract<ViewItem, { kind: 'tool' }>>();
  chat.messages.forEach((m, i) => {
    const text = (m.content ?? '').replace(/^\n+/, '');
    if (m.role === 'user' && text !== '') {
      items.push({ kind: 'said', key: `m${i}`, who: USER_NAME, side: 'user', text });
    } else if (m.role === 'assistant') {
      if (text !== '')
        items.push({ kind: 'said', key: `m${i}`, who: profile, side: 'agent', text });
      m.toolCalls.forEach((c, j) => {
        const card = {
          kind: 'tool' as const,
          key: `m${i}c${j}`,
          title: c.name ?? c.id ?? 'tool',
          details: c.arguments ? pretty(c.arguments) : '',
          done: false,
        };
        items.push(card);
        if (c.id) calls.set(c.id, card);
      });
    } else if (m.role === 'tool') {
      const card = m.toolCallId ? calls.get(m.toolCallId) : undefined;
      const result = m.content ?? '';
      if (card) {
        card.details = card.details ? `${card.details}\n\n${result}` : result;
        card.done = true;
      } else {
        items.push({
          kind: 'tool',
          key: `m${i}`,
          title: m.toolName ?? 'tool',
          details: result,
          done: true,
        });
      }
    }
  });
  return items;
}

export interface RunChatToOpen {
  profile: string;
  sessionId: string;
  /** The board task (`t_…`) the run belongs to. */
  task: string;
  /** "Run N" of that task. */
  run: number;
  /** The task's title: the window title until Hermes's chat title is read. */
  title: string;
}

/** `openApp` options of the run viewer: one window per chat. */
export function runChatWindow(chat: RunChatToOpen): OpenOptions {
  return {
    title: chat.title,
    titleTail: ` · ${chat.profile}`,
    key: `${THIS_MAC}/${chat.profile}/${chat.sessionId}/watch`,
    params: {
      profile: chat.profile,
      sessionId: chat.sessionId,
      task: chat.task,
      run: String(chat.run),
    },
  };
}

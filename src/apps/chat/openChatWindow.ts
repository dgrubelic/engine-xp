import { THIS_MAC } from '../../hermes/bridge';
import type { OpenOptions } from '../../wm/context';

export const CHAT_APP = 'chat';

/** Window title of a chat: chat title, then the agent, in XP's "Document - Application" form
 * ("New chat - coder", #96). The agent part is the window's title tail, so a long chat title
 * shortens and the agent stays visible. */
export function chatTitleTail(profile: string): string {
  return ` - ${profile}`;
}

export interface ChatToOpen {
  profile: string;
  sessionId: string;
  title: string;
  /** For `session/load`; the home folder when Hermes has none. */
  cwd: string | null;
  /** Project folder name, or "No project". */
  place: string;
  /** Hermes's session source (`cli`, `telegram`, `local`, ...). */
  source?: string | null;
  /** Just made with `session/new`: nothing to replay. */
  fresh?: boolean;
  /** Opened from the Board (#94): the board task (`t_…`) its "board task" chip links back to. */
  task?: string;
}

/** Opens (or focuses) the chat's own window: one window per chat (#23). */
export function openChatWindow(
  openApp: (appId: string, options?: OpenOptions) => void,
  chat: ChatToOpen,
): void {
  openApp(CHAT_APP, {
    title: chat.title,
    titleTail: chatTitleTail(chat.profile),
    key: `${THIS_MAC}/${chat.profile}/${chat.sessionId}`,
    params: {
      profile: chat.profile,
      sessionId: chat.sessionId,
      place: chat.place,
      ...(chat.cwd ? { cwd: chat.cwd } : {}),
      ...(chat.source ? { source: chat.source } : {}),
      ...(chat.fresh ? { fresh: '1' } : {}),
      ...(chat.task ? { task: chat.task } : {}),
    },
  });
}

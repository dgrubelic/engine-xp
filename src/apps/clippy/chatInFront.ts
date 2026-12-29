import type { WmState } from '../../wm/windowStore';
import { CHAT_APP } from '../chat/openChatWindow';

/**
 * The user is looking at this chat (#58): the app is in front, and the chat's window is open,
 * the active window and not minimised. Clippy keeps quiet about such a chat (no balloon, no
 * macOS notification); the log still has it. No chat key (board tasks): never in front.
 */
export function chatInFront(
  chatKey: string | undefined,
  wm: Pick<WmState, 'windows' | 'activeId'>,
  appInFront: boolean,
): boolean {
  if (!appInFront || chatKey === undefined || wm.activeId === null) return false;
  const win = wm.windows.find((w) => w.appId === CHAT_APP && w.key === chatKey);
  return win !== undefined && win.id === wm.activeId && !win.minimized;
}

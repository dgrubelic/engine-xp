import { createContext, useCallback, useContext } from 'react';
import type { Chat } from '../../hermes/projects';
import { useWindowManager, type WindowManagerApi } from '../../wm/context';

/** XP's Delete key on a selected chat: the Mac's forward delete (⌦, fn+delete), plus Finder's
 * ⌘⌫ (a Mac laptop has no ⌦ key; plain ⌫ stays Explorer's "Up"). */
export function isDeleteKey(e: {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): boolean {
  if (e.altKey || e.ctrlKey || e.shiftKey) return false;
  return e.key === 'Delete' ? !e.metaKey : e.key === 'Backspace' && e.metaKey;
}

/** Marks a chat row in a list (`data-chat-row=""` on the row element), so focus can move to
 * its neighbour after a delete (#131). */
export const CHAT_ROW_ATTR = 'data-chat-row';

/**
 * Starts Delete for one chat: an error box, or Confirm Chat Delete (#131). `from` = where focus
 * goes back after No / Esc / Close: the chat's row (marked with `CHAT_ROW_ATTR`) or the chat
 * window's message box, never the menu item that opened it (that one is gone by then).
 */
export type AskDelete = (chat: Chat, wm: WindowManagerApi, from?: HTMLElement | null) => void;

export const DeleteChatContext = createContext<AskDelete | null>(null);

/**
 * Delete… for a chat row or a chat window: `askDelete(chat, from)` opens the confirm dialog (or
 * an error box). Null without `<DeleteChatProvider>` (single-window tests): callers then show
 * no Delete entry at all, never a dead one.
 */
export function useDeleteChat(): ((chat: Chat, from?: HTMLElement | null) => void) | null {
  const ask = useContext(DeleteChatContext);
  const wm = useWindowManager();
  const run = useCallback(
    (chat: Chat, from?: HTMLElement | null) => ask?.(chat, wm, from),
    [ask, wm],
  );
  return ask ? run : null;
}

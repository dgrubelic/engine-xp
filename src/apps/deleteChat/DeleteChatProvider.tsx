import { useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { NoticeError } from '../../hermes/errorText';
import { deleteChat, type Chat } from '../../hermes/projects';
import { ProjectsContext } from '../../hermes/projectsContext';
import type { WindowManagerApi } from '../../wm/context';
import { chatActivity, chatEnded } from '../chat/openChats';
import { CHAT_APP } from '../chat/openChatWindow';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog';
import { CHAT_ROW_ATTR, DeleteChatContext } from './deleteChatContext';
import {
  busyText,
  compressedText,
  COMPRESSED_TITLE,
  confirmLines,
  ERROR_TITLE,
} from './deleteChatText';

interface Asking {
  chat: Chat;
  wm: WindowManagerApi;
  lines: string[];
  /** Where focus goes back to: the chat's row, or the chat window's message box. */
  from: HTMLElement | null;
}

/**
 * Delete chat for the whole desktop (#131), between `ProjectsProvider` and the window manager:
 * every chat list and chat window asks here (`useDeleteChat`), so there is one dialog and one
 * path to `hermes sessions delete`.
 *
 * - A compressed chat (several Hermes rows): the XP error box, no call. Hermes's CLI deletes
 *   one row only and the rest would come back as a chat; we never clean up ourselves.
 * - A turn running or an approval waiting in the chat's open window: the XP error box, no call.
 * - Otherwise Confirm Chat Delete. Only Yes goes on: an open window is closed first (its ACP
 *   session ends), then Hermes deletes, once. Hermes's refusal or error is shown word for word.
 * - The projects snapshot (every list, and with it Clippy's items for that chat) is read again
 *   right after, whatever Hermes answered. If the row is gone, focus moves to the next row in
 *   its list, or the previous one if it was the last (XP Explorer).
 */
export function DeleteChatProvider({ children }: { children: ReactNode }) {
  const showError = useShowError();
  const projects = useContext(ProjectsContext);
  const [asking, setAsking] = useState<Asking | null>(null);
  // The one Yes that counts: a second press (double-click, Enter + click) finds it taken.
  const pending = useRef<Asking | null>(null);

  const ask = useCallback(
    (chat: Chat, wm: WindowManagerApi, from?: HTMLElement | null) => {
      if (pending.current) return;
      if (chat.compressed) {
        showError(new NoticeError(compressedText(chat)), {
          title: COMPRESSED_TITLE,
          returnTo: from,
        });
        return;
      }
      const activity = chatActivity({
        connectionId: THIS_MAC,
        profile: chat.profile,
        sessionId: chat.id,
      });
      if (activity === 'busy') {
        showError(new NoticeError(busyText(chat)), { title: ERROR_TITLE, returnTo: from });
        return;
      }
      const next = { chat, wm, lines: confirmLines(chat, activity === 'idle'), from: from ?? null };
      pending.current = next;
      setAsking(next);
    },
    [showError],
  );

  const no = useCallback(() => {
    pending.current = null;
    setAsking(null);
  }, []);

  const yes = useCallback(() => {
    const now = pending.current;
    if (!now) return;
    pending.current = null;
    setAsking(null);
    void run(now);

    async function run({ chat, wm, from }: Asking) {
      const target = { connectionId: THIS_MAC, profile: chat.profile, sessionId: chat.id };
      // The chat may have started working while the dialog was up.
      const activity = chatActivity(target);
      if (activity === 'busy') {
        showError(new NoticeError(busyText(chat)), { title: ERROR_TITLE, returnTo: from });
        return;
      }
      const after = neighbours(from);
      try {
        if (activity === 'idle') {
          const key = `${target.connectionId}/${target.profile}/${target.sessionId}`;
          const win = wm.state.windows.find((w) => w.appId === CHAT_APP && w.key === key);
          if (win) wm.dispatch({ type: 'close', id: win.id });
          await chatEnded(target);
        }
        await deleteChat(THIS_MAC, chat);
      } catch (e) {
        showError(e, { title: ERROR_TITLE });
      }
      await projects?.refresh();
      // The lists re-render from the store; move focus once they have.
      setTimeout(() => {
        if (from?.isConnected) return;
        after.find((el) => el.isConnected)?.focus();
      }, 0);
    }
  }, [showError, projects]);

  return (
    <DeleteChatContext value={ask}>
      {children}
      {asking && (
        <ConfirmDeleteDialog lines={asking.lines} returnTo={asking.from} onYes={yes} onNo={no} />
      )}
    </DeleteChatContext>
  );
}

/** XP Explorer after a delete: the next row in the same list first, then the previous one. */
function neighbours(row: HTMLElement | null): HTMLElement[] {
  if (!row?.hasAttribute(CHAT_ROW_ATTR)) return [];
  const list = row.closest('.wm-window') ?? row.ownerDocument;
  const rows = [...list.querySelectorAll<HTMLElement>(`[${CHAT_ROW_ATTR}]`)];
  const at = rows.indexOf(row);
  if (at < 0) return [];
  return [...rows.slice(at + 1), ...rows.slice(0, at).reverse()];
}

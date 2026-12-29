import { useMemo, useSyncExternalStore } from 'react';
import { THIS_MAC, type Profile } from '../../hermes/bridge';
import type { ShowError } from '../../hermes/errorContext';
import { toErrorText } from '../../hermes/errorText';
import { useWindowManager } from '../../wm/context';
import {
  openApprovals,
  openErrors,
  subscribePendingApprovals,
  type OpenApproval,
} from '../chat/openChats';
import { CHAT_APP } from '../chat/openChatWindow';
import {
  approvalItems,
  blockedItems,
  errorItems,
  type BoardTask,
  type NeedsYouItem,
} from './contacts';
import { useBoard } from './useBoard';

export interface NeedsYou {
  /** The shared Hermes board (null until its first answer). */
  board: BoardTask[] | null;
  /** Approvals of this connection waiting in an open chat window. */
  approvals: readonly OpenApproval[];
  /** Everything waiting for the user, oldest kind first: approvals and questions, Hermes
   * errors, blocked board tasks. The Chats box and Clippy's Waiting tab show this list. */
  items: readonly NeedsYouItem[];
  /** Brings the chat window with that key to the front (and out of the taskbar). */
  goToChat: (chatKey: string) => void;
}

/** What "Hermes error" shows: Hermes's own words, else our one-line summary. */
function errorLine(error: unknown): string {
  const text = toErrorText(error);
  return text.hermes.trim() !== '' ? text.hermes.trim() : text.summary;
}

/**
 * Everything waiting for the user on This Mac, from the data #24 and #25 already keep: open
 * approval cards and Hermes failures of open chats (`openChats`), plus blocked tasks of the
 * shared board read. `profiles` = the known profiles (blocked tasks of others are left out);
 * null while unknown, then no blocked tasks are listed yet.
 */
export function useNeedsYou(profiles: readonly Profile[] | null, showError: ShowError): NeedsYou {
  const { state: wm, dispatch } = useWindowManager();
  const board = useBoard(THIS_MAC, showError);
  const allApprovals = useSyncExternalStore(subscribePendingApprovals, openApprovals);
  const allErrors = useSyncExternalStore(subscribePendingApprovals, openErrors);
  const approvals = useMemo(
    () => allApprovals.filter((a) => a.target.connectionId === THIS_MAC),
    [allApprovals],
  );
  const chatWindows = wm.windows.filter((w) => w.appId === CHAT_APP);
  const where = (profile: string, sessionId: string) => {
    const chatKey = `${THIS_MAC}/${profile}/${sessionId}`;
    const chat = chatWindows.find((w) => w.key === chatKey)?.title ?? 'a chat';
    return { chatKey, chat };
  };
  const items: NeedsYouItem[] = [
    ...approvalItems(
      approvals.map((a) => ({
        id: a.id,
        profile: a.target.profile,
        asks: a.asks,
        question: a.question,
        ...(a.call !== undefined ? { call: a.call } : {}),
        ...where(a.target.profile, a.target.sessionId),
      })),
    ),
    ...errorItems(
      allErrors
        .filter((e) => e.target.connectionId === THIS_MAC)
        .map((e) => ({
          id: e.id,
          profile: e.target.profile,
          text: errorLine(e.error),
          ...where(e.target.profile, e.target.sessionId),
        })),
    ),
    ...(board && profiles ? blockedItems(board, profiles) : []),
  ];

  function goToChat(chatKey: string) {
    const win = chatWindows.find((w) => w.key === chatKey);
    if (win) dispatch({ type: 'focus', id: win.id });
  }

  return { board, approvals, items, goToChat };
}

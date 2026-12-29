/**
 * The words of Delete chat (#131), held against XP's "Confirm File Delete" and its
 * "Error Deleting File or Folder" box. Pure, so the tests can pin them.
 */
import type { Chat } from '../../hermes/projects';

export const CONFIRM_TITLE = 'Confirm Chat Delete';
export const ERROR_TITLE = 'Error Deleting Chat';
export const COMPRESSED_TITLE = 'Cannot Delete Chat';

/** The chat's shown title (as in every list). */
export const shownTitle = (chat: Chat): string => chat.title ?? 'Untitled chat';

/** The dialog's lines: the question first, then what else happens, then "cannot be undone". */
export function confirmLines(chat: Chat, windowOpen: boolean): string[] {
  return [
    `Are you sure you want to permanently delete the chat '${shownTitle(chat)}' with the agent '${chat.profile}'?`,
    ...(chat.pinned ? ['This chat is pinned.'] : []),
    ...(windowOpen ? ['Its window will be closed.'] : []),
    'This cannot be undone.',
  ];
}

/** A turn runs (or an approval waits) in the chat's open window: no Hermes call at all. */
export function busyText(chat: Chat): string {
  return (
    `Cannot delete '${shownTitle(chat)}': the agent is still working in this chat. ` +
    'Stop it or wait until it finishes, then try again.'
  );
}

/** A compression chain: Hermes 1.1.0's CLI delete would remove one part and bring the rest back
 * as a chat. No Hermes call, and no cleanup of our own (we are a shell). */
export function compressedText(chat: Chat): string {
  return (
    `Cannot delete '${shownTitle(chat)}': Hermes compressed it into several parts ` +
    'and cannot delete them all at once yet.'
  );
}

import type { Status } from './chatSession';

/** How dates and times are written; the app passes nothing (the Mac's own formats). */
export interface DateFormat {
  locales?: string | string[];
  timeZone?: string;
}

/**
 * Windows Messenger 4.7's idle status line (#138): "Last message received at 3:35 PM on
 * 12/29/2026." in the Mac's own time and date formats. `null` = no known time: no line.
 */
export function lastMessageText(at: number | null, format: DateFormat = {}): string {
  if (at === null || !Number.isFinite(at)) return '';
  const date = new Date(at);
  const zone = format.timeZone ? { timeZone: format.timeZone } : {};
  const time = date.toLocaleTimeString(format.locales ?? [], {
    hour: 'numeric',
    minute: '2-digit',
    ...zone,
  });
  const day = date.toLocaleDateString(format.locales ?? [], zone);
  return `Last message received at ${time} on ${day}.`;
}

/**
 * When the last message came, for the idle line: the last agent message that arrived in this
 * window, else Hermes's own `last_active` for the chat (unix seconds, from the session list),
 * else nothing. Never a time of our own (shell rule).
 */
export function lastMessageAt(status: Status, lastActive: number | null): number | null {
  if (status.lastMessageAt !== null) return status.lastMessageAt;
  return lastActive === null ? null : lastActive * 1000;
}

/** The chat window's status bar text. */
export function statusText(
  s: Status,
  lastActive: number | null = null,
  format: DateFormat = {},
): string {
  if (s.phase === 'loading') return 'Loading…';
  if (s.phase === 'reconnecting') return 'Reconnecting…';
  if (s.phase === 'ended') return s.ended ?? '';
  if (s.stopping) return 'Stopping…';
  if (s.waiting > 0) return 'Waiting for your approval';
  if (s.replying > 0) return 'replying…';
  return lastMessageText(lastMessageAt(s, lastActive), format);
}

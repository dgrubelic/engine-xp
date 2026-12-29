/**
 * Wingy's log as plain data (#31): one line per thing that happened, newest first. Board
 * lines come from Hermes's own records (`kanban list --json` + `kanban runs --json`), with
 * Hermes's summary line word for word, so they are rebuilt the same after a restart. Lines
 * about chats opened in this app (a reply finished, a question, an error) are kept only while
 * the app runs: Hermes keeps no record the app could read them back from. No AI summary.
 */
import type { BoardRun } from '../../hermes/board';
import type { BoardTask, NeedsYouItem } from '../chats/contacts';

/** How many recent board tasks the log reads runs for on start (one `kanban runs` each). */
export const LOG_TASKS = 15;

export interface LogEntry {
  /** `run:<task>/<n>` for board runs; `chat:<…>` / `need:<item id>` for this app's lines. */
  id: string;
  /** Epoch milliseconds. */
  at: number;
  profile: string;
  /** e.g. `board task “Rotate logs” · completed`. */
  text: string;
  /** Hermes's own summary line (or its error line), word for word. */
  summary?: { label: string; text: string };
  /** Board task id, for runs. */
  taskId?: string;
  chatKey?: string;
  chat?: string;
}

/** An agent's name in a sentence (#168): Hermes's first agent is called `default`, so a bare
 * name ("default asks for your approval.") reads as nonsense. */
export const agentLabel = (profile: string) => `Agent '${profile}'`;

/** Who a log line is about, as shown: Hermes's own lines and runs without a profile ('—')
 * stay as they are; a profile is named as an agent. */
export const logWho = (profile: string) =>
  profile === 'Hermes' || profile === '—' ? profile : agentLabel(profile);

const seconds = (s: number | null | undefined) => (typeof s === 'number' ? s : 0);

/** The board tasks that ever ran, most recent first (finished, else started), at most
 * `LOG_TASKS`. */
export function logTasks(board: readonly BoardTask[]): BoardTask[] {
  const when = (t: BoardTask) => Math.max(seconds(t.completed_at), seconds(t.started_at));
  return board
    .filter((t) => when(t) > 0)
    .sort((a, b) => when(b) - when(a))
    .slice(0, LOG_TASKS);
}

/** First line of a Hermes text, unchanged (as `hermes kanban runs` prints it). */
export const firstLine = (text: string) => text.split('\n')[0] ?? '';

/** One line per ENDED run of a task: who, when, outcome, Hermes's summary line. */
export function runEntries(
  task: Pick<BoardTask, 'id' | 'title' | 'assignee'>,
  runs: readonly BoardRun[],
) {
  return runs.flatMap((run, i): LogEntry[] => {
    if (typeof run.ended_at !== 'number') return [];
    const summary =
      run.summary !== null && run.summary !== ''
        ? { label: 'Hermes summary', text: firstLine(run.summary) }
        : run.error !== null && run.error !== ''
          ? { label: 'Hermes error', text: firstLine(run.error) }
          : undefined;
    return [
      {
        id: `run:${task.id}/${run.id ?? i}`,
        at: run.ended_at * 1000,
        profile: run.profile ?? task.assignee ?? '—',
        text: `board task “${task.title}” · ${run.outcome ?? run.status ?? 'ended'}`,
        ...(summary ? { summary } : {}),
        taskId: task.id,
      },
    ];
  });
}

/** The log line for a Needs-you item when it is announced (approvals, questions and errors
 * of open chats; blocked tasks show up through their runs instead). */
export function needEntry(item: NeedsYouItem, at: number): LogEntry | null {
  if (item.kind === 'task') return null;
  const where = item.chat !== undefined ? ` in “${item.chat}”` : '';
  const text =
    item.kind === 'error'
      ? `Hermes error${where}`
      : item.kind === 'question'
        ? `asks a question${where}`
        : `asks for approval${where}`;
  return {
    id: `need:${item.id}`,
    at,
    profile: item.profile,
    text,
    summary:
      item.kind === 'error'
        ? { label: 'Hermes', text: firstLine(item.detail) }
        : { label: 'Asks', text: item.title.replace(/^asks: /, '') },
    ...(item.chatKey !== undefined ? { chatKey: item.chatKey } : {}),
    ...(item.chat !== undefined ? { chat: item.chat } : {}),
  };
}

/** Newest first; a later line with the same id replaces the earlier one. */
export function sortLog(entries: Iterable<LogEntry>): LogEntry[] {
  const byId = new Map<string, LogEntry>();
  for (const e of entries) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}

/** `10:44` today, `Yest.` yesterday, else a short date (the user's locale). */
export function timeLabel(at: number, now: number = Date.now()): string {
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(now)) {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (day(at) === day(now - 86_400_000)) return 'Yest.';
  return new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** What "Copy list" puts on the clipboard: the lines as shown, one per line. */
export function logText(entries: readonly LogEntry[], now: number = Date.now()): string {
  return entries
    .map((e) => {
      const summary = e.summary ? ` — ${e.summary.label}: “${e.summary.text}”` : '';
      return `${timeLabel(e.at, now)}  ${logWho(e.profile)} ${e.text}${summary}`;
    })
    .join('\n');
}

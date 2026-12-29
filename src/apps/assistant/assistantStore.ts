/**
 * What Wingy knows while the app runs (#31): the log and the balloons still to show. One
 * store for the desktop figure and the Waiting / Log
 * window. Restarting the app starts it empty; the board part of the log is then read from
 * Hermes again (`AssistantAgent`).
 *
 * Each Needs-you item is announced once (by its id), even if it disappears and comes back,
 * and never again after a reload or restart: the item's `once` key (and a board task's
 * finished run) is kept in the webview's localStorage, the newest `ANNOUNCED_MAX` of them.
 * Wingy never answers anything: a balloon only leads to the chat or to Board (#95).
 */
import type { BoardRun } from '../../hermes/board';
import type { BoardTask, NeedsYouItem } from '../chats/contacts';
import { agentLabel, needEntry, runEntries, sortLog, type LogEntry } from './assistantLog';

export interface Balloon {
  /** The Needs-you item id, or `finished:<…>`. */
  id: string;
  kind: 'needs' | 'finished';
  /** e.g. "coder asks a question." */
  headline: string;
  /** Hermes's words: what is asked, its error, the task title and summary. */
  text: string;
  chatKey?: string;
  chat?: string;
  /** A blocked board task: "Show task" opens it in Board (#95). */
  taskId?: string;
}

export interface AssistantState {
  log: readonly LogEntry[];
  /** The first board read for the log has finished (or failed). */
  logReady: boolean;
  /** Oldest first; the first one is on screen. */
  balloons: readonly Balloon[];
}

/** The localStorage key with what was announced (a JSON array of `once` keys). */
export const ANNOUNCED_KEY = 'engine-xp.assistant.announced';
/** The same list under the assistant's old name (before #148): read when the new key is
 * missing, deleted on the next write, so nothing is announced twice after the rename. */
export const OLD_ANNOUNCED_KEY = 'engine-xp.clippy.announced';
/** How many announced keys are kept (the newest). */
export const ANNOUNCED_MAX = 500;

/** A stored key of the current shape: a prefix and ids only, one line. Older approval keys
 * also held what Hermes asked (after a newline); those are dropped. */
const KEY_SHAPE = /^(task|approval|finished):[^\n]+$/;

function readAnnounced(): string[] {
  try {
    const stored = localStorage.getItem(ANNOUNCED_KEY);
    const old = stored === null ? localStorage.getItem(OLD_ANNOUNCED_KEY) : null;
    const value: unknown = JSON.parse(stored ?? old ?? '[]');
    if (!Array.isArray(value)) return [];
    const keys = value.filter((v): v is string => typeof v === 'string' && KEY_SHAPE.test(v));
    if (old !== null || keys.length !== value.length) writeAnnounced(keys);
    return keys;
  } catch {
    return []; // No storage or a broken value: announce again rather than fail.
  }
}

function writeAnnounced(keys: readonly string[]) {
  try {
    localStorage.setItem(ANNOUNCED_KEY, JSON.stringify(keys));
    localStorage.removeItem(OLD_ANNOUNCED_KEY);
  } catch {
    // Storage full or off: only this app run remembers.
  }
}

const EMPTY: AssistantState = { log: [], logReady: false, balloons: [] };

/** The balloon headline for a new Needs-you item. */
export function needsHeadline(item: NeedsYouItem): string {
  switch (item.kind) {
    case 'question':
      return `${agentLabel(item.profile)} asks a question.`;
    case 'approval':
      return `${agentLabel(item.profile)} asks for your approval.`;
    case 'error':
      return `${agentLabel(item.profile)}: Hermes error.`;
    case 'task':
      return `${agentLabel(item.profile)}: board task blocked.`;
  }
}

/** The balloon text: what Hermes asks (verbatim), its error, or the blocked task's title. */
function needsText(item: NeedsYouItem): string {
  switch (item.kind) {
    case 'question':
    case 'approval':
      return item.title.replace(/^asks: /, '');
    case 'error':
      return item.detail;
    case 'task':
      return `“${item.detail}”`;
  }
}

export class AssistantStore {
  private state: AssistantState = EMPTY;
  private announced = new Set<string>();
  /** Announced in this or an earlier run (localStorage), oldest first; read on first use. */
  private remembered: string[] | null = null;
  private listeners = new Set<() => void>();
  /** Board log lines per task id (runs), and this app's own lines. */
  private board = new Map<string, LogEntry[]>();
  private local: LogEntry[] = [];
  private seq = 0;
  private logClaimed = false;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get = (): AssistantState => this.state;

  /** True only the first time: the board part of the log is read once per app run. */
  claimLogBuild(): boolean {
    if (this.logClaimed) return false;
    this.logClaimed = true;
    return true;
  }

  setLogReady() {
    if (!this.state.logReady) this.set({ logReady: true });
  }

  /**
   * The current Needs-you list: items not announced before get a balloon and a log line
   * (returned, e.g. for a notification). Balloons of items that stopped waiting go. A `quiet`
   * item (its chat is in front, #58) gets the log line and counts as announced, but no balloon.
   */
  announce(
    items: readonly NeedsYouItem[],
    now: number = Date.now(),
    quiet: (item: NeedsYouItem) => boolean = () => false,
  ): Balloon[] {
    const unseen = items.filter((i) => !this.announced.has(i.id));
    for (const item of unseen) this.announced.add(item.id);
    const fresh = unseen.filter((i) => i.once === undefined || !this.wasAnnounced(i.once));
    this.remember(fresh.flatMap((i) => (i.once !== undefined ? [i.once] : [])));
    const waiting = new Set(items.map((i) => i.id));
    const kept = this.state.balloons.filter((b) => b.kind !== 'needs' || waiting.has(b.id));
    const added = fresh
      .filter((item) => !quiet(item))
      .map((item): Balloon => ({
        id: item.id,
        kind: 'needs',
        headline: needsHeadline(item),
        text: needsText(item),
        ...(item.chatKey !== undefined ? { chatKey: item.chatKey } : {}),
        ...(item.chat !== undefined ? { chat: item.chat } : {}),
        ...(item.taskId !== undefined ? { taskId: item.taskId } : {}),
      }));
    for (const item of fresh) {
      const line = needEntry(item, now);
      if (line) this.local.push(line);
    }
    if (fresh.length > 0 || kept.length !== this.state.balloons.length) {
      this.set({ balloons: [...kept, ...added], log: this.buildLog() });
    }
    return added;
  }

  /** A task's runs as Hermes reports them (replaces what the log had for it). */
  setRuns(task: Pick<BoardTask, 'id' | 'title' | 'assignee'>, runs: readonly BoardRun[]) {
    this.board.set(task.id, runEntries(task, runs));
    this.set({ log: this.buildLog() });
  }

  /** "Agent finished": a balloon without buttons, plus a log line when it is not a board
   * run (those come from `setRuns`). With a `once` key (a board task's run): only the first
   * time ever; null when it was said before. `quiet` (its chat is in front, #58): the log
   * line only, no balloon; null. */
  finished(
    balloon: Omit<Balloon, 'kind' | 'id'>,
    line?: Omit<LogEntry, 'id'>,
    once?: string,
    quiet = false,
  ): string | null {
    if (once !== undefined) {
      if (this.wasAnnounced(once)) return null;
      this.remember([once]);
    }
    this.seq += 1;
    const id = `finished:${this.seq}`;
    if (line) this.local.push({ ...line, id: `chat:${this.seq}` });
    if (quiet) {
      if (line) this.set({ log: this.buildLog() });
      return null;
    }
    this.set({
      balloons: [...this.state.balloons, { ...balloon, id, kind: 'finished' }],
      log: line ? this.buildLog() : this.state.log,
    });
    return id;
  }

  /** A plain line of ours in the log (e.g. the board watch stopped). */
  note(line: Omit<LogEntry, 'id'>) {
    this.seq += 1;
    this.local.push({ ...line, id: `note:${this.seq}` });
    this.set({ log: this.buildLog() });
  }

  /** The balloon on screen goes (Later, Go to chat, close). The item itself keeps waiting. */
  dismiss(id: string) {
    this.set({ balloons: this.state.balloons.filter((b) => b.id !== id) });
  }

  /** An app restart, for tests: everything Wingy knew is gone, except what localStorage
   * keeps. */
  reset() {
    this.state = EMPTY;
    this.announced = new Set();
    this.remembered = null;
    this.board = new Map();
    this.local = [];
    this.seq = 0;
    this.logClaimed = false;
    for (const l of this.listeners) l();
  }

  /** Announced before, in this or an earlier run. */
  private wasAnnounced(key: string): boolean {
    this.remembered ??= readAnnounced();
    return this.remembered.includes(key);
  }

  /** Notes new announced keys, keeping the newest `ANNOUNCED_MAX`. */
  private remember(keys: readonly string[]) {
    if (keys.length === 0) return;
    this.remembered = [...(this.remembered ?? readAnnounced()), ...keys].slice(-ANNOUNCED_MAX);
    writeAnnounced(this.remembered);
  }

  private buildLog(): LogEntry[] {
    return sortLog([...[...this.board.values()].flat(), ...this.local]);
  }

  private set(change: Partial<AssistantState>) {
    this.state = { ...this.state, ...change };
    for (const l of this.listeners) l();
  }
}

/** The app's one Wingy. */
export const assistant = new AssistantStore();

/**
 * Open chats, one `ChatSession` per chat key, shared with its window.
 *
 * The window gets its session during render (`chatFor`, no side effects beyond creating the
 * object once) and starts/stops it from an effect. Stopping is deferred by a tick, so React's
 * StrictMode unmount + remount in development neither closes nor reloads the chat; a real close
 * sends Hermes's `session/close`.
 *
 * It also knows the approval cards still waiting in open chats (`openApprovals`): each is an
 * item in the contact list's Needs-you box and puts its agent in Needs you (`pendingApprovals`).
 */
import { homeDir } from '@tauri-apps/api/path';
import { acpAgent, onAcpEvent } from '../../hermes/acp';
import { ChatSession, type ApprovalItem, type ChatTarget } from './chatSession';

interface Entry {
  session: ChatSession;
  refs: number;
  started: boolean;
  unlisten: Promise<() => void> | null;
  unsubscribe: () => void;
}

const open = new Map<string, Entry>();

const keyOf = (t: ChatTarget) => `${t.connectionId}/${t.profile}/${t.sessionId}`;

/** The chat's session (made on first use). */
export function chatFor(target: ChatTarget): ChatSession {
  const key = keyOf(target);
  let entry = open.get(key);
  if (!entry) {
    const agent = acpAgent(target.connectionId, target.profile);
    const session = new ChatSession(target, agent, 'loading');
    entry = {
      session,
      refs: 0,
      started: false,
      unlisten: null,
      unsubscribe: session.subscribe(updatePending),
    };
    open.set(key, entry);
  }
  return entry.session;
}

export interface StartOptions {
  /** `null`: the home folder. */
  cwd: string | null;
  /** Made with `session/new`: nothing to replay. */
  fresh: boolean;
  /** Place in its agent's load queue: higher loads first (the window's stacking order, so
   * the top window of a restored desktop is live first). Default 0. */
  priority?: number;
  /** Put back by the desktop restore (#82): a failed load shows in the window only. */
  restored?: boolean;
}

/** The window is up: listen to Hermes, then replay the chat (once). Returns the stop. */
export function startChat(session: ChatSession, options: StartOptions): () => void {
  const key = keyOf(session.target);
  const entry = open.get(key);
  if (!entry || entry.session !== session) return () => {};
  entry.refs += 1;
  if (!entry.started) {
    entry.started = true;
    const unlisten = onAcpEvent(session.handle);
    entry.unlisten = unlisten;
    if (options.fresh) {
      void unlisten.then(() => session.markReady());
    } else {
      queueLoad(session.target, options.priority ?? 0, async () => {
        await unlisten;
        // Closed while it waited in the queue: nothing to load.
        if (open.get(key) !== entry) return;
        let cwd = options.cwd;
        if (cwd === null) {
          try {
            cwd = await homeDir();
          } catch (e) {
            // Like a failed load: in the window with Close (a restored one without a dialog).
            session.loadFailed(e, {
              quiet: options.restored === true,
              ended: 'The home folder was not found, so the chat was not opened.',
            });
            return;
          }
        }
        await session.load(cwd, { quiet: options.restored === true });
      });
    }
  }
  return () => stopChat(key);
}

// ---- load queue ----

/**
 * One queue per agent (`<connectionId>/<profile>` = one `hermes acp` process): its chats load
 * one after another, highest priority first; different agents load at the same time. Measured
 * for #82: ten loads sent at once to one process all finish together at the end (the top chat
 * waits for every other one), one after another the first is live in a fraction of the time.
 * A failed load only ends its own job; the next one still runs. Nothing is retried.
 */
interface LoadJob {
  priority: number;
  seq: number;
  run: () => Promise<void>;
}

const loadQueues = new Map<string, LoadJob[]>();
let loadSeq = 0;

function queueLoad(target: ChatTarget, priority: number, run: () => Promise<void>) {
  const agent = `${target.connectionId}/${target.profile}`;
  const jobs = loadQueues.get(agent);
  loadSeq += 1;
  const job = { priority, seq: loadSeq, run };
  if (jobs) {
    jobs.push(job);
    return;
  }
  loadQueues.set(agent, [job]);
  // Starts after the current task's other windows have queued theirs (a restore mounts every
  // window in one go), so the order is the stacking order, not the mount order.
  queueMicrotask(() => void drain(agent));
}

async function drain(agent: string) {
  const jobs = loadQueues.get(agent) ?? [];
  while (jobs.length > 0) {
    jobs.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    const job = jobs.shift() as LoadJob;
    try {
      await job.run();
    } catch {
      // `load` reports its own failure in its window; the queue goes on.
    }
  }
  loadQueues.delete(agent);
}

/** `session/close` calls still running, per chat key (Delete waits for them, #131). */
const closing = new Map<string, Promise<void>>();
/** Callers of `chatEnded` waiting for a chat that is still open. */
const endWaiters = new Map<string, (() => void)[]>();

function stopChat(key: string) {
  const entry = open.get(key);
  if (!entry) return;
  entry.refs -= 1;
  setTimeout(() => {
    if (entry.refs > 0 || open.get(key) !== entry) return;
    open.delete(key);
    entry.unsubscribe();
    updatePending();
    void entry.unlisten?.then((stop) => stop());
    // `close` reports its own failure (the chat's error line) and never rejects.
    const done = entry.session.close().finally(() => {
      if (closing.get(key) === done) closing.delete(key);
    });
    closing.set(key, done);
    const waiters = endWaiters.get(key) ?? [];
    endWaiters.delete(key);
    for (const w of waiters) void done.then(w);
  }, 0);
}

/** What an open chat window is doing, for Delete (#131): `busy` = a turn is running (or being
 * stopped) or an approval card waits; `idle` = open and quiet; `closed` = no window. */
export type ChatActivity = 'closed' | 'idle' | 'busy';

export function chatActivity(target: ChatTarget): ChatActivity {
  const entry = open.get(keyOf(target));
  if (!entry) return 'closed';
  const s = entry.session.getStatus();
  return s.replying > 0 || s.waiting > 0 || s.stopping ? 'busy' : 'idle';
}

/** Resolves once the chat has no window and its `session/close` has been answered (at once
 * when it is not open). Rejects after `timeoutMs` if the chat is still open by then. */
export function chatEnded(target: ChatTarget, timeoutMs = 5000): Promise<void> {
  const key = keyOf(target);
  if (!open.has(key)) return closing.get(key) ?? Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      const list = endWaiters.get(key);
      if (list)
        endWaiters.set(
          key,
          list.filter((w) => w !== done),
        );
      reject(new Error('The chat window did not close.'));
    }, timeoutMs);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    endWaiters.set(key, [...(endWaiters.get(key) ?? []), done]);
  });
}

// ---- open approvals ----

/** One approval card still waiting for the user's click, in an open chat window. */
export interface OpenApproval {
  /** `<connectionId>/<profile>/<sessionId>/<card id>`. */
  id: string;
  target: ChatTarget;
  /** What Hermes asks (its `toolCall.title`), or "" when it sent none. */
  asks: string;
  /** An agent question, not a tool approval: Hermes's ACP adapter sends `clarify` as a
   * permission request whose `toolCallId` starts with `clarify-` (#24). */
  question: boolean;
  /** Hermes's `toolCall.toolCallId`, when it sent one (the same when it asks again after
   * `session/load`). */
  call?: string;
}

/** A Hermes failure in an open chat (its last one, until a turn there ends well). */
export interface OpenError {
  /** `<connectionId>/<profile>/<sessionId>/error-<n>`. */
  id: string;
  target: ChatTarget;
  error: unknown;
}

/** A Hermes turn that ended in an open chat (`session/prompt` answered). */
export interface ChatTurn {
  target: ChatTarget;
  /** Hermes's `stopReason` as it sent it (`end_turn`, `cancelled`, ...). */
  stopReason: string | null;
}

let approvals: readonly OpenApproval[] = [];
let errors: readonly OpenError[] = [];
let pending: ReadonlySet<string> = new Set();
const pendingListeners = new Set<() => void>();
const turnListeners = new Set<(turn: ChatTurn) => void>();
const turnsSeen = new WeakMap<ChatSession, number>();

/** Every open approval card of every open chat, in the order the chats were opened. */
export const openApprovals = (): readonly OpenApproval[] => approvals;

/** The Hermes failure of every open chat that has one, in the order the chats were opened. */
export const openErrors = (): readonly OpenError[] => errors;

/** Called once for every turn that ends in an open chat (Clippy's "agent finished", #31). */
export function subscribeChatTurns(listener: (turn: ChatTurn) => void): () => void {
  turnListeners.add(listener);
  return () => turnListeners.delete(listener);
}

/** `<connectionId>/<profile>` of every agent with an open approval card in an open chat. */
export const pendingApprovals = (): ReadonlySet<string> => pending;

/** Called when the open approvals (and so the pending agents) or open errors change. */
export function subscribePendingApprovals(listener: () => void): () => void {
  pendingListeners.add(listener);
  return () => pendingListeners.delete(listener);
}

function asksOf(item: ApprovalItem): string {
  const call = item.request.toolCall as { title?: unknown } | null;
  return typeof call?.title === 'string' ? call.title : '';
}

function callOf(item: ApprovalItem): string | undefined {
  const call = item.request.toolCall as { toolCallId?: unknown } | null;
  return typeof call?.toolCallId === 'string' ? call.toolCallId : undefined;
}

function isQuestion(item: ApprovalItem): boolean {
  return callOf(item)?.startsWith('clarify-') === true;
}

function updatePending() {
  const next: OpenApproval[] = [];
  const nextErrors: OpenError[] = [];
  const ended: ChatTurn[] = [];
  for (const { session } of open.values()) {
    for (const id of session.getOrder()) {
      const item = session.item(id);
      if (item?.kind === 'approval' && (item.state === 'open' || item.state === 'sending')) {
        const call = callOf(item);
        next.push({
          id: `${keyOf(session.target)}/${id}`,
          target: session.target,
          asks: asksOf(item),
          question: isQuestion(item),
          ...(call !== undefined ? { call } : {}),
        });
      }
    }
    const status = session.getStatus();
    if (status.failure) {
      nextErrors.push({
        id: `${keyOf(session.target)}/error-${status.failure.n}`,
        target: session.target,
        error: status.failure.error,
      });
    }
    if (status.turns > (turnsSeen.get(session) ?? 0)) {
      turnsSeen.set(session, status.turns);
      ended.push({ target: session.target, stopReason: status.stopReason });
    }
  }
  for (const turn of ended) for (const l of turnListeners) l(turn);
  const same =
    next.length === approvals.length &&
    next.every((a, i) => a.id === approvals[i]?.id && a.asks === approvals[i]?.asks) &&
    nextErrors.length === errors.length &&
    nextErrors.every((e, i) => e.id === errors[i]?.id);
  if (same) return;
  approvals = next;
  errors = nextErrors;
  pending = new Set(next.map((a) => `${a.target.connectionId}/${a.target.profile}`));
  for (const l of pendingListeners) l();
}

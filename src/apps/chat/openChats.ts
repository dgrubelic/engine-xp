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
    void (async () => {
      await unlisten;
      if (options.fresh) {
        session.markReady();
        return;
      }
      let cwd = options.cwd;
      if (cwd === null) {
        try {
          cwd = await homeDir();
        } catch (e) {
          session.onError(e);
          return;
        }
      }
      await session.load(cwd);
    })();
  }
  return () => stopChat(key);
}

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
    void entry.session.close();
  }, 0);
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

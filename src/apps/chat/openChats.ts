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
}

let approvals: readonly OpenApproval[] = [];
let pending: ReadonlySet<string> = new Set();
const pendingListeners = new Set<() => void>();

/** Every open approval card of every open chat, in the order the chats were opened. */
export const openApprovals = (): readonly OpenApproval[] => approvals;

/** `<connectionId>/<profile>` of every agent with an open approval card in an open chat. */
export const pendingApprovals = (): ReadonlySet<string> => pending;

/** Called when the open approvals (and so the pending agents) change. */
export function subscribePendingApprovals(listener: () => void): () => void {
  pendingListeners.add(listener);
  return () => pendingListeners.delete(listener);
}

function asksOf(item: ApprovalItem): string {
  const call = item.request.toolCall as { title?: unknown } | null;
  return typeof call?.title === 'string' ? call.title : '';
}

function updatePending() {
  const next: OpenApproval[] = [];
  for (const { session } of open.values()) {
    for (const id of session.getOrder()) {
      const item = session.item(id);
      if (item?.kind === 'approval' && (item.state === 'open' || item.state === 'sending')) {
        next.push({
          id: `${keyOf(session.target)}/${id}`,
          target: session.target,
          asks: asksOf(item),
        });
      }
    }
  }
  const same =
    next.length === approvals.length &&
    next.every((a, i) => a.id === approvals[i]?.id && a.asks === approvals[i]?.asks);
  if (same) return;
  approvals = next;
  pending = new Set(next.map((a) => `${a.target.connectionId}/${a.target.profile}`));
  for (const l of pendingListeners) l();
}

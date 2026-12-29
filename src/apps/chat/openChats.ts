/**
 * Open chats, one `ChatSession` per chat key, shared with its window.
 *
 * The window gets its session during render (`chatFor`, no side effects beyond creating the
 * object once) and starts/stops it from an effect. Stopping is deferred by a tick, so React's
 * StrictMode unmount + remount in development neither closes nor reloads the chat; a real close
 * sends Hermes's `session/close`.
 */
import { homeDir } from '@tauri-apps/api/path';
import { acpAgent, onAcpEvent } from '../../hermes/acp';
import { ChatSession, type ChatTarget } from './chatSession';

interface Entry {
  session: ChatSession;
  refs: number;
  started: boolean;
  unlisten: Promise<() => void> | null;
}

const open = new Map<string, Entry>();

const keyOf = (t: ChatTarget) => `${t.connectionId}/${t.profile}/${t.sessionId}`;

/** The chat's session (made on first use). */
export function chatFor(target: ChatTarget): ChatSession {
  const key = keyOf(target);
  let entry = open.get(key);
  if (!entry) {
    const agent = acpAgent(target.connectionId, target.profile);
    entry = {
      session: new ChatSession(target, agent, 'loading'),
      refs: 0,
      started: false,
      unlisten: null,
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
    void entry.unlisten?.then((stop) => stop());
    void entry.session.close();
  }, 0);
}

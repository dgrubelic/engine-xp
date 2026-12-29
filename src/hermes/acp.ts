/**
 * Live chat with an agent through Hermes's ACP adapter (`hermes -p <profile> acp`, one process
 * per open agent, run by the desktop app: `src-tauri/bridge/src/acp.rs`).
 *
 * - Calls are typed wrappers over the `acp_*` Rust commands; they fail with `HermesError`.
 * - Everything Hermes streams arrives through `onAcpEvent` (the Tauri event `acp`), tagged with
 *   connection and profile. Chunks come exactly as Hermes sends them, keyed by `messageId`;
 *   tool events by `toolCallId`. No de-dup or merging of our own (#13).
 * - A `permission_request` is answered ONLY by `answerPermission`, from the user's click, with
 *   one of the `options` Hermes sent. Nothing is ever answered automatically.
 * - When `hermes acp` crashes the app restarts it and reloads open chats: `exited`
 *   (`restarting: true`), `restarted`, the replayed history, any still-open approval as a NEW
 *   `permission_request` (new `generation`), then `reloaded`. Cards from the old generation
 *   are void; answering them fails.
 */
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauri } from '@tauri-apps/api/core';
import { call, type HermesFailure } from './bridge';

/** One option of a permission request, as Hermes sent it (`kind`: allow_once, reject_once, ...). */
export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

/** Hermes's JSON, passed on unchanged (tool content, toolCall, session updates). */
export type HermesJson = unknown;

export type AcpEvent =
  | { type: 'message_chunk'; sessionId: string; messageId: string | null; text: string }
  | { type: 'thought_chunk'; sessionId: string; messageId: string | null; text: string }
  /** The user's own words, replayed by `session/load`. */
  | { type: 'user_chunk'; sessionId: string; messageId: string | null; text: string }
  | {
      type: 'tool_call';
      sessionId: string;
      toolCallId: string;
      title: string;
      kind: string;
      status: string | null;
      content: HermesJson;
    }
  | {
      type: 'tool_call_update';
      sessionId: string;
      toolCallId: string;
      title: string | null;
      status: string | null;
      content: HermesJson;
    }
  | {
      type: 'permission_request';
      generation: number;
      /** Pass back unchanged to `answerPermission`. */
      requestId: HermesJson;
      sessionId: string;
      /** Hermes's `toolCall`: title, kind, content (e.g. a diff), rawInput. */
      toolCall: HermesJson;
      options: PermissionOption[];
    }
  /** Any other `session/update` (title, usage, commands, config, plan, ...). */
  | { type: 'update'; sessionId: string; kind: string; update: HermesJson }
  | {
      type: 'exited';
      generation: number;
      code: number | null;
      /** The last lines Hermes wrote to stderr, unchanged. */
      stderr: string;
      restarting: boolean;
    }
  | { type: 'restarted'; generation: number }
  | { type: 'reloaded'; sessionId: string }
  | { type: 'reload_failed'; sessionId: string; error: HermesFailure }
  | { type: 'restart_failed'; error: HermesFailure };

export interface AcpPayload {
  connectionId: string;
  profile: string;
  event: AcpEvent;
}

/** Hermes's answer to `session/prompt` when the turn ends. */
export interface PromptResult {
  stopReason: string;
  [key: string]: unknown;
}

/** Hermes's `session/list` answer: one page (50 on Hermes 1.1.0), passed on unchanged. */
export interface SessionList {
  sessions: HermesJson[];
  /** Opaque; set when there are more. Pass back as `cursor` exactly as received. */
  nextCursor?: string | null;
  [key: string]: unknown;
}

/** Subscribe to every ACP event of every open agent. In the browser it does nothing. */
export async function onAcpEvent(handler: (payload: AcpPayload) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<AcpPayload>('acp', (e) => handler(e.payload));
}

/** One agent (profile) on one connection. */
export function acpAgent(connectionId: string, profile: string) {
  const at = { connectionId, profile };
  return {
    /** Starts `hermes acp` if needed; Hermes's `initialize` answer. */
    open: () => call<HermesJson>('acp_open', at),
    newSession: (cwd: string) => call<string>('acp_new_session', { ...at, cwd }),
    /**
     * One page of Hermes's `session/list`, unchanged (`{ sessions: [...], nextCursor? }`).
     * For the next page pass `nextCursor` back as `cursor`; no paging of our own.
     */
    listSessions: (cwd?: string, cursor?: string) =>
      call<SessionList>('acp_list_sessions', { ...at, cwd: cwd ?? null, cursor: cursor ?? null }),
    /** Replays the chat as events, then resolves with Hermes's answer. */
    loadSession: (sessionId: string, cwd: string) =>
      call<HermesJson>('acp_load_session', { ...at, sessionId, cwd }),
    /** Resolves when the turn ends; the reply streams meanwhile as events. */
    prompt: (sessionId: string, text: string) =>
      call<PromptResult>('acp_prompt', { ...at, sessionId, text }),
    /** The user's Stop. */
    cancel: (sessionId: string) => call<null>('acp_cancel', { ...at, sessionId }),
    /**
     * Hermes's `session/close`: the chat's window closed. Hermes stops its turn there and lets
     * go of it (the transcript stays; `loadSession` opens it again); no reload after a crash.
     */
    closeSession: (sessionId: string) => call<null>('acp_close_session', { ...at, sessionId }),
    /** Only from the user's click on an approval card. */
    answerPermission: (
      request: Extract<AcpEvent, { type: 'permission_request' }>,
      optionId: string,
    ) =>
      call<null>('acp_answer_permission', {
        ...at,
        generation: request.generation,
        requestId: request.requestId,
        optionId,
      }),
    /** Ends this agent's `hermes acp`. */
    close: () => call<null>('acp_close', at),
  };
}

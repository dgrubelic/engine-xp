/**
 * One open chat (#23): what its window shows, built from Hermes's ACP events.
 *
 * - Text arrives as Hermes streams it. Chunks with the same `messageId` go into one message;
 *   chunks without one (Hermes's `session/load` replay sends each message whole) continue the
 *   message just before when it is of the same kind. Nothing is merged or de-duplicated
 *   beyond that (#13).
 * - One tool card per `toolCallId`; later updates change its status, title and content.
 * - The transcript is a list of ids plus one object per item. A chunk replaces only its own
 *   item, so a long reply re-renders one message, not the transcript.
 * - Permission requests are kept in `permissions` for the approval cards of #24 and are never
 *   answered here.
 */
import { acpAgent, type AcpEvent, type AcpPayload, type HermesJson } from '../../hermes/acp';
import { HermesError } from '../../hermes/bridge';

export type PermissionRequest = Extract<AcpEvent, { type: 'permission_request' }>;

export type Item =
  /** The user's words: typed here (Hermes does not echo them while replying) or replayed. */
  | { kind: 'user'; id: string; text: string }
  | { kind: 'agent'; id: string; text: string }
  | { kind: 'thought'; id: string; text: string }
  | {
      kind: 'tool';
      id: string;
      toolCallId: string;
      title: string | null;
      status: string | null;
      content: HermesJson;
    }
  /** A line of ours about the chat itself (e.g. how a reply ended), never Hermes's words. */
  | { kind: 'note'; id: string; text: string };

export type Phase =
  /** `session/load` replaying the history. */
  | 'loading'
  | 'ready'
  /** `hermes acp` crashed; the app restarted it and is loading this chat again. */
  | 'reconnecting'
  /** The live chat is gone (no restart, or the reload failed); the next send starts it again. */
  | 'ended';

export interface Status {
  phase: Phase;
  /** Prompts sent and not yet answered. */
  replying: number;
  /** Open permission requests (answered in #24). */
  waiting: number;
  /** Hermes's title for the chat, once it sends one (`session_info_update`). */
  title: string | null;
  /** Why the chat ended, when `phase` is `ended`. */
  ended: string | null;
}

export type Agent = ReturnType<typeof acpAgent>;

export interface ChatTarget {
  connectionId: string;
  profile: string;
  sessionId: string;
}

type ChunkKind = 'user' | 'agent' | 'thought';

const CHUNK_KINDS: Partial<Record<AcpEvent['type'], ChunkKind>> = {
  user_chunk: 'user',
  message_chunk: 'agent',
  thought_chunk: 'thought',
};

export class ChatSession {
  readonly target: ChatTarget;
  /** Hook for #24: every open permission request of this chat, as Hermes sent it. Approval
   * cards answer them with `acpAgent(...).answerPermission` on the user's click only. */
  permissions: PermissionRequest[] = [];
  /** Where Hermes failures go (the window sets its `useShowError()`). */
  onError: (error: unknown) => void = () => {};

  private readonly agent: Agent;
  private items = new Map<string, Item>();
  private order: readonly string[] = [];
  private status: Status;
  private listeners = new Set<() => void>();
  /** Id of the last item when it came from a chunk without `messageId`. */
  private openNullId: string | null = null;
  private seq = 0;
  private inFlight = 0;
  /** Hermes has this chat open (loaded, made, or answered a prompt in it). A chat whose
   * `session/load` failed was never opened, and Hermes answers its `session/close` with
   * not_found, so it is not sent. */
  private opened: boolean;

  constructor(target: ChatTarget, agent: Agent, phase: Phase) {
    this.target = target;
    this.agent = agent;
    this.status = { phase, replying: 0, waiting: 0, title: null, ended: null };
    this.opened = phase === 'ready';
  }

  // ---- read side (stable references for useSyncExternalStore) ----

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getOrder = (): readonly string[] => this.order;

  getStatus = (): Status => this.status;

  item = (id: string): Item | undefined => this.items.get(id);

  // ---- actions ----

  setOnError(onError: (error: unknown) => void): void {
    this.onError = onError;
  }

  /** Replays the chat (`session/load`); its history arrives as events meanwhile. */
  async load(cwd: string): Promise<void> {
    this.setStatus({ phase: 'loading' });
    try {
      await this.agent.loadSession(this.target.sessionId, cwd);
      this.opened = true;
      this.setStatus({ phase: 'ready' });
    } catch (e) {
      this.opened = false;
      this.setStatus({ phase: 'ended', ended: 'Hermes could not open this chat.' });
      this.onError(e);
    }
  }

  /** A chat just made with `session/new`: nothing to replay. */
  markReady(): void {
    this.opened = true;
    this.setStatus({ phase: 'ready' });
  }

  /** The user's message: shown at once, then sent; resolves when Hermes's turn ends. */
  async send(text: string): Promise<void> {
    this.add({ kind: 'user', id: this.nextId('u'), text });
    this.inFlight += 1;
    this.setStatus({ replying: this.inFlight });
    try {
      const result = await this.agent.prompt(this.target.sessionId, text);
      this.opened = true;
      if (result.stopReason !== 'end_turn') {
        this.add({ kind: 'note', id: this.nextId('n'), text: `Reply ended: ${result.stopReason}` });
      }
      if (this.status.phase === 'ended') this.setStatus({ phase: 'ready', ended: null });
    } catch (e) {
      this.onError(e);
    } finally {
      this.inFlight -= 1;
      // A finished turn leaves no question of Hermes's open.
      if (this.inFlight === 0) this.permissions = [];
      this.setStatus({ replying: this.inFlight, waiting: this.permissions.length });
    }
  }

  /** The window closed: Hermes's `session/close`, if Hermes has the chat open. */
  async close(): Promise<void> {
    if (!this.opened) return;
    this.opened = false;
    try {
      await this.agent.closeSession(this.target.sessionId);
    } catch (e) {
      this.onError(e);
    }
  }

  /** Every ACP event of every agent comes here; only this chat's (and its agent's) count. */
  handle = (payload: AcpPayload): void => {
    const { connectionId, profile, sessionId } = this.target;
    if (payload.connectionId !== connectionId || payload.profile !== profile) return;
    const e = payload.event;
    // Agent-wide events (one `hermes acp` serves all of this agent's chats).
    switch (e.type) {
      case 'restarted':
        // The new `hermes acp` has the chat open only once it reloaded it.
        this.opened = false;
        this.reset();
        this.setStatus({ phase: 'reconnecting', ended: null });
        return;
      case 'exited':
        if (!e.restarting) {
          const code = e.code === null ? '' : ` (exit code ${e.code})`;
          this.setStatus({ phase: 'ended', ended: `Hermes's live chat stopped${code}.` });
        }
        return;
      case 'restart_failed':
        this.setStatus({ phase: 'ended', ended: 'Hermes could not be started again.' });
        this.onError(new HermesError(e.error));
        return;
      default:
        break;
    }
    if (e.sessionId !== sessionId) return;
    switch (e.type) {
      case 'message_chunk':
      case 'thought_chunk':
      case 'user_chunk':
        this.chunk(CHUNK_KINDS[e.type] as ChunkKind, e.messageId, e.text);
        return;
      case 'tool_call':
        this.tool(e.toolCallId, { title: e.title, status: e.status, content: e.content });
        return;
      case 'tool_call_update':
        this.tool(e.toolCallId, {
          ...(e.title !== null ? { title: e.title } : {}),
          ...(e.status !== null ? { status: e.status } : {}),
          ...(e.content !== null && e.content !== undefined ? { content: e.content } : {}),
        });
        return;
      case 'permission_request':
        // #24 renders the approval card from `permissions`. Never answered automatically.
        this.permissions = [...this.permissions, e];
        this.setStatus({ waiting: this.permissions.length });
        return;
      case 'update': {
        const title = (e.update as { title?: unknown } | null)?.title;
        if (e.kind === 'session_info_update' && typeof title === 'string') {
          this.setStatus({ title });
        }
        return;
      }
      case 'reloaded':
        this.opened = true;
        this.setStatus({ phase: 'ready' });
        return;
      case 'reload_failed':
        this.setStatus({ phase: 'ended', ended: 'Hermes could not open this chat again.' });
        this.onError(new HermesError(e.error));
        return;
    }
  };

  // ---- internals ----

  private chunk(kind: ChunkKind, messageId: string | null, text: string) {
    if (messageId !== null) {
      const id = `${kind}:${messageId}`;
      if (this.items.has(id)) this.append(id, text);
      else this.add({ kind, id, text });
      return;
    }
    const open = this.openNullId ? this.items.get(this.openNullId) : undefined;
    if (open && open.kind === kind) {
      this.append(open.id, text);
      return;
    }
    const id = this.nextId('c');
    this.add({ kind, id, text });
    this.openNullId = id;
  }

  private tool(
    toolCallId: string,
    change: { title?: string | null; status?: string | null; content?: HermesJson },
  ) {
    const id = `tool:${toolCallId}`;
    const old = this.items.get(id);
    if (old?.kind === 'tool') {
      this.items.set(id, { ...old, ...change });
      this.emit();
      return;
    }
    this.add({
      kind: 'tool',
      id,
      toolCallId,
      title: change.title ?? null,
      status: change.status ?? null,
      content: change.content ?? null,
    });
  }

  private append(id: string, text: string) {
    const old = this.items.get(id);
    if (!old || !('text' in old)) return;
    this.items.set(id, { ...old, text: old.text + text });
    this.emit();
  }

  private add(item: Item) {
    this.items.set(item.id, item);
    this.order = [...this.order, item.id];
    this.openNullId = null;
    this.emit();
  }

  /** `hermes acp` restarted: Hermes replays the whole chat again. */
  private reset() {
    this.items = new Map();
    this.order = [];
    this.openNullId = null;
    this.permissions = [];
    this.status = { ...this.status, waiting: 0 };
  }

  private nextId(prefix: string) {
    this.seq += 1;
    return `${prefix}${this.seq}`;
  }

  private setStatus(change: Partial<Status>) {
    this.status = { ...this.status, ...change };
    this.emit();
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}

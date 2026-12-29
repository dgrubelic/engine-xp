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
 * - Permission requests (approvals; agent questions too, if Hermes ever sends them this way)
 *   become an approval card in the transcript, with exactly the options Hermes sent. Only
 *   `answer()`, called from the user's click, answers one. Nothing is preselected or answered
 *   automatically, ever. After a restart Hermes asks again (new generation) and a new card
 *   shows; the old one is gone with the cleared transcript.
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
  | { kind: 'note'; id: string; text: string }
  /** Hermes's `session/request_permission`, as it sent it. */
  | {
      kind: 'approval';
      id: string;
      request: PermissionRequest;
      /** open: waiting for a click; sending: clicked, Hermes not yet told; answered: done;
       * gone: Hermes's turn ended without it (nothing was sent). */
      state: 'open' | 'sending' | 'answered' | 'gone';
      /** The clicked option's name, as Hermes sent it. */
      answer: string | null;
    };

export type ApprovalItem = Extract<Item, { kind: 'approval' }>;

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
  /** Open permission requests (approval cards not answered yet). */
  waiting: number;
  /** The user clicked Stop reply; Hermes has not ended the turn yet. */
  stopping: boolean;
  /** Hermes's title for the chat, once it sends one (`session_info_update`). */
  title: string | null;
  /** Why the chat ended, when `phase` is `ended`. */
  ended: string | null;
  /** Hermes turns that ended with an answer (`session/prompt` returned), and how the last one
   * ended (Hermes's `stopReason`). Wingy's "agent finished" for chats opened here (#31). */
  turns: number;
  stopReason: string | null;
  /** The last Hermes failure of this chat (a failed turn, load or restart), until a turn ends
   * well again. `n` counts failures, so each one is its own Needs-you item (#31). */
  failure: { n: number; error: unknown } | null;
  /** Why `session/load` failed (Hermes's error as it came), shown in the window with Close
   * until the chat works again. `null` when the load did not fail. */
  loadError: unknown;
  /** When (ms since epoch, this Mac's clock) the last agent message of this chat arrived
   * here, live. Replayed history carries no time, so it never sets this (#138). */
  lastMessageAt: number | null;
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

/** How a chat that could not be opened is shown (`ChatSession.loadFailed`). */
export interface LoadFailure {
  /** No error dialog: a restored desktop (#82) shows it in the window only. */
  quiet?: boolean;
  /** The status line; default: Hermes could not open the chat. */
  ended?: string;
}

export class ChatSession {
  readonly target: ChatTarget;
  /** Every open permission request of this chat, as Hermes sent it (cards not answered yet). */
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
  /** `hermes acp` restarts seen; a turn that outlived one leaves the re-asked cards alone. */
  private restarts = 0;
  /** Hermes failures seen (see `Status.failure`). */
  private failures = 0;
  /** Hermes has this chat open (loaded, made, or answered a prompt in it). A chat whose
   * `session/load` failed was never opened, and Hermes answers its `session/close` with
   * not_found, so it is not sent. */
  private opened: boolean;
  /** Arrival time of the newest live agent chunk (see `Status.lastMessageAt`). */
  private lastAgentChunk: number | null = null;

  constructor(target: ChatTarget, agent: Agent, phase: Phase) {
    this.target = target;
    this.agent = agent;
    this.status = {
      phase,
      replying: 0,
      waiting: 0,
      stopping: false,
      title: null,
      ended: null,
      turns: 0,
      stopReason: null,
      failure: null,
      loadError: null,
      lastMessageAt: null,
    };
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

  /**
   * Replays the chat (`session/load`); its history arrives as events meanwhile. Only loads:
   * no prompt, no answer to anything Hermes asks again. A failure stays in the window
   * (`loadError`, shown with Close) and is never retried; `quiet` (a restored desktop, #82)
   * leaves out the error dialog, so ten failed chats are not ten dialogs at start.
   */
  async load(cwd: string, { quiet = false }: { quiet?: boolean } = {}): Promise<void> {
    this.setStatus({ phase: 'loading' });
    try {
      await this.agent.loadSession(this.target.sessionId, cwd);
      this.opened = true;
      this.setStatus({ phase: 'ready', loadError: null });
    } catch (e) {
      this.loadFailed(e, { quiet });
    }
  }

  /** The chat could not be opened (`session/load` failed, or its folder could not be found
   * before it): the same in-window error with Close as `load`, never retried. */
  loadFailed(
    error: unknown,
    { quiet = false, ended = 'Hermes could not open this chat.' }: LoadFailure = {},
  ): void {
    this.opened = false;
    this.setStatus({ phase: 'ended', ended, loadError: error });
    this.fail(error, quiet);
  }

  /** A chat just made with `session/new`: nothing to replay. */
  markReady(): void {
    this.opened = true;
    this.setStatus({ phase: 'ready' });
  }

  /** The user's message: shown at once, then sent; resolves when Hermes's turn ends. */
  async send(text: string): Promise<void> {
    this.add({ kind: 'user', id: this.nextId('u'), text });
    const restarts = this.restarts;
    this.inFlight += 1;
    this.setStatus({ replying: this.inFlight });
    try {
      const result = await this.agent.prompt(this.target.sessionId, text);
      this.opened = true;
      if (result.stopReason !== 'end_turn') {
        this.add({ kind: 'note', id: this.nextId('n'), text: `Reply ended: ${result.stopReason}` });
      }
      if (this.status.phase === 'ended') {
        this.setStatus({ phase: 'ready', ended: null, loadError: null });
      }
      this.setStatus({
        turns: this.status.turns + 1,
        stopReason: result.stopReason,
        failure: null,
      });
    } catch (e) {
      this.fail(e);
    } finally {
      this.inFlight -= 1;
      // A finished turn leaves no question of Hermes's open. (After a restart the old turn's
      // end says nothing about the questions the new `hermes acp` asked again.)
      if (this.inFlight === 0 && this.restarts === restarts) this.dropOpenApprovals();
      this.setStatus({
        replying: this.inFlight,
        waiting: this.permissions.length,
        // The cancelled turn has ended: Stop reply can be used again for a later turn.
        stopping: false,
        lastMessageAt: this.lastAgentChunk,
      });
    }
  }

  /**
   * Stop reply (#26): Hermes's ACP `session/cancel` for this chat, nothing else. Hermes then
   * ends the turn; how it ended (its `stopReason`) shows as the reply's last line. If Hermes
   * refuses the cancel, its error is shown and the reply goes on.
   */
  async stop(): Promise<void> {
    if (this.inFlight === 0 || this.status.stopping) return;
    this.setStatus({ stopping: true });
    try {
      await this.agent.cancel(this.target.sessionId);
    } catch (e) {
      this.setStatus({ stopping: false });
      this.onError(e);
    }
  }

  /**
   * The user clicked one of the card's options: that option goes to Hermes, nothing else.
   * The card shows the answer once Hermes has it. A failed answer (e.g. the card belongs to
   * an `hermes acp` that has since restarted) shows Hermes's error and leaves the card open.
   */
  async answer(itemId: string, optionId: string): Promise<void> {
    const card = this.items.get(itemId);
    if (card?.kind !== 'approval' || card.state !== 'open') return;
    const option = card.request.options.find((o) => o.optionId === optionId);
    if (!option) return;
    this.update({ ...card, state: 'sending' });
    try {
      await this.agent.answerPermission(card.request, option.optionId);
    } catch (e) {
      const now = this.items.get(itemId);
      // Only a card still waiting on this answer opens again (not one Hermes dropped meanwhile).
      if (now?.kind === 'approval' && now.state === 'sending')
        this.update({ ...now, state: 'open' });
      this.onError(e);
      return;
    }
    this.permissions = this.permissions.filter((p) => p !== card.request);
    if (this.items.has(itemId)) this.update({ ...card, state: 'answered', answer: option.name });
    this.setStatus({ waiting: this.permissions.length });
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
        this.restarts += 1;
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
        this.fail(new HermesError(e.error));
        return;
      default:
        break;
    }
    if (e.sessionId !== sessionId) return;
    switch (e.type) {
      case 'message_chunk':
        // A live reply (not the history `session/load` replays): its arrival time is the
        // status bar's "Last message received at" (#138). Shown once the turn is over, so
        // the status changes once per turn, not per chunk.
        if (this.status.phase === 'ready') {
          this.lastAgentChunk = Date.now();
          if (this.inFlight === 0) this.setStatus({ lastMessageAt: this.lastAgentChunk });
        }
        this.chunk('agent', e.messageId, e.text);
        return;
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
        // A card with Hermes's options; never answered automatically.
        this.permissions = [...this.permissions, e];
        this.add({
          kind: 'approval',
          id: this.nextId('a'),
          request: e,
          state: 'open',
          answer: null,
        });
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
        this.setStatus({ phase: 'ready', loadError: null });
        return;
      case 'reload_failed':
        this.setStatus({ phase: 'ended', ended: 'Hermes could not open this chat again.' });
        this.fail(new HermesError(e.error));
        return;
    }
  };

  // ---- internals ----

  /** A Hermes failure of the chat: the error dialog, and a Needs-you item while it lasts. */
  private fail(error: unknown, quiet = false) {
    this.failures += 1;
    this.setStatus({ failure: { n: this.failures, error } });
    if (!quiet) this.onError(error);
  }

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

  private dropOpenApprovals() {
    if (this.permissions.length === 0) return;
    this.permissions = [];
    for (const item of this.items.values()) {
      if (item.kind === 'approval' && item.state !== 'answered') {
        this.items.set(item.id, { ...item, state: 'gone' });
      }
    }
    this.emit();
  }

  private update(item: Item) {
    this.items.set(item.id, item);
    this.emit();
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

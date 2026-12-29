import {
  memo,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { HermesJson } from '../../hermes/acp';
import { THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { toErrorText } from '../../hermes/errorText';
import type { Chat } from '../../hermes/projects';
import { ProjectsContext } from '../../hermes/projectsContext';
import { iconUrl } from '../../icons';
import { useWindowManager } from '../../wm/context';
import { RESTORED_PARAM } from '../../wm/desktopLayout';
import { useDeleteChat } from '../deleteChat/deleteChatContext';
import { MenuBar, SizeGrip } from '../explorer/Explorer';
import type { WmState } from '../../wm/windowStore';
import type { AppProps } from '../types';
import { BoardChip } from '../board/BoardChip';
import type { ApprovalItem, ChatSession, Item, Status } from './chatSession';
import { chatFor, startChat } from './openChats';
import { chatTitleTail } from './openChatWindow';
import { fitSendBox } from './sendBoxHeight';

/**
 * One chat's own Messenger-style window (#23, wireframe 05), opened from an agent window:
 * Hermes's reply streams in, one card per tool call, the history replays on open
 * (`session/load`). Closing the window sends Hermes's `session/close`. Approvals are cards in
 * the transcript with Hermes's own options as buttons, answered only by the user's click (#24).
 */
export function ChatWindow({ windowId, params }: AppProps) {
  const profile = params.profile ?? '';
  const sessionId = params.sessionId ?? '';
  const cwd = params.cwd ?? null;
  const fresh = params.fresh === '1';
  const restored = params[RESTORED_PARAM] === '1';
  const showError = useShowError();
  const { state, dispatch } = useWindowManager();
  const inFront = isInFront(windowId, state);
  // Its place in the agent's load queue: the stacking order when the window came up, so a
  // restored desktop loads its top window first (#82). Read once; focusing later changes
  // nothing about a load already queued.
  const [priority] = useState(() => state.windows.find((w) => w.id === windowId)?.z ?? 0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  /** The current press began while the window was not active: its click decides (#77). */
  const pressActivates = useRef(false);
  const session = useMemo(
    () => chatFor({ connectionId: THIS_MAC, profile, sessionId }),
    [profile, sessionId],
  );
  const status = useSyncExternalStore(session.subscribe, session.getStatus);
  const askDelete = useDeleteChat();
  const projects = useContext(ProjectsContext);

  /** This chat as the lists know it (title, pin), or as the window shows it when no list has
   * it yet (a new chat before the next refresh). */
  function thisChat(): Chat {
    const listed = projects
      ?.getState()
      .snapshot?.chats.find((c) => c.profile === profile && c.id === sessionId);
    if (listed) return listed;
    const title = status.title ?? state.windows.find((w) => w.id === windowId)?.title ?? null;
    return {
      profile,
      id: sessionId,
      title,
      source: params.source ?? null,
      cwd,
      gitRepoRoot: null,
      lastActive: null,
      startedAt: null,
      pinned: false,
      // Not listed yet = a new chat started here: one segment.
      compressed: false,
      projectId: null,
      folder: null,
    };
  }

  useEffect(() => {
    session.setOnError(showError);
  }, [session, showError]);

  useEffect(
    () => startChat(session, { cwd, fresh, priority, restored }),
    [session, cwd, fresh, priority, restored],
  );

  // Hermes names new chats (and renames old ones): the title bar follows.
  useEffect(() => {
    if (status.title) {
      dispatch({
        type: 'setTitle',
        id: windowId,
        title: status.title,
        titleTail: chatTitleTail(profile),
      });
    }
  }, [dispatch, windowId, status.title, profile]);

  // The window becomes the active one (opened, taskbar, restored, "Go to chat", opened again,
  // its title bar clicked): the cursor goes into the message box (#77). A press inside the
  // window leaves it to that press's click, so the click does what it does on its own.
  useEffect(() => {
    if (!inFront) {
      pressActivates.current = false;
      return;
    }
    const el = root.current;
    if (pressActivates.current || !el || el.contains(document.activeElement)) return;
    if (!dialogInTheWay(el)) input.current?.focus();
  }, [inFront]);

  // The click that made the window active: on the history or empty space, the cursor goes into
  // the message box. Not on a button, link or field (it does its own thing), not while text is
  // selected (a drag selection stays), and not while a dialog has focus. Focusing on click, not
  // on press, keeps WebKit's drag selection intact.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    function onClick(e: MouseEvent) {
      if (!pressActivates.current) return;
      pressActivates.current = false;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest(INTERACTIVE)) return;
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed) return;
      if (el && !dialogInTheWay(el)) input.current?.focus();
    }
    el.addEventListener('click', onClick);
    return () => el.removeEventListener('click', onClick);
  }, []);

  const where = [params.place, params.source ? `started in ${params.source}` : 'new chat']
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      className="chat-window"
      ref={root}
      // Runs in the same event as the window manager's focus, before the window re-renders.
      onPointerDownCapture={() => {
        pressActivates.current = !inFront;
      }}
    >
      {/* Messenger's menu bar (G-3, #65): File › Delete / Close, Actions › Stop reply. */}
      <MenuBar
        menus={[
          {
            label: 'File',
            items: [
              // XP Explorer's File menu: Delete, a line, Close (#131). Asks first, always.
              ...(askDelete
                ? [{ label: 'Delete', onSelect: () => askDelete(thisChat(), input.current) }]
                : []),
              {
                label: 'Close',
                separatorBefore: askDelete !== null,
                onSelect: () => dispatch({ type: 'close', id: windowId }),
              },
            ],
          },
          {
            label: 'Actions',
            items: [
              {
                label: 'Stop reply',
                disabled: status.replying === 0 || status.stopping,
                onSelect: () => void session.stop(),
              },
            ],
          },
        ]}
      />
      <div className="chat-window__head">
        <img src={iconUrl('agent', 32)} alt="" width={32} height={32} />
        <div>
          <p className="chat-window__to">
            To: {profile} {params.task && <BoardChip task={params.task} />}
          </p>
          <p className="chat-window__where">{where}</p>
        </div>
        {status.replying > 0 && (
          // Stop reply = ACP `session/cancel` (#26): only this reply; the chat stays open.
          <button
            type="button"
            className="chat-window__stop"
            disabled={status.stopping}
            onClick={() => void session.stop()}
          >
            ■ Stop reply
          </button>
        )}
      </div>
      {status.loadError != null && status.phase === 'ended' && (
        <LoadFailed
          error={status.loadError}
          onClose={() => dispatch({ type: 'close', id: windowId })}
        />
      )}
      <Transcript session={session} profile={profile} />
      <SendBox
        inputRef={input}
        profile={profile}
        disabled={status.phase === 'loading' || status.phase === 'reconnecting'}
        onSend={(text) => void session.send(text)}
      />
      <div className="chat-window__statusbar xp-statusbar">
        <p className="chat-window__status" role="status">
          {statusText(status)}
        </p>
        <SizeGrip />
      </div>
    </div>
  );
}

/** This window is the active one and not minimised. */
function isInFront(windowId: string, state: WmState): boolean {
  const win = state.windows.find((w) => w.id === windowId);
  return state.activeId === windowId && win !== undefined && !win.minimized;
}

/** What a click handles itself: the cursor stays where that click puts it. */
const INTERACTIVE =
  'a[href], button, input, select, textarea, summary, label, [role="button"], [contenteditable]:not([contenteditable="false"])';
const DIALOG = '[role="dialog"], [role="alertdialog"], dialog[open]';

/** A dialog has focus, or one belonging to this chat is open: it keeps focus. */
function dialogInTheWay(chat: Element): boolean {
  return document.activeElement?.closest(DIALOG) != null || chat.querySelector(DIALOG) !== null;
}

/**
 * `session/load` failed (deleted chat, profile gone, any Hermes error): the window stays where
 * it is and says so with Hermes's error as it came, plus Close. No retry button and no retry
 * of ours (#82); sending a message still tries the chat again, as before.
 */
function LoadFailed({ error, onClose }: { error: unknown; onClose: () => void }) {
  const text = toErrorText(error);
  return (
    <div className="chat-window__failed" role="alert">
      <p className="chat-window__failed-summary">{text.summary}</p>
      {text.hermes !== '' && <pre className="chat-window__failed-hermes">{text.hermes}</pre>}
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

function statusText(s: Status): string {
  if (s.phase === 'loading') return 'Loading…';
  if (s.phase === 'reconnecting') return 'Reconnecting…';
  if (s.phase === 'ended') return s.ended ?? '';
  if (s.stopping) return 'Stopping…';
  if (s.waiting > 0) return 'Waiting for your approval';
  if (s.replying > 0) return 'replying…';
  return '';
}

/** How close to the bottom still counts as "at the bottom" (px). */
const BOTTOM_SLACK = 24;

/**
 * The messages. Subscribes to the list of ids only; each row to its own item.
 *
 * While the view is at the bottom it follows everything added or grown (#74, #121), like
 * Messenger's history: reply text, thinking, tool cards (also when one grows later), approval
 * cards, notes, the send box taking or giving back room. Only the user moving the view UP
 * stops the follow; getting back to the bottom starts it again. Scroll events our own follow
 * causes arrive a frame later, when newer text may already have made the history taller, so
 * "far from the bottom" alone never switches it off (#121).
 */
function Transcript({ session, profile }: { session: ChatSession; profile: string }) {
  const order = useSyncExternalStore(session.subscribe, session.getOrder);
  const ref = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // The scroll position at the last look, to tell a move up (the user) from content growth.
  const lastTop = useRef(0);

  // An opened chat starts at its newest message (#74): history already here when the window
  // mounts lands at the bottom at once. One observer on the box (window resized, send box
  // grown, minimised and shown again) and one on the content (anything added or grown inside).
  useLayoutEffect(() => {
    const el = ref.current;
    const inner = rows.current;
    if (!el || !inner) return;
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => follow(el, stick, lastTop));
    observer.observe(el);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [session]);

  // Sending a message brings the view back down, so the message and its reply are in view.
  // When `session/load` ends, the view goes to the newest message, whatever scroll events the
  // replay caused on the way. The next frame follows (also covers updates that change no size).
  useEffect(() => {
    let count = session.getOrder().length;
    let loading = session.getStatus().phase === 'loading';
    return session.subscribe(() => {
      const order = session.getOrder();
      if (order.length > count && session.item(order[order.length - 1] ?? '')?.kind === 'user') {
        stick.current = true;
      }
      count = order.length;
      const nowLoading = session.getStatus().phase === 'loading';
      if (loading && !nowLoading) stick.current = true;
      loading = nowLoading;
      requestAnimationFrame(() => {
        const el = ref.current;
        if (el) follow(el, stick, lastTop);
      });
    });
  }, [session]);

  return (
    <div
      className="chat-window__transcript"
      role="log"
      aria-label={`Chat with ${profile}`}
      // Scrollable with the keyboard too.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      ref={ref}
      onScroll={(e) => noteScroll(e.currentTarget, stick, lastTop)}
    >
      <div className="chat-window__rows" ref={rows}>
        {order.map((id) => (
          <Row key={id} session={session} id={id} profile={profile} />
        ))}
      </div>
    </div>
  );
}

type Flag<T> = { current: T };

/** Reads where the view is: back at the bottom = follow; moved up and not there = stop. */
function noteScroll(el: HTMLElement, stick: Flag<boolean>, lastTop: Flag<number>) {
  // A hidden (minimised) box has no size and WebKit drops its scroll position: not a move.
  if (el.clientHeight === 0) {
    lastTop.current = 0;
    return;
  }
  if (el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK) stick.current = true;
  // 1 px of slack: Retina scroll positions are fractional.
  else if (el.scrollTop < lastTop.current - 1) stick.current = false;
  lastTop.current = el.scrollTop;
}

/** Keeps a view that is at the bottom there. A move up not yet reported counts first. */
function follow(el: HTMLElement, stick: Flag<boolean>, lastTop: Flag<number>) {
  noteScroll(el, stick, lastTop);
  if (!stick.current || el.clientHeight === 0) return;
  el.scrollTop = el.scrollHeight;
  lastTop.current = el.scrollTop;
}

const Row = memo(function Row({
  session,
  id,
  profile,
}: {
  session: ChatSession;
  id: string;
  profile: string;
}) {
  const item = useSyncExternalStore(session.subscribe, () => session.item(id));
  if (!item) return null;
  if (item.kind === 'approval') {
    return (
      <ApprovalCard
        item={item}
        profile={profile}
        onAnswer={(optionId) => void session.answer(id, optionId)}
      />
    );
  }
  return <ItemView item={item} profile={profile} />;
});

/** The user's name in the chat, as on the welcome screen's tile. */
const USER_NAME = 'Guest';

/** Messenger's message line (G-1, #65): a grey "<name> says:" line, then the message
 * indented, with no box. */
function Said({ who, kind, text }: { who: string; kind: 'user' | 'agent'; text: string }) {
  return (
    <div className={`chat-line chat-line--${kind}`}>
      <p className="chat-line__who">{who} says:</p>
      <div className={`chat-msg chat-msg--${kind}`}>{shown(text)}</div>
    </div>
  );
}

function ItemView({ item, profile }: { item: Exclude<Item, ApprovalItem>; profile: string }) {
  switch (item.kind) {
    case 'user':
      return <Said who={USER_NAME} kind="user" text={item.text} />;
    case 'agent':
      return <Said who={profile} kind="agent" text={item.text} />;
    case 'thought':
      return (
        <div className="chat-msg chat-msg--thought">
          <span className="visually-hidden">Thinking: </span>
          {shown(item.text)}
        </div>
      );
    case 'note':
      return <p className="chat-note">{item.text}</p>;
    case 'tool':
      return <ToolCard item={item} />;
  }
}

/** Hermes starts follow-up messages with blank lines; they are not shown as empty space. */
const shown = (text: string) => text.replace(/^\n+/, '');

const STATUS_MARK: Record<string, string> = {
  completed: '✓',
  failed: '✗',
  in_progress: '…',
  pending: '…',
};

function ToolCard({ item }: { item: Extract<Item, { kind: 'tool' }> }) {
  const details = toolText(item.content);
  const line = (
    <>
      <span className="chat-tool__mark" role="img" aria-label={item.status ?? 'started'}>
        {STATUS_MARK[item.status ?? ''] ?? '•'}
      </span>
      <span className="chat-tool__title">{item.title ?? item.toolCallId}</span>
    </>
  );
  return (
    <div className={`chat-tool chat-tool--${item.status ?? 'none'}`}>
      {details ? (
        // The whole title line opens the details; "details ▸" sits at its right end.
        <details className="chat-tool__details">
          <summary className="chat-tool__line">
            {line}
            <span className="chat-tool__more">
              details <span aria-hidden="true">▸</span>
            </span>
          </summary>
          <pre>{details}</pre>
        </details>
      ) : (
        <div className="chat-tool__line">{line}</div>
      )}
    </div>
  );
}

/**
 * Hermes's `session/request_permission` (wireframe 05, item 4): what Hermes asks, then one
 * button per option Hermes sent, its label verbatim, in Hermes's order. Nothing is preselected
 * and focus is never moved onto a button, so a key pressed while typing cannot answer it.
 * Afterwards the card shows the answer that was sent.
 */
function ApprovalCard({
  item,
  profile,
  onAnswer,
}: {
  item: ApprovalItem;
  profile: string;
  onAnswer: (optionId: string) => void;
}) {
  const headId = useId();
  const card = useRef<HTMLDivElement>(null);
  const call = item.request.toolCall as { title?: unknown; content?: unknown } | null;
  const title = typeof call?.title === 'string' ? call.title : '';
  const details = toolText(call?.content ?? null);
  const asking = item.state === 'open' || item.state === 'sending';

  // The clicked button goes away: keep the keyboard user on the card, not lost on the page.
  useEffect(() => {
    const el = card.current;
    const active = document.activeElement;
    if (item.state !== 'open' && el && (active === document.body || el.contains(active))) {
      el.focus();
    }
  }, [item.state]);

  return (
    <div
      ref={card}
      className={`chat-approval chat-approval--${item.state}`}
      role="group"
      aria-labelledby={headId}
      tabIndex={-1}
    >
      <p className="chat-approval__head" id={headId}>
        <span className="chat-approval__mark" aria-hidden="true">
          !
        </span>
        <span>
          <strong>{profile} asks:</strong> {title}
        </span>
      </p>
      {details && <pre className="chat-approval__details">{details}</pre>}
      {asking ? (
        <>
          {/* Messenger invitation links (G-2, #65): real buttons drawn as links. */}
          <div className="chat-approval__options">
            {item.request.options.map((option) => (
              <button
                key={option.optionId}
                type="button"
                className="xp-plain chat-approval__option"
                disabled={item.state === 'sending'}
                onClick={() => onAnswer(option.optionId)}
              >
                {option.name}
              </button>
            ))}
          </div>
          <p className="chat-approval__hint">
            {item.state === 'sending'
              ? 'Sending your answer…'
              : `${profile} waits until you click.`}
          </p>
        </>
      ) : item.state === 'answered' ? (
        <p className="chat-approval__answer">
          You answered: <strong>{item.answer}</strong>
        </p>
      ) : (
        <p className="chat-approval__answer">Hermes no longer asks this. Nothing was sent.</p>
      )}
    </div>
  );
}

/** A tool call's content (ACP content blocks) as text, as Hermes wrote it. */
function toolText(content: HermesJson): string {
  if (content === null || content === undefined) return '';
  const blocks = Array.isArray(content) ? (content as unknown[]) : [content];
  return blocks
    .map((b) => {
      const block = b as {
        type?: string;
        content?: { type?: string; text?: string };
        path?: string;
        oldText?: string | null;
        newText?: string;
      };
      if (block.type === 'content' && typeof block.content?.text === 'string') {
        return block.content.text;
      }
      if (block.type === 'diff') {
        return [block.path ?? '', block.oldText ?? '', '→', block.newText ?? ''].join('\n');
      }
      return JSON.stringify(b, null, 2);
    })
    .join('\n\n');
}

function SendBox({
  inputRef,
  profile,
  disabled,
  onSend,
}: {
  /** The window puts the cursor here when it becomes active (#77). */
  inputRef: RefObject<HTMLTextAreaElement | null>;
  profile: string;
  disabled: boolean;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState('');

  // The box grows with its text, up to a cap, and shrinks back (also to the start height after
  // sending) (#100). The window keeps its size: the transcript gives up the height, and its
  // own ResizeObserver (#74) keeps a view that was at the bottom on the newest message.
  useLayoutEffect(() => {
    const box = inputRef.current;
    if (box) fitSendBox(box);
  }, [text, inputRef]);

  // Resizing the window changes the cap (a third of its content height).
  useLayoutEffect(() => {
    const box = inputRef.current;
    const win = box?.closest('.chat-window');
    if (!box || !win || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => fitSendBox(box));
    observer.observe(win);
    return () => observer.disconnect();
  }, [inputRef]);

  function send(e?: FormEvent) {
    e?.preventDefault();
    if (disabled || !text.trim()) return;
    onSend(text);
    setText('');
  }

  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter is a new line; Enter while composing (IME) is the IME's.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  return (
    <form className="chat-window__send" onSubmit={send}>
      <textarea
        ref={inputRef}
        aria-label={`Message ${profile}`}
        placeholder={`Message ${profile}…`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={keyDown}
      />
      <button type="submit" disabled={disabled || !text.trim()}>
        Send
      </button>
    </form>
  );
}

import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { HermesJson } from '../../hermes/acp';
import { THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { iconUrl } from '../../icons';
import { useWindowManager } from '../../wm/context';
import type { AppProps } from '../types';
import type { ApprovalItem, ChatSession, Item, Status } from './chatSession';
import { chatFor, startChat } from './openChats';
import { chatTitleTail } from './openChatWindow';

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
  const showError = useShowError();
  const { dispatch } = useWindowManager();
  const session = useMemo(
    () => chatFor({ connectionId: THIS_MAC, profile, sessionId }),
    [profile, sessionId],
  );
  const status = useSyncExternalStore(session.subscribe, session.getStatus);

  useEffect(() => {
    session.setOnError(showError);
  }, [session, showError]);

  useEffect(() => startChat(session, { cwd, fresh }), [session, cwd, fresh]);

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

  const where = [params.place, params.source ? `started in ${params.source}` : 'new chat']
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="chat-window">
      <div className="chat-window__head">
        <img src={iconUrl('agent', 32)} alt="" width={32} height={32} />
        <div>
          <p className="chat-window__to">To: {profile}</p>
          <p className="chat-window__where">{where}</p>
        </div>
      </div>
      <div className="chat-window__bar">
        {status.replying > 0 && (
          // Stop reply = ACP `session/cancel` (#26): only this reply; the chat stays open.
          <button type="button" disabled={status.stopping} onClick={() => void session.stop()}>
            ■ Stop reply
          </button>
        )}
        <span className="chat-window__status" role="status">
          {statusText(status)}
        </span>
      </div>
      <Transcript session={session} profile={profile} />
      <SendBox
        profile={profile}
        disabled={status.phase === 'loading' || status.phase === 'reconnecting'}
        onSend={(text) => void session.send(text)}
      />
    </div>
  );
}

function statusText(s: Status): string {
  if (s.phase === 'loading') return 'Opening the chat…';
  if (s.phase === 'reconnecting') return 'Reconnecting…';
  if (s.phase === 'ended') return s.ended ?? '';
  if (s.stopping) return 'Stopping…';
  if (s.waiting > 0) return 'Waiting for your approval';
  if (s.replying > 0) return 'replying…';
  return '';
}

/** The messages. Subscribes to the list of ids only; each row to its own item. */
function Transcript({ session, profile }: { session: ChatSession; profile: string }) {
  const order = useSyncExternalStore(session.subscribe, session.getOrder);
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // An opened chat starts at its newest message (#74): history already here when the window
  // mounts lands at the bottom at once. A minimised window is `hidden` (display: none), which
  // drops the scroll position: when the box gets its size again (restore, reopen, resize), a
  // view that was at the bottom goes back there.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [session]);

  // Follow the reply while the view is at the bottom; leave it alone once the user scrolls up.
  // Sending a message brings the view back down, so the message and its reply are in view.
  // When `session/load` ends, the view goes to the newest message, whatever scroll events the
  // replay caused on the way.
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
        if (el && stick.current) el.scrollTop = el.scrollHeight;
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
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {order.map((id) => (
        <Row key={id} session={session} id={id} profile={profile} />
      ))}
    </div>
  );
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
  return <ItemView item={item} />;
});

function ItemView({ item }: { item: Exclude<Item, ApprovalItem> }) {
  switch (item.kind) {
    case 'user':
      return <div className="chat-msg chat-msg--user">{shown(item.text)}</div>;
    case 'agent':
      return <div className="chat-msg chat-msg--agent">{shown(item.text)}</div>;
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
          <div className="chat-approval__options">
            {item.request.options.map((option) => (
              <button
                key={option.optionId}
                type="button"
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
  profile,
  disabled,
  onSend,
}: {
  profile: string;
  disabled: boolean;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);

  // A chat window opens ready to type.
  useEffect(() => {
    box.current?.focus();
  }, []);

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
        ref={box}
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

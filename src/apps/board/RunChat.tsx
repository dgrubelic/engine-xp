/**
 * The Board's run viewer (#94): a board run's chat, read-only, in the chat window's own form
 * (Messenger's conversation window with the typing box off).
 *
 * Every run chat of a task that is not done opens here (watch-only is per task, fix 1), and so
 * does any board chat for which Hermes stored no folder (`session/load` with a guessed folder
 * would move the chat). Hermes refuses ACP `session/load` of a chat whose kanban worker is
 * still running (`session_busy`); `hermes sessions export --session-id` works mid-run, so this
 * window shows that, read again with each tick of the shared board read (no timer of its own)
 * and on F5. It has no way to send anything. Once the task is done, "Open chat" goes through
 * the shared `openBoardChat`, as the Board's "Open chat ▾" does.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { sessionExport, type ChatExport } from '../../hermes/board';
import { THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { toErrorText, type ErrorText } from '../../hermes/errorText';
import { useProjects } from '../../hermes/projectsContext';
import { iconUrl } from '../../icons';
import { useWindowManager } from '../../wm/context';
import { taskKey } from '../chats/contacts';
import { useBoardPeek } from '../chats/useBoard';
import { openBoardChat } from './openBoardChat';
import { MenuBar, SizeGrip } from '../explorer/Explorer';
import { navKey } from '../explorer/navigation';
import type { AppProps } from '../types';
import { BoardChip } from './BoardChip';
import { viewItems, type ViewItem } from './runChatModel';
import './board.css';

type Read = { chat: ChatExport; at: number } | { error: ErrorText; at: number };

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

export function RunChat({ windowId, params }: AppProps) {
  const profile = params.profile ?? '';
  const sessionId = params.sessionId ?? '';
  const task = params.task ?? '';
  const run = params.run ?? '';
  const { dispatch, openApp } = useWindowManager();
  const { snapshot } = useProjects();
  const showError = useShowError();
  const [read, setRead] = useState<Read | null>(null);
  const busy = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // The shared board read (Wingy keeps it going on the desktop): the task's status, and the
  // tick on which the chat is read again. Never a read of its own.
  const board = useBoardPeek(THIS_MAC);
  const status = board?.find((t) => taskKey(t) === task)?.status ?? null;
  // Watch-only is per task (#94 fix 1): a run chat opens for writing only once the task is
  // done. "Chat it was created in" (run 0) is here only because Hermes stored no folder.
  const isRun = run !== '0';
  const writable = !isRun || status === 'done';

  const reread = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    sessionExport(THIS_MAC, profile, sessionId).then(
      (chat) => {
        busy.current = false;
        setRead({ chat, at: Date.now() });
      },
      (e: unknown) => {
        busy.current = false;
        setRead({ error: toErrorText(e), at: Date.now() });
      },
    );
  }, [profile, sessionId]);

  // On open, then on each board tick until the task is done, and once more then.
  const doneSeen = useRef(false);
  useEffect(() => {
    if (doneSeen.current) return;
    if (writable) doneSeen.current = true;
    reread();
  }, [board, writable, reread]);

  const title = read && 'chat' in read ? read.chat.title : null;
  useEffect(() => {
    if (title) dispatch({ type: 'setTitle', id: windowId, title, titleTail: ` · ${profile}` });
  }, [dispatch, windowId, title, profile]);

  // F5 reads the chat now (Explorer's key).
  const keys = useRef(reread);
  useEffect(() => {
    keys.current = reread;
  });
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onKey = (e: KeyboardEvent) => {
      if (navKey(e) !== 'refresh' || e.defaultPrevented) return;
      e.preventDefault();
      keys.current();
    };
    root.addEventListener('keydown', onKey);
    return () => root.removeEventListener('keydown', onKey);
  }, []);

  const items = useMemo(
    () => (read && 'chat' in read ? viewItems(read.chat, profile) : null),
    [read, profile],
  );

  const chat = read && 'chat' in read ? read.chat : null;
  const folderless = chat !== null && (chat.cwd === null || chat.cwd.trim() === '');
  const canOpen = writable && chat !== null && !folderless;

  /** The same shared path as the Board's "Open chat ▾": same folder, same Project line. */
  function openChat() {
    if (!chat) return;
    openBoardChat(
      {
        profile,
        sessionId,
        task,
        taskStatus: status,
        run: Number(run) || 0,
        title: title ?? 'Board run',
      },
      { openApp, snapshot, chat },
    ).catch((e: unknown) => showError(e, { title: 'Board' }));
  }

  // Why it is read-only, as visible text (not a placeholder).
  const why = !writable
    ? status === 'running'
      ? 'The board task is running: this chat is watch only.'
      : status
        ? `The board task is ${status}, not done: its run chats stay read-only, since the board may give it a new worker.`
        : 'Watch only until the board task is done.'
    : folderless
      ? 'Hermes has no folder stored for this chat, so it can only be read here.'
      : null;
  // The live region holds only this state word: the clock beside it is plain text, so a
  // screen reader speaks a change of state, not every re-read.
  const stateWord = !read
    ? 'Reading the chat…'
    : !writable
      ? 'watch only, read again with the board every 10 s'
      : folderless
        ? 'read only: no folder stored'
        : isRun
          ? 'the task is done'
          : 'read';

  return (
    <div className="chat-window board-run" ref={rootRef}>
      <MenuBar
        menus={[
          {
            label: 'File',
            items: [{ label: 'Close', onSelect: () => dispatch({ type: 'close', id: windowId }) }],
          },
          {
            label: 'View',
            items: [{ label: 'Refresh', shortcut: 'F5', onSelect: reread }],
          },
        ]}
      />
      <div className="chat-window__head">
        <img src={iconUrl('agent', 32)} alt="" width={32} height={32} />
        <div>
          <p className="chat-window__to">
            To: {profile} {task !== '' && <BoardChip task={task} />}
          </p>
          <p className="chat-window__where">
            {!isRun
              ? 'Chat it was created in'
              : `${run !== '' ? `Run ${run} · ` : ''}${status ? `board task ${status}` : 'board task'}`}
          </p>
        </div>
      </div>
      {read && 'error' in read && (
        <div className="chat-window__failed" role="alert">
          <p className="chat-window__failed-summary">{read.error.summary}</p>
          {read.error.hermes !== '' && (
            <pre className="chat-window__failed-hermes">{read.error.hermes}</pre>
          )}
        </div>
      )}
      <History items={items ?? []} profile={profile} />
      {canOpen ? (
        <div className="board-run__ended">
          <p>
            {isRun
              ? 'This task is done: its chat can be opened and continued.'
              : 'This chat can be opened and continued.'}
          </p>
          <button type="button" onClick={openChat}>
            Open chat
          </button>
        </div>
      ) : (
        <>
          {why !== null && (
            <p className="board-run__why" id={`${windowId}-why`}>
              {why}
            </p>
          )}
          {/* Messenger's typing box, turned off. */}
          <div className="chat-window__send board-run__send">
            <textarea
              disabled
              aria-label={`Message ${profile}`}
              aria-describedby={why !== null ? `${windowId}-why` : undefined}
            />
            <button type="button" disabled>
              Send
            </button>
          </div>
        </>
      )}
      <div className="chat-window__statusbar xp-statusbar">
        <p className="chat-window__status">
          {/* No-break space: the status line is a flex box, which drops a plain edge space. */}
          {read && (
            <>
              Read at {clock(read.at)} ·{'\u00a0'}
            </>
          )}
          <span role="status">{stateWord}</span>
        </p>
        <SizeGrip />
      </div>
    </div>
  );
}

/** How close to the bottom still counts as "at the bottom" (px), as in the chat window. */
const BOTTOM_SLACK = 24;

/** The messages. At the bottom it follows new ones (each re-read), like the chat window. */
function History({ items, profile }: { items: ViewItem[]; profile: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items]);
  return (
    <div
      className="chat-window__transcript"
      role="log"
      aria-label={`Chat with ${profile} (watch only)`}
      // Scrollable with the keyboard too.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK;
      }}
    >
      <div className="chat-window__rows">
        {items.map((item) =>
          item.kind === 'said' ? (
            <div key={item.key} className={`chat-line chat-line--${item.side}`}>
              <p className="chat-line__who">{item.who} says:</p>
              <div className={`chat-msg chat-msg--${item.side}`}>{item.text}</div>
            </div>
          ) : (
            <div
              key={item.key}
              className={`chat-tool chat-tool--${item.done ? 'completed' : 'in_progress'}`}
            >
              <details className="chat-tool__details">
                <summary className="chat-tool__line">
                  <span
                    className="chat-tool__mark"
                    role="img"
                    aria-label={item.done ? 'completed' : 'in progress'}
                  >
                    {item.done ? '✓' : '…'}
                  </span>
                  <span className="chat-tool__title">{item.title}</span>
                  <span className="chat-tool__more">
                    details <span aria-hidden="true">▸</span>
                  </span>
                </summary>
                <pre>{item.details}</pre>
              </details>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

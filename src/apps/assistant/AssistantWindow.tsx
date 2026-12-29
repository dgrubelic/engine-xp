import { useState, useSyncExternalStore } from 'react';
import { useShowError } from '../../hermes/errorContext';
import type { NeedsYouItem } from '../chats/contacts';
import { useNeedsYou } from '../chats/useNeedsYou';
import type { AppProps } from '../types';
import { logText, logWho, timeLabel, type LogEntry } from './assistantLog';
import { assistant } from './assistantStore';

type Tab = 'waiting' | 'log';

/**
 * Wingy's window (#31): Waiting = the same items as the Needs-you box; Log = the plain list
 * (`assistantLog`), newest first. Go to chat only brings that chat's window to the front.
 */
export function AssistantWindow({ windowId }: AppProps) {
  const showError = useShowError();
  const state = useSyncExternalStore(assistant.subscribe, assistant.get);
  const { items, goToChat, showTask } = useNeedsYou(showError);
  const [tab, setTab] = useState<Tab>('waiting');
  const [copied, setCopied] = useState(false);
  const id = (t: Tab) => `${windowId}-${t}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(logText(state.log));
      setCopied(true);
    } catch (e) {
      showError(e);
    }
  }

  const tabButton = (t: Tab, label: string) => (
    <button
      type="button"
      role="tab"
      id={`${id(t)}-tab`}
      aria-selected={tab === t}
      aria-controls={id(t)}
      onClick={() => setTab(t)}
    >
      {label}
    </button>
  );

  return (
    <div className="assistant-window">
      {/* XP.css draws tabs only for `menu[role=tablist]`. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role */}
      <menu role="tablist" aria-label="Wingy">
        {tabButton('waiting', `Waiting (${items.length})`)}
        {tabButton('log', 'Log')}
      </menu>
      {tab === 'waiting' ? (
        <article
          role="tabpanel"
          id={id('waiting')}
          aria-labelledby={`${id('waiting')}-tab`}
          className="assistant-window__panel"
        >
          <p className="assistant-window__note">The same items as Needs you in Chats.</p>
          <WaitingList items={items} onGoToChat={goToChat} onShowTask={showTask} />
        </article>
      ) : (
        <article
          role="tabpanel"
          id={id('log')}
          aria-labelledby={`${id('log')}-tab`}
          className="assistant-window__panel"
        >
          <p className="assistant-window__note">
            Plain list from Hermes records. Newest first. No AI summary.
          </p>
          <LogList entries={state.log} ready={state.logReady} onGoToChat={goToChat} />
          <p className="assistant-window__note">
            Not in the log: chats that finish in Telegram or the CLI (Hermes sends no event the app
            can watch). Lines about chats opened here last until the app quits.
          </p>
          <div className="assistant-window__foot">
            <button type="button" disabled={state.log.length === 0} onClick={() => void copy()}>
              Copy list
            </button>
            <span role="status">{copied ? 'Copied.' : ''}</span>
          </div>
        </article>
      )}
    </div>
  );
}

function WaitingList({
  items,
  onGoToChat,
  onShowTask,
}: {
  items: readonly NeedsYouItem[];
  onGoToChat: (chatKey: string) => void;
  onShowTask: (taskId: string) => void;
}) {
  if (items.length === 0) {
    return <p className="assistant-window__empty">Nothing is waiting for you.</p>;
  }
  return (
    <ul className="assistant-window__list">
      {items.map((item) => (
        <li key={item.id} className="assistant-window__row">
          <span className="assistant-window__text">
            <span className="assistant-window__who">
              {item.profile} · {item.title}
            </span>{' '}
            <span className="assistant-window__detail">{item.detail}</span>
          </span>
          {item.chatKey !== undefined && (
            <button
              type="button"
              aria-label={`Go to chat: ${item.chat ?? item.detail}`}
              onClick={() => onGoToChat(item.chatKey ?? '')}
            >
              Go to chat
            </button>
          )}
          {item.taskId !== undefined && (
            <button
              type="button"
              aria-label={`Show task: ${item.detail}`}
              onClick={() => onShowTask(item.taskId ?? '')}
            >
              Show task
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function LogList({
  entries,
  ready,
  onGoToChat,
}: {
  entries: readonly LogEntry[];
  ready: boolean;
  onGoToChat: (chatKey: string) => void;
}) {
  // "Today" for the time labels: when the window opened (a stale day label is harmless).
  const [now] = useState(Date.now);
  if (entries.length === 0) {
    return (
      <p className="assistant-window__empty">
        {ready ? 'Nothing in the log yet.' : 'Reading the Hermes board…'}
      </p>
    );
  }
  return (
    <ol className="assistant-window__list assistant-window__log">
      {entries.map((e) => (
        <li key={e.id} className="assistant-window__row">
          <time className="assistant-window__time" dateTime={new Date(e.at).toISOString()}>
            {timeLabel(e.at, now)}
          </time>
          <span className="assistant-window__text">
            <span className="assistant-window__who">{logWho(e.profile)}</span> {e.text}
            {e.summary && (
              <span className="assistant-window__summary">
                {e.summary.label}: “{e.summary.text}”
              </span>
            )}
          </span>
          {e.chatKey !== undefined && (
            <button
              type="button"
              className="assistant-window__link"
              aria-label={`Go to chat: ${e.chat ?? ''}`}
              onClick={() => onGoToChat(e.chatKey ?? '')}
            >
              Go to chat
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

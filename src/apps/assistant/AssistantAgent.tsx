import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  kanbanRuns,
  onBoardWatch,
  watchBoard,
  watchEndedFailure,
  type BoardRun,
} from '../../hermes/board';
import { HermesError, THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { appInBackground, askNotifyPermission, notify } from '../../hermes/notify';
import { iconUrl } from '../../icons';
import { useWindowManager } from '../../wm/context';
import { subscribeChatTurns, type ChatTurn } from '../chat/openChats';
import { CHAT_APP } from '../chat/openChatWindow';
import { taskKey, type BoardTask } from '../chats/contacts';
import { useBoardsPeek } from '../chats/useBoard';
import { useNeedsYou } from '../chats/useNeedsYou';
import { chatInFront } from './chatInFront';
import { agentLabel, firstLine, logTasks } from './assistantLog';
import { assistant, type Balloon } from './assistantStore';

/** The Waiting / Log window's app id. */
export const ASSISTANT_APP = 'assistant';

/** How long an "agent finished" balloon stays (Needs-you balloons stay until handled). */
export const FINISHED_MS = 10_000;

/** `kanban runs` calls in flight at once while the log is first read. */
const RUNS_AT_ONCE = 3;

/** Runs `job` over `items`, at most `limit` at a time. */
async function inBatches<T>(items: readonly T[], limit: number, job: (item: T) => Promise<void>) {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await job(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
}

/** A board task that stopped running: from a watch line, or from a 60 s read of a board the
 * watch does not cover (#128). */
interface FinishedTask {
  board: string;
  taskId: string;
  kind: string;
  assignee: string | null;
}

/** The newest run that ended, if any. */
function lastEnded(runs: readonly BoardRun[]): BoardRun | null {
  return runs
    .filter((r) => typeof r.ended_at === 'number')
    .reduce<BoardRun | null>((a, r) => (a && (a.ended_at ?? 0) >= (r.ended_at ?? 0) ? a : r), null);
}

/**
 * The balloon on screen. Esc does what Later / OK does. When it closes (button, Esc or the
 * timer) with focus inside it, focus goes to Wingy, never away from e.g. a chat being typed
 * in. An "agent finished" balloon goes by itself after `FINISHED_MS`, counted again from the
 * start once the mouse and focus have left it.
 */
function AssistantBalloon({
  balloon,
  more,
  figure,
  goToChat,
  showTask,
}: {
  balloon: Balloon;
  more: number;
  figure: RefObject<HTMLButtonElement | null>;
  goToChat: (chatKey: string) => void;
  showTask: (taskId: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;

  const close = useCallback(
    (id: string) => {
      const inside = box.current?.contains(document.activeElement) === true;
      assistant.dismiss(id);
      if (inside) {
        setFocused(false);
        figure.current?.focus();
      }
    },
    [figure],
  );
  // The balloon's only focusable parts are its buttons, so Esc is handled on them.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    close(balloon.id);
  };

  useEffect(() => {
    if (balloon.kind !== 'finished' || held) return;
    const timer = setTimeout(() => close(balloon.id), FINISHED_MS);
    return () => clearTimeout(timer);
  }, [balloon, held, close]);

  return (
    <div
      ref={box}
      className="assistant-balloon"
      role="status"
      aria-label="Wingy says"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      <p className="assistant-balloon__head">{balloon.headline}</p>
      <p className="assistant-balloon__text">{balloon.text}</p>
      <div className="assistant-balloon__actions">
        {balloon.kind === 'needs' && balloon.chatKey !== undefined && (
          <button
            type="button"
            aria-label={`Go to chat: ${balloon.chat ?? ''}`}
            onKeyDown={onKeyDown}
            onClick={() => {
              goToChat(balloon.chatKey ?? '');
              assistant.dismiss(balloon.id);
            }}
          >
            Go to chat
          </button>
        )}
        {balloon.kind === 'needs' && balloon.taskId !== undefined && (
          <button
            type="button"
            aria-label={`Show task: ${balloon.text}`}
            onKeyDown={onKeyDown}
            onClick={() => {
              showTask(balloon.taskId ?? '');
              assistant.dismiss(balloon.id);
            }}
          >
            Show task
          </button>
        )}
        <button type="button" onKeyDown={onKeyDown} onClick={() => close(balloon.id)}>
          {balloon.kind === 'needs' ? 'Later' : 'OK'}
        </button>
        {more > 0 && <span className="assistant-balloon__more">+{more} more</span>}
      </div>
    </div>
  );
}

function announceOutside(balloons: readonly Pick<Balloon, 'headline' | 'text'>[]) {
  if (!appInBackground()) return;
  for (const b of balloons) void notify(b.headline, b.text);
}

/**
 * Wingy on the desktop (#31; #148): the white wing from our app icon, bottom right. It announces each new
 * Needs-you item once in a balloon (Go to chat leads to that chat's window, Later only hides
 * the balloon), says when an agent finished (board tasks via `hermes kanban watch`, chats
 * opened here via the ACP turn end), keeps the log, and sends a macOS notification for the
 * same when the app is not in front. About the chat the user is looking at it keeps quiet
 * (#58): log line only. Clicking it opens the Waiting / Log window. It never answers anything.
 * While a balloon is open the figure shows its announcing pose (wing raised, two short flaps
 * in CSS, none with reduced motion).
 */
export function AssistantAgent() {
  const showError = useShowError();
  const { openApp, state: wm } = useWindowManager();
  const state = useSyncExternalStore(assistant.subscribe, assistant.get);
  const { board, items, goToChat, showTask } = useNeedsYou(showError);
  // Hermes's current board: the watch runs on it, and follows it when it changes (#128).
  const reads = useBoardsPeek(THIS_MAC);
  const current = reads?.current ?? null;
  // Every board read once: the log is built from all of them.
  const allRead = reads?.complete ?? false;

  // Latest values for the event handlers below.
  const latest = useRef({ board, wm, showError, current });
  useEffect(() => {
    latest.current = { board, wm, showError, current };
  });

  // macOS's permission for notifications.
  useEffect(() => {
    void askNotifyPermission();
  }, []);

  // Each new Needs-you item: one balloon (and a notification when the app is not in front).
  const ids = items.map((i) => i.id).join('\n');
  useEffect(() => {
    // Not about a chat the user is looking at (#58): that one only goes in the log.
    const { wm } = latest.current;
    const appInFront = !appInBackground();
    announceOutside(
      assistant.announce(items, Date.now(), (i) => chatInFront(i.chatKey, wm, appInFront)),
    );
    // `ids` stands for `items` (a new array every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  // The log after a (re)start: the most recent board tasks' runs, read once per app run.
  useEffect(() => {
    if (!board || !allRead || !assistant.claimLogBuild()) return;
    let reported = false;
    void inBatches(logTasks(board), RUNS_AT_ONCE, async (task) => {
      try {
        const runs = await kanbanRuns(THIS_MAC, task.board, task.id);
        assistant.setRuns({ ...task, id: taskKey(task) }, runs);
      } catch (e) {
        if (!reported) latest.current.showError(e);
        reported = true;
      }
    }).then(() => assistant.setLogReady());
  }, [board, allRead]);

  // "Agent finished" for board tasks: the task's runs, then a balloon. `key` = board + id.
  const onTask = useRef(async (board: string, e: Omit<FinishedTask, 'board'>) => {
    const known = latest.current.board?.find((t) => t.board === board && t.id === e.taskId);
    const task: Pick<BoardTask, 'id' | 'title' | 'assignee'> = {
      id: taskKey({ board, id: e.taskId }),
      title: known?.title ?? e.taskId,
      assignee: known?.assignee ?? e.assignee,
    };
    let runs: BoardRun[];
    try {
      runs = await kanbanRuns(THIS_MAC, board, e.taskId);
    } catch (error) {
      latest.current.showError(error);
      return;
    }
    assistant.setRuns(task, runs);
    // Blocked tasks get their Needs-you balloon from the board read.
    if (e.kind === 'blocked') return;
    const run = lastEnded(runs);
    const profile = run?.profile ?? task.assignee;
    const who = profile ? agentLabel(profile) : 'An agent';
    const summary = run?.summary ? `\nHermes summary: “${firstLine(run.summary)}”` : '';
    const balloon = {
      headline: `${who}: board task ${run?.outcome ?? e.kind}.`,
      text: `“${task.title}”${summary}`,
    };
    // Once per run of the task, also over a restart.
    const once = run ? `finished:${task.id}/${run.id}` : undefined;
    if (assistant.finished(balloon, undefined, once) !== null) announceOutside([balloon]);
  });

  // The other boards have no watch (one `kanban watch` covers one board): their "finished"
  // comes from the 60 s read, a task that was running there and no longer is (#128).
  const seen = useRef(new Map<string, string>());
  useEffect(() => {
    if (!board) return;
    const before = seen.current;
    const next = new Map<string, string>();
    for (const t of board) {
      const key = taskKey(t);
      next.set(key, t.status);
      if (t.board === latest.current.current) continue;
      if (before.get(key) === 'running' && t.status !== 'running' && t.status !== 'blocked') {
        void onTask.current(t.board, { taskId: t.id, kind: t.status, assignee: t.assignee });
      }
    }
    seen.current = next;
  }, [board]);

  // The watch runs on the current board and moves when Hermes's current board changes.
  useEffect(() => {
    if (current === null) return;
    watchBoard(THIS_MAC, current).catch((e: unknown) => latest.current.showError(e));
  }, [current]);

  useEffect(() => {
    const unlisten = onBoardWatch(({ connectionId, board, event }) => {
      if (connectionId !== THIS_MAC) return;
      if (event.type === 'task') void onTask.current(board, event);
      else if (event.type === 'unreadable') {
        assistant.note({ at: Date.now(), profile: 'Hermes', text: event.line });
      } else {
        assistant.note({
          at: Date.now(),
          profile: 'Hermes',
          text: 'board watch stopped (hermes kanban watch); it starts again with the app',
        });
        latest.current.showError(new HermesError(watchEndedFailure(event)));
      }
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, []);

  // "Agent finished" for chats opened in Chats: the ACP turn end.
  useEffect(
    () =>
      subscribeChatTurns(({ target, stopReason }: ChatTurn) => {
        if (target.connectionId !== THIS_MAC) return;
        const chatKey = `${THIS_MAC}/${target.profile}/${target.sessionId}`;
        const { wm } = latest.current;
        const chat =
          wm.windows.find((w) => w.appId === CHAT_APP && w.key === chatKey)?.title ?? 'a chat';
        const how = stopReason && stopReason !== 'end_turn' ? ` (${stopReason})` : '';
        const balloon = {
          headline: `${agentLabel(target.profile)} finished a reply.`,
          text: `In “${chat}”${how}`,
        };
        const said = assistant.finished(
          { ...balloon, chatKey, chat },
          {
            at: Date.now(),
            profile: target.profile,
            text: `finished a reply in “${chat}”${how} (this app)`,
            chatKey,
            chat,
          },
          undefined,
          chatInFront(chatKey, wm, !appInBackground()),
        );
        if (said !== null) announceOutside([balloon]);
      }),
    [],
  );

  const figure = useRef<HTMLButtonElement>(null);
  const balloon = state.balloons[0];
  const waiting = items.length;
  return (
    <div className="assistant">
      {balloon && (
        <AssistantBalloon
          balloon={balloon}
          more={state.balloons.length - 1}
          figure={figure}
          goToChat={goToChat}
          showTask={showTask}
        />
      )}
      <button
        ref={figure}
        type="button"
        className={`xp-plain assistant__figure${balloon ? ' is-announcing' : ''}`}
        aria-label={`Wingy: ${waiting} waiting. Open Waiting and Log`}
        data-tip="Wingy: Waiting and Log"
        onClick={() => openApp(ASSISTANT_APP)}
      >
        <img
          src={iconUrl(balloon ? 'assistant-figure-announcing' : 'assistant-figure')}
          alt=""
          width={48}
          height={72}
        />
        {waiting > 0 && (
          <span className="assistant__count" aria-hidden="true">
            {waiting}
          </span>
        )}
      </button>
    </div>
  );
}

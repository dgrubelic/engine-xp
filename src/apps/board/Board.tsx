/**
 * Board (#92): the Hermes board in the form of Outlook 2003 Tasks. Navigation Pane folder list
 * on the left (Needs you, By status, By agent, By project), the task list in the middle (two
 * lines per task, or the wide table with the reading pane off), the reading pane on the right
 * (#93, `ReadingPane.tsx`), the Advanced toolbar's Current View box as the Project: filter
 * (and, with 2+ Hermes boards, the Board: filter beside it, #128), and Outlook's "Filter
 * Applied" in the folder banner and status bar.
 *
 * Two writes, from the reading pane, the Actions menu or the row's right-click menu: Answer...
 * on a blocked task (#192, `AnswerTaskDialog`) and Take Off Agent... on an open task with an
 * agent (#193, Confirm Take Off Agent, `takeOffTask.ts`). Every task comes from the shared read of every Hermes board (`useBoardRead`, the
 * same one Chats and Wingy use; current board every 10 s, the others every 60 s): no second
 * poll, no `kanban stats`. A task is its board + id (`taskKey`) everywhere here.
 * Done tasks are in that read: the Done folder and the done part of agent and project folders
 * (#126) load the newest `DONE_PAGE` rows, "Show older" adds a page.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { useTaskPlaces } from './useTaskPlaces';
import { THIS_MAC } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { HermesGate } from '../../hermes/HermesGate';
import { useProjects } from '../../hermes/projectsContext';
import { iconUrl } from '../../icons';
import { ContextMenu, type ContextMenuItem } from '../../shell/ContextMenu';
import { useWindowManager } from '../../wm/context';
import { useDropMenu } from '../explorer/dropMenu';
import { MenuBar } from '../explorer/Explorer';
import { usePlaces } from '../explorer/places';
import { navKey } from '../explorer/navigation';
import { Grip, Toolbar, ToolbarButton, ToolbarSeparator } from '../explorer/Toolbar';
import { useBoardRead } from '../chats/useBoard';
import { isNeedsYou, taskKey } from '../chats/contacts';
import { AnswerTaskDialog } from './AnswerTaskDialog';
import { ConfirmDeleteDialog } from '../deleteChat/ConfirmDeleteDialog';
import {
  canTakeOff,
  CONFIRM_TITLE as TAKE_OFF_TITLE,
  confirmLines as takeOffLines,
  ERROR_TITLE as TAKE_OFF_ERROR,
  TAKE_OFF_COMMAND,
  takeOffTask,
} from './takeOffTask';
import type { AppProps } from '../types';
import { boardAsk, subscribeBoardAsk, type BoardLink } from './boardLinks';
import { ReadingPane } from './ReadingPane';
import type { ChatChoice } from './paneModel';
import { openBoardChat } from './openBoardChat';
import type { TaskDetail } from '../../hermes/board';
import { showTaskRequests, type ShowTaskRequest } from './showTask';
import { described } from '../../shell/described';
import {
  agentFolder,
  ALL_BOARDS,
  ALL_PROJECTS,
  boardName,
  matchesBoard,
  dateGroups,
  DONE_GROUP,
  DONE_PAGE,
  donePage,
  filterOfFolder,
  folderLabel,
  folderTree,
  groupCount,
  groupTasks,
  inFolder,
  isDated,
  isOpen,
  itemCount,
  matchesFind,
  matchesProject,
  NEEDS_YOU,
  newestFirst,
  NO_ASSIGNEE,
  NO_PROJECT,
  NO_PROJECT_NAME,
  projectFolder,
  projectLabel,
  rowTime,
  sameTasks,
  splitsDone,
  statusFolder,
  taskProject,
  timeText,
  folderName,
  type BoardItem,
  type FolderId,
  type FolderNode,
  type GroupBy,
  type TaskGroup,
} from './boardModel';
import './board.css';

export function Board({ windowId }: AppProps) {
  return (
    <HermesGate>
      <BoardWindow windowId={windowId} />
    </HermesGate>
  );
}

const GROUP_LABEL: Record<GroupBy, string> = {
  status: 'Status',
  agent: 'Agent',
  project: 'Project',
  board: 'Board',
  none: 'None',
};

function BoardWindow({ windowId }: { windowId: string }) {
  const showError = useShowError();
  const { dispatch, openApp } = useWindowManager();
  const { snapshot } = useProjects();
  const desktopPlaces = usePlaces();
  const chatMenu = useDropMenu('Open chat');
  const [folder, setFolder] = useState<FolderId>(NEEDS_YOU);
  const [back, setBack] = useState<FolderId[]>([]);
  const [filter, setFilter] = useState(ALL_PROJECTS);
  const [boardPick, setBoardPick] = useState(ALL_BOARDS);
  const [find, setFind] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [groupBy, setGroupBy] = useState<GroupBy>('status');
  const [readingPane, setReadingPane] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [groupOpen, setGroupOpen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [revealing, setRevealing] = useState<string | null>(null);
  const [sectionsShut, setSectionsShut] = useState<ReadonlySet<string>>(new Set());
  const [doneLimit, setDoneLimit] = useState(DONE_PAGE);
  // Answer Task (#192): the blocked task being answered, and the row's right-click menu.
  const [answering, setAnswering] = useState<BoardItem | null>(null);
  const [rowMenu, setRowMenu] = useState<{
    task: BoardItem;
    at: { x: number; y: number };
    row: HTMLElement;
  } | null>(null);
  // Where focus goes once Answer Task closes (its opener may be a menu item that is gone);
  // `holdWhile`: keep watching while it holds (after a Send: still blocked; after a take-off:
  // still has an agent), so focus is caught when the row or button goes on the next read.
  const answerFocus = useRef<{ key: string; holdWhile?: (t: BoardItem) => boolean } | null>(null);
  // Take Off Agent (#193): the task being asked about (with where focus goes back to), and
  // the one Hermes call in flight (a second Yes or a second ask finds it taken).
  const [takingOff, setTakingOff] = useState<{ task: BoardItem; from: HTMLElement | null } | null>(
    null,
  );
  const [takeOffBusy, setTakeOffBusy] = useState(false);
  const takeOffPending = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLUListElement>(null);
  const paneRef = useRef<HTMLElement>(null);
  const projectRef = useRef<HTMLSelectElement>(null);
  const boardRef = useRef<HTMLSelectElement>(null);
  const focusPane = useRef(false);
  // A row that gets focus once it renders (the first row the last "Show older" loaded, #96).
  const focusRow = useRef<string | null>(null);
  const scrollToRow = useRef<string | null>(null);

  const jump = useSyncExternalStore(showTaskRequests.subscribe, showTaskRequests.get);
  const [jumped, setJumped] = useState<ShowTaskRequest | null>(null);

  const { read, refresh, readNow } = useBoardRead(THIS_MAC, showError, showArchived);
  // The Board window opening reads `boards list` and every board at once (#128).
  useEffect(() => {
    refresh();
  }, [refresh]);
  const boards = useMemo(() => read?.boards ?? [], [read?.boards]);
  // One board: no Board: box, column, line-2 name or Group by entry (only the reading pane's
  // Board: line); they come and go with `boards list` (#128).
  const multi = boards.length > 1;
  const boardFilter = multi ? boardPick : ALL_BOARDS;
  const projects = useMemo(() => snapshot?.folders ?? [], [snapshot]);
  const readTasks = useMemo<BoardItem[]>(() => {
    const all = (read?.tasks ?? []) as BoardItem[];
    return showArchived ? all : all.filter((t) => t.status !== 'archived');
  }, [read, showArchived]);
  // A tick whose read holds the same tasks keeps the list from before, so nothing below is
  // filtered, sorted or grouped again (thousands of done tasks on a busy board, #126).
  const [held, setHeld] = useState<{ from: BoardItem[] | null; tasks: BoardItem[] }>({
    from: null,
    tasks: [],
  });
  if (held.from !== readTasks) {
    setHeld({ from: readTasks, tasks: sameTasks(held.tasks, readTasks) ? held.tasks : readTasks });
  }
  const tasks = held.tasks;
  const now = read?.at ?? 0;

  // Where each task shows (#91's `board_places`, the same rule that places chats), by task key;
  // a bound board's tasks count as its project (#128).
  const placements = useTaskPlaces(
    snapshot,
    tasks,
    (e) => showError(e, { title: 'Board' }),
    boards,
  );
  const places = useMemo(
    () =>
      new Map<string, string | null>(
        [...(placements?.values() ?? [])].map((p) => [p.taskId, p.folder]),
      ),
    [placements],
  );
  const isPlaced = placements !== null;

  const tree = useMemo(
    () =>
      folderTree(tasks, places, {
        showArchived,
        archivedKnown: read?.archived ?? false,
        filter,
        boardFilter,
        projects,
        placed: isPlaced,
      }),
    [tasks, places, showArchived, read?.archived, filter, boardFilter, projects, isPlaced],
  );
  const allFolders = [tree.needsYou, ...tree.sections.flatMap((s) => s.folders)];
  // A folder that went away (Show archived unticked, an agent without tasks) falls back to
  // Needs you.
  const current: FolderId = allFolders.some((f) => f.id === folder) ? folder : NEEDS_YOU;
  // "Show task" from the Needs-you box or Wingy (#95): Needs you opens with that task selected
  // and the reading pane on (its block reason is the pane's first part). Look for and the
  // Project: filter step aside so the row shows; Back returns to the folder that was open.
  if (jump !== null && jump.seq !== jumped?.seq) {
    setJumped(jump);
    setFind('');
    setFilter(ALL_PROJECTS);
    setBoardPick(ALL_BOARDS);
    setReadingPane(true);
    setSelected(jump.taskId);
    setRevealing(jump.taskId);
    if (current !== NEEDS_YOU) {
      setBack((b) => [...b, current]);
      setFolder(NEEDS_YOU);
    }
  }
  const currentLabel = folderLabel(current, projects);
  const dated = isDated(current);
  const split = splitsDone(current);
  const inCurrent = useMemo(
    () => tasks.filter((t) => inFolder(current, t, places) && matchesFind(t, find)),
    [tasks, current, places, find],
  );
  const shown = useMemo(
    () =>
      inCurrent.filter((t) => matchesProject(t, filter, places) && matchesBoard(t, boardFilter)),
    [inCurrent, filter, boardFilter, places],
  );
  // The open part (grouped as View ▸ Group By says) and the done part (newest first; sorted once
  // per changed list, not per page or tick). Done and Archived are all done part.
  const { openPart, donePart } = useMemo(() => {
    if (dated) return { openPart: [], donePart: newestFirst(shown) };
    if (!split) return { openPart: shown, donePart: [] };
    return {
      openPart: shown.filter(isOpen),
      donePart: newestFirst(shown.filter((t) => t.status === 'done')),
    };
  }, [dated, split, shown]);
  // Group By Board exists only with 2+ boards; with one it falls back to Status.
  const grouping: GroupBy = groupBy === 'board' && !multi ? 'status' : groupBy;
  const openGroups = useMemo(
    () => (openPart.length > 0 ? groupTasks(openPart, grouping, places, projects, boards) : []),
    [openPart, grouping, places, projects, boards],
  );
  const groups: TaskGroup[] = useMemo(() => {
    const page = donePart.slice(0, doneLimit);
    if (dated) return dateGroups(page, now);
    if (page.length === 0) return openGroups;
    return [...openGroups, { key: DONE_GROUP, title: 'done', tasks: page, total: donePart.length }];
  }, [dated, donePart, doneLimit, now, openGroups]);
  const projectFiltered = filter !== ALL_PROJECTS;
  const boardFiltered = boardFilter !== ALL_BOARDS;
  const filtered = projectFiltered || boardFiltered;
  const isOpenGroup = (g: TaskGroup) => groupOpen.get(`${current}/${g.key}`) ?? !g.closed;
  // A task revealed by a reading-pane link (`revealTask`): on the first render of its folder,
  // the group that holds it opens (a closed date group such as Yesterday, or one the user shut),
  // so its row shows, selected. A "Show task" before the first read waits for it.
  if (revealing !== null && read) {
    setRevealing(null);
    const g = groups.find((x) => x.tasks.some((t) => taskKey(t) === revealing));
    if (g && !isOpenGroup(g)) setGroupOpen((m) => new Map(m).set(`${current}/${g.key}`, true));
  }
  const visible = groups.flatMap((g) => (isOpenGroup(g) ? g.tasks : []));
  // The list's one Tab stop (roving tabindex): the selected row if it is visible, else the first
  // visible row, else (every group closed, e.g. Done or Archived) the first group header.
  const tabStopId =
    selected !== null && visible.some((v) => taskKey(v) === selected)
      ? selected
      : visible[0] && taskKey(visible[0]);
  const headTabStop = tabStopId === undefined ? groups.find((g) => g.title !== '')?.key : undefined;
  // Outlook's reading pane only shows an item of the current view: one that dropped out of the
  // list (folder, Project: filter or Look for changed) leaves the placeholder.
  const selectedTask = shown.find((t) => taskKey(t) === selected) ?? null;
  const inProjectFolder = current.startsWith('project:');

  useEffect(() => {
    // XP's "Document - Application" title (#96).
    dispatch({ type: 'setTitle', id: windowId, title: `${currentLabel} - Board` });
  }, [dispatch, windowId, currentLabel]);

  // Enter / double-click "opens" a task: the reading pane (turned on if it was off) gets focus.
  useEffect(() => {
    if (!focusPane.current) return;
    focusPane.current = false;
    paneRef.current?.focus();
  });

  // The last "Show older" goes away with its line: focus moves to the first row it loaded
  // instead of dropping to the page (#96).
  useEffect(() => {
    const id = focusRow.current;
    if (id === null) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-task="${CSS.escape(id)}"]`);
    if (!row) return;
    focusRow.current = null;
    row.focus();
  });

  // A revealed task's row scrolls into the list's view once it renders (its group just opened,
  // its page just loaded): the nearest edge, no smooth scroll (XP lists jump), and focus stays
  // where it is. Kept until the row is there (also before the first read, when "Show task"
  // just opened the Board), dropped once another task is selected.
  useEffect(() => {
    const id = scrollToRow.current;
    if (id === null) return;
    if (selected !== id) {
      scrollToRow.current = null;
      return;
    }
    const row = listRef.current?.querySelector<HTMLElement>(`[data-task="${CSS.escape(id)}"]`);
    if (!row) return;
    scrollToRow.current = null;
    row.scrollIntoView({ block: 'nearest' });
  });

  // "Show task" handled: the request is taken, the pane shows the task from its top (the block
  // reason) and gets focus, as an item opened from Outlook's Reminder window had it. The window
  // comes to the front through the WM (`openApp` on the one Board window).
  useEffect(() => {
    if (jumped === null) return;
    showTaskRequests.done(jumped.seq);
    const pane = paneRef.current;
    if (pane) {
      pane.scrollTop = 0;
      pane.focus();
    }
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-task="${CSS.escape(jumped.taskId)}"]`,
    );
    if (row) row.scrollIntoView({ block: 'nearest' });
    else scrollToRow.current = jumped.taskId;
  }, [jumped]);

  // After Answer Task: focus that had nowhere to go (the menu item that opened the dialog is
  // gone; after Send the row leaves Needs you on the next read) lands on the task's row, else
  // the list's Tab stop, else the reading pane. Focus elsewhere is left alone.
  useEffect(() => {
    const want = answerFocus.current;
    if (want === null || answering !== null) return;
    const active = document.activeElement;
    if (!active || active === document.body) {
      const list = listRef.current;
      const row =
        list?.querySelector<HTMLElement>(`[data-task="${CSS.escape(want.key)}"]`) ??
        list?.querySelector<HTMLElement>('[data-nav][tabindex="0"]');
      (row ?? paneRef.current)?.focus();
    }
    const t = tasks.find((x) => taskKey(x) === want.key);
    if (!want.holdWhile || !t || !want.holdWhile(t)) answerFocus.current = null;
  });

  function answer(t: BoardItem) {
    setRowMenu(null);
    setAnswering(t);
  }

  function closeAnswer(sent: boolean) {
    const t = answering;
    if (!t) return;
    answerFocus.current = { key: taskKey(t), holdWhile: sent ? isNeedsYou : undefined };
    setAnswering(null);
    // The task's board at once, not on the next poll: it leaves Needs you (#192).
    if (sent) readNow(t.board);
  }

  function askTakeOff(t: BoardItem, from: HTMLElement | null) {
    setRowMenu(null);
    if (takeOffPending.current || !canTakeOff(t)) return;
    setTakingOff({ task: t, from });
  }

  // Yes: the dialog closes at once (as Confirm Chat Delete), Hermes runs (up to ~5 s while it
  // stops a worker; the Board shows XP's busy pointer), then the task's board is read at once.
  async function takeOff() {
    const asked = takingOff;
    if (!asked || takeOffPending.current) return;
    takeOffPending.current = true;
    setTakingOff(null);
    setTakeOffBusy(true);
    const { task } = asked;
    // The pane's button goes once the task has no agent: focus then falls back to the row.
    answerFocus.current = { key: taskKey(task), holdWhile: canTakeOff };
    try {
      await takeOffTask({
        board: task.board,
        id: task.id,
        title: task.title,
        assignee: task.assignee ?? '',
        status: task.status,
      });
    } catch (e) {
      answerFocus.current = null;
      showError(e, { title: TAKE_OFF_ERROR, returnTo: asked.from });
    } finally {
      takeOffPending.current = false;
      setTakeOffBusy(false);
      readNow(task.board);
    }
  }

  /** The row of a task in the list (for focus to come back to), if it is shown. */
  function rowOf(t: BoardItem): HTMLElement | null {
    return (
      listRef.current?.querySelector<HTMLElement>(`[data-task="${CSS.escape(taskKey(t))}"]`) ?? null
    );
  }

  function openRowMenu(t: BoardItem, row: HTMLElement, point?: { x: number; y: number }) {
    const box = rootRef.current?.getBoundingClientRect();
    if (!box) return;
    const rect = row.getBoundingClientRect();
    setSelected(taskKey(t));
    setRowMenu({
      task: t,
      at: { x: (point?.x ?? rect.left + 24) - box.left, y: (point?.y ?? rect.bottom) - box.top },
      row,
    });
  }

  function go(next: FolderId) {
    if (next === current) return;
    setBack((b) => [...b, current]);
    setFolder(next);
    setDoneLimit(DONE_PAGE);
    const f = filterOfFolder(next);
    if (f !== null) setFilter(f);
  }

  function goBack() {
    const prev = back.at(-1);
    if (!prev) return;
    setBack((b) => b.slice(0, -1));
    setFolder(prev);
    setDoneLimit(DONE_PAGE);
  }

  function openTask(id: string) {
    setSelected(id);
    setReadingPane(true);
    if (paneRef.current) paneRef.current.focus();
    else focusPane.current = true;
  }

  /** A parent/child link in the reading pane: select that task (its task key) where the list
   * shows it. Look for and the Project: and Board: filters step aside if they hide it, and the
   * list moves to the task's status folder (or `to`'s folder) when the open one does not hold
   * it; the group that holds it opens. A done (or archived) task older than the loaded rows
   * loads the pages down to it (#126). */
  function revealTask(id: string, to: (t: BoardItem) => FolderId = (t) => statusFolder(t.status)) {
    const t = tasks.find((x) => taskKey(x) === id);
    if (!t) return;
    setRevealing(id);
    scrollToRow.current = id;
    const nextFind = matchesFind(t, find) ? find : '';
    const nextFilter = matchesProject(t, filter, places) ? filter : ALL_PROJECTS;
    const nextBoard = matchesBoard(t, boardFilter) ? boardFilter : ALL_BOARDS;
    if (nextFind !== find) setFind('');
    if (nextFilter !== filter) setFilter(ALL_PROJECTS);
    if (nextBoard !== boardFilter) setBoardPick(ALL_BOARDS);
    const target = inFolder(current, t, places) ? current : to(t);
    if (target !== current) go(target);
    if (!isOpen(t)) {
      const rank = newestFirst(
        tasks.filter(
          (x) =>
            x.status === t.status &&
            inFolder(target, x, places) &&
            matchesFind(x, nextFind) &&
            matchesProject(x, nextFilter, places) &&
            matchesBoard(x, nextBoard),
        ),
      ).findIndex((x) => taskKey(x) === id);
      const need = donePage(rank);
      setDoneLimit(target === current ? Math.max(doneLimit, need) : need);
    }
    openTask(id);
  }

  /** A link from another window (#94, `showOnBoard`): By agent ▸ <agent>, a task (selected,
   * in its agent's folder unless the open folder holds it) or By project ▸ <folder> (which
   * sets Project: to it). */
  function followLink(link: BoardLink) {
    if (link.kind === 'task') {
      revealTask(link.task, (t) => agentFolder(t.assignee));
      return;
    }
    setFind('');
    if (link.kind === 'agent') {
      setFilter(ALL_PROJECTS);
      go(agentFolder(link.agent));
    } else go(projectFolder(link.folder));
  }

  // The newest link, once: a task link waits for the first board read (it needs the task).
  const ask = useSyncExternalStore(subscribeBoardAsk, boardAsk);
  const followed = useRef(0);
  const follow = useRef(followLink);
  useEffect(() => {
    follow.current = followLink;
  });
  useEffect(() => {
    if (!ask || ask.seq === followed.current) return;
    // A task link waits until every board was read once (the task may be on any of them).
    if (ask.link.kind === 'task' && !read?.complete) return;
    if (ask.link.kind === 'project' && !isPlaced) return;
    followed.current = ask.seq;
    const { link } = ask;
    queueMicrotask(() => follow.current(link));
  }, [ask, read, isPlaced]);

  /** "Open chat ▾" (#94): through the one shared `openBoardChat` (the run viewer's "Open
   * chat" uses it too): watch-only while the task is not done, else `session/load` with the
   * cwd Hermes stored for that chat. */
  function openChat(choice: ChatChoice, task: TaskDetail['task']) {
    if (choice.sessionId === null || !selectedTask) return;
    const known = choice.run === 0 ? snapshot?.chats.find((c) => c.id === choice.sessionId) : null;
    openBoardChat(
      {
        profile: choice.profile,
        sessionId: choice.sessionId,
        task: taskKey(selectedTask),
        taskStatus: task.status,
        run: choice.run,
        title: known ? (known.title ?? 'Untitled chat') : task.title,
        source: choice.source ?? null,
      },
      { openApp, snapshot },
    ).catch((e: unknown) => showError(e, { title: 'Board' }));
  }

  function openProjectFolder(key: string) {
    const f = projects.find((p) => p.key === key);
    if (f) desktopPlaces.openProject({ key: f.key, name: folderName(f) });
  }

  function toggleGroup(g: TaskGroup) {
    setGroupOpen((m) => new Map(m).set(`${current}/${g.key}`, !isOpenGroup(g)));
  }

  // "Showing the newest 200 of N · Show older": only while the rows it pages are open, i.e.
  // hidden while an agent's or project's "Status: done" group is closed (#96).
  const doneGroup = groups.find((g) => g.key === DONE_GROUP);
  const showMore =
    donePart.length > doneLimit && (dated || (!!doneGroup && isOpenGroup(doneGroup)));

  /** One more page of done rows. The last page removes the line (and its button): the first
   * row it loaded is selected and gets focus, so focus never drops to the page (#96). */
  function showOlder() {
    const next = doneLimit + DONE_PAGE;
    const first = donePart[doneLimit];
    if (donePart.length <= next && first) {
      const key = taskKey(first);
      setSelected(key);
      setRevealing(key);
      focusRow.current = key;
    }
    setDoneLimit(next);
  }

  // F5 reads the board now; Backspace / Option+← go back (Explorer's keys). F6 / Shift+F6 move
  // between the folder list, the task list and the reading pane (Outlook's keys).
  const keys = useRef({ refresh, goBack });
  useEffect(() => {
    keys.current = { refresh, goBack };
  });
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'F6' && !e.defaultPrevented && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        nextPane(e.shiftKey ? -1 : 1, [treeRef.current, listRef.current, paneRef.current]);
        return;
      }
      const key = navKey(e);
      if (!key || e.defaultPrevented) return;
      if (key === 'refresh') keys.current.refresh();
      else if (key === 'back') keys.current.goBack();
      else return;
      e.preventDefault();
    };
    root.addEventListener('keydown', onKey);
    return () => root.removeEventListener('keydown', onKey);
  }, []);

  const groupChoices: GroupBy[] = multi
    ? ['status', 'agent', 'project', 'board', 'none']
    : ['status', 'agent', 'project', 'none'];
  const groupItems: ContextMenuItem[] = groupChoices.map((g) => ({
    id: `group-${g}`,
    label: GROUP_LABEL[g],
    radio: true,
    checked: grouping === g,
    onSelect: () => setGroupBy(g),
  }));
  const menus = [
    {
      label: 'File',
      items: [{ label: 'Close', onSelect: () => dispatch({ type: 'close', id: windowId }) }],
    },
    {
      label: 'View',
      items: [
        {
          label: 'Reading Pane',
          submenu: [
            {
              id: 'pane-right',
              label: 'Right',
              radio: true,
              checked: readingPane,
              onSelect: () => setReadingPane(true),
            },
            {
              id: 'pane-off',
              label: 'Off',
              radio: true,
              checked: !readingPane,
              onSelect: () => setReadingPane(false),
            },
          ],
        },
        {
          label: 'Show Archived Tasks',
          checked: showArchived,
          separatorBefore: true,
          onSelect: () => {
            setShowArchived(!showArchived);
            setDoneLimit(DONE_PAGE);
          },
        },
        { label: 'Group By', separatorBefore: true, submenu: groupItems },
        { label: 'Refresh', shortcut: 'F5', separatorBefore: true, onSelect: refresh },
      ],
    },
    {
      label: 'Go',
      items: [
        { label: 'Back', disabled: back.length === 0, onSelect: goBack },
        { label: 'Needs you', onSelect: () => go(NEEDS_YOU) },
      ],
    },
    // Outlook 2003's Actions menu, for the selected task (#193, PM call): always there, its
    // items greyed by state as Outlook greys its own. Both commands exist and work; greyed =
    // not for this task (aria-disabled, never runs).
    {
      label: 'Actions',
      items: [
        {
          label: 'Answer...',
          disabled: !(selectedTask && isNeedsYou(selectedTask)),
          onSelect: () => selectedTask && isNeedsYou(selectedTask) && answer(selectedTask),
        },
        {
          label: TAKE_OFF_COMMAND,
          disabled: !(selectedTask && canTakeOff(selectedTask)) || takeOffBusy,
          onSelect: () => selectedTask && askTakeOff(selectedTask, rowOf(selectedTask)),
        },
      ],
    },
  ];

  const projectOptions = [
    { value: ALL_PROJECTS, label: 'All projects' },
    ...projects.map((p) => ({ value: p.key, label: folderName(p) })),
    { value: NO_PROJECT, label: NO_PROJECT_NAME },
  ];
  // The filter keeps a project that left the desktop until All projects.
  if (!projectOptions.some((o) => o.value === filter)) {
    projectOptions.push({ value: filter, label: projectLabel(filter, projects) });
  }
  // Board: All boards, then each board by Hermes's name in `boards list` order; a board that
  // left the list stays picked (by its slug) until All boards, as Project: does.
  const boardOptions = [
    { value: ALL_BOARDS, label: 'All boards' },
    ...boards.map((b) => ({ value: b.slug, label: b.name })),
  ];
  if (!boardOptions.some((o) => o.value === boardFilter)) {
    boardOptions.push({ value: boardFilter, label: boardFilter });
  }

  // Outlook's status bar: the view's item count only ("Filter Applied" sits on its left). The
  // open/done split is in the group headers, "newest 200 of N" in the Show older line (#96).
  const statusText = read ? itemCount(shown.length) : 'Reading the board…';

  return (
    <div className={`explorer board${takeOffBusy ? ' board--busy' : ''}`} ref={rootRef}>
      <MenuBar menus={menus} />
      {/* Explorer's bands (#140): the Standard Buttons band, then our fields in a second band
          on the same row (as XP's Address bar when it shares the row), each with its grip. */}
      <div className="board__bands">
        <Toolbar label="Advanced">
          <ToolbarButton
            icon="nav-back"
            label="Back"
            showLabel
            disabled={back.length === 0}
            tooltip={
              back.length > 0
                ? `Back to ${folderLabel(back.at(-1) as FolderId, projects)}`
                : undefined
            }
            onClick={goBack}
          />
          <ToolbarButton icon="nav-refresh" label="Refresh" tooltip="Refresh" onClick={refresh} />
        </Toolbar>
        <div className="xp-band xp-band--std board__fields">
          <Grip />
          <label className="board__field">
            <span>Project:</span>
            <select
              ref={projectRef}
              className="board__project"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              {projectOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {multi && (
            <label className="board__field">
              <span>Board:</span>
              <select
                ref={boardRef}
                className="board__board"
                value={boardFilter}
                onChange={(e) => {
                  setBoardPick(e.target.value);
                  if (e.target.value !== ALL_BOARDS) readNow(e.target.value);
                }}
              >
                {boardOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ToolbarSeparator />
          <label className="board__field">
            <span>Look for:</span>
            <input
              type="search"
              className="board__find"
              placeholder="title or t_ id"
              value={find}
              onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && find !== '') {
                  e.preventDefault();
                  setFind('');
                }
              }}
            />
          </label>
        </div>
      </div>
      <div className={`board__main${readingPane ? '' : ' board__main--wide'}`}>
        <nav className="board__nav" aria-label="Folder list">
          <h2 className="board__pane-title">Board</h2>
          <FolderTreeView
            treeRef={treeRef}
            needsYou={tree.needsYou}
            sections={tree.sections}
            current={current}
            shut={sectionsShut}
            onToggle={(id) =>
              setSectionsShut((s) => {
                const next = new Set(s);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            onPick={go}
          />
        </nav>
        <section className="board__list" aria-label={`Tasks in ${currentLabel}`}>
          <div className="board__banner">
            <h2 className="board__banner-title">{currentLabel}</h2>
            {filtered && (
              <span className="board__banner-filter">
                <span className="board__filter-applied">Filter Applied</span>
                {projectFiltered && (
                  <button
                    type="button"
                    className="xp-plain board__link"
                    onClick={() => {
                      // The link goes away: focus moves to the box it reset (#96).
                      setFilter(ALL_PROJECTS);
                      projectRef.current?.focus();
                    }}
                  >
                    Show all projects
                  </button>
                )}
                {boardFiltered && (
                  <button
                    type="button"
                    className="xp-plain board__link"
                    onClick={() => {
                      setBoardPick(ALL_BOARDS);
                      boardRef.current?.focus();
                    }}
                  >
                    Show all boards
                  </button>
                )}
              </span>
            )}
          </div>
          {/* Outlook's bar: arrangement left, sort order right (#96). Only Done / Archived say
              "Newest on top": open groups keep Hermes's own order. */}
          <div className="board__arranged">
            <span>Arranged By: {dated ? 'Completed' : GROUP_LABEL[grouping]}</span>
            {dated && <span>Newest on top</span>}
          </div>
          {!readingPane && (
            <div className={`board__cols${multi ? ' board__cols--boards' : ''}`} aria-hidden="true">
              <span>Title</span>
              <span>Agent</span>
              <span>Status</span>
              {multi && <span>Board</span>}
              <span>Project</span>
              <span>Created</span>
              <span>Completed</span>
            </div>
          )}
          <div className="board__rows" ref={listRef}>
            {read && shown.length === 0 && (
              <p className="board__empty">There are no items to show in this view.</p>
            )}
            {groups.map((g) => {
              const open = isOpenGroup(g);
              const headId = `${windowId}-bg-${g.key}`;
              return (
                <div key={g.key} className="board__group">
                  {g.title !== '' && (
                    <button
                      type="button"
                      id={headId}
                      className="xp-plain board__group-head"
                      aria-expanded={open}
                      data-nav=""
                      tabIndex={g.key === headTabStop ? 0 : -1}
                      onClick={() => toggleGroup(g)}
                      onKeyDown={(e) => {
                        if ((e.key === 'ArrowLeft' && open) || (e.key === 'ArrowRight' && !open)) {
                          e.preventDefault();
                          toggleGroup(g);
                        } else listKey(e, listRef.current, setSelected);
                      }}
                    >
                      <span className="board__box" aria-hidden="true">
                        {open ? '−' : '+'}
                      </span>
                      <span className="board__group-name">{groupTitle(g, grouping, dated)}</span>{' '}
                      <span className="board__group-count">
                        {groupCount(g.total ?? g.tasks.length)}
                      </span>
                    </button>
                  )}
                  {open && (
                    <ul
                      className="board__group-rows"
                      aria-labelledby={g.title !== '' ? headId : undefined}
                      aria-label={g.title === '' ? 'Tasks' : undefined}
                    >
                      {g.tasks.map((t) => {
                        const key = taskKey(t);
                        return (
                          <li key={key}>
                            <TaskRow
                              task={t}
                              wide={!readingPane}
                              now={now}
                              board={multi ? boardName(t.board, boards) : null}
                              project={taskProject(t, places, projects)}
                              showProject={!inProjectFolder || !readingPane}
                              selected={key === selected}
                              tabStop={key === tabStopId}
                              onSelect={() => setSelected(key)}
                              onOpen={() => openTask(key)}
                              onKey={(e) => listKey(e, listRef.current, setSelected)}
                              onMenu={(row, point) => openRowMenu(t, row, point)}
                            />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
            {showMore && (
              <p className="board__more">
                Showing the newest {doneLimit.toLocaleString('en-US')} of{' '}
                {donePart.length.toLocaleString('en-US')} ·{' '}
                <button type="button" className="xp-plain board__link" onClick={showOlder}>
                  Show older
                </button>
              </p>
            )}
          </div>
        </section>
        {readingPane && (
          <ReadingPane
            paneRef={paneRef}
            task={selectedTask}
            boardLabel={selectedTask ? boardName(selectedTask.board, boards) : ''}
            tick={selectedTask ? (read?.boardAt[selectedTask.board] ?? now) : now}
            placement={selectedTask ? placements?.get(taskKey(selectedTask)) : undefined}
            projects={projects}
            tasks={tasks}
            now={now}
            onOpenTask={revealTask}
            knownChats={snapshot?.chats ?? []}
            onOpenChat={openChat}
            onMenu={chatMenu.open}
            onOpenProject={openProjectFolder}
            onAnswer={selectedTask ? () => answer(selectedTask) : undefined}
            onTakeOff={
              selectedTask && canTakeOff(selectedTask)
                ? (from) => askTakeOff(selectedTask, from)
                : undefined
            }
            takeOffBusy={takeOffBusy}
          />
        )}
      </div>
      {chatMenu.render()}
      {rowMenu && (
        <ContextMenu
          label={rowMenu.task.title}
          at={rowMenu.at}
          returnFocus={rowMenu.row}
          onClose={() => setRowMenu(null)}
          items={[
            {
              label: 'Open',
              isDefault: true,
              onSelect: () => {
                setRowMenu(null);
                openTask(taskKey(rowMenu.task));
              },
            },
            // Only the commands that apply to this task (a right-click menu, not the menu bar).
            ...(isNeedsYou(rowMenu.task)
              ? [
                  {
                    label: 'Answer...',
                    separatorBefore: true,
                    onSelect: () => answer(rowMenu.task),
                  },
                ]
              : []),
            ...(canTakeOff(rowMenu.task)
              ? [
                  {
                    label: TAKE_OFF_COMMAND,
                    separatorBefore: !isNeedsYou(rowMenu.task),
                    disabled: takeOffBusy,
                    onSelect: () => askTakeOff(rowMenu.task, rowMenu.row),
                  },
                ]
              : []),
          ]}
        />
      )}
      {answering && (
        <AnswerTaskDialog
          task={answering}
          boardLabel={multi ? boardName(answering.board, boards) : null}
          onSent={() => closeAnswer(true)}
          onFailed={() => readNow(answering.board)}
          onClose={() => closeAnswer(false)}
        />
      )}
      {takingOff && (
        <ConfirmDeleteDialog
          title={TAKE_OFF_TITLE}
          icon="question"
          lines={takeOffLines({
            title: takingOff.task.title,
            assignee: takingOff.task.assignee ?? '',
            status: takingOff.task.status,
          })}
          returnTo={takingOff.from}
          onYes={() => void takeOff()}
          onNo={() => setTakingOff(null)}
        />
      )}
      <div className="explorer__status board__status">
        {filtered && <p className="board__status-filter">Filter Applied</p>}
        <p className="explorer__status-main" role="status">
          {statusText}
        </p>
      </div>
    </div>
  );
}

function groupTitle(g: TaskGroup, by: GroupBy, dated: boolean): string {
  if (dated) return g.title;
  // The done part below an agent's or project's open tasks: Outlook's "Status: Completed".
  if (g.key === DONE_GROUP) return `Status: ${g.title}`;
  return `${GROUP_LABEL[by]}: ${g.title}`;
}

/** F6 / Shift+F6: focus the next or previous pane (folder list, task list, reading pane), on
 * its own Tab stop. A pane with nothing to focus (empty list, reading pane off) is skipped. */
function nextPane(step: 1 | -1, panes: (HTMLElement | null)[]) {
  const targetOf = (p: HTMLElement | null): HTMLElement | null => {
    if (!p) return null;
    if (p.getAttribute('role') === 'tree') {
      return p.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]');
    }
    if (p.classList.contains('board__rows')) {
      return p.querySelector<HTMLElement>('[data-nav][tabindex="0"]');
    }
    return p;
  };
  const n = panes.length;
  const at = panes.findIndex((p) => p?.contains(document.activeElement) ?? false);
  const from = at === -1 ? (step === 1 ? -1 : n) : at;
  for (let i = 1; i <= n; i += 1) {
    const el = targetOf(panes[(((from + step * i) % n) + n) % n] ?? null);
    if (el) {
      el.focus();
      return;
    }
  }
}

/** ↑/↓/Home/End over the list's rows and group headers (Outlook moves over both). */
function listKey(
  e: KeyboardEvent<HTMLButtonElement>,
  list: HTMLElement | null,
  select: (id: string) => void,
) {
  if (!list || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const all = [...list.querySelectorAll<HTMLElement>('[data-nav]')];
  const at = all.indexOf(e.currentTarget);
  const to =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? all.length - 1
        : Math.max(0, Math.min(all.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
  const next = all[to];
  if (!next) return;
  e.preventDefault();
  next.focus();
  const id = next.dataset.task;
  if (id) select(id);
}

interface RowProps {
  task: BoardItem;
  wide: boolean;
  now: number;
  /** The board's name, shown only with 2+ boards (null = one board: no column, no line-2
   * item, #128). */
  board: string | null;
  project: string;
  showProject: boolean;
  selected: boolean;
  tabStop: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onKey: (e: KeyboardEvent<HTMLButtonElement>) => void;
  /** Right-click (at the pointer) or Shift+F10 / the context-menu key (under the row). */
  onMenu: (row: HTMLElement, point?: { x: number; y: number }) => void;
}

/** One task: two lines (title + time; agent · status · [board ·] project) or the wide table's
 * columns. */
function TaskRow({
  task: t,
  wide,
  now,
  board,
  project,
  showProject,
  selected,
  tabStop,
  onSelect,
  onOpen,
  onKey,
  onMenu,
}: RowProps) {
  const agent = t.assignee ?? NO_ASSIGNEE;
  const time = timeText(rowTime(t), now);
  return (
    <button
      type="button"
      className={`xp-plain board__row${wide ? ' board__row--wide' : ''}${wide && board !== null ? ' board__row--boards' : ''}${selected ? ' board__row--selected' : ''}${t.status === 'done' ? ' board__row--done' : ''}`}
      data-nav=""
      data-task={taskKey(t)}
      aria-current={selected ? 'true' : undefined}
      tabIndex={tabStop ? 0 : -1}
      data-tip={`${t.title} (${t.id})`}
      {...described(`${t.title} (${t.id})`)}
      onClick={onSelect}
      onFocus={onSelect}
      onDoubleClick={onOpen}
      onContextMenu={(e) => {
        e.preventDefault();
        // A context menu from the keyboard has no pointer position: open under the row.
        const fromKeys = e.clientX === 0 && e.clientY === 0;
        onMenu(e.currentTarget, fromKeys ? undefined : { x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onOpen();
        } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
          // Handled here: browsers differ on whether these keys send a contextmenu event.
          e.preventDefault();
          onMenu(e.currentTarget);
        } else onKey(e);
      }}
    >
      <img
        className="board__row-icon"
        src={iconUrl('board', 16)}
        alt=""
        width={16}
        height={16}
        draggable={false}
      />
      {wide ? (
        <>
          <span className="board__cell board__cell--title">{t.title}</span>
          <span className="board__cell"> {agent}</span>
          <span className="board__cell"> {t.status}</span>
          {board !== null && <span className="board__cell"> {board}</span>}
          <span className="board__cell"> {project}</span>
          <span className="board__cell"> {timeText(t.created_at, now)}</span>
          <span className="board__cell"> {timeText(t.completed_at, now)}</span>
        </>
      ) : (
        <span className="board__two">
          <span className="board__line1">
            <span className="board__title">{t.title}</span>{' '}
            <span className="board__time">{time}</span>
          </span>{' '}
          <span className="board__line2">
            {[agent, t.status, board, showProject && project].filter(Boolean).join(' · ')}
          </span>
        </span>
      )}
    </button>
  );
}

interface TreeProps {
  treeRef: RefObject<HTMLUListElement | null>;
  needsYou: FolderNode;
  sections: { id: string; label: string; folders: FolderNode[] }[];
  current: FolderId;
  shut: ReadonlySet<string>;
  onToggle: (section: string) => void;
  onPick: (folder: FolderId) => void;
}

type TreeEntry =
  | { kind: 'folder'; node: FolderNode; level: 1 | 2 }
  | { kind: 'section'; id: string; label: string; open: boolean };

/**
 * The Navigation Pane's folder list as an ARIA tree (flat, with levels). One Tab stop (the
 * open folder); ↑/↓ move and open (Outlook opens the folder as the selection moves), → opens a
 * group or goes into it, ← closes it or goes to its group, Home/End.
 */
function FolderTreeView({
  treeRef,
  needsYou,
  sections,
  current,
  shut,
  onToggle,
  onPick,
}: TreeProps) {
  const entries: TreeEntry[] = [{ kind: 'folder', node: needsYou, level: 1 }];
  for (const s of sections) {
    const open = !shut.has(s.id);
    entries.push({ kind: 'section', id: s.id, label: s.label, open });
    if (open) for (const node of s.folders) entries.push({ kind: 'folder', node, level: 2 });
  }
  const anyCurrent = entries.some((e) => e.kind === 'folder' && e.node.id === current);

  function keyDown(e: KeyboardEvent<HTMLDivElement>, i: number) {
    const items = [...(treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
    const entry = entries[i];
    const move = (to: number) => {
      const el = items[to];
      const target = entries[to];
      if (!el || !target) return;
      e.preventDefault();
      el.focus();
      if (target.kind === 'folder') onPick(target.node.id);
    };
    switch (e.key) {
      case 'ArrowDown':
        return move(Math.min(items.length - 1, i + 1));
      case 'ArrowUp':
        return move(Math.max(0, i - 1));
      case 'Home':
        return move(0);
      case 'End':
        return move(items.length - 1);
      case 'ArrowRight':
        if (entry?.kind === 'section') {
          e.preventDefault();
          if (!entry.open) onToggle(entry.id);
          else move(i + 1);
        }
        return;
      case 'ArrowLeft':
        if (entry?.kind === 'section' && entry.open) {
          e.preventDefault();
          onToggle(entry.id);
        } else if (entry?.kind === 'folder' && entry.level === 2) {
          for (let j = i - 1; j >= 0; j -= 1) {
            if (entries[j]?.kind === 'section') {
              e.preventDefault();
              items[j]?.focus();
              return;
            }
          }
        }
        return;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (entry?.kind === 'section') onToggle(entry.id);
        else if (entry) onPick(entry.node.id);
        return;
    }
  }

  return (
    <ul className="board__tree" role="tree" aria-label="Folders" ref={treeRef}>
      {entries.map((entry, i) => {
        if (entry.kind === 'section') {
          return (
            <li key={`s-${entry.id}`} role="none">
              <div
                role="treeitem"
                aria-level={1}
                aria-expanded={entry.open}
                aria-selected={false}
                tabIndex={!anyCurrent && i === 0 ? 0 : -1}
                className="board__tree-section"
                onClick={() => onToggle(entry.id)}
                onKeyDown={(e) => keyDown(e, i)}
              >
                <span className="board__tree-arrow" aria-hidden="true">
                  {entry.open ? '▾' : '▸'}
                </span>
                {entry.label}
              </div>
            </li>
          );
        }
        const { node, level } = entry;
        const isCurrent = node.id === current;
        return (
          <li key={node.id} role="none">
            <div
              role="treeitem"
              aria-level={level}
              aria-selected={isCurrent}
              tabIndex={isCurrent ? 0 : -1}
              className={`board__tree-folder board__tree-folder--l${level}${isCurrent ? ' board__tree-folder--current' : ''}${node.dim ? ' board__tree-folder--dim' : ''}${node.id === NEEDS_YOU ? ' board__tree-folder--needs' : ''}`}
              onClick={() => onPick(node.id)}
              onKeyDown={(e) => keyDown(e, i)}
            >
              <img src={iconUrl('folder', 16)} alt="" width={16} height={16} draggable={false} />
              <span className="board__tree-name">{node.label}</span>
              {node.count !== null && node.count > 0 && (
                <>
                  {' '}
                  <span className="board__tree-count">({node.count.toLocaleString('en-US')})</span>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

import { describe, expect, test } from 'vitest';
import type { ProjectFolder } from '../../hermes/projects';
import type { BoardInfo } from '../../hermes/board';
import {
  ALL_BOARDS,
  ALL_PROJECTS,
  agentFolder,
  boardName,
  matchesBoard,
  taskProject,
  dateGroups,
  donePage,
  folderTree,
  groupCount,
  groupTasks,
  inFolder,
  itemCount,
  matchesFind,
  matchesProject,
  NEEDS_YOU,
  newestFirst,
  NO_PROJECT,
  projectFolder,
  sameTasks,
  statusFolder,
  timeText,
  type BoardItem,
} from './boardModel';
import { bigBoard, task } from './fixtures/bigBoard';
import { parseTaskKey, taskKey } from '../chats/contacts';

const site: ProjectFolder = {
  key: '/w/site',
  name: 'bakery-site',
  path: '/w/site',
  alsoCalled: [],
  sameName: false,
  projects: [],
};
const lab: ProjectFolder = { ...site, key: '/w/lab', name: 'home-lab', path: '/w/lab' };

const tasks: BoardItem[] = [
  task(1, { status: 'blocked', assignee: 'researcher' }),
  task(2, { status: 'blocked', assignee: 'writer' }),
  task(3, { status: 'running', assignee: 'coder' }),
  task(4, { status: 'running', assignee: 'coder' }),
  task(5, { status: 'todo', assignee: null }),
  task(6, { status: 'done', assignee: 'coder', completed_at: 1_798_000_100 }),
  task(7, { status: 'archived', assignee: 'ghost', completed_at: 1_798_000_050 }),
];
const places = new Map<string, string | null>([
  [taskKey(task(1)), site.key],
  [taskKey(task(2)), site.key],
  [taskKey(task(3)), site.key],
  [taskKey(task(4)), lab.key],
  [taskKey(task(5)), null],
  [taskKey(task(6)), site.key],
  [taskKey(task(7)), null],
]);
const base = {
  showArchived: false,
  archivedKnown: false,
  filter: ALL_PROJECTS,
  projects: [site, lab],
  placed: true,
};
const count = (tree: ReturnType<typeof folderTree>, id: string) =>
  [tree.needsYou, ...tree.sections.flatMap((s) => s.folders)].find((f) => f.id === id)?.count;
const ids = (tree: ReturnType<typeof folderTree>) =>
  [tree.needsYou, ...tree.sections.flatMap((s) => s.folders)].map((f) => f.id);

describe('counts (#96)', () => {
  test('status bar: Outlook\'s "N Items", singular for one, en-US digits', () => {
    expect(itemCount(0)).toBe('0 Items');
    expect(itemCount(1)).toBe('1 Item');
    expect(itemCount(2903)).toBe('2,903 Items');
  });

  test('group header: "(N items)"', () => {
    expect(groupCount(1)).toBe('(1 item)');
    expect(groupCount(1200)).toBe('(1,200 items)');
  });
});

describe('folder list', () => {
  test('Needs you first, then By status in Hermes order, By agent, By project', () => {
    const tree = folderTree(tasks, places, base);
    expect(tree.needsYou).toMatchObject({ label: 'Needs you', count: 2 });
    expect(tree.sections.map((s) => s.label)).toEqual(['By status', 'By agent', 'By project']);
    expect(tree.sections[0]?.folders.map((f) => f.label)).toEqual([
      'triage',
      'todo',
      'scheduled',
      'ready',
      'running',
      'blocked',
      'review',
      'done',
    ]);
    // Agents A-Z, no assignee last; the archived task's agent stays hidden with archived off.
    expect(tree.sections[1]?.folders.map((f) => f.label)).toEqual([
      'coder',
      'researcher',
      'writer',
      '(no assignee)',
    ]);
    expect(tree.sections[2]?.folders.map((f) => f.label)).toEqual([
      'bakery-site',
      'home-lab',
      'No project',
    ]);
  });

  test('counts come from the read: statuses, open tasks per agent and per project', () => {
    const tree = folderTree(tasks, places, base);
    expect(count(tree, statusFolder('running'))).toBe(2);
    expect(count(tree, statusFolder('todo'))).toBe(1);
    expect(count(tree, statusFolder('review'))).toBe(0);
    expect(count(tree, agentFolder('coder'))).toBe(2); // done task 6 is not counted
    expect(count(tree, agentFolder(null))).toBe(1);
    expect(count(tree, projectFolder(site.key))).toBe(3);
    expect(count(tree, projectFolder(lab.key))).toBe(1);
    expect(count(tree, projectFolder(NO_PROJECT))).toBe(1);
  });

  test('Done is always there (#126); Archived waits until ticked and for --archived', () => {
    const tree = folderTree(tasks, places, base);
    expect(count(tree, statusFolder('done'))).toBe(1);
    expect(ids(tree)).not.toContain(statusFolder('archived'));
    // An agent with only done tasks still has its folder (what did it finish?), count 0.
    const finished = folderTree(
      [...tasks, task(8, { status: 'done', assignee: 'tester', completed_at: 1 })],
      places,
      base,
    );
    expect(count(finished, agentFolder('tester'))).toBe(0);
    const asked = folderTree(tasks, places, { ...base, showArchived: true });
    expect(count(asked, statusFolder('archived'))).toBeNull();
    const known = folderTree(tasks, places, { ...base, showArchived: true, archivedKnown: true });
    expect(count(known, statusFolder('archived'))).toBe(1);
    expect(known.sections[1]?.folders.map((f) => f.label)).toContain('ghost');
  });

  test('with a project filter, every count follows it', () => {
    const tree = folderTree(tasks, places, { ...base, filter: site.key });
    expect(tree.needsYou.count).toBe(2);
    expect(count(tree, statusFolder('running'))).toBe(1);
    expect(count(tree, agentFolder(null))).toBe(0);
    const none = folderTree(tasks, places, { ...base, filter: NO_PROJECT });
    expect(none.needsYou.count).toBe(0);
    expect(count(none, statusFolder('todo'))).toBe(1);
  });

  test('project counts wait until tasks are placed', () => {
    const tree = folderTree(tasks, new Map(), { ...base, placed: false });
    expect(count(tree, projectFolder(site.key))).toBeNull();
    expect(tree.sections[2]?.folders.every((f) => f.dim)).toBe(true);
  });
});

describe('what a folder lists', () => {
  test('Needs you = Hermes blocked; agent and project folders hold open and done, never archived', () => {
    const of = (f: Parameters<typeof inFolder>[0]) =>
      tasks.filter((t) => inFolder(f, t, places)).map((t) => t.id);
    expect(of(NEEDS_YOU)).toEqual([task(1).id, task(2).id]);
    expect(of(agentFolder('coder'))).toEqual([task(3).id, task(4).id, task(6).id]);
    expect(of(projectFolder(site.key))).toEqual([task(1).id, task(2).id, task(3).id, task(6).id]);
    // Task 7 is archived in No project: not listed there.
    expect(of(projectFolder(NO_PROJECT))).toEqual([task(5).id]);
    expect(of(agentFolder('ghost'))).toEqual([]);
    expect(of(statusFolder('done'))).toEqual([task(6).id]);
  });

  test('project filter and Find', () => {
    expect(matchesProject(tasks[0] as BoardItem, ALL_PROJECTS, places)).toBe(true);
    expect(matchesProject(tasks[0] as BoardItem, lab.key, places)).toBe(false);
    expect(matchesProject(tasks[4] as BoardItem, NO_PROJECT, places)).toBe(true);
    // A task not placed yet only shows with All projects.
    expect(matchesProject(task(99), NO_PROJECT, places)).toBe(false);
    expect(matchesFind(task(12, { title: 'Fix the LOGIN page' }), 'login')).toBe(true);
    expect(matchesFind(task(12), task(12).id)).toBe(true);
    expect(matchesFind(task(12), 'nothing like it')).toBe(false);
  });
});

describe('grouping', () => {
  test('by status in Hermes order, by agent A-Z, by project in folder order, or none', () => {
    const open = tasks.filter((t) => t.status !== 'done' && t.status !== 'archived');
    expect(groupTasks(open, 'status', places, [site, lab]).map((g) => g.title)).toEqual([
      'todo',
      'running',
      'blocked',
    ]);
    expect(groupTasks(open, 'agent', places, [site, lab]).map((g) => g.title)).toEqual([
      'coder',
      'researcher',
      'writer',
      '(no assignee)',
    ]);
    const byProject = groupTasks(open, 'project', places, [site, lab]);
    expect(byProject.map((g) => [g.title, g.tasks.length])).toEqual([
      ['bakery-site', 3],
      ['home-lab', 1],
      ['No project', 1],
    ]);
    expect(groupTasks(open, 'none', places, []).map((g) => g.tasks.length)).toEqual([5]);
  });

  test('Done: newest first, Today / Yesterday / Last week / Older, all but Today closed', () => {
    const now = new Date(2026, 11, 29, 15, 0).getTime();
    const sec = (d: Date) => d.getTime() / 1000;
    const done = [
      task(1, { status: 'done', completed_at: sec(new Date(2026, 11, 29, 9, 0)) }),
      task(2, { status: 'done', completed_at: sec(new Date(2026, 11, 28, 23, 0)) }),
      task(3, { status: 'done', completed_at: sec(new Date(2026, 11, 24, 12, 0)) }),
      task(4, { status: 'done', completed_at: sec(new Date(2026, 10, 1, 12, 0)) }),
    ];
    const groups = dateGroups(newestFirst(done, 200), now);
    expect(groups.map((g) => [g.title, g.tasks.length, g.closed ?? false])).toEqual([
      ['Today', 1, false],
      ['Yesterday', 1, true],
      ['Last week', 1, true],
      ['Older', 1, true],
    ]);
    expect(timeText(done[0]?.completed_at, now)).toBe('09:00');
    expect(timeText(done[2]?.completed_at, now)).toBe('Thu 12:00');
    expect(timeText(done[3]?.completed_at, now)).toBe('01/11/2026');
  });

  test('a Hamon-size board: Done keeps the newest 200, counted in full', () => {
    const nowSec = Math.floor(new Date(2026, 11, 29, 15, 0).getTime() / 1000);
    const board = bigBoard(nowSec);
    const tree = folderTree(board, new Map(), { ...base, placed: false });
    expect(count(tree, statusFolder('done'))).toBe(3000);
    // Agent folders count what is left: 40 open tasks over 5 agents.
    expect(count(tree, agentFolder('coder'))).toBe(8);
    const done = board.filter((t) => t.status === 'done');
    const newest = newestFirst(done, 200);
    expect(newest).toHaveLength(200);
    expect(newest[0]?.completed_at).toBe(nowSec - 1200);
    expect(dateGroups(newest, nowSec * 1000).reduce((n, g) => n + g.tasks.length, 0)).toBe(200);
  });

  test('donePage: whole pages of 200 down to a row', () => {
    expect(donePage(-1)).toBe(200);
    expect(donePage(0)).toBe(200);
    expect(donePage(199)).toBe(200);
    expect(donePage(200)).toBe(400);
    expect(donePage(2999)).toBe(3000);
  });
});

describe('same read', () => {
  test('a read with equal tasks is the same; any changed field is not', () => {
    const nowSec = 1_798_000_000;
    const a = bigBoard(nowSec);
    // A new parse of the same JSON: new objects and lists, the same values.
    const b = JSON.parse(JSON.stringify(a)) as BoardItem[];
    expect(sameTasks(a, b)).toBe(true);
    expect(sameTasks(a, b.slice(1))).toBe(false);
    const moved = [...b.slice(1), b[0] as BoardItem];
    expect(sameTasks(a, moved)).toBe(false);
    const one = (over: Partial<BoardItem> & Record<string, unknown>) =>
      b.map((t, i) => (i === 41 ? { ...t, ...over } : t));
    expect(sameTasks(a, one({ status: 'archived' }))).toBe(false);
    expect(sameTasks(a, one({ result: 'another result' }))).toBe(false);
    expect(sameTasks(a, one({ skills: ['x'] }))).toBe(false);
    expect(sameTasks(a, one({ extra: 1 }))).toBe(false);
  });
});

describe('every Hermes board (#128)', () => {
  const boards: BoardInfo[] = [
    { slug: 'default', name: 'Default', isCurrent: true, projectId: null, projectProfile: null },
    { slug: 'lab', name: 'Home lab', isCurrent: false, projectId: null, projectProfile: null },
  ];
  // The SAME id on two boards: two tasks.
  const same = [
    task(1, { status: 'blocked', assignee: 'researcher', title: 'On default' }),
    task(1, { board: 'lab', status: 'blocked', assignee: 'ops', title: 'On lab' }),
    task(2, { board: 'lab', status: 'running', assignee: 'ops' }),
  ];
  const placed = new Map<string, string | null>([
    ['default/t_00000001', site.key],
    ['lab/t_00000001', lab.key],
    ['lab/t_00000002', null],
  ]);

  test('task key = board + id; a key back to board + id; anything else is no key', () => {
    expect(same.map((t) => taskKey(t))).toEqual([
      'default/t_00000001',
      'lab/t_00000001',
      'lab/t_00000002',
    ]);
    expect(parseTaskKey('lab/t_00000001')).toEqual({ board: 'lab', id: 't_00000001' });
    for (const bad of ['t_1', 'lab/', '/t_1', 'Lab/t_1', 'lab/t_x', 'a b/t_1', 'lab/t_1/x']) {
      expect(parseTaskKey(bad)).toBeNull();
    }
  });

  test('same id on two boards: two Needs-you tasks, each placed by its own key', () => {
    const tree = folderTree(same, placed, { ...base, projects: [site, lab] });
    expect(tree.needsYou.count).toBe(2);
    expect(count(tree, projectFolder(site.key))).toBe(1);
    expect(count(tree, projectFolder(lab.key))).toBe(1);
    expect(taskProject(same[1] as BoardItem, placed, [site, lab])).toBe('home-lab');
    expect(same.filter((t) => inFolder(projectFolder(lab.key), t, placed))).toEqual([same[1]]);
  });

  test('the Board: filter narrows lists and counts and combines with Project:', () => {
    expect(same.filter((t) => matchesBoard(t, 'lab')).map((t) => t.title)).toEqual([
      'On lab',
      'Made-up task 2',
    ]);
    expect(same.every((t) => matchesBoard(t, ALL_BOARDS))).toBe(true);
    const onLab = folderTree(same, placed, { ...base, boardFilter: 'lab' });
    expect(onLab.needsYou.count).toBe(1);
    expect(count(onLab, statusFolder('running'))).toBe(1);
    const both = folderTree(same, placed, { ...base, boardFilter: 'lab', filter: site.key });
    expect(both.needsYou.count).toBe(0);
    const labAndLab = folderTree(same, placed, { ...base, boardFilter: 'lab', filter: lab.key });
    expect(labAndLab.needsYou.count).toBe(1);
  });

  test('Group by board: boards list order, by name; a board left out of the list by slug', () => {
    const groups = groupTasks(same, 'board', placed, [site, lab], boards);
    expect(groups.map((g) => [g.title, g.tasks.length])).toEqual([
      ['Default', 1],
      ['Home lab', 2],
    ]);
    expect(boardName('gone', boards)).toBe('gone');
  });
});

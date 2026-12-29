import { describe, expect, it } from 'vitest';
import type { Profile } from '../../hermes/bridge';
import { ALL_PROJECTS, folderTree, inFolder, NEEDS_YOU, type BoardItem } from '../board/boardModel';
import {
  blockedItems,
  boardStatus,
  boardTasks,
  contactsOf,
  isNeedsYou,
  sectionsOf,
  taskKey,
  type StatusOf,
} from './contacts';
import board from './fixtures/kanban-list.json';

function profile(name: string, model = 'claude-sonnet'): Profile {
  return { name, model, gateway: 'stopped', active: false };
}

const PROFILES = [profile('default'), profile('coder'), profile('ops', '—'), profile('writer')];

describe('contact list data', () => {
  it('lists every profile, all Online until something says otherwise', () => {
    const sections = sectionsOf(contactsOf(PROFILES));
    expect(sections.map((s) => s.title)).toEqual(['Needs you', 'Working', 'Online']);
    expect(sections.map((s) => s.contacts.length)).toEqual([0, 0, 4]);
    expect(sections[2]?.contacts.map((c) => c.profile.name)).toEqual([
      'default',
      'coder',
      'ops',
      'writer',
    ]);
  });

  it('puts each profile in its section, keeping Hermes order inside a section', () => {
    const statusOf: StatusOf = (p) =>
      p.name === 'writer'
        ? { status: 'needs_you', detail: 'Hermes error' }
        : p.name === 'coder' || p.name === 'ops'
          ? { status: 'working', detail: `busy: ${p.name}` }
          : { status: 'online' };
    const sections = sectionsOf(contactsOf(PROFILES, statusOf));
    expect(sections.map((s) => s.contacts.map((c) => c.profile.name))).toEqual([
      ['writer'],
      ['coder', 'ops'],
      ['default'],
    ]);
    expect(sections[1]?.contacts.map((c) => c.detail)).toEqual(['busy: coder', 'busy: ops']);
  });

  it('shows the model under the name, nothing when Hermes has none', () => {
    const contacts = contactsOf(PROFILES);
    expect(contacts.map((c) => c.detail)).toEqual([
      'claude-sonnet',
      'claude-sonnet',
      '',
      'claude-sonnet',
    ]);
  });
});

/** `fixtures/kanban-list.json`: hand-written in the shape of Hermes 1.1.0's
 * `kanban list --json` (`_task_to_dict`), made-up tasks only. */
describe('status from the Hermes board', () => {
  const tasks = boardTasks(board, 'default');
  const team = [profile('default'), profile('coder'), profile('ops'), profile('writer')];

  it('maps running to Working with the title, blocked to Needs you, the rest to Online', () => {
    const contacts = contactsOf(team, boardStatus(tasks));
    expect(contacts.map((c) => [c.profile.name, c.status, c.detail])).toEqual([
      ['default', 'online', 'claude-sonnet'],
      ['coder', 'working', 'Fix the login page'],
      // ops also has a running task: the blocked one needs the user first.
      ['ops', 'needs_you', 'Blocked: Which colour for the logo?'],
      ['writer', 'online', 'claude-sonnet'],
    ]);
  });

  it('a pending approval in an open chat (the #24 input) puts the profile under Needs you', () => {
    const contacts = contactsOf(team, boardStatus(tasks, new Set(['writer', 'coder'])));
    expect(contacts.map((c) => [c.profile.name, c.status, c.detail])).toEqual([
      ['default', 'online', 'claude-sonnet'],
      ['coder', 'needs_you', 'Waiting for your approval'],
      ['ops', 'needs_you', 'Blocked: Which colour for the logo?'],
      ['writer', 'needs_you', 'Waiting for your approval'],
    ]);
  });

  it('lists blocked tasks in the Needs-you box, with the task for Show task (#95)', () => {
    expect(blockedItems(tasks)).toEqual([
      {
        id: 'task:default/t_c3d4e5f6',
        once: 'task:default/t_c3d4e5f6',
        kind: 'task',
        profile: 'ops',
        title: 'blocked task',
        detail: 'Which colour for the logo?',
        taskId: 'default/t_c3d4e5f6',
      },
      // Board's Needs you folder lists it too, so the box does (it hid it before #95).
      {
        id: 'task:default/t_a7b8c9d0',
        once: 'task:default/t_a7b8c9d0',
        kind: 'task',
        profile: 'ghost',
        title: 'blocked task',
        detail: 'Task of a removed profile',
        taskId: 'default/t_a7b8c9d0',
      },
    ]);
  });

  it('same-title blocked tasks get the board name after the title; unique titles stay (#96)', () => {
    const lab = boardTasks(
      [
        { id: 't_0a', title: 'Replace the NAS fan', assignee: 'ops', status: 'blocked' },
        { id: 't_0c', title: 'Only here', assignee: 'ops', status: 'blocked' },
      ],
      'lab',
    );
    const home = boardTasks(
      [{ id: 't_0a', title: 'Replace the NAS fan', assignee: 'ops', status: 'blocked' }],
      'home',
    );
    // Hermes's name from `boards list`; the slug when the read has no name for that board.
    const items = blockedItems([...lab, ...home], new Map([['lab', 'Home lab']]));
    expect(items.map((i) => i.detail)).toEqual([
      'Replace the NAS fan (Home lab)',
      'Only here',
      'Replace the NAS fan (home)',
    ]);
  });

  it('every board (#128): the same id on two boards is two Needs-you items, a Working line from any board', () => {
    const lab = boardTasks(
      [
        { id: 't_c3d4e5f6', title: 'Same id, other board', assignee: 'writer', status: 'blocked' },
        { id: 't_0b', title: 'Lab work', assignee: 'default', status: 'running' },
      ],
      'lab',
    );
    const all = [...tasks, ...lab];
    expect(all.filter((t) => t.id === 't_c3d4e5f6').map((t) => t.board)).toEqual([
      'default',
      'lab',
    ]);
    const items = blockedItems(all);
    expect(items.map((i) => i.taskId)).toEqual([
      'default/t_c3d4e5f6',
      'default/t_a7b8c9d0',
      'lab/t_c3d4e5f6',
    ]);
    expect(new Set(items.map((i) => i.once)).size).toBe(3);
    const contacts = contactsOf(team, boardStatus(all));
    expect(contacts.map((c) => [c.profile.name, c.status, c.detail])).toEqual([
      ['default', 'working', 'Lab work'],
      ['coder', 'working', 'Fix the login page'],
      ['ops', 'needs_you', 'Blocked: Which colour for the logo?'],
      ['writer', 'needs_you', 'Blocked: Same id, other board'],
    ]);
  });

  it("one rule (#95): the box lists exactly Board's Needs you folder, whoever the assignee", () => {
    const mixed: BoardItem[] = [
      ...tasks,
      ...boardTasks(
        [
          { id: 't_a1', title: 'Nobody has it', assignee: null, status: 'blocked' },
          { id: 't_a3', title: 'Waiting for a parent', assignee: 'ops', status: 'todo' },
          { id: 't_a4', title: 'Answered', assignee: 'ops', status: 'done' },
          { id: 't_a5', title: 'Old and blocked', assignee: 'ops', status: 'archived' },
        ],
        'default',
      ),
    ];
    const box = blockedItems(mixed).map((i) => i.taskId);
    const folder = mixed.filter((t) => inFolder(NEEDS_YOU, t, new Map())).map((t) => taskKey(t));
    expect(box).toEqual(folder);
    expect(box).toEqual(['default/t_c3d4e5f6', 'default/t_a7b8c9d0', 'default/t_a1']);
    expect(mixed.filter(isNeedsYou).map((t) => taskKey(t))).toEqual(box);
    // No assignee, or one that is no profile any more: listed all the same.
    expect(blockedItems(mixed).map((i) => i.profile)).toEqual(['ops', 'ghost', '(no assignee)']);
    // Board's folder count follows the same rule.
    const tree = folderTree(mixed, new Map(), {
      showArchived: false,
      archivedKnown: false,
      filter: ALL_PROJECTS,
      projects: [],
      placed: false,
    });
    expect(tree.needsYou.count).toBe(box.length);
  });

  it('an empty board leaves everyone Online', () => {
    const contacts = contactsOf(team, boardStatus(boardTasks([], 'default')));
    expect(contacts.every((c) => c.status === 'online')).toBe(true);
  });

  it('fails visibly when Hermes answers something other than a list', () => {
    expect(() => boardTasks({ error: 'x' }, 'lab')).toThrow(
      'hermes kanban --board lab list --json did not answer with a list: {"error":"x"}',
    );
  });
});

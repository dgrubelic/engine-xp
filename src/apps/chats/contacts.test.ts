import { describe, expect, it } from 'vitest';
import type { Profile } from '../../hermes/bridge';
import {
  blockedItems,
  boardStatus,
  boardTasks,
  contactsOf,
  sectionsOf,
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
  const tasks = boardTasks(board);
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

  it('lists blocked tasks of known profiles in the Needs-you box', () => {
    expect(blockedItems(tasks, team)).toEqual([
      {
        id: 'task:t_c3d4e5f6',
        once: 'task:t_c3d4e5f6',
        kind: 'task',
        profile: 'ops',
        title: 'blocked task',
        detail: 'Which colour for the logo?',
      },
    ]);
  });

  it('an empty board leaves everyone Online', () => {
    const contacts = contactsOf(team, boardStatus(boardTasks([])));
    expect(contacts.every((c) => c.status === 'online')).toBe(true);
  });

  it('fails visibly when Hermes answers something other than a list', () => {
    expect(() => boardTasks({ error: 'x' })).toThrow(
      'hermes kanban list --json did not answer with a list: {"error":"x"}',
    );
  });
});

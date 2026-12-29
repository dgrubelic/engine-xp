import { describe, expect, it } from 'vitest';
import type { Chat, Project, ProjectFolder, ProjectsSnapshot } from '../../hermes/projects';
import {
  ALL,
  filterOptions,
  groupsOf,
  lastActiveText,
  newChatTargets,
  resumeNote,
} from './agentChats';

// Made-up profiles, paths and titles only.
const project = (profile: string, id: string, name: string, primary: string | null): Project => ({
  profile,
  id,
  slug: name.toLowerCase(),
  name,
  primary,
  folders: primary ? [primary] : [],
});

const folder = (
  key: string,
  name: string,
  projects: Project[],
  sameName = false,
): ProjectFolder => ({
  key,
  name,
  path: projects[0]?.primary ?? null,
  alsoCalled: [],
  sameName,
  projects,
});

let seq = 100;
const chat = (
  profile: string,
  id: string,
  folder: string | null,
  extra: Partial<Chat> = {},
): Chat => ({
  profile,
  id,
  title: `Chat ${id}`,
  source: 'cli',
  cwd: folder,
  gitRepoRoot: null,
  lastActive: seq--,
  startedAt: 1,
  pinned: false,
  compressed: false,
  projectId: folder ? 'p' : null,
  folder,
  ...extra,
});

const SNAPSHOT: ProjectsSnapshot = {
  folders: [
    folder('/w/bakery', 'bakery-site', [project('coder', 'p_1', 'bakery-site', '/w/bakery')]),
    folder('/w/empty', 'empty-project', [project('coder', 'p_2', 'empty-project', '/w/empty')]),
    folder('/w/lab', 'home-lab', [project('coder', 'p_3', 'home-lab', '/w/lab')]),
    folder('/w/other', 'other-agent', [project('writer', 'p_9', 'other-agent', '/w/other')]),
    folder('profile:coder/p_4', 'Notes', [project('coder', 'p_4', 'Notes', null)]),
  ],
  chats: [
    chat('coder', 'b1', '/w/bakery'),
    chat('coder', 'b2', '/w/bakery', { pinned: true }),
    chat('coder', 'l1', '/w/lab', { source: 'telegram' }),
    chat('writer', 'w1', '/w/other'),
    chat('coder', 'n1', null, { source: 'local' }),
    chat('coder', 'n2', null, { source: 'telegram' }),
  ],
  errors: [],
};

const shape = (s: ProjectsSnapshot, filter = ALL) =>
  groupsOf(s, 'coder', filter).map((g) => [g.title, g.chats.map((c) => c.id)]);

describe('agent window groups', () => {
  it('groups by project in snapshot order, Pinned first and No project last', () => {
    expect(shape(SNAPSHOT)).toEqual([
      ['Pinned', ['b2']],
      ['bakery-site', ['b1']],
      ['home-lab', ['l1']],
      ['No project', ['n1', 'n2']],
    ]);
  });

  it('always shows No project, and no Pinned group without pins', () => {
    const s = { ...SNAPSHOT, chats: [chat('coder', 'b1', '/w/bakery')] };
    expect(shape(s)).toEqual([
      ['bakery-site', ['b1']],
      ['No project', []],
    ]);
  });

  it('a project filter shows that group only, pinned chats included', () => {
    expect(shape(SNAPSHOT, { kind: 'folder', key: '/w/bakery' })).toEqual([
      ['bakery-site', ['b1', 'b2']],
    ]);
    expect(shape(SNAPSHOT, { kind: 'none' })).toEqual([['No project', ['n1', 'n2']]]);
    expect(shape(SNAPSHOT, { kind: 'folder', key: '/w/other' })).toEqual([]);
  });

  it('a same-name folder shows its path', () => {
    const s = {
      ...SNAPSHOT,
      folders: [
        folder(
          '/w/bakery',
          'bakery-site',
          [project('coder', 'p_1', 'bakery-site', '/w/bakery')],
          true,
        ),
      ],
    };
    expect(groupsOf(s, 'coder').find((g) => g.key === '/w/bakery')?.path).toBe('/w/bakery');
  });

  it('the filter lists the agent’s projects with counts, not other agents’', () => {
    expect(filterOptions(SNAPSHOT, 'coder').map((o) => [o.label, o.count])).toEqual([
      ['All projects', 5],
      ['bakery-site', 2],
      ['empty-project', 0],
      ['home-lab', 1],
      ['Notes', 0],
      ['No project', 2],
    ]);
  });

  it('New chat targets are the agent’s projects with a primary folder', () => {
    expect(newChatTargets(SNAPSHOT, 'coder')).toEqual([
      { label: 'bakery-site', cwd: '/w/bakery' },
      { label: 'empty-project', cwd: '/w/empty' },
      { label: 'home-lab', cwd: '/w/lab' },
    ]);
  });

  it('marks chats from sources Chats has not seen Hermes resume', () => {
    expect(resumeNote(chat('coder', 'a', null, { source: 'local' }))).toBeNull();
    expect(resumeNote(chat('coder', 'a', null, { source: 'cli' }))).toBeNull();
    expect(resumeNote(chat('coder', 'a', null, { source: 'telegram' }))).toMatch(
      /Hermes may not resume telegram chats/,
    );
    expect(resumeNote(chat('coder', 'a', null, { source: null }))).toMatch(/without a source/);
  });

  it('writes last active like the wireframe', () => {
    const now = new Date(2026, 11, 29, 12, 0);
    const at = (d: Date) => d.getTime() / 1000;
    expect(lastActiveText(at(new Date(2026, 11, 29, 8, 12)), now)).toBe('today 08:12');
    expect(lastActiveText(at(new Date(2026, 11, 28, 21, 30)), now)).toBe('yesterday 21:30');
    expect(lastActiveText(at(new Date(2026, 11, 15, 21, 30)), now)).toBe('15 Dec 21:30');
    expect(lastActiveText(at(new Date(2025, 5, 3, 9, 0)), now)).toBe('3 Jun 2025');
    expect(lastActiveText(null, now)).toBe('');
  });
});

import { describe, expect, it } from 'vitest';
import type { Chat, ProjectFolder, ProjectsSnapshot } from '../hermes/projects';
import {
  alsoCalledText,
  chatGroups,
  fileKind,
  folderRoots,
  heldBy,
  newChatAgents,
  parentWithin,
  partsBelow,
} from './projectFolderView';

// Made-up profiles, paths and titles only.
const chat = (profile: string, id: string, folder: string | null): Chat => ({
  profile,
  id,
  title: id,
  source: 'cli',
  cwd: folder,
  gitRepoRoot: null,
  lastActive: null,
  startedAt: null,
  pinned: false,
  compressed: false,
  projectId: folder ? 'p' : null,
  folder,
});

const bakery: ProjectFolder = {
  key: '/w/bakery',
  name: 'bakery-site',
  path: '/w/bakery',
  alsoCalled: [{ name: 'Bakery', profiles: ['writer', 'researcher'] }],
  sameName: false,
  projects: [
    {
      profile: 'coder',
      id: 'p_1',
      slug: 'bakery-site',
      name: 'bakery-site',
      primary: '/w/bakery',
      folders: ['/w/bakery', '/w/photos'],
    },
    {
      profile: 'writer',
      id: 'p_9',
      slug: 'bakery',
      name: 'Bakery',
      primary: '/w/bakery/',
      folders: ['/w/bakery/', '/w/photos', '/w/press'],
    },
    {
      profile: 'researcher',
      id: 'p_3',
      slug: 'bakery',
      name: 'Bakery',
      primary: null,
      folders: [],
    },
  ],
};

describe('project folder view', () => {
  it('groups the folder’s chats by agent, across every agent with chats there', () => {
    // Newest first, as the snapshot is.
    const snapshot: ProjectsSnapshot = {
      folders: [bakery],
      chats: [
        chat('writer', 'w-new', '/w/bakery'),
        chat('coder', 'c-new', '/w/bakery'),
        chat('coder', 'c-lab', '/w/lab'),
        chat('researcher', 'r-loose', null),
        chat('writer', 'w-old', '/w/bakery'),
        chat('coder', 'c-old', '/w/bakery'),
      ],
      errors: [],
    };
    expect(
      chatGroups(snapshot, '/w/bakery').map((g) => [g.profile, g.chats.map((c) => c.id)]),
    ).toEqual([
      ['writer', ['w-new', 'w-old']],
      ['coder', ['c-new', 'c-old']],
    ]);
    expect(chatGroups(snapshot, '/w/none')).toEqual([]);
  });

  it('lists every folder of the merged projects once, primary first', () => {
    expect(folderRoots(bakery)).toEqual([
      { path: '/w/bakery', primary: true },
      { path: '/w/photos', primary: false },
      { path: '/w/press', primary: false },
    ]);
    expect(folderRoots({ ...bakery, path: null, projects: [] })).toEqual([]);
  });

  it('New chat here offers each agent holding the project, in its primary folder', () => {
    expect(newChatAgents(bakery)).toEqual([
      { profile: 'coder', cwd: '/w/bakery' },
      { profile: 'writer', cwd: '/w/bakery/' },
    ]);
    expect(heldBy(bakery)).toEqual(['coder', 'writer', 'researcher']);
  });

  it('status bar texts', () => {
    expect(alsoCalledText(bakery)).toBe('Also called: “Bakery” (writer, researcher)');
    expect(alsoCalledText({ ...bakery, alsoCalled: [] })).toBeNull();
    expect(fileKind({ name: 'menu.pdf', isDir: false })).toBe('PDF file');
    expect(fileKind({ name: 'Makefile', isDir: false })).toBe('file');
    expect(fileKind({ name: '.env', isDir: false })).toBe('file');
    expect(fileKind({ name: 'photos.v2', isDir: true })).toBe('folder');
  });

  it('address parts and Up stay inside the project folder', () => {
    expect(partsBelow('/w/bakery', '/w/bakery/a/b')).toEqual(['a', 'b']);
    expect(partsBelow('/w/bakery', '/w/bakery')).toEqual([]);
    expect(partsBelow('/w/bakery', '/w/bakery-old/a')).toEqual([]);
    expect(parentWithin('/w/bakery', '/w/bakery/a/b')).toBe('/w/bakery/a');
    expect(parentWithin('/w/bakery', '/w/bakery/a')).toBe('/w/bakery');
    expect(parentWithin('/w/bakery', '/w/bakery/')).toBeNull();
  });
});

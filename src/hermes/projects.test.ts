import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it } from 'vitest';
import { HermesError, THIS_MAC } from './bridge';
import {
  chatsIn,
  chatsOf,
  createProjectsStore,
  loadProjects,
  type ProjectsSnapshot,
} from './projects';

const desktop = globalThis as { isTauri?: boolean };

afterEach(() => {
  clearMocks();
  delete desktop.isTauri;
});

// Made-up data only.
const chat = (id: string, profile: string, folder: string | null) => ({
  profile,
  id,
  title: null,
  source: 'cli',
  cwd: null,
  gitRepoRoot: null,
  lastActive: null,
  startedAt: null,
  pinned: false,
  compressed: false,
  projectId: folder ? 'p_1' : null,
  folder,
});

const snapshot: ProjectsSnapshot = {
  folders: [],
  chats: [chat('a', 'ann', '/w/site'), chat('b', 'bob', null), chat('c', 'ann', null)],
  errors: [],
};

describe('projects', () => {
  it('calls the projects command with the connection id', async () => {
    const calls: [string, unknown][] = [];
    desktop.isTauri = true;
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      return snapshot;
    });
    await expect(loadProjects(THIS_MAC)).resolves.toEqual(snapshot);
    expect(calls).toEqual([['projects', { connectionId: 'this-mac' }]]);
  });

  it('picks chats by folder (null = No project) and by agent', () => {
    expect(chatsIn(snapshot, '/w/site').map((c) => c.id)).toEqual(['a']);
    expect(chatsIn(snapshot, null).map((c) => c.id)).toEqual(['b', 'c']);
    expect(chatsOf(snapshot, 'ann').map((c) => c.id)).toEqual(['a', 'c']);
  });

  it('store: loading, ready, one shared refresh, listeners told', async () => {
    let loads = 0;
    const store = createProjectsStore('this-mac', () => {
      loads += 1;
      return Promise.resolve(snapshot);
    });
    const seen: string[] = [];
    const off = store.subscribe(() => seen.push(store.getState().status));
    expect(store.getState().status).toBe('idle');
    await Promise.all([store.refresh(), store.refresh()]);
    expect(loads).toBe(1);
    expect(seen).toEqual(['loading', 'ready']);
    expect(store.getState().snapshot).toBe(snapshot);
    off();
    await store.refresh();
    expect(seen).toHaveLength(2);
  });

  it('store: a failed refresh keeps the last snapshot and the Hermes error', async () => {
    const failure = {
      kind: 'timeout' as const,
      command: 'hermes project list',
      seconds: 30,
      stderr: '',
    };
    let fail = false;
    const store = createProjectsStore('this-mac', () =>
      fail ? Promise.reject(new HermesError(failure)) : Promise.resolve(snapshot),
    );
    await store.refresh();
    fail = true;
    await store.refresh();
    const state = store.getState();
    expect(state.status).toBe('error');
    expect(state.snapshot).toBe(snapshot);
    expect(state.error?.failure).toEqual(failure);
  });
});

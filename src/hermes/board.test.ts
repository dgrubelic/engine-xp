import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it } from 'vitest';
import board from '../apps/chats/fixtures/kanban-list.json';
import {
  blockReason,
  isTaskId,
  kanbanShow,
  placeTasks,
  runChats,
  taskDetail,
  type KanbanTask,
  type TaskDetail,
  type TaskEvent,
  type TaskPlacement,
} from './board';
import { HermesError, THIS_MAC } from './bridge';
// Real `hermes kanban show --json` (Hermes 1.1.0) of a task on the throwaway test board, paths
// and host name anonymised. Run 4 was admitted (worker chat) and reclaimed; run 5 died before
// its worker started (no admit) and the task was blocked needs_input.
import recorded from './fixtures/kanban-show.json';
import type { ProjectsSnapshot } from './projects';

const desktop = globalThis as { isTauri?: boolean };

afterEach(() => {
  clearMocks();
  delete desktop.isTauri;
});

type Call = [string, Record<string, unknown> | undefined];

function mockDesktop(answer: (cmd: string, args?: Record<string, unknown>) => unknown): Call[] {
  const calls: Call[] = [];
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    calls.push([cmd, args as Record<string, unknown> | undefined]);
    return answer(cmd, args as Record<string, unknown> | undefined);
  });
  return calls;
}

async function failure(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HermesError);
  return (error as HermesError).failure;
}

/** Hermes 1.1.0 `_TASK_DICT_FIELDS` (+ skills): the 27 fields of a list row and `show.task`. */
const TASK_FIELDS = [
  'id',
  'title',
  'body',
  'assignee',
  'status',
  'priority',
  'tenant',
  'workspace_kind',
  'workspace_path',
  'branch_name',
  'project_id',
  'created_by',
  'created_at',
  'started_at',
  'completed_at',
  'result',
  'skills',
  'max_runtime_seconds',
  'max_retries',
  'model_override',
  'provider_override',
  'session_id',
  'workflow_template_id',
  'current_step_key',
  'completion_contract',
  'last_failure_error',
  'scheduled_until',
].sort();

const show = recorded as TaskDetail;

describe('task ids', () => {
  it('takes only t_ + lowercase hex, as Hermes makes them', () => {
    for (const id of ['t_0', 't_8835da72', `t_${'a'.repeat(62)}`]) expect(isTaskId(id)).toBe(true);
    for (const id of [
      '',
      't_',
      '8835da72',
      'T_8835da72',
      't_8835DA72',
      't_x',
      't_88-35',
      ' t_1',
      't_1 ',
      't_1\n',
      '-t_1',
      '--json',
      't_1;id',
      '$(id)',
      `t_${'a'.repeat(63)}`,
    ]) {
      expect(isTaskId(id), JSON.stringify(id)).toBe(false);
    }
  });
});

describe('kanbanShow', () => {
  it('calls kanban_show with the connection and the task id, and returns Hermes JSON as is', async () => {
    const calls = mockDesktop(() => recorded);
    const detail = await kanbanShow(THIS_MAC, 't_8835da72');
    expect(calls).toEqual([['kanban_show', { connectionId: 'this-mac', taskId: 't_8835da72' }]]);
    expect(detail).toEqual(recorded);
    expect(detail.task.title).toBe('Draft the menu page');
    expect(detail.parents).toEqual(['t_d30df51b']);
    expect(detail.comments.map((c) => c.body)).toEqual([
      'Use the prices from the flyer.',
      'BLOCKED: Which prices: flyer or website?',
    ]);
  });

  it('refuses a bad id before anything is called, with an error for the XP dialog', async () => {
    const calls = mockDesktop(() => recorded);
    for (const id of ['', '--help', 't_x', 't_1; rm -rf ~', '../t_1', 't_1\n']) {
      expect(await failure(kanbanShow(THIS_MAC, id))).toEqual({
        kind: 'spawn',
        command: 'hermes kanban show',
        message: `not a task id Hermes uses: ${JSON.stringify(id)}`,
      });
    }
    expect(calls).toEqual([]);
  });

  it("passes Hermes's own error through unchanged", async () => {
    const hermesSays = {
      kind: 'exit',
      command: 'hermes kanban show --json t_0',
      code: 1,
      stdout: '',
      stderr: 'no such task: t_0\n',
    };
    desktop.isTauri = true;
    mockIPC(() => Promise.reject(hermesSays as unknown as Error));
    expect(await failure(kanbanShow(THIS_MAC, 't_0'))).toEqual(hermesSays);
  });

  it('fails visibly on an answer that is not a task detail', () => {
    for (const bad of [null, [], 'x', { task: null }, { task: { id: 't_1' }, runs: [] }]) {
      expect(() => taskDetail(bad, 't_1')).toThrow(HermesError);
    }
    try {
      taskDetail({ nope: true }, 't_1');
    } catch (e) {
      expect((e as HermesError).failure).toEqual({
        kind: 'parse',
        command: 'hermes kanban show --json t_1',
        message: 'not the task detail Hermes prints',
        output: '{"nope":true}',
      });
    }
  });
});

describe('task rows and detail types', () => {
  it('the shared list read and show.task carry the same 27 Hermes fields', () => {
    const rows: KanbanTask[] = board;
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(TASK_FIELDS);
    expect(Object.keys(show.task).sort()).toEqual(TASK_FIELDS);
    expect(Object.keys(show).sort()).toEqual(
      ['task', 'latest_summary', 'parents', 'children', 'comments', 'events', 'runs'].sort(),
    );
  });
});

describe('blockReason', () => {
  it("is the newest blocked event's reason and kind, word for word", () => {
    expect(blockReason(show)).toEqual({
      reason: 'Which prices: flyer or website?',
      kind: 'needs_input',
    });
    const event = (kind: string, payload: TaskEvent['payload']): TaskEvent => ({
      kind,
      payload,
      created_at: 1,
      run_id: null,
    });
    const events = [
      event('blocked', { reason: 'old', kind: 'capability' }),
      event('unblocked', null),
      event('blocked', { reason: '  Keep   my spacing ', kind: 'transient' }),
      event('commented', { author: 'x' }),
    ];
    expect(blockReason({ events })).toEqual({ reason: '  Keep   my spacing ', kind: 'transient' });
    expect(blockReason({ events: [event('blocked', null)] })).toEqual({ reason: null, kind: null });
    expect(blockReason({ events: [event('created', null)] })).toBeNull();
  });
});

describe('runChats', () => {
  it('gives each run its owner_admitted session id, and none for a run that never started', () => {
    expect(runChats(show)).toEqual([
      { runId: 4, profile: 'xptest', sessionId: 'local-5e55a0d1c0ffee' },
      { runId: 5, profile: 'xptest', sessionId: null },
    ]);
  });

  it('never uses task.session_id (the creator chat) and takes the newest admit of a run', () => {
    const detail = {
      ...show,
      task: { ...show.task, session_id: 'creator-chat' },
      events: [
        ...show.events,
        { kind: 'owner_admitted', payload: { session_id: 'retry' }, created_at: 9, run_id: 4 },
        {
          kind: 'owner_admitted',
          payload: { session_id: 'other-task-run' },
          created_at: 9,
          run_id: 7,
        },
      ],
    };
    expect(runChats(detail).map((r) => r.sessionId)).toEqual(['retry', null]);
    expect(runChats({ events: [], runs: [] })).toEqual([]);
  });
});

describe('placeTasks', () => {
  const snapshot: Pick<ProjectsSnapshot, 'folders'> = {
    folders: [
      {
        key: '/Users/someone/code/site',
        name: 'Site',
        path: '/Users/someone/code/site',
        alsoCalled: [],
        sameName: false,
        projects: [
          {
            profile: 'xptest',
            id: 'p_1',
            slug: 'site',
            name: 'Site',
            primary: '/Users/someone/code/site',
            folders: ['/Users/someone/code/site'],
          },
        ],
      },
    ],
  };

  it("hands the desktop's projects and only the placing fields of each task to Rust", async () => {
    const answer: TaskPlacement[] = [
      {
        taskId: 't_8835da72',
        folder: '/Users/someone/code/site',
        profile: 'xptest',
        projectId: 'p_1',
        placedBy: 'workingFolder',
        path: '/Users/someone/code/site/sub',
      },
    ];
    const calls = mockDesktop(() => answer);
    await expect(placeTasks(snapshot, [show.task])).resolves.toEqual(answer);
    expect(calls).toEqual([
      [
        'board_places',
        {
          projects: snapshot.folders[0]?.projects,
          tasks: [
            {
              id: 't_8835da72',
              assignee: 'xptest',
              created_by: 'user',
              project_id: null,
              workspace_kind: 'dir',
              workspace_path: '/Users/someone/code/site/sub',
            },
          ],
        },
      ],
    ]);
    // No body, title or anything else of the task leaves for the desktop app.
    expect(JSON.stringify(calls)).not.toContain('menu page');
  });
});

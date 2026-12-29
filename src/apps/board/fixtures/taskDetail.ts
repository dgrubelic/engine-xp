/**
 * Made-up `hermes kanban show --json` answers for the reading pane tests (#93): the shape of
 * Hermes 1.1.0 (`src/hermes/fixtures/kanban-show.json`, recorded on the throwaway board), the
 * text invented. No real task, agent or config.
 */
import type { KanbanTask, TaskDetail, TaskEvent, TaskRun } from '../../../hermes/board';

export function detail(task: KanbanTask, over: Partial<Omit<TaskDetail, 'task'>> = {}): TaskDetail {
  return {
    task,
    latest_summary: null,
    parents: [],
    children: [],
    comments: [],
    events: [{ kind: 'created', payload: null, created_at: task.created_at, run_id: null }],
    runs: [],
    ...over,
  };
}

export function run(id: number, over: Partial<TaskRun> = {}): TaskRun {
  return {
    id,
    profile: 'coder',
    step_key: null,
    status: 'done',
    outcome: 'completed',
    summary: null,
    error: null,
    metadata: null,
    worker_pid: null,
    started_at: 1_798_548_000 + id * 600,
    ended_at: 1_798_548_000 + id * 600 + 300,
    ...over,
  };
}

/** The event that carries a run's own chat id. */
export function admitted(runId: number, sessionId: string): TaskEvent {
  return {
    kind: 'owner_admitted',
    payload: { session_id: sessionId, request_id: 'kanban:x', pid: 4242 },
    created_at: 1_798_548_000 + runId * 600 + 1,
    run_id: runId,
  };
}

export function blockedEvent(runId: number | null, reason: string, kind: string): TaskEvent {
  return {
    kind: 'blocked',
    payload: { reason, kind, recurrences: 1, source_status: 'running' },
    created_at: 1_798_549_000,
    run_id: runId,
  };
}

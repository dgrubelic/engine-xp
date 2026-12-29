/**
 * A made-up board of Hamon's size (#92): thousands of done tasks and a few dozen open ones,
 * generated (no real task, agent or config). Fields as Hermes 1.1.0 `kanban list --json`
 * prints them (`KanbanTask`), so the Board reads it like the real read.
 */
import type { KanbanTask } from '../../../hermes/board';

export const BIG_AGENTS = ['coder', 'writer', 'researcher', 'ops', 'tester'] as const;

/** Hex id from a number (`t_` + 8 hex digits, as Hermes makes them). */
const id = (n: number) => `t_${n.toString(16).padStart(8, '0')}`;

/** A list row as the app holds it: Hermes's fields plus the `board` it was read from (#128;
 * `default` unless said otherwise). */
export type ListedTask = KanbanTask & { board: string };

export function task(n: number, over: Partial<ListedTask> = {}): ListedTask {
  return {
    board: 'default',
    id: id(n),
    title: `Made-up task ${n}`,
    body: null,
    assignee: BIG_AGENTS[n % BIG_AGENTS.length] ?? null,
    status: 'todo',
    priority: 0,
    tenant: null,
    workspace_kind: 'scratch',
    workspace_path: null,
    branch_name: null,
    project_id: null,
    created_by: null,
    created_at: 1_798_000_000 + n,
    started_at: null,
    completed_at: null,
    result: null,
    skills: [],
    max_runtime_seconds: null,
    max_retries: null,
    model_override: null,
    provider_override: null,
    session_id: null,
    workflow_template_id: null,
    current_step_key: null,
    completion_contract: null,
    last_failure_error: null,
    scheduled_until: null,
    ...over,
  };
}

const OPEN = ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review'];

/** `done` done tasks (one every 20 minutes back from `nowSec`) and `open` open ones. */
export function bigBoard(nowSec: number, done = 3000, open = 40): ListedTask[] {
  const list: ListedTask[] = [];
  for (let i = 0; i < open; i += 1) {
    const status = OPEN[i % OPEN.length] ?? 'todo';
    list.push(
      task(i + 1, {
        status,
        created_at: nowSec - 3600 * (i + 1),
        started_at: status === 'running' ? nowSec - 600 : null,
      }),
    );
  }
  for (let i = 0; i < done; i += 1) {
    const at = nowSec - 1200 * (i + 1);
    list.push(
      task(100_000 + i, {
        status: 'done',
        created_at: at - 900,
        started_at: at - 600,
        completed_at: at,
        result: 'made-up result',
      }),
    );
  }
  return list;
}

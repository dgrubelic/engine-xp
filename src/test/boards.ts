/**
 * `hermes kanban boards list --json` answers for tests (#128), in Hermes 1.1.0's shape
 * (`hermes_cli/kanban.py`): made-up boards only. `db_path` / `default_workdir` point at paths
 * that do not exist; the app must never use them.
 */
export interface BoardJson {
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  archived: boolean;
  is_current: boolean;
  project_id: string | null;
  project_profile: string | null;
  counts: Record<string, number>;
  total: number;
  default_workdir: string;
  db_path: string;
}

/** The sentinel paths every test board carries: no IPC call may ever mention them. */
export const NEVER_PATH = '/nonexistent-xp128';

export function boardJson(slug: string, over: Partial<BoardJson> = {}): BoardJson {
  return {
    slug,
    name: slug === 'default' ? 'Default' : slug,
    description: '',
    icon: '',
    color: '',
    archived: false,
    is_current: false,
    project_id: null,
    project_profile: null,
    counts: {},
    total: 0,
    default_workdir: `${NEVER_PATH}/work/${slug}`,
    db_path: `${NEVER_PATH}/kanban/${slug}.db`,
    ...over,
  };
}

/** The single-board user: Hermes's `default` board, current. */
export const ONE_BOARD: BoardJson[] = [boardJson('default', { is_current: true })];

/** The test board's tasks are on `default`: their task key. */
export const onDefault = (id: string) => `default/${id}`;

import { useEffect, useMemo, useState } from 'react';
import { placeTasks, type TaskPlacement } from '../../hermes/board';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { placeKey, type BoardItem } from './boardModel';

/**
 * Where each board task shows (#91's `board_places`, the same rule that places chats in
 * folders), for the Board (#92) and a project folder's "View board tasks (N)" (#94). Asked
 * again only when a field it reads changes or the desktop's projects change. null until the
 * first answer. A failure goes to `onError` (the XP error dialog).
 */
export function useTaskPlaces(
  snapshot: Pick<ProjectsSnapshot, 'folders'> | null,
  tasks: readonly BoardItem[],
  onError: (e: unknown) => void,
): Map<string, TaskPlacement> | null {
  const [placed, setPlaced] = useState<{
    key: string;
    placements: Map<string, TaskPlacement>;
  } | null>(null);
  // Keyed once per changed task list, not per render (thousands of done tasks, #126).
  const tasksKey = useMemo(() => placeKey(tasks), [tasks]);
  const wantKey = snapshot
    ? `${snapshot.folders.map((p) => p.key).join('\n')}\n\n${tasksKey}`
    : null;
  const none = tasks.length === 0;
  useEffect(() => {
    if (!snapshot || wantKey === null || none) return;
    let live = true;
    placeTasks(
      snapshot,
      tasks.map((t) => ({
        id: t.id,
        assignee: t.assignee,
        created_by: t.created_by ?? null,
        project_id: t.project_id ?? null,
        workspace_kind: t.workspace_kind ?? 'scratch',
        workspace_path: t.workspace_path ?? null,
      })),
    ).then(
      (list) => {
        if (live) setPlaced({ key: wantKey, placements: new Map(list.map((p) => [p.taskId, p])) });
      },
      (e: unknown) => {
        if (live) onError(e);
      },
    );
    return () => {
      live = false;
    };
    // `wantKey` stands for `tasks` and `snapshot` (a new read with the same fields asks nothing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantKey]);
  // No tasks: nothing to ask Hermes's rule about.
  if (none) return snapshot ? NO_PLACES : null;
  return placed?.placements ?? null;
}

const NO_PLACES: Map<string, TaskPlacement> = new Map();

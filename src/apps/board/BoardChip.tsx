import { useWindowManager } from '../../wm/context';
import { showOnBoard } from './boardLinks';
import './board.css';

/** The "board task t_…" chip of a chat opened from the Board (#94): back to that task in the
 * one Board window. */
export function BoardChip({ task }: { task: string }) {
  const { openApp } = useWindowManager();
  return (
    <button
      type="button"
      className="xp-plain board-chip"
      title="Show this task on the Board"
      onClick={() => showOnBoard(openApp, { kind: 'task', task })}
    >
      board task {task}
    </button>
  );
}

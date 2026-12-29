import { described } from '../../shell/described';
import { useWindowManager } from '../../wm/context';
import { parseTaskKey } from '../chats/contacts';
import { showOnBoard } from './boardLinks';
import './board.css';

/** The "board task t_…" chip of a chat opened from the Board (#94): back to that task in the
 * one Board window. `task` is its task key (board + id, #128). */
export function BoardChip({ task }: { task: string }) {
  const { openApp } = useWindowManager();
  return (
    <button
      type="button"
      className="xp-plain board-chip"
      data-tip="Show this task on the Board"
      {...described('Show this task on the Board')}
      onClick={() => showOnBoard(openApp, { kind: 'task', task })}
    >
      board task {parseTaskKey(task)?.id ?? task}
    </button>
  );
}

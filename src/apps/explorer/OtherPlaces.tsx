import { useWindowManager } from '../../wm/context';
import { MY_COMPUTER_APP } from '../MyComputer';
import { TaskBox } from './Explorer';

/**
 * Task pane "Other places" (#50, wireframe 02): Desktop shows the desktop (every window
 * minimised, as the taskbar can bring them back), My Computer opens My Computer.
 */
export function OtherPlaces() {
  const { state, dispatch, openApp } = useWindowManager();
  return (
    <TaskBox title="Other places">
      <button
        type="button"
        className="xp-plain explorer__task"
        title="Minimise every window"
        onClick={() => {
          for (const w of state.windows) {
            if (!w.minimized) dispatch({ type: 'minimize', id: w.id });
          }
        }}
      >
        Desktop
      </button>
      <button
        type="button"
        className="xp-plain explorer__task"
        onClick={() => openApp(MY_COMPUTER_APP)}
      >
        My Computer
      </button>
    </TaskBox>
  );
}

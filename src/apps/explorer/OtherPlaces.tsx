import { TaskBox, TaskLink } from './Explorer';
import { usePlaces } from './places';

/**
 * Task pane "Other places" (#50, wireframe 02; icons #64). The project folder and Control
 * Panel (#68) list Desktop and My Computer; My Computer lists Desktop and Control Panel, as
 * XP's did.
 */
export function OtherPlaces({ from }: { from: 'project' | 'my-computer' | 'control-panel' }) {
  const places = usePlaces();
  return (
    <TaskBox title="Other places">
      <TaskLink icon="desktop" title="Minimise every window" onClick={places.showDesktop}>
        Desktop
      </TaskLink>
      {from === 'my-computer' ? (
        <TaskLink icon="control-panel" onClick={places.openControlPanel}>
          Control Panel
        </TaskLink>
      ) : (
        <TaskLink icon="my-computer" onClick={places.openMyComputer}>
          My Computer
        </TaskLink>
      )}
    </TaskBox>
  );
}

import { TaskBox, TaskLink } from './Explorer';
import { usePlaces } from './places';

/**
 * Task pane "Other places" (#50, wireframe 02; icons #64). The project folder lists Desktop
 * and My Computer; My Computer lists Desktop and Control Panel, as XP's did. Control Panel
 * has no window yet, so it is greyed like its Start menu entry.
 */
export function OtherPlaces({ from }: { from: 'project' | 'my-computer' }) {
  const places = usePlaces();
  return (
    <TaskBox title="Other places">
      <TaskLink icon="desktop" title="Minimise every window" onClick={places.showDesktop}>
        Desktop
      </TaskLink>
      {from === 'project' ? (
        <TaskLink icon="my-computer" onClick={places.openMyComputer}>
          My Computer
        </TaskLink>
      ) : (
        <TaskLink icon="control-panel" disabled title="Not in Engine XP yet" onClick={() => {}}>
          Control Panel
        </TaskLink>
      )}
    </TaskBox>
  );
}

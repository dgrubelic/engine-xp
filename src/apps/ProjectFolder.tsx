import { useProjects } from '../hermes/projectsContext';
import type { AppProps } from './types';

/**
 * One project folder (`params.folder` = `ProjectFolder.key`). Placeholder: the Explorer view
 * with the project's chats and files replaces the body (#29).
 */
export function ProjectFolder({ params }: AppProps) {
  const { snapshot } = useProjects();
  const folder = snapshot?.folders.find((f) => f.key === params.folder);

  if (!folder) {
    return <p className="project-folder">This project is no longer in Hermes.</p>;
  }
  return (
    <div className="project-folder">
      <p>
        <strong>{folder.name}</strong>
      </p>
      {folder.path && <p className="project-folder__path">{folder.path}</p>}
    </div>
  );
}

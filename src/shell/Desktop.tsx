import { useRef } from 'react';
import { ClippyAgent } from '../apps/clippy/ClippyAgent';
import { NewProjectProvider } from '../apps/newProject/NewProjectProvider';
import { apps } from '../apps/registry';
import { ErrorDialogProvider } from '../hermes/ErrorDialog';
import { ProjectsProvider } from '../hermes/ProjectsProvider';
import { WindowManager } from '../wm/WindowManager';
import { DesktopIcons } from './DesktopIcons';
import { StartMenu } from './StartMenu';
import { Taskbar } from './Taskbar';

interface Props {
  startOpen: boolean;
  onToggleStart: () => void;
  onCloseStart: () => void;
  onLogOff: () => void;
  onTurnOff: () => void;
}

/**
 * Wallpaper, icons, windows, taskbar and Start menu. Sized by its own box (CSS), not
 * by the app window. Unmounting it drops every window.
 */
export function Desktop({ startOpen, onToggleStart, onCloseStart, onLogOff, onTurnOff }: Props) {
  const startButtonRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="desktop-screen">
      <ErrorDialogProvider>
        <ProjectsProvider>
          <NewProjectProvider>
            <WindowManager apps={apps}>
              <DesktopIcons />
              <ClippyAgent />
              <Taskbar
                startOpen={startOpen}
                startButtonRef={startButtonRef}
                onToggleStart={onToggleStart}
              />
              {startOpen && (
                <StartMenu
                  startButtonRef={startButtonRef}
                  onClose={onCloseStart}
                  onLogOff={onLogOff}
                  onTurnOff={onTurnOff}
                />
              )}
            </WindowManager>
          </NewProjectProvider>
        </ProjectsProvider>
      </ErrorDialogProvider>
    </div>
  );
}

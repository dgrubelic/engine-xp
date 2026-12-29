import { useRef, useSyncExternalStore } from 'react';
import { AssistantAgent } from '../apps/assistant/AssistantAgent';
import { DeleteChatProvider } from '../apps/deleteChat/DeleteChatProvider';
import { NewProjectProvider } from '../apps/newProject/NewProjectProvider';
import { apps } from '../apps/registry';
import { ErrorDialogProvider } from '../hermes/ErrorDialog';
import { ProjectsProvider } from '../hermes/ProjectsProvider';
import { WindowManager } from '../wm/WindowManager';
import { DesktopIcons } from './DesktopIcons';
import { StartMenu } from './StartMenu';
import { Taskbar } from './Taskbar';
import { backgroundOf, wallpaper } from './wallpaper';

interface Props {
  startOpen: boolean;
  onToggleStart: () => void;
  onCloseStart: () => void;
  onLogOff: () => void;
  onTurnOff: () => void;
}

/**
 * Wallpaper, icons, windows, taskbar and Start menu. Sized by its own box (CSS), not
 * by the app window. Unmounting it drops every window; the saved desktop (#82) keeps them, so
 * the next desktop (after log off, turn off or a new start) puts them back.
 */
export function Desktop({ startOpen, onToggleStart, onCloseStart, onLogOff, onTurnOff }: Props) {
  const startButtonRef = useRef<HTMLButtonElement>(null);
  // The background chosen in Display Properties (#69).
  const paper = useSyncExternalStore(wallpaper.subscribe, wallpaper.getState);
  const background = backgroundOf(paper.shown, paper.position);

  return (
    <div
      className={background.ours ? 'desktop-screen wallpaper-ours' : 'desktop-screen'}
      data-position={paper.position}
      style={background.style}
    >
      <ErrorDialogProvider>
        <ProjectsProvider>
          <NewProjectProvider>
            <DeleteChatProvider>
              {/* The open windows are saved and come back on the next start (#82). */}
              <WindowManager apps={apps} persist>
                <DesktopIcons />
                <AssistantAgent />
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
            </DeleteChatProvider>
          </NewProjectProvider>
        </ProjectsProvider>
      </ErrorDialogProvider>
    </div>
  );
}

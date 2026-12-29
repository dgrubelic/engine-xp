/**
 * Our own places, shared by Other Places and the Address drop-down tree (#64): Desktop shows
 * the desktop (every window minimised, as the taskbar can bring them back), My Computer and
 * project folders open (or focus) their windows.
 */
import { useWindowManager } from '../../wm/context';
import { CONTROL_PANEL_APP } from '../controlPanel/ControlPanel';
import { MY_COMPUTER_APP } from '../MyComputer';
import { PROJECT_FOLDER_APP, projectFolderWindow } from '../projectFolderWindow';

export function usePlaces() {
  const { state, dispatch, openApp } = useWindowManager();
  return {
    showDesktop: () => {
      for (const w of state.windows) {
        if (!w.minimized) dispatch({ type: 'minimize', id: w.id });
      }
    },
    openMyComputer: () => openApp(MY_COMPUTER_APP),
    openControlPanel: () => openApp(CONTROL_PANEL_APP),
    openProject: (folder: { key: string; name: string }) =>
      openApp(PROJECT_FOLDER_APP, projectFolderWindow(folder)),
  };
}

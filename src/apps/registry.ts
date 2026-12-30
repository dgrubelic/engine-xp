import { About } from './About';
import { APP_MARK } from './appMark';
import { AgentWindow } from './agent/AgentWindow';
import { Board } from './board/Board';
import { BOARD_APP } from './board/boardLinks';
import { RunChat } from './board/RunChat';
import { RUN_CHAT_APP } from './board/runChatModel';
import { ChatWindow } from './chat/ChatWindow';
import { CHAT_APP } from './chat/openChatWindow';
import { Chats } from './chats/Chats';
import { ASSISTANT_APP } from './assistant/AssistantAgent';
import { AssistantWindow } from './assistant/AssistantWindow';
import { CONTROL_PANEL_APP, ControlPanel } from './controlPanel/ControlPanel';
import { DisplayProperties } from './displayProperties/DisplayProperties';
import { DISPLAY_PROPERTIES_APP } from './displayProperties/displayPropertiesApp';
import { MY_COMPUTER_APP, MyComputer } from './MyComputer';
import { Notepad } from './Notepad';
import { Patience } from './patience/Patience';
import { PATIENCE_APP } from './patience/patienceMenus';
import { ProjectFolder } from './ProjectFolder';
import { Skills, SKILLS_APP } from './skills/Skills';
import { PROJECT_FOLDER_APP } from './projectFolderWindow';
import type { AppDefinition } from './types';

/**
 * Every app on the desktop. Adding an app = one entry here; the shell reads this list
 * and needs no other change.
 */
export const apps: readonly AppDefinition[] = [
  {
    id: 'chats',
    name: 'Chats',
    icon: 'chats',
    component: Chats,
    defaultSize: { width: 340, height: 560 },
    minSize: { width: 260, height: 300 },
    singleInstance: true,
  },
  {
    // The Hermes board, read-only, in the form of Outlook 2003 Tasks (#92). Desktop icon and
    // Start menu entry right under Chats (with "N need you").
    id: BOARD_APP,
    name: 'Board',
    icon: 'board',
    component: Board,
    defaultSize: { width: 900, height: 560 },
    minSize: { width: 620, height: 360 },
    singleInstance: true,
  },
  {
    // Opened from a Chats contact: one window per profile (`key`), no launcher.
    id: 'agent',
    name: 'Agent',
    icon: 'agent',
    component: AgentWindow,
    defaultSize: { width: 600, height: 520 },
    minSize: { width: 420, height: 300 },
    launcher: false,
  },
  {
    // Opened from an agent window: one window per chat (`key` holds the session id).
    id: CHAT_APP,
    name: 'Chat',
    icon: 'chat',
    component: ChatWindow,
    defaultSize: { width: 480, height: 560 },
    minSize: { width: 320, height: 300 },
    launcher: false,
  },
  {
    // A live board run's chat, read-only (#94): opened from the Board's "Open chat ▾" while
    // the run's worker is going (Hermes refuses `session/load` then). One window per chat.
    id: RUN_CHAT_APP,
    name: 'Chat',
    icon: 'chat',
    component: RunChat,
    defaultSize: { width: 480, height: 560 },
    minSize: { width: 320, height: 300 },
    launcher: false,
    allPrograms: false,
  },
  {
    // Opened by clicking Wingy on the desktop (#31): Waiting and Log.
    id: ASSISTANT_APP,
    name: 'Wingy',
    icon: 'assistant',
    component: AssistantWindow,
    defaultSize: { width: 420, height: 460 },
    minSize: { width: 320, height: 280 },
    singleInstance: true,
    launcher: false,
  },
  {
    id: 'about',
    name: 'About Engine XP',
    icon: 'about',
    picture: APP_MARK,
    component: About,
    defaultSize: { width: 440, height: 420 },
    singleInstance: true,
  },
  {
    id: 'notepad',
    name: 'Notepad',
    icon: 'notepad',
    component: Notepad,
    defaultSize: { width: 520, height: 360 },
  },
  {
    // Wingy's Patience (#155, epic #115): our own card game on Klondike rules. Desktop icon and
    // Start menu entry. The minimum size holds the longest possible column (concept 02).
    id: PATIENCE_APP,
    name: "Wingy's Patience",
    icon: 'patience',
    component: Patience,
    defaultSize: { width: 660, height: 540 },
    minSize: { width: 470, height: 470 },
    singleInstance: true,
  },
  {
    // Its own desktop icon (first, as in XP) and the Start menu's Places column open it.
    id: MY_COMPUTER_APP,
    name: 'My Computer',
    icon: 'my-computer',
    component: MyComputer,
    defaultSize: { width: 760, height: 480 },
    minSize: { width: 520, height: 320 },
    singleInstance: true,
    launcher: false,
  },
  {
    // The Start menu's Places entry opens it (later also My Computer's Other Places, #64).
    id: CONTROL_PANEL_APP,
    name: 'Control Panel',
    icon: 'control-panel',
    component: ControlPanel,
    defaultSize: { width: 760, height: 520 },
    minSize: { width: 520, height: 340 },
    singleInstance: true,
    launcher: false,
  },
  {
    // Control Panel's "Skills" category (#196): XP's Add or Remove Programs, which XP also
    // opened only from Control Panel (no Start menu entry).
    id: SKILLS_APP,
    name: 'Skills',
    icon: 'skills',
    component: Skills,
    defaultSize: { width: 620, height: 480 },
    minSize: { width: 460, height: 300 },
    singleInstance: true,
    launcher: false,
    allPrograms: false,
  },
  {
    // Desktop right-click > Properties and Control Panel's "Change the desktop background"
    // (#69): XP's Display Properties, Desktop tab. A dialog-sized window.
    id: DISPLAY_PROPERTIES_APP,
    name: 'Display Properties',
    icon: 'desktop',
    component: DisplayProperties,
    defaultSize: { width: 404, height: 452 },
    minSize: { width: 380, height: 420 },
    singleInstance: true,
    launcher: false,
    allPrograms: false,
    dialog: true,
  },
  {
    // Opened from a desktop folder or the Start menu: one window per folder (`key`).
    id: PROJECT_FOLDER_APP,
    name: 'Project',
    icon: 'folder',
    component: ProjectFolder,
    defaultSize: { width: 760, height: 480 },
    minSize: { width: 520, height: 320 },
    launcher: false,
  },
];

export function findApp(id: string): AppDefinition | undefined {
  return apps.find((app) => app.id === id);
}

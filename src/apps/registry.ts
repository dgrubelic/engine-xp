import { About } from './About';
import { Notepad } from './Notepad';
import aboutIcon from './icons/about.svg';
import notepadIcon from './icons/notepad.svg';
import type { AppDefinition } from './types';

/**
 * Every app on the desktop. Adding an app = one entry here; the shell reads this list
 * and needs no other change.
 */
export const apps: readonly AppDefinition[] = [
  {
    id: 'about',
    name: 'About Engine XP',
    icon: aboutIcon,
    component: About,
    defaultSize: { width: 440, height: 420 },
    singleInstance: true,
  },
  {
    id: 'notepad',
    name: 'Notepad',
    icon: notepadIcon,
    component: Notepad,
    defaultSize: { width: 520, height: 360 },
  },
];

export function findApp(id: string): AppDefinition | undefined {
  return apps.find((app) => app.id === id);
}

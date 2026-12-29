import { beforeEach } from 'vitest';
import { EXPLORER_VIEW_KEY } from '../apps/explorer/explorerView';
import { LAYOUT_KEY } from '../wm/desktopLayout';

// The desktop saves its windows (#82) and the Explorer view (#109): every test starts with
// neither, so windows opened in one test never come back (or change view) in the next one.
beforeEach(() => {
  localStorage.removeItem(LAYOUT_KEY);
  localStorage.removeItem(EXPLORER_VIEW_KEY);
});

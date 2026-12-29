import { beforeEach } from 'vitest';
import { LAYOUT_KEY } from '../wm/desktopLayout';

// The desktop saves its windows (#82): every test starts with no saved desktop, so windows
// opened in one test never come back in the next one.
beforeEach(() => {
  localStorage.removeItem(LAYOUT_KEY);
});

import { beforeEach } from 'vitest';
import { EXPLORER_VIEW_KEY } from '../apps/explorer/explorerView';
import { LAYOUT_KEY } from '../wm/desktopLayout';

// jsdom has no layout, so no Element.scrollIntoView: a no-op stands in (tests spy on it).
if (!('scrollIntoView' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    writable: true,
    value: function scrollIntoView() {},
  });
}

// The desktop saves its windows (#82) and the Explorer view (#109): every test starts with
// neither, so windows opened in one test never come back (or change view) in the next one.
beforeEach(() => {
  localStorage.removeItem(LAYOUT_KEY);
  localStorage.removeItem(EXPLORER_VIEW_KEY);
});

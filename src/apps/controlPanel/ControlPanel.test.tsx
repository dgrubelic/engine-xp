import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { HermesError, type HermesFailure } from '../../hermes/bridge';
import type {
  OwnFileFound,
  OwnFolderInfo,
  OwnSource,
  ownFolder,
  ownWallpapers,
} from '../../hermes/ownFolder';
import { createWallpaper } from '../../shell/wallpaper';
import { iconUrl, setIconOverride } from '../../icons';
import { createOwnIcons, OWN_SLOTS, type OwnIcons } from '../../icons/ownIcons';
import { bmpFrame, icoFile, solidPng, testRasterize } from '../../icons/testImages';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { findApp } from '../registry';
import type { AppDefinition, AppProps } from '../types';
import { CONTROL_PANEL_APP, ControlPanel } from './ControlPanel';

const FOLDER_ICO = 'Icons/Windows XP/ico/shell32.dll/ICON4_1.ico';
const DESKTOP = 'Wallpapers/Windows XP/Desktop';

/** No wallpapers anywhere (the Rust side of #69, faked). */
function noWallpapers(files: OwnFileFound[] = []): typeof ownWallpapers {
  return {
    list: vi.fn(() => Promise.resolve(files)),
    picture: vi.fn(() => Promise.resolve(null)),
    browse: vi.fn(() => Promise.resolve(null)),
    commitPicture: vi.fn(() => Promise.reject(new Error('none'))),
    readPicture: vi.fn(() => Promise.reject(new Error('none'))),
  };
}
const ours16 = iconUrl('folder', 16);

afterEach(() => {
  cleanup();
  setIconOverride(null);
});

/** A made-up folder: the XP folder icon (generated) and a slot file for Back. */
function fakeFiles(): typeof ownFolder {
  const frame = bmpFrame({ size: 16, bpp: 32, pixel: () => [200, 160, 40, 255] });
  const files: Record<string, Uint8Array> = {
    [FOLDER_ICO]: icoFile([{ width: 16, bitCount: 32, data: frame }]),
    'notepad.png': solidPng(24, [0, 150, 0, 255]),
    'notepad-16.png': solidPng(16, [0, 90, 0, 255]),
  };
  return {
    folders: vi.fn(() => Promise.resolve([])),
    pick: vi.fn(() => Promise.resolve([COLLECTION_FOLDER])),
    reset: vi.fn(() => Promise.resolve(null)),
    remove: vi.fn(() => Promise.resolve([])),
    probe: vi.fn((_source: OwnSource, names: string[]) =>
      Promise.resolve(names.filter((n) => n in files).map((name) => ({ name, problem: null }))),
    ),
    read: vi.fn((_source: OwnSource, name: string) => Promise.resolve(files[name]!)),
  };
}

const COLLECTION_FOLDER: OwnFolderInfo = {
  source: 'windows-ui-assets',
  path: '/Users/someone/windows-ui-assets',
  at: 'root',
};

function Open() {
  const { openApp } = useWindowManager();
  useEffect(() => openApp(CONTROL_PANEL_APP), [openApp]);
  return null;
}

function renderPanel(
  store: OwnIcons,
  paper = createWallpaper({ icons: store, wallpapers: noWallpapers() }),
) {
  const app = findApp(CONTROL_PANEL_APP) as AppDefinition;
  const apps = [
    { ...app, component: (p: AppProps) => <ControlPanel {...p} store={store} paper={paper} /> },
  ];
  render(
    <ErrorDialogProvider>
      <WindowManager apps={apps}>
        <Open />
      </WindowManager>
    </ErrorDialogProvider>,
  );
  return screen.getAllByRole('region', { name: 'Control Panel' })[0] as HTMLElement;
}

describe('Control Panel', () => {
  it('is a registered app the Start menu can open by id, without a desktop icon', () => {
    expect(findApp(CONTROL_PANEL_APP)).toMatchObject({
      name: 'Control Panel',
      icon: 'control-panel',
      launcher: false,
      singleInstance: true,
    });
  });

  it('opens in Category View; the category leads to the Icons setting', () => {
    const win = renderPanel(createOwnIcons(fakeFiles(), testRasterize));
    expect(within(win).getByRole('heading', { name: 'Pick a category' })).toBeTruthy();
    const address = () => within(win).getByRole<HTMLInputElement>('combobox', { name: 'Address' });
    expect(address().value).toBe('Control Panel');
    expect(within(win).getByRole('button', { name: 'Back' })).toHaveProperty('disabled', true);

    fireEvent.click(within(win).getByRole('button', { name: 'Appearance and Themes' }));
    // The address shows the place name only, as XP does.
    expect(address().value).toBe('Appearance and Themes');
    const icons = within(win).getByRole('region', { name: 'Icons and desktop background' });
    // One name per action, in the task pane and on the page alike.
    expect(within(win).getAllByRole('button', { name: 'Choose folder…' })).toHaveLength(2);
    expect(within(win).getAllByRole('button', { name: 'Reset' })).toHaveLength(2);
    expect(win.textContent).not.toMatch(/Use Engine XP icons|Choose icon folder/);
    expect(within(icons).getByText('None chosen: Engine XP’s own icons.')).toBeTruthy();
    expect(within(icons).getByRole('button', { name: 'Reset' })).toHaveProperty('disabled', true);
    const slots = within(icons).getAllByRole('listitem');
    // The desktop background row first (#69), then every icon slot.
    expect(slots).toHaveLength(OWN_SLOTS.length + 1);
    expect(slots[0]!.querySelector('.cpanel__slot-name')?.textContent).toBe('wallpaper');
    // Only slots the app draws today, #64's toolbar and task pane slots included.
    const names = slots.map((li) => li.querySelector('.cpanel__slot-name')?.textContent);
    expect(names).toContain('log-off');
    expect(names).toContain('nav-back');
    expect(names).toContain('desktop');
    // The UI names no third-party collection (PM decision; docs/icons-and-wallpaper.md does).
    expect(icons.textContent).not.toMatch(/windows-ui-assets/i);
    expect(slots.every((li) => li.textContent?.includes('Using ours'))).toBe(true);

    fireEvent.click(within(win).getByRole('button', { name: 'Back' }));
    expect(within(win).getByRole('heading', { name: 'Pick a category' })).toBeTruthy();
  });

  it('Choose folder shows per slot what was found; Reset returns to our icons', async () => {
    const files = fakeFiles();
    const win = renderPanel(createOwnIcons(files, testRasterize));
    fireEvent.click(within(win).getByRole('button', { name: 'Appearance and Themes' }));
    const icons = within(win).getByRole('region', { name: 'Icons and desktop background' });

    await act(async () => {
      fireEvent.click(within(icons).getByRole('button', { name: 'Choose folder…' }));
      await vi.waitFor(() => expect(files.read).toHaveBeenCalledTimes(3));
    });
    await within(icons).findByText('/Users/someone/windows-ui-assets');
    const slot = (name: string) =>
      within(icons)
        .getAllByRole('listitem')
        .find((li) => li.querySelector('.cpanel__slot-name')?.textContent === name) as HTMLElement;
    // One file for every size: named once with its source (the .ico has one 16 px frame).
    expect(slot('folder').textContent).toContain('Found: ICON4_1.ico (XP collection)');
    expect(slot('folder').dataset.found).toBe('yes');
    // Several files: each named with the sizes it serves.
    expect(slot('notepad').textContent).toContain(
      'Found: 16:\u00a0notepad-16.png · 24,\u00a032:\u00a0notepad.png (your file)',
    );
    expect(within(icons).getByRole('option').textContent).toBe(
      'XP icon collection/Users/someone/windows-ui-assets',
    );
    expect(slot('chats').textContent).toContain('Using ours');
    // The preview draws through the one lookup: the folder slot now shows the user's image.
    const [img32, img16] = slot('folder').querySelectorAll('img');
    expect(img16?.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    expect(img32?.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    expect(within(win).getByRole('status').textContent).toBe(
      `Icons: 2 of ${OWN_SLOTS.length} from your folder`,
    );

    await act(async () => {
      fireEvent.click(within(icons).getByRole('button', { name: 'Reset' }));
      await Promise.resolve();
    });
    expect(files.reset).toHaveBeenCalledOnce();
    expect(within(icons).getByText('None chosen: Engine XP’s own icons.')).toBeTruthy();
    expect(slot('folder').querySelectorAll('img')[1]?.getAttribute('src')).toBe(ours16);
    expect(within(win).getByRole('status').textContent).toBe('Icons: Engine XP');
  });

  it('Folders is an XP list box: Remove forgets the selected folder only', async () => {
    const PACK_FOLDER: OwnFolderInfo = {
      source: 'marchmountain',
      path: '/Users/someone/Windows XP High Resolution Icon Pack',
      at: 'root',
    };
    const files = fakeFiles();
    let saved = [PACK_FOLDER, COLLECTION_FOLDER];
    files.folders = vi.fn(() => Promise.resolve(saved));
    files.remove = vi.fn((source: OwnSource) => {
      saved = saved.filter((f) => f.source !== source);
      return Promise.resolve(saved);
    });
    const store = createOwnIcons(files, testRasterize);
    await act(() => store.load());
    const win = renderPanel(store);
    fireEvent.click(within(win).getByRole('button', { name: 'Appearance and Themes' }));
    const icons = within(win).getByRole('region', { name: 'Icons and desktop background' });
    const list = within(icons).getByRole('listbox', { name: 'Folders:' });
    const options = () => within(list).getAllByRole('option');
    const remove = within(icons).getByRole('button', { name: 'Remove' });
    expect(options().map((o) => o.textContent)).toEqual([
      'High-resolution icon pack/Users/someone/Windows XP High Resolution Icon Pack',
      'XP icon collection/Users/someone/windows-ui-assets',
    ]);
    expect(options()[0]!.getAttribute('data-tip')).toBe(PACK_FOLDER.path);
    // Greyed until a folder is selected (XP's Delete on the Web tab).
    expect(options().every((o) => o.getAttribute('aria-selected') === 'false')).toBe(true);
    expect(remove).toHaveProperty('disabled', true);
    expect(list.hasAttribute('aria-activedescendant')).toBe(false);

    // Keyboard: Down selects the first row, then the next; Home goes back.
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true');
    expect(list.getAttribute('aria-activedescendant')).toBe(options()[0]!.id);
    expect(remove).toHaveProperty('disabled', false);
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(options()[1]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(list, { key: 'Home' });
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true');

    // Click a row, then Remove: only that folder goes; the others and Reset stay.
    fireEvent.click(options()[0]!);
    expect(document.activeElement).toBe(list);
    await act(async () => {
      fireEvent.click(remove);
      await vi.waitFor(() => expect(store.getState().status).toBe('ready'));
    });
    expect(files.remove).toHaveBeenCalledExactlyOnceWith('marchmountain');
    expect(files.reset).not.toHaveBeenCalled();
    expect(options().map((o) => o.textContent)).toEqual([
      'XP icon collection/Users/someone/windows-ui-assets',
    ]);
    // Nothing selected again: Remove greys out, focus stays in the list.
    expect(remove).toHaveProperty('disabled', true);
    expect(document.activeElement).toBe(list);
    // Removed, not left empty, so the CSS focus rule (:not([aria-activedescendant])) applies.
    expect(list.hasAttribute('aria-activedescendant')).toBe(false);
    expect(within(icons).getByRole('button', { name: 'Reset' })).toHaveProperty('disabled', false);

    // Delete in the list removes the selected (last) folder: back to our icons.
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    await act(async () => {
      fireEvent.keyDown(list, { key: 'Delete' });
      await vi.waitFor(() => expect(store.getState().status).toBe('off'));
    });
    expect(files.remove).toHaveBeenLastCalledWith('windows-ui-assets');
    expect(within(icons).queryByRole('listbox')).toBeNull();
    expect(within(icons).getByText('None chosen: Engine XP’s own icons.')).toBeTruthy();
    expect(document.activeElement).toBe(
      within(icons).getByRole('button', { name: 'Choose folder…' }),
    );
  });

  it('a picker failure shows the error dialog and keeps our icons', async () => {
    const files = fakeFiles();
    const failure: HermesFailure = { kind: 'file', command: 'choose folder', message: 'denied' };
    files.pick = () => Promise.reject(new HermesError(failure));
    const win = renderPanel(createOwnIcons(files, testRasterize));
    fireEvent.click(within(win).getByRole('button', { name: 'Appearance and Themes' }));
    await act(async () => {
      // The task pane uses the page's names: Choose folder… (and Reset).
      fireEvent.click(within(win).getAllByRole('button', { name: 'Choose folder…' })[0]!);
      await Promise.resolve();
    });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('denied');
    expect(iconUrl('folder', 16)).toBe(ours16);
  });

  it('Back then Forward, like XP; the Address drops typed text on navigation', () => {
    const win = renderPanel(createOwnIcons(fakeFiles(), testRasterize));
    const button = (name: string) => within(win).getByRole('button', { name });
    const address = () => within(win).getByRole<HTMLInputElement>('combobox', { name: 'Address' });
    expect(button('Forward')).toHaveProperty('disabled', true);
    fireEvent.change(address(), { target: { value: 'Appearance and Themes' } });
    fireEvent.keyDown(address(), { key: 'Enter' });
    expect(address().value).toBe('Appearance and Themes');
    fireEvent.click(button('Back'));
    expect(address().value).toBe('Control Panel');
    expect(button('Forward')).toHaveProperty('disabled', false);
    fireEvent.click(button('Forward'));
    expect(within(win).getByRole('heading', { name: 'Appearance and Themes' })).toBeTruthy();
    expect(button('Forward')).toHaveProperty('disabled', true);
    expect(button('Back')).toHaveProperty('disabled', false);
  });

  it('Option+←/→ are Back and Forward, but not while typing in the Address box (#138)', () => {
    const win = renderPanel(createOwnIcons(fakeFiles(), testRasterize));
    const heading = () => win.querySelector('.cpanel__title')?.textContent;
    fireEvent.click(within(win).getByRole('button', { name: 'Appearance and Themes' }));
    expect(heading()).toBe('Appearance and Themes');
    const body = win.querySelector('.cpanel') as HTMLElement;
    fireEvent.keyDown(body, { key: 'ArrowLeft', altKey: true });
    expect(heading()).toBe('Pick a category');
    fireEvent.keyDown(body, { key: 'ArrowRight', altKey: true });
    expect(heading()).toBe('Appearance and Themes');
    const address = within(win).getByRole('combobox', { name: 'Address' });
    fireEvent.keyDown(address, { key: 'ArrowLeft', altKey: true });
    expect(heading()).toBe('Appearance and Themes');
  });

  it('Option+←/→ keep working right after a navigation took the focused element away (#138)', () => {
    const win = renderPanel(createOwnIcons(fakeFiles(), testRasterize));
    const heading = () => win.querySelector('.cpanel__title')?.textContent;
    // The key goes wherever focus is now, as a real key press does: never to a stale element.
    const press = (key: 'ArrowLeft' | 'ArrowRight') => {
      const at = document.activeElement ?? document.body;
      expect(win.contains(at)).toBe(true);
      expect(at.matches(':disabled')).toBe(false);
      fireEvent.keyDown(at, { key, altKey: true });
    };
    const pressIn = (el: HTMLElement) => {
      el.focus();
      fireEvent.click(el);
    };

    // Category click: the focused category button goes with the page.
    pressIn(within(win).getByRole('button', { name: 'Appearance and Themes' }));
    expect(heading()).toBe('Appearance and Themes');
    press('ArrowLeft');
    expect(heading()).toBe('Pick a category');

    // Toolbar Forward: the last step disables the focused button.
    pressIn(within(win).getByRole('button', { name: 'Forward' }));
    expect(heading()).toBe('Appearance and Themes');
    press('ArrowLeft');
    expect(heading()).toBe('Pick a category');

    // View › Go To › Forward: the menu (and its focused item) closes.
    const bar = within(win).getByRole('menubar');
    fireEvent.click(within(bar).getByRole('menuitem', { name: 'View' }));
    const view = within(win).getByRole('menu');
    fireEvent.click(within(view).getByRole('menuitem', { name: /Go To/ }));
    const goTo = within(win)
      .getAllByRole('menu')
      .find((m) => m !== view) as HTMLElement;
    pressIn(within(goTo).getByRole('menuitem', { name: /Forward/ }));
    expect(heading()).toBe('Appearance and Themes');
    expect(within(win).queryByRole('menu')).toBeNull();
    press('ArrowLeft');
    expect(heading()).toBe('Pick a category');
    press('ArrowRight');
    expect(heading()).toBe('Appearance and Themes');
  });

  it('menu bar with working items only: File, View › Go To, Help (#138)', () => {
    const store = createOwnIcons(fakeFiles(), testRasterize);
    const panel = findApp(CONTROL_PANEL_APP) as AppDefinition;
    const about = findApp('about') as AppDefinition;
    render(
      <ErrorDialogProvider>
        <WindowManager
          apps={[
            { ...panel, component: (p: AppProps) => <ControlPanel {...p} store={store} /> },
            about,
          ]}
        >
          <Open />
        </WindowManager>
      </ErrorDialogProvider>,
    );
    const win = screen.getAllByRole('region', { name: 'Control Panel' })[0] as HTMLElement;
    const bar = within(win).getByRole('menubar');
    const top = [...bar.querySelectorAll(':scope [role="menuitem"]')].map((el) => el.textContent);
    expect(top).toEqual(['File', 'View', 'Help']);
    const open = (name: string) => fireEvent.click(within(bar).getByRole('menuitem', { name }));
    const itemsOf = (menu: HTMLElement) =>
      [...menu.querySelectorAll('[role^="menuitem"]')]
        .filter((el) => el.closest('[role="menu"]') === menu)
        .map((el) => el.firstChild?.textContent);

    open('View');
    const view = within(win).getByRole('menu');
    expect(itemsOf(view)).toEqual(['Go To']);
    fireEvent.click(within(view).getByRole('menuitem', { name: /Go To/ }));
    const goTo = within(win)
      .getAllByRole('menu')
      .find((m) => m !== view) as HTMLElement;
    expect(itemsOf(goTo)).toEqual(['Back', 'Forward']);
    const back = within(goTo).getByRole('menuitem', { name: /Back/ });
    expect(back.getAttribute('aria-disabled')).toBe('true');
    expect(back.getAttribute('aria-keyshortcuts')).toBe('Option+←');
    fireEvent.keyDown(back, { key: 'Escape' });
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });

    open('Help');
    fireEvent.click(
      within(within(win).getByRole('menu')).getByRole('menuitem', { name: 'About Engine XP' }),
    );
    expect(screen.getByRole('region', { name: about.name })).toBeTruthy();

    open('File');
    fireEvent.click(within(within(win).getByRole('menu')).getByRole('menuitem', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Control Panel' })).toBeNull();
  });

  it('the preview lists the folder wallpapers; the font line says which font is in use', async () => {
    const files = fakeFiles();
    files.probe = vi.fn((_source: OwnSource, names: string[]) =>
      Promise.resolve(
        names
          .filter((n) => n === FOLDER_ICO || n === `${DESKTOP}/Bliss.bmp`)
          .map((name) => ({ name, problem: null })),
      ),
    );
    const store = createOwnIcons(files, testRasterize);
    const walls = noWallpapers();
    walls.list = vi.fn((_source: OwnSource, dir: string) =>
      Promise.resolve<OwnFileFound[]>(
        dir === DESKTOP
          ? [
              { name: `${DESKTOP}/Azul.jpg`, problem: null },
              { name: `${DESKTOP}/Bliss.bmp`, problem: null },
              { name: `${DESKTOP}/Huge.bmp`, problem: 'too_big' },
            ]
          : [],
      ),
    );
    const paper = createWallpaper({
      icons: store,
      wallpapers: walls,
      decode: () => Promise.resolve(null),
    });
    const stop = paper.start();
    const win = renderPanel(store, paper);
    fireEvent.click(within(win).getByRole('button', { name: 'Appearance and Themes' }));
    const icons = within(win).getByRole('region', { name: 'Icons and desktop background' });
    const row = () => icons.querySelector('[data-slot="wallpaper"]') as HTMLElement;
    expect(row().textContent).toContain('Using ours');
    await act(async () => {
      fireEvent.click(within(icons).getByRole('button', { name: 'Choose folder…' }));
      await vi.waitFor(() => expect(walls.list).toHaveBeenCalledWith('windows-ui-assets', DESKTOP));
    });
    await vi.waitFor(() => expect(row().dataset.found).toBe('yes'));
    expect(row().textContent).toContain('Found: Bliss.bmp and 1 more');
    expect(row().textContent).toContain('Huge.bmp is too big');
    const font = within(win).getByRole('region', { name: 'Font' });
    // jsdom can't measure text: the line says what the rule does.
    expect(font.textContent).toContain('Tahoma if this Mac has it, else Verdana');
    stop();
  });
});

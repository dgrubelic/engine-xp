import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { HermesError, type HermesFailure } from '../../hermes/bridge';
import type { OwnFileFound, ownFolder, ownWallpapers } from '../../hermes/ownFolder';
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
    get: vi.fn(() => Promise.resolve(null)),
    pick: vi.fn(() => Promise.resolve('/Users/someone/windows-ui-assets')),
    reset: vi.fn(() => Promise.resolve(null)),
    probe: vi.fn((names: string[]) =>
      Promise.resolve(names.filter((n) => n in files).map((name) => ({ name, problem: null }))),
    ),
    read: vi.fn((name: string) => Promise.resolve(files[name]!)),
  };
}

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
    // The UI names no third-party collection (PM decision; the README does).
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
    // One file for every size: named once (the .ico has only a 16 px frame here).
    expect(slot('folder').textContent).toContain('Found: ICON4_1.ico');
    expect(slot('folder').dataset.found).toBe('yes');
    // Several files: each named with the sizes it serves.
    expect(slot('notepad').textContent).toContain(
      'Found: 16:\u00a0notepad-16.png · 24,\u00a032:\u00a0notepad.png',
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

  it('the preview lists the folder wallpapers; the font line says which font is in use', async () => {
    const files = fakeFiles();
    files.probe = vi.fn((names: string[]) =>
      Promise.resolve(
        names
          .filter((n) => n === FOLDER_ICO || n === `${DESKTOP}/Bliss.bmp`)
          .map((name) => ({ name, problem: null })),
      ),
    );
    const store = createOwnIcons(files, testRasterize);
    const walls = noWallpapers([
      { name: `${DESKTOP}/Azul.jpg`, problem: null },
      { name: `${DESKTOP}/Bliss.bmp`, problem: null },
      { name: `${DESKTOP}/Huge.bmp`, problem: 'too_big' },
    ]);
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
      await vi.waitFor(() => expect(walls.list).toHaveBeenCalledWith(DESKTOP));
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

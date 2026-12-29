import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ownWallpapers } from '../../hermes/ownFolder';
import { iconUrl } from '../../icons';
import type { OwnIcons } from '../../icons/ownIcons';
import { bmpHeader, pngHeader } from '../../shell/testPictures';
import { createWallpaper, type Wallpaper } from '../../shell/wallpaper';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { allProgramsApps } from '../../shell/allPrograms';
import { apps as registry, findApp } from '../registry';
import type { AppDefinition, AppProps } from '../types';
import { DisplayProperties } from './DisplayProperties';
import { DISPLAY_PROPERTIES_APP } from './displayPropertiesApp';

afterEach(cleanup);

const DESKTOP = 'Wallpapers/Windows XP/Desktop';
const BMP = bmpHeader(800, 600);

/** Rust's Browse... picture: `saved` survives restarts, `pending` waits for OK. */
function fakeRust() {
  return { saved: null as string | null, pending: null as string | null };
}

function paperWithFolder(
  browse: () => Promise<string | null> = () => Promise.resolve(null),
  rust = fakeRust(),
  storage = new Map<string, string>(),
) {
  const state = {
    status: 'ready' as const,
    folders: [{ source: 'windows-ui-assets', path: '/Users/someone/assets', at: 'root' }],
    slots: [],
  };
  const icons = { subscribe: () => () => {}, getState: () => state } as unknown as OwnIcons;
  const wallpapers: typeof ownWallpapers = {
    list: (_source, dir) =>
      Promise.resolve(
        dir === DESKTOP
          ? [
              { name: `${DESKTOP}/Azul.jpg`, problem: null },
              { name: `${DESKTOP}/Bliss.bmp`, problem: null },
            ]
          : [],
      ),
    picture: () => Promise.resolve(rust.saved),
    browse: vi.fn(async () => {
      const name = await browse();
      if (name) rust.pending = name;
      return name;
    }),
    commitPicture: vi.fn(() => {
      if (!rust.pending) return Promise.reject(new Error('none'));
      rust.saved = rust.pending;
      rust.pending = null;
      return Promise.resolve(rust.saved);
    }),
    readPicture: (pending = false) =>
      (pending ? rust.pending : rust.saved)
        ? Promise.resolve(pngHeader(640, 480))
        : Promise.reject(new Error('none')),
  };
  return createWallpaper({
    icons,
    files: { read: () => Promise.resolve(BMP) },
    wallpapers,
    decode: () => Promise.resolve({ width: 800, height: 600 }),
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => void storage.set(k, v),
      removeItem: (k) => void storage.delete(k),
    },
  });
}

function Open() {
  const { openApp } = useWindowManager();
  useEffect(() => openApp(DISPLAY_PROPERTIES_APP), [openApp]);
  return null;
}

async function renderDialog(paper: Wallpaper) {
  paper.start();
  await vi.waitFor(() => expect(paper.getState().shown.kind).toBe('picture'));
  const app = findApp(DISPLAY_PROPERTIES_APP) as AppDefinition;
  const apps = [{ ...app, component: (p: AppProps) => <DisplayProperties {...p} store={paper} /> }];
  render(
    <ErrorDialogProvider>
      <WindowManager apps={apps}>
        <Open />
      </WindowManager>
    </ErrorDialogProvider>,
  );
  return screen.getAllByRole('region', { name: 'Display Properties' })[0] as HTMLElement;
}

const selected = (list: HTMLElement) =>
  list.querySelector('[aria-selected="true"]')?.textContent ?? null;

describe('Display Properties (#69)', () => {
  it('is a dialog-sized window the desktop opens, not in All Programs', () => {
    expect(findApp(DISPLAY_PROPERTIES_APP)).toMatchObject({
      name: 'Display Properties',
      singleInstance: true,
      launcher: false,
    });
    expect(allProgramsApps(registry).map((a) => a.id)).not.toContain(DISPLAY_PROPERTIES_APP);
  });

  it('Desktop tab: Bliss preselected; choosing changes nothing until Apply; OK closes', async () => {
    const paper = paperWithFolder();
    const win = await renderDialog(paper);
    expect(within(win).getByRole('tab', { name: 'Desktop' })).toBeTruthy();
    const list = within(win).getByRole('listbox', { name: 'Background:' });
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['(None)', 'Azul', 'Bliss', 'Engine XP']);
    // XP's Background list (#139): every picture has the picture icon, "(None)" has none.
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.querySelector('img')?.getAttribute('src') ?? null),
    ).toEqual([null, iconUrl('picture', 16), iconUrl('picture', 16), iconUrl('picture', 16)]);
    expect(iconUrl('picture', 16)).not.toBe(iconUrl('file', 16));
    expect(selected(list)).toBe('Bliss');
    expect(document.activeElement).toBe(list);
    const apply = within(win).getByRole('button', { name: 'Apply' });
    expect(apply).toHaveProperty('disabled', true);

    // Keyboard: ArrowUp to Azul, type "e" for Engine XP.
    fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(selected(list)).toBe('Azul');
    fireEvent.keyDown(list, { key: 'e' });
    expect(selected(list)).toBe('Engine XP');
    expect(paper.getState().current).toEqual({ kind: 'folder', file: 'Bliss.bmp' });
    expect(apply).toHaveProperty('disabled', false);

    fireEvent.click(within(list).getByRole('option', { name: 'Azul' }));
    const position = within(win).getByRole<HTMLSelectElement>('combobox', { name: 'Position:' });
    expect([...position.options].map((o) => o.text)).toEqual(['Center', 'Tile', 'Stretch']);
    fireEvent.change(position, { target: { value: 'tile' } });
    await act(async () => {
      fireEvent.click(apply);
      await Promise.resolve();
    });
    expect(paper.getState().current).toEqual({ kind: 'folder', file: 'Azul.jpg' });
    expect(paper.getState().position).toBe('tile');
    expect(apply).toHaveProperty('disabled', true);

    // (None) greys Position, as in XP.
    fireEvent.click(within(list).getByRole('option', { name: '(None)' }));
    expect(position.disabled).toBe(true);
    await act(async () => {
      fireEvent.click(within(win).getByRole('button', { name: 'OK' }));
      await Promise.resolve();
    });
    expect(paper.getState().current).toEqual({ kind: 'none' });
    expect(screen.queryByRole('region', { name: 'Display Properties' })).toBeNull();
  });

  it('Cancel (and Esc) closes without changing anything', async () => {
    const paper = paperWithFolder();
    const win = await renderDialog(paper);
    const list = within(win).getByRole('listbox', { name: 'Background:' });
    fireEvent.click(within(list).getByRole('option', { name: 'Azul' }));
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Display Properties' })).toBeNull();
    expect(paper.getState().current).toEqual({ kind: 'folder', file: 'Bliss.bmp' });
  });

  it('Browse... adds the picked picture and selects it; a picker failure shows the error', async () => {
    const paper = paperWithFolder(() => Promise.resolve('Holiday.png'));
    const win = await renderDialog(paper);
    await act(async () => {
      fireEvent.click(within(win).getByRole('button', { name: 'Browse...' }));
      await Promise.resolve();
    });
    const list = within(win).getByRole('listbox', { name: 'Background:' });
    await vi.waitFor(() => expect(selected(list)).toBe('Holiday'));
    // Only in the dialog: the store (desktop, list) has not moved.
    expect(paper.getState().current).toEqual({ kind: 'folder', file: 'Bliss.bmp' });
    expect(paper.getState().entries.map((e) => e.label)).not.toContain('Holiday');
    cleanup();

    const failing = paperWithFolder(() => Promise.reject(new Error('denied')));
    const win2 = await renderDialog(failing);
    await act(async () => {
      fireEvent.click(within(win2).getByRole('button', { name: 'Browse...' }));
      await Promise.resolve();
    });
    expect((await screen.findByRole('alertdialog')).textContent).toContain('denied');
  });

  it('focus is back on Browse... after the picker closes, on pick and on cancel (#67)', async () => {
    for (const answer of ['Holiday.png', null]) {
      let close: (name: string | null) => void = () => {};
      const paper = paperWithFolder(() => new Promise((r) => (close = r)));
      const win = await renderDialog(paper);
      const browse = within(win).getByRole('button', { name: 'Browse...' });
      browse.focus();
      fireEvent.click(browse);
      // While the picker is open the button is disabled; the desktop gets the focus.
      await vi.waitFor(() => expect(browse).toHaveProperty('disabled', true));
      (document.activeElement as HTMLElement | null)?.blur();
      await act(async () => {
        close(answer);
        await Promise.resolve();
      });
      await vi.waitFor(() => expect(document.activeElement).toBe(browse));
      cleanup();
    }
  });

  describe('Browse... and the XP rule "nothing changes until OK or Apply" (QA B6/B7)', () => {
    const options = (list: HTMLElement) =>
      within(list)
        .getAllByRole('option')
        .map((o) => o.textContent);

    async function clickBrowse(win: HTMLElement) {
      await act(async () => {
        fireEvent.click(within(win).getByRole('button', { name: 'Browse...' }));
        await Promise.resolve();
      });
    }

    async function press(win: HTMLElement, name: string) {
      await act(async () => {
        fireEvent.click(within(win).getByRole('button', { name }));
        await Promise.resolve();
      });
    }

    /** Holiday chosen earlier with Browse... + OK (saved in Rust and in storage). */
    function withHoliday(next: string | null) {
      const rust = { saved: 'Holiday.png' as string | null, pending: null as string | null };
      const storage = new Map([
        [
          'engine-xp.wallpaper',
          JSON.stringify({
            v: 1,
            source: { kind: 'picture', file: 'Holiday.png' },
            position: 'stretch',
          }),
        ],
      ]);
      const paper = paperWithFolder(() => Promise.resolve(next), rust, storage);
      return { rust, storage, paper };
    }

    /** A new app start on the same storage and Rust save (the pending picture is gone). */
    async function restarted(rust: ReturnType<typeof fakeRust>, storage: Map<string, string>) {
      rust.pending = null;
      const again = paperWithFolder(undefined, rust, storage);
      again.start();
      await vi.waitFor(() => expect(again.getState().shown.kind).toBe('picture'));
      await vi.waitFor(() =>
        expect(again.getState().entries.some((e) => e.source.kind === 'picture')).toBe(
          rust.saved !== null,
        ),
      );
      return again;
    }

    it('Cancel in the file picker changes nothing (list, selection, desktop, saved)', async () => {
      const { rust, storage, paper } = withHoliday(null);
      const win = await renderDialog(paper);
      await vi.waitFor(() => expect(paper.getState().current.kind).toBe('picture'));
      const list = within(win).getByRole('listbox', { name: 'Background:' });
      const before = options(list);
      const saved = storage.get('engine-xp.wallpaper');
      await clickBrowse(win);
      expect(options(list)).toEqual(before);
      expect(selected(list)).toBe('Holiday');
      expect(within(win).getByRole('button', { name: 'Apply' })).toHaveProperty('disabled', true);
      expect(storage.get('engine-xp.wallpaper')).toBe(saved);
      expect(rust.saved).toBe('Holiday.png');
      const again = await restarted(rust, storage);
      expect(again.getState().current).toEqual({ kind: 'picture', file: 'Holiday.png' });
    });

    it('Browse... then Cancel leaves desktop, list and the saved choice, also after a restart', async () => {
      const { rust, storage, paper } = withHoliday('Beach.jpg');
      const win = await renderDialog(paper);
      await vi.waitFor(() => expect(paper.getState().current.kind).toBe('picture'));
      const before = paper.getState();
      const saved = storage.get('engine-xp.wallpaper');
      await clickBrowse(win);
      const list = within(win).getByRole('listbox', { name: 'Background:' });
      // The dialog's list has both, Beach selected; the store did not move at all.
      expect(options(list)).toEqual(['(None)', 'Azul', 'Beach', 'Bliss', 'Engine XP', 'Holiday']);
      expect(selected(list)).toBe('Beach');
      expect(paper.getState()).toBe(before);
      await press(win, 'Cancel');
      expect(screen.queryByRole('region', { name: 'Display Properties' })).toBeNull();
      expect(paper.getState()).toBe(before);
      expect(paper.getState().current).toEqual({ kind: 'picture', file: 'Holiday.png' });
      expect(storage.get('engine-xp.wallpaper')).toBe(saved);
      expect(rust.saved).toBe('Holiday.png');
      // Opened again: Holiday is still there and selected, Beach is gone.
      cleanup();
      const win2 = await renderDialog(paper);
      const list2 = within(win2).getByRole('listbox', { name: 'Background:' });
      expect(options(list2)).toEqual(['(None)', 'Azul', 'Bliss', 'Engine XP', 'Holiday']);
      expect(selected(list2)).toBe('Holiday');
      // And after a restart.
      const again = await restarted(rust, storage);
      expect(again.getState().current).toEqual({ kind: 'picture', file: 'Holiday.png' });
      expect(again.getState().entries.map((e) => e.label)).not.toContain('Beach');
    });

    it('Browse... then OK saves the picture and shows it, also after a restart', async () => {
      const { rust, storage, paper } = withHoliday('Beach.jpg');
      const win = await renderDialog(paper);
      await vi.waitFor(() => expect(paper.getState().current.kind).toBe('picture'));
      await clickBrowse(win);
      await press(win, 'OK');
      await vi.waitFor(() =>
        expect(paper.getState().current).toEqual({ kind: 'picture', file: 'Beach.jpg' }),
      );
      expect(screen.queryByRole('region', { name: 'Display Properties' })).toBeNull();
      expect(rust.saved).toBe('Beach.jpg');
      expect(JSON.parse(storage.get('engine-xp.wallpaper')!)).toMatchObject({
        source: { kind: 'picture', file: 'Beach.jpg' },
      });
      const again = await restarted(rust, storage);
      expect(again.getState().current).toEqual({ kind: 'picture', file: 'Beach.jpg' });
      expect(again.getState().shown.kind).toBe('picture');
    });

    it('Browse... then Apply: committed once; the list then has it as the store entry', async () => {
      const { rust, paper } = withHoliday('Beach.jpg');
      const win = await renderDialog(paper);
      await vi.waitFor(() => expect(paper.getState().current.kind).toBe('picture'));
      await clickBrowse(win);
      await press(win, 'Apply');
      const list = within(win).getByRole('listbox', { name: 'Background:' });
      await vi.waitFor(() =>
        expect(options(list)).toEqual(['(None)', 'Azul', 'Beach', 'Bliss', 'Engine XP']),
      );
      expect(selected(list)).toBe('Beach');
      expect(rust.saved).toBe('Beach.jpg');
      expect(within(win).getByRole('button', { name: 'Apply' })).toHaveProperty('disabled', true);
    });
  });
});

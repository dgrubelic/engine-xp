import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { Desktop } from '../../shell/Desktop';
import { ONE_BOARD } from '../../test/boards';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

// Made-up profiles, paths and projects only.
const PROFILES = ['writer', 'default', 'coder'].map((name) => ({
  name,
  model: '—',
  gateway: 'stopped',
  active: name === 'default',
}));
const GARDEN = '/Users/someone/Projects/garden-journal';
const SNAPSHOT: ProjectsSnapshot = {
  folders: [
    {
      key: '/w/bakery',
      name: 'bakery-site',
      path: '/w/bakery',
      alsoCalled: [],
      sameName: false,
      projects: [
        {
          profile: 'coder',
          id: 'p_1',
          slug: 'bakery-site',
          name: 'bakery-site',
          primary: '/w/bakery',
          folders: ['/w/bakery'],
        },
      ],
    },
  ],
  chats: [],
  errors: [],
};

let calls: { cmd: string; args: Record<string, unknown> }[];
let picked: string | null;
let failFor: string | null;

beforeEach(() => {
  calls = [];
  picked = GARDEN;
  failFor = null;
  desktop.isTauri = true;
  mockIPC(
    (cmd, payload) => {
      const args = (payload ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args });
      switch (cmd) {
        case 'projects':
          return SNAPSHOT;
        case 'connections':
          return [{ id: 'this-mac', version: 'Hermes Agent v1.1.0' }];
        case 'profile_list':
          return PROFILES;
        case 'kanban_boards':
          return ONE_BOARD;
        case 'kanban_list':
          return [];
        case 'pick_folder':
          return picked;
        case 'project_create':
          if (args.profile === failFor) {
            // Tauri rejects with the Rust error value as is (an object).
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            return Promise.reject({
              kind: 'exit',
              command: 'hermes project create',
              code: 2,
              stdout: '',
              stderr: `project: folder already belongs to project 'garden' (p_9); switch to it instead of creating a duplicate\n`,
            });
          }
          return `Created project garden-journal (p_${String(args.profile)})\n`;
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
});

afterEach(async () => {
  cleanup();
  await tick();
  clearMocks();
  delete desktop.isTauri;
});

const noop = () => {};

let startClosed = 0;

function desktopElement(startOpen: boolean) {
  return (
    <Desktop
      startOpen={startOpen}
      onToggleStart={noop}
      onCloseStart={() => (startClosed += 1)}
      onLogOff={noop}
      onTurnOff={noop}
    />
  );
}

function renderDesktop() {
  startClosed = 0;
  return render(desktopElement(false));
}

const creates = () => calls.filter((c) => c.cmd === 'project_create').map((c) => c.args);
const dialogs = () => screen.queryAllByRole('dialog', { name: 'New Project' });
const options = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole('option')
    .map((o) => [o.textContent, o.getAttribute('aria-selected')]);

/** Desktop right-click > New Project..., then waits for Hermes's profiles in the list. */
async function openFromDesktop(container: HTMLElement) {
  fireEvent.contextMenu(container.querySelector('.desktop-area') as HTMLElement);
  fireEvent.click(screen.getByRole('menuitem', { name: 'New Project...' }));
  const dialog = await screen.findByRole('dialog', { name: 'New Project' });
  await within(dialog).findByRole('option', { name: 'coder' });
  return dialog;
}

/** Desktop right-click > New ▸ Project (the fly-out of #66). */
async function openFromDesktopNew(container: HTMLElement) {
  fireEvent.contextMenu(container.querySelector('.desktop-area') as HTMLElement);
  fireEvent.click(screen.getByRole('menuitem', { name: 'New' }), { detail: 1 });
  const newMenu = await screen.findByRole('menu', { name: 'New' });
  fireEvent.click(within(newMenu).getByRole('menuitem', { name: 'Project' }));
  return screen.findByRole('dialog', { name: 'New Project' });
}

/** File › New ▸ Project in an Explorer window's menu bar (#64's XP menu bar). */
async function openFromFileMenu(win: HTMLElement) {
  fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'New' }), { detail: 1 });
  const newMenu = await screen.findByRole('menu', { name: 'New' });
  fireEvent.click(await within(newMenu).findByRole('menuitem', { name: 'Project' }));
  return screen.findByRole('dialog', { name: 'New Project' });
}

describe('New Project', () => {
  it('every entry opens the one same dialog: desktop (direct and New ▸), Start, My Computer File, a folder window File', async () => {
    const { container, rerender } = renderDesktop();
    const icons = screen.getByRole('list', { name: 'Desktop' });
    const cancel = async () => {
      fireEvent.click(within(dialogs()[0] as HTMLElement).getByRole('button', { name: 'Cancel' }));
      await tick();
      expect(dialogs()).toHaveLength(0);
    };

    await openFromDesktop(container);
    expect(dialogs()).toHaveLength(1);
    await cancel();

    await openFromDesktopNew(container);
    expect(dialogs()).toHaveLength(1);
    await cancel();

    rerender(desktopElement(true));
    const start = screen.getByRole('menu', { name: 'Start menu' });
    fireEvent.click(within(start).getByRole('menuitem', { name: 'New Project' }));
    expect(await screen.findAllByRole('dialog', { name: 'New Project' })).toHaveLength(1);
    expect(startClosed).toBe(1); // the Start menu closed itself first
    await cancel();
    rerender(desktopElement(false));

    fireEvent.doubleClick(within(icons).getByRole('button', { name: 'My Computer' }));
    const myComputer = (await screen.findAllByRole('region', { name: 'My Computer' }))[0];
    await openFromFileMenu(myComputer as HTMLElement);
    expect(dialogs()).toHaveLength(1);
    await cancel();

    fireEvent.doubleClick(await within(icons).findByRole('button', { name: 'bakery-site' }));
    const folder = (await screen.findAllByRole('region', { name: 'bakery-site' }))[0];
    await openFromFileMenu(folder as HTMLElement);
    expect(dialogs()).toHaveLength(1);
    await cancel();

    expect(creates()).toEqual([]);
  });

  it('opens with all agents A–Z, first selected, Add greyed, the read-only lower box; focus on the name', async () => {
    const { container } = renderDesktop();
    const dialog = await openFromDesktop(container);
    expect(options(dialog)).toEqual([
      ['coder', 'true'],
      ['default', 'false'],
      ['writer', 'false'],
    ]);
    expect(document.activeElement).toBe(
      within(dialog).getByRole('textbox', { name: 'Project name:' }),
    );
    expect(within(dialog).getByRole('button', { name: 'Add...' })).toHaveProperty('disabled', true);
    expect(within(dialog).getByRole('button', { name: 'Remove' })).toHaveProperty(
      'disabled',
      false,
    );
    expect(within(dialog).getByRole('button', { name: 'Create' })).toHaveProperty('disabled', true);
    const perm = within(dialog).getByRole('group', { name: 'Permissions for coder' });
    const [allow, deny] = within(perm).getAllByRole<HTMLInputElement>('checkbox');
    expect([allow?.checked, allow?.disabled, deny?.checked, deny?.disabled]).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });

  it('Browse fills folder (and the empty name); Create needs name, folder and one agent', async () => {
    const { container } = renderDesktop();
    const dialog = await openFromDesktop(container);
    const create = within(dialog).getByRole('button', { name: 'Create' });

    picked = null; // Cancel in the picker changes nothing.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Browse...' }));
    await tick();
    expect(within(dialog).getByRole('textbox', { name: 'Folder:' }).textContent).toBe('');

    picked = GARDEN;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Browse...' }));
    await tick();
    const folder = within(dialog).getByRole('textbox', { name: 'Folder:' });
    expect(folder.textContent).toBe(GARDEN);
    expect(folder.getAttribute('data-tip')).toBe(GARDEN);
    const name = within(dialog).getByRole('textbox', { name: 'Project name:' });
    expect((name as HTMLInputElement).value).toBe('garden-journal');
    expect(create).toHaveProperty('disabled', false);

    fireEvent.change(name, { target: { value: '   ' } });
    expect(create).toHaveProperty('disabled', true);
    fireEvent.change(name, { target: { value: 'Garden journal' } });

    // Remove all three: Create greys, the lower box says "Permissions" and is empty.
    const remove = within(dialog).getByRole('button', { name: 'Remove' });
    fireEvent.click(remove);
    fireEvent.click(remove);
    fireEvent.click(remove);
    expect(within(dialog).queryAllByRole('option')).toHaveLength(0);
    expect(remove).toHaveProperty('disabled', true);
    expect(create).toHaveProperty('disabled', true);
    expect(
      within(within(dialog).getByRole('group', { name: 'Permissions' })).queryAllByRole('checkbox'),
    ).toHaveLength(0);
    expect(calls.some((c) => c.cmd === 'project_create')).toBe(false);
  });

  it('Remove, Delete and Add...: the picker lists only the missing agents, OK adds the ticked ones', async () => {
    const { container } = renderDesktop();
    const dialog = await openFromDesktop(container);
    const list = within(dialog).getByRole('listbox');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(options(dialog)).toEqual([
      ['default', 'true'],
      ['writer', 'false'],
    ]);
    fireEvent.click(within(dialog).getByRole('option', { name: 'writer' }));
    list.focus();
    fireEvent.keyDown(list, { key: 'Delete' });
    expect(options(dialog)).toEqual([['default', 'true']]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add...' }));
    const add = await screen.findByRole('dialog', { name: 'Add Agents' });
    const boxes = within(add).getAllByRole<HTMLInputElement>('checkbox');
    expect(boxes.map((b) => [b.labels?.[0]?.textContent, b.checked])).toEqual([
      ['coder', false],
      ['writer', false],
    ]);
    // Esc in Add Agents closes only Add Agents.
    fireEvent.keyDown(boxes[0] as HTMLElement, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Add Agents' })).toBeNull();
    expect(dialogs()).toHaveLength(1);
    expect(options(dialog)).toEqual([['default', 'true']]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add...' }));
    const again = await screen.findByRole('dialog', { name: 'Add Agents' });
    fireEvent.click(within(again).getByRole('checkbox', { name: 'writer' }));
    fireEvent.click(within(again).getByRole('checkbox', { name: 'coder' }));
    fireEvent.click(within(again).getByRole('button', { name: 'OK' }));
    expect(options(dialog)).toEqual([
      ['coder', 'true'],
      ['default', 'false'],
      ['writer', 'false'],
    ]);
    expect(within(dialog).getByRole('button', { name: 'Add...' })).toHaveProperty('disabled', true);
  });

  it('Add Agents is never a form inside the New Project form, and draws New Project inactive', async () => {
    const { container } = renderDesktop();
    const dialog = await openFromDesktop(container);
    const win = () => dialog.classList.contains('wm-window--inactive');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(win()).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add...' }));
    const add = await screen.findByRole('dialog', { name: 'Add Agents' });
    // A nested form's native submit navigates (the whole app reloads in WKWebView; jsdom doesn't).
    expect(document.querySelector('form form')).toBeNull();
    expect(add.closest('form')).toBeNull();
    expect(add.querySelector('form')).toBeNull();
    expect(dialog.contains(add)).toBe(false);
    expect(win()).toBe(true);

    fireEvent.click(within(add).getByRole('button', { name: 'Cancel' }));
    expect(win()).toBe(false);
  });

  it('OK and Enter in Add Agents add the ticked agents; New Project stays open with its name and folder', async () => {
    const submits: Event[] = [];
    const onSubmit = (e: Event) => submits.push(e);
    document.addEventListener('submit', onSubmit, true);
    try {
      const { container } = renderDesktop();
      const dialog = await openFromDesktop(container);
      const nameBox = within(dialog).getByRole<HTMLInputElement>('textbox', {
        name: 'Project name:',
      });
      fireEvent.change(nameBox, { target: { value: 'Garden journal' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Browse...' }));
      await tick();
      const folderBox = within(dialog).getByRole('textbox', { name: 'Folder:' });
      expect(folderBox.getAttribute('data-tip')).toBe(GARDEN);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
      expect(options(dialog)).toEqual([['writer', 'true']]);

      // OK (a click).
      fireEvent.click(within(dialog).getByRole('button', { name: 'Add...' }));
      let add = await screen.findByRole('dialog', { name: 'Add Agents' });
      fireEvent.click(within(add).getByRole('checkbox', { name: 'default' }));
      fireEvent.click(within(add).getByRole('button', { name: 'OK' }));
      expect(screen.queryByRole('dialog', { name: 'Add Agents' })).toBeNull();
      expect(options(dialog)).toEqual([
        ['default', 'true'],
        ['writer', 'false'],
      ]);

      // Enter on a tick box = OK.
      fireEvent.click(within(dialog).getByRole('button', { name: 'Add...' }));
      add = await screen.findByRole('dialog', { name: 'Add Agents' });
      const coder = within(add).getByRole('checkbox', { name: 'coder' });
      fireEvent.click(coder);
      fireEvent.keyDown(coder, { key: 'Enter' });
      expect(screen.queryByRole('dialog', { name: 'Add Agents' })).toBeNull();
      expect(options(dialog)).toEqual([
        ['coder', 'true'],
        ['default', 'false'],
        ['writer', 'false'],
      ]);

      expect(dialogs()).toEqual([dialog]);
      expect(nameBox.value).toBe('Garden journal');
      expect(folderBox.getAttribute('data-tip')).toBe(GARDEN);
      expect(submits).toEqual([]);
      expect(creates()).toEqual([]);
    } finally {
      document.removeEventListener('submit', onSubmit, true);
    }
  });

  it('Create: one project create per agent in list order; one failure shown as-is, the rest created, desktop read again', async () => {
    failFor = 'default';
    const { container } = renderDesktop();
    const dialog = await openFromDesktop(container);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Browse...' }));
    await tick();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Project name:' }), {
      target: { value: '  Garden journal ' },
    });
    const before = calls.filter((c) => c.cmd === 'projects').length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));

    const error = await screen.findByRole('alertdialog', { name: 'New Project' });
    expect(dialogs()).toHaveLength(0);
    expect(creates()).toEqual([
      { connectionId: 'this-mac', profile: 'coder', name: 'Garden journal', folder: GARDEN },
      { connectionId: 'this-mac', profile: 'default', name: 'Garden journal', folder: GARDEN },
      { connectionId: 'this-mac', profile: 'writer', name: 'Garden journal', folder: GARDEN },
    ]);
    expect(within(error).getByText('Created for: coder, writer')).toBeTruthy();
    expect(within(error).getByTestId('hermes-text').textContent).toBe(
      "default: project: folder already belongs to project 'garden' (p_9); switch to it instead of creating a duplicate",
    );
    await tick();
    expect(calls.filter((c) => c.cmd === 'projects').length).toBeGreaterThan(before);
  });

  it('while Hermes runs: controls off, "Creating...", Esc does nothing', async () => {
    let release: () => void = noop;
    const { container } = renderDesktop();
    const dialog = await openFromDesktop(container);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Browse...' }));
    await tick();
    mockIPC((cmd) => {
      if (cmd === 'project_create') return new Promise<string>((r) => (release = () => r('ok')));
      if (cmd === 'projects') return SNAPSHOT;
      if (cmd === 'kanban_boards') return ONE_BOARD;
      return cmd === 'profile_list' || cmd === 'kanban_list' ? [] : null;
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await tick();
    const creating = within(dialog).getByRole('button', { name: 'Creating...' });
    expect(creating).toHaveProperty('disabled', true);
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
    expect(within(dialog).getByRole('textbox', { name: 'Project name:' })).toHaveProperty(
      'disabled',
      true,
    );
    fireEvent.keyDown(within(dialog).getByRole('textbox', { name: 'Project name:' }), {
      key: 'Escape',
    });
    expect(dialogs()).toHaveLength(1);
    // Three agents, one call at a time: each answer lets the next one start.
    for (let i = 0; i < 3; i++) {
      expect(dialogs()).toHaveLength(1);
      await act(async () => {
        release();
        await new Promise((r) => setTimeout(r, 0));
      });
    }
    await tick();
    expect(dialogs()).toHaveLength(0);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('Cancel, Esc and the close button run nothing', async () => {
    const { container } = renderDesktop();
    for (const close of ['Cancel', 'Escape', 'Close']) {
      const dialog = await openFromDesktop(container);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Browse...' }));
      await tick();
      if (close === 'Escape') {
        fireEvent.keyDown(within(dialog).getByRole('textbox', { name: 'Project name:' }), {
          key: 'Escape',
        });
      } else {
        fireEvent.click(within(dialog).getByRole('button', { name: close }));
      }
      await tick();
      expect(dialogs()).toHaveLength(0);
    }
    expect(creates()).toEqual([]);
  });
});

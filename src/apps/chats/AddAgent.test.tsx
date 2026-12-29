import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { apps } from '../registry';
import { checkAgentName } from './agentName';
import { ONE_BOARD } from '../../test/boards';

const desktop = globalThis as { isTauri?: boolean };

afterEach(() => {
  cleanup();
  clearMocks();
  delete desktop.isTauri;
});

/** Tauri rejects with the Rust error value as is (an object or a string), not an Error. */
function reject(value: unknown) {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

const profile = (name: string, active = false) => ({
  name,
  model: 'claude-sonnet-5',
  gateway: 'stopped',
  active,
});

const EXISTS = {
  kind: 'exit',
  command: 'hermes profile create',
  code: 1,
  stdout:
    "Error: A profile named 'coder' already exists. Switch to it with `hermes profile use coder`, see all profiles with `hermes profile list`, or choose a different name.\n",
  stderr: '',
};

interface Call {
  cmd: string;
  args: Record<string, unknown>;
}

/** A fake bridge: `profile_create` adds the profile (or fails with `fail`), like Hermes. */
function fakeBridge(state: { profiles: ReturnType<typeof profile>[]; fail?: unknown }) {
  const calls: Call[] = [];
  desktop.isTauri = true;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args });
    switch (cmd) {
      case 'hermes_version':
        return 'Hermes Agent v1.1.0';
      case 'connections':
        return [
          { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
        ];
      case 'profile_list':
        return state.profiles;
      case 'kanban_boards':
        return ONE_BOARD;
      case 'kanban_list':
        return [];
      case 'projects':
        return { folders: [], chats: [], errors: [] };
      case 'profile_create':
        if (state.fail) return reject(state.fail);
        state.profiles = [...state.profiles, profile(args.name as string)];
        return `Profile '${String(args.name)}' created\n`;
      default:
        return null;
    }
  });
  return calls;
}

const creates = (calls: Call[]) => calls.filter((c) => c.cmd === 'profile_create');

function OpenChats() {
  const { openApp } = useWindowManager();
  useEffect(() => openApp('chats'), [openApp]);
  return null;
}

async function openDialog() {
  render(
    <ErrorDialogProvider>
      <WindowManager apps={apps}>
        <OpenChats />
      </WindowManager>
    </ErrorDialogProvider>,
  );
  const add = await screen.findByRole('button', { name: 'Add an agent' });
  await waitFor(() => expect(add.hasAttribute('disabled')).toBe(false));
  fireEvent.click(add);
  return screen.getByRole('dialog', { name: 'Add an agent' });
}

function fill(dialog: HTMLElement, name: string, description = '') {
  fireEvent.change(within(dialog).getByLabelText('Name:'), { target: { value: name } });
  fireEvent.change(within(dialog).getByLabelText('Description:'), {
    target: { value: description },
  });
}

describe('Add agent', () => {
  it('calls Hermes only on Create, with every input as its own value, then lists the agent', async () => {
    const calls = fakeBridge({ profiles: [profile('default'), profile('coder', true)] });
    const dialog = await openDialog();

    const tricky = 'Writes "docs"; $(rm -rf ~) `id` & more';
    fill(dialog, 'docs-bot', tricky);
    const source = within(dialog).getByLabelText<HTMLSelectElement>('Copy settings from:');
    // The active profile is the default source.
    expect(source.value).toBe('coder');
    fireEvent.change(source, { target: { value: 'default' } });
    expect(creates(calls)).toEqual([]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));

    const online = await screen.findByRole('list', { name: 'Online (3)' });
    expect(within(online).getByRole('button', { name: 'docs-bot claude-sonnet-5' })).toBeTruthy();
    expect(creates(calls)).toEqual([
      {
        cmd: 'profile_create',
        args: {
          connectionId: 'this-mac',
          name: 'docs-bot',
          description: tricky,
          cloneFrom: 'default',
        },
      },
    ]);
    expect(screen.queryByRole('dialog', { name: 'Add an agent' })).toBeNull();
  });

  it('a bare agent says what it lacks and sends no source', async () => {
    const calls = fakeBridge({ profiles: [profile('default', true)] });
    const dialog = await openDialog();

    fill(dialog, 'Plain');
    fireEvent.change(within(dialog).getByLabelText('Copy settings from:'), {
      target: { value: '-none' },
    });
    expect(within(dialog).getByText(/A bare agent has no model or API keys yet/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await screen.findByRole('list', { name: 'Online (2)' });
    // Hermes lowercases names; the app sends the name Hermes would create.
    expect(creates(calls).map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', name: 'plain', description: '', cloneFrom: null },
    ]);
  });

  it('refuses names Hermes would refuse, before calling Hermes', async () => {
    const calls = fakeBridge({ profiles: [profile('default', true)] });
    const dialog = await openDialog();
    const create = within(dialog).getByRole('button', { name: 'Create' });

    const cases: [string, string][] = [
      ['', 'profile name cannot be empty'],
      ['my agent', "'my agent' is not a valid profile name."],
      ['-x', "'-x' is not a valid profile name."],
      ['a;b', "'a;b' is not a valid profile name."],
      ['$(id)', "'$(id)' is not a valid profile name."],
      ['test', "Profile name 'test' is reserved"],
    ];
    for (const [name, message] of cases) {
      fill(dialog, name);
      fireEvent.click(create);
      expect(within(dialog).getByRole('alert').textContent).toContain(message);
    }
    expect(creates(calls)).toEqual([]);
  });

  it("shows Hermes's error as it wrote it and keeps the dialog open", async () => {
    const calls = fakeBridge({ profiles: [profile('default', true)], fail: EXISTS });
    const dialog = await openDialog();

    fill(dialog, 'coder');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));

    const error = await screen.findByRole('alertdialog');
    expect(within(error).getByTestId('hermes-text').textContent).toBe(EXISTS.stdout);
    expect(creates(calls)).toHaveLength(1);
    expect(within(dialog).getByLabelText<HTMLInputElement>('Name:').value).toBe('coder');
    expect(within(dialog).getByRole('button', { name: 'Create' }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('Cancel and Esc close it without calling Hermes', async () => {
    const calls = fakeBridge({ profiles: [profile('default', true)] });
    let dialog = await openDialog();
    fill(dialog, 'docs');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Add an agent' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }));
    dialog = screen.getByRole('dialog', { name: 'Add an agent' });
    fireEvent.keyDown(within(dialog).getByLabelText('Name:'), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Add an agent' })).toBeNull();
    expect(creates(calls)).toEqual([]);
  });

  it('Alt+F4 closes only the dialog, also after a click on its title bar (#67)', async () => {
    fakeBridge({ profiles: [profile('default', true)] });
    let dialog = await openDialog();
    const chats = () => screen.queryByRole('region', { name: 'Chats' });
    expect(chats()).toBeTruthy();

    // A press on the title bar (no focusable part) keeps focus in the dialog, as the backdrop
    // does; a press on a field still focuses it.
    const bar = dialog.querySelector('.title-bar') as HTMLElement;
    expect(fireEvent.mouseDown(bar)).toBe(false);
    expect(fireEvent.mouseDown(within(dialog).getByLabelText('Name:'))).toBe(true);

    // Focus on the window section behind the open dialog: Alt+F4 leaves the window open.
    const win = chats() as HTMLElement;
    win.focus();
    fireEvent.keyDown(win, { key: 'F4', altKey: true });
    expect(chats()).toBeTruthy();

    // Inside the dialog, Alt+F4 closes the dialog and only the dialog.
    dialog = screen.getByRole('dialog', { name: 'Add an agent' });
    fireEvent.keyDown(within(dialog).getByLabelText('Name:'), { key: 'F4', altKey: true });
    expect(screen.queryByRole('dialog', { name: 'Add an agent' })).toBeNull();
    expect(chats()).toBeTruthy();
  });

  it('keeps Tab inside the dialog and gives focus back to the Add button on close', async () => {
    fakeBridge({ profiles: [profile('default', true)] });
    render(
      <ErrorDialogProvider>
        <WindowManager apps={apps}>
          <OpenChats />
        </WindowManager>
      </ErrorDialogProvider>,
    );
    const add = await screen.findByRole('button', { name: 'Add an agent' });
    await waitFor(() => expect(add.hasAttribute('disabled')).toBe(false));
    const open = () => {
      add.focus();
      fireEvent.click(add);
      return screen.getByRole('dialog', { name: 'Add an agent' });
    };

    // Opens on Name; Tab wraps at both edges (Name ↔ Cancel), the title-bar X is skipped.
    let dialog = open();
    const nameBox = within(dialog).getByLabelText('Name:');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(nameBox);
    fireEvent.keyDown(nameBox, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(document.activeElement).toBe(nameBox);

    // Esc, Cancel and Create each give focus back to the Add button.
    fireEvent.keyDown(nameBox, { key: 'Escape' });
    expect(document.activeElement).toBe(add);

    dialog = open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(add);

    dialog = open();
    fill(dialog, 'helper');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await screen.findByRole('list', { name: 'Online (2)' });
    expect(screen.queryByRole('dialog', { name: 'Add an agent' })).toBeNull();
    expect(document.activeElement).toBe(add);
  });
});

describe('checkAgentName (Hermes 1.1.0 rule)', () => {
  it('trims and lowercases like Hermes, then checks', () => {
    expect(checkAgentName('  Docs-Bot_2 ')).toEqual({ ok: true, name: 'docs-bot_2' });
    expect(checkAgentName('a'.repeat(64))).toEqual({ ok: true, name: 'a'.repeat(64) });
    expect(checkAgentName('a'.repeat(65)).ok).toBe(false);
    expect(checkAgentName('_x').ok).toBe(false);
    expect(checkAgentName('café').ok).toBe(false);
    for (const reserved of ['hermes', 'default', 'test', 'tmp', 'root', 'sudo']) {
      expect(checkAgentName(reserved).ok).toBe(false);
    }
  });
});

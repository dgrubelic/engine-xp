import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { apps } from '../registry';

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

const profile = (name: string, model = 'claude-sonnet-5') => ({
  name,
  model,
  gateway: 'stopped',
  active: name === 'default',
});

const FAILED = {
  kind: 'exit',
  command: 'hermes profile list',
  code: 1,
  stdout: '',
  stderr: 'Error: profiles directory is not readable\n',
};

/** A fake bridge (the Rust commands behind the one spawn function). `profiles` is read on
 * every call, so a test can change what Hermes answers before a refresh. */
function fakeBridge(state: { profiles: unknown[]; fail?: boolean }) {
  const calls: string[] = [];
  desktop.isTauri = true;
  mockIPC((cmd) => {
    calls.push(cmd);
    switch (cmd) {
      case 'hermes_version':
        return 'Hermes Agent v1.1.0';
      case 'connections':
        return [
          { id: 'this-mac', name: 'This Mac', hermesPath: '/x/hermes', pathSource: 'probed' },
        ];
      case 'profile_list':
        return state.fail ? reject(FAILED) : state.profiles;
      case 'projects':
        return { folders: [], chats: [], errors: [] };
      default:
        return null;
    }
  });
  return calls;
}

function OpenChats() {
  const { openApp } = useWindowManager();
  useEffect(() => openApp('chats'), [openApp]);
  return null;
}

function renderChats() {
  render(
    <ErrorDialogProvider>
      <WindowManager apps={apps}>
        <OpenChats />
      </WindowManager>
    </ErrorDialogProvider>,
  );
}

function windowNamed(name: string) {
  return screen.queryAllByRole('region', { name });
}

describe('Chats contact list', () => {
  it('lists every Hermes profile under Online, with Needs you and Working on top', async () => {
    const calls = fakeBridge({
      profiles: [profile('default'), profile('coder'), profile('ops', '—')],
    });
    renderChats();

    const online = await screen.findByRole('list', { name: 'Online (3)' });
    const rows = within(online).getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual([
      'default claude-sonnet-5',
      'coder claude-sonnet-5',
      'ops ',
    ]);
    const header = screen.getByText('This Mac · Hermes Agent v1.1.0');
    expect(header.getAttribute('title')).toBe('This Mac · Hermes Agent v1.1.0');
    expect(screen.getByText('connected · 3 agents')).toBeTruthy();

    const toggles = screen
      .getAllByRole('button', { expanded: true })
      .map((b) => b.textContent?.trim());
    expect(toggles).toEqual(['▼ Needs you (0)', '▼ Working (0)', '▼ Online (3)']);
    expect(screen.getByText('Nothing is waiting for you.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ Add an agent' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(calls).toContain('profile_list');
  });

  it('collapses a section from its heading', async () => {
    fakeBridge({ profiles: [profile('default')] });
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });

    fireEvent.click(screen.getByRole('button', { name: /Online \(1\)/ }));
    expect(screen.queryByRole('list', { name: 'Online (1)' })).toBeNull();
    expect(screen.getByRole('button', { name: /Online \(1\)/ }).getAttribute('aria-expanded')).toBe(
      'false',
    );
  });

  it('double-click opens the agent window, once per profile', async () => {
    fakeBridge({ profiles: [profile('default'), profile('coder')] });
    renderChats();
    const coder = await screen.findByRole('button', { name: 'coder claude-sonnet-5' });

    fireEvent.click(coder);
    expect(windowNamed('coder')).toHaveLength(0);
    fireEvent.doubleClick(coder);
    expect(windowNamed('coder')).toHaveLength(1);
    const agentWindow = windowNamed('coder')[0] as HTMLElement;
    expect(agentWindow.querySelector('.agent-window__name')?.textContent).toBe('coder');

    fireEvent.doubleClick(coder);
    expect(windowNamed('coder')).toHaveLength(1);
  });

  it('Enter on a focused contact opens its agent window', async () => {
    fakeBridge({ profiles: [profile('default')] });
    renderChats();
    const row = await screen.findByRole('button', { name: 'default claude-sonnet-5' });

    act(() => row.focus());
    expect(row.className).toContain('chats__contact--selected');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(windowNamed('default')).toHaveLength(1);
  });

  it('Refresh asks Hermes again and shows the new list', async () => {
    const state = { profiles: [profile('default')] };
    fakeBridge(state);
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });

    state.profiles = [profile('default'), profile('helper')];
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('list', { name: 'Online (2)' })).toBeTruthy();
    expect(screen.getByText('connected · 2 agents')).toBeTruthy();
  });

  it("shows a Hermes failure in the error dialog, Hermes's text verbatim", async () => {
    const state = { profiles: [profile('default')], fail: false };
    fakeBridge(state);
    renderChats();
    await screen.findByRole('list', { name: 'Online (1)' });

    state.fail = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('hermes profile list failed (exit code 1).');
    expect(dialog.querySelector('pre')?.textContent).toBe(FAILED.stderr);
    // The last list stays on screen.
    expect(screen.getByRole('list', { name: 'Online (1)' })).toBeTruthy();
  });

  it('shows the error dialog when the first load fails', async () => {
    fakeBridge({ profiles: [], fail: true });
    renderChats();
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText('No answer from Hermes')).toBeTruthy();
  });
});

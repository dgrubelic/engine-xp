import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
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

const SNAPSHOT: ProjectsSnapshot = { folders: [], chats: [], errors: [] };

/** `models` as Hermes 1.1.0 answers `session/new` (shape recorded live, made-up names). */
const MODELS = {
  availableModels: [
    {
      modelId: 'anthropic:claude-sonnet-5',
      name: 'Anthropic · claude-sonnet-5',
      description: 'Provider: Anthropic • current',
    },
    {
      modelId: 'anthropic:claude-opus-5',
      name: 'Anthropic · claude-opus-5',
      description: 'Provider: Anthropic',
    },
    { modelId: 'custom:lab:qwen-9b', name: 'qwen-9b', description: 'Provider: Lab box' },
  ],
  currentModelId: 'anthropic:claude-sonnet-5',
};

/** Hermes's write refused (made-up text), printed on stdout with exit 1. */
const REFUSED = {
  kind: 'exit',
  command:
    'hermes -p coder config set -- model.provider custom:lab (model.default was set back to claude-sonnet-5)',
  code: 1,
  stdout: '✗ config.yaml is managed by your administrator\n',
  stderr: '',
};

interface Bridge {
  models?: unknown;
  failModels?: unknown;
  failSet?: unknown;
}

function fakeBridge(state: Bridge) {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
    switch (cmd) {
      case 'projects':
        return SNAPSHOT;
      case 'acp_model_choices':
        return state.failModels ? reject(state.failModels) : (state.models ?? MODELS);
      case 'set_default_model':
        return state.failSet ? reject(state.failSet) : '✓ Set\n✓ Set\n';
      case 'plugin:path|resolve_directory':
        return '/Users/someone';
      default:
        return null;
    }
  });
  return calls;
}

function OpenAgent() {
  const { openApp } = useWindowManager();
  useEffect(
    () =>
      openApp('agent', {
        title: 'coder',
        key: 'this-mac/coder',
        params: { profile: 'coder', model: 'claude-sonnet-5' },
      }),
    [openApp],
  );
  return null;
}

function openDialog() {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <OpenAgent />
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
  const win = screen.getAllByRole('region', { name: 'coder' })[0] as HTMLElement;
  fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
  fireEvent.click(within(win).getByRole('menuitem', { name: 'Change model…' }));
  const dialog = within(win).getByRole('dialog', { name: 'Change model' });
  return { win, dialog };
}

const sets = (calls: ReturnType<typeof fakeBridge>) =>
  calls.filter((c) => c.cmd === 'set_default_model');

describe('Change model', () => {
  it('lists the models Hermes offers with the current one ticked', async () => {
    const calls = fakeBridge({});
    const { dialog } = openDialog();
    expect(within(dialog).getByRole('status').textContent).toBe('Asking Hermes for its models…');
    const current = await within(dialog).findByRole<HTMLInputElement>('radio', {
      name: /claude-sonnet-5/,
    });
    expect(current.checked).toBe(true);
    // One line per model: Hermes's name, "(current)" on that row, no provider line again.
    expect(current.labels?.[0]?.textContent).toBe('Anthropic · claude-sonnet-5 (current)');
    expect(
      within(dialog).getByRole<HTMLInputElement>('radio', { name: 'qwen-9b' }).labels?.[0]
        ?.textContent,
    ).toBe('qwen-9b');
    // The opening sentence comes before the list, the provider note after it.
    const notes = dialog.querySelectorAll('.change-model__note');
    const list = dialog.querySelector('fieldset');
    expect(notes).toHaveLength(2);
    expect(
      notes[0]!.compareDocumentPosition(list!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      notes[1]!.compareDocumentPosition(list!) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
    expect(within(dialog).getAllByRole('radio')).toHaveLength(3);
    expect(document.activeElement).toBe(current);
    expect(calls.find((c) => c.cmd === 'acp_model_choices')?.args).toEqual({
      connectionId: 'this-mac',
      profile: 'coder',
      cwd: '/Users/someone',
    });
    // What happens to chats, and where other providers come from: said in the dialog.
    expect(dialog.textContent).toContain(
      'New chats use the model you pick. Chats already open keep the model they started with.',
    );
    expect(dialog.textContent).toContain('run hermes model in Terminal');
  });

  it('OK sets model.default and model.provider, then the window shows the new model', async () => {
    const calls = fakeBridge({});
    const { win, dialog } = openDialog();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /qwen-9b/ }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
      await Promise.resolve();
    });
    expect(sets(calls).map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', profile: 'coder', model: 'qwen-9b', provider: 'custom:lab' },
    ]);
    expect(within(win).queryByRole('dialog')).toBeNull();
    expect(within(win).getByText('qwen-9b · Hermes profile “coder”')).toBeTruthy();
    expect(within(win).getByRole('status').textContent).toBe(
      'New chats use qwen-9b. Chats already open keep their model.',
    );
  });

  it('Cancel, Esc and OK on the current model change nothing', async () => {
    const calls = fakeBridge({});
    let { win, dialog } = openDialog();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /claude-opus-5/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(win).queryByRole('dialog')).toBeNull();

    fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
    fireEvent.click(within(win).getByRole('menuitem', { name: 'Change model…' }));
    dialog = within(win).getByRole('dialog', { name: 'Change model' });
    fireEvent.click(await within(dialog).findByRole('radio', { name: /claude-opus-5/ }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(within(win).queryByRole('dialog')).toBeNull();

    cleanup();
    ({ win, dialog } = openDialog());
    await within(dialog).findByRole('radio', { name: /claude-opus-5/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    expect(within(win).queryByRole('dialog')).toBeNull();
    expect(sets(calls)).toEqual([]);
    expect(within(win).getByText('claude-sonnet-5 · Hermes profile “coder”')).toBeTruthy();
  });

  it('a Hermes error goes to the XP error dialog as written, and the dialog stays open', async () => {
    fakeBridge({ failSet: REFUSED });
    const { dialog } = openDialog();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /qwen-9b/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    const error = await screen.findByRole('alertdialog');
    expect(within(error).getByTestId('hermes-text').textContent).toBe(REFUSED.stdout);
    expect(error.textContent).toContain('(model.default was set back to claude-sonnet-5)');
    expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: /qwen-9b/ }).checked).toBe(
      true,
    );
    expect(within(dialog).getByRole('button', { name: 'OK' }).hasAttribute('disabled')).toBe(false);
  });

  it('no models: says so, OK stays off; a failed list shows Hermes’s error', async () => {
    fakeBridge({
      failModels: { kind: 'acp', command: 'session/new', message: 'boom', output: '{"x":1}' },
    });
    const { dialog } = openDialog();
    const error = await screen.findByRole('alertdialog');
    expect(error.textContent).toContain('session/new: boom');
    expect(within(dialog).getByText('Hermes lists no models for this agent.')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'OK' }).hasAttribute('disabled')).toBe(true);
  });
});

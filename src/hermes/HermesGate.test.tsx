import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorDialogProvider } from './ErrorDialog';
import { HermesGate } from './HermesGate';

const desktop = globalThis as { isTauri?: boolean };

afterEach(() => {
  cleanup();
  clearMocks();
  delete desktop.isTauri;
});

const NOT_FOUND = 'Hermes not found. Looked in PATH, ~/.local/bin and your login shell.';
const GOOD = '/Users/me/.local/bin/hermes';

/** Tauri rejects with the Rust error value as is (an object or a string), not an Error. */
function reject(value: unknown) {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

/**
 * A fake bridge: `hermes_version` fails with not_found until a good path is saved, like the
 * Rust connection list (`set_hermes_path` rejects with a plain string for a bad path).
 */
function fakeBridge() {
  let saved: string | null = null;
  const calls: [string, unknown][] = [];
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === 'set_hermes_path') {
      const path = (args as { path: string | null }).path;
      if (path !== null && path !== GOOD) {
        return reject(`${path} is not an executable file`);
      }
      saved = path;
      return { id: 'this-mac', hermesPath: path };
    }
    if (cmd === 'hermes_version') {
      if (saved === GOOD) return 'Hermes Agent v1.1.0';
      return reject({ kind: 'not_found', message: NOT_FOUND });
    }
    return null;
  });
  return calls;
}

function renderGate() {
  render(
    <ErrorDialogProvider>
      <HermesGate>
        <p>Contacts</p>
      </HermesGate>
    </ErrorDialogProvider>,
  );
}

describe('HermesGate', () => {
  it('shows the not-found state when the probe fails, and clears with a valid path', async () => {
    const calls = fakeBridge();
    renderGate();

    expect(await screen.findByRole('heading', { name: 'Hermes not found' })).toBeTruthy();
    expect(screen.getByText(NOT_FOUND)).toBeTruthy();
    expect(screen.queryByText('Contacts')).toBeNull();

    const field = screen.getByLabelText(/Path to hermes/);
    fireEvent.change(field, { target: { value: '/tmp/nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      '/tmp/nope is not an executable file',
    );
    expect(field.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(field, { target: { value: `  ${GOOD} ` } });
    fireEvent.submit(field.closest('form') as HTMLFormElement);
    expect(await screen.findByText('Contacts')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Hermes not found' })).toBeNull();
    expect(calls).toContainEqual(['set_hermes_path', { connectionId: 'this-mac', path: GOOD }]);
  });

  it('Try again with an empty field asks the app to look again', async () => {
    const calls = fakeBridge();
    renderGate();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Hermes not found' });
    expect(calls).toContainEqual(['set_hermes_path', { connectionId: 'this-mac', path: null }]);
    expect(calls.filter(([c]) => c === 'hermes_version')).toHaveLength(2);
  });

  it('shows other Hermes failures in the error dialog, not as not-found', async () => {
    desktop.isTauri = true;
    mockIPC(() =>
      reject({
        kind: 'exit',
        command: 'hermes --version',
        code: 2,
        stdout: '',
        stderr: 'boom\n',
      }),
    );
    renderGate();
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(screen.getByTestId('hermes-text').textContent).toBe('boom\n');
    expect(screen.queryByRole('heading', { name: 'Hermes not found' })).toBeNull();
  });
});

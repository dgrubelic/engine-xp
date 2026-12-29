import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it } from 'vitest';
import { hermes, HermesError, THIS_MAC } from './bridge';

/** `isTauri()` reads this flag, which the desktop app sets; `mockIPC` does not. */
const desktop = globalThis as { isTauri?: boolean };

afterEach(() => {
  clearMocks();
  delete desktop.isTauri;
});

function mockDesktop(handler: Parameters<typeof mockIPC>[0]) {
  desktop.isTauri = true;
  mockIPC(handler);
}

/** What a rejected bridge call carries. */
async function failure(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HermesError);
  return (error as HermesError).failure;
}

/** Tauri rejects with the Rust error value as is (an object or a string), not an Error. */
function rejectWith(value: unknown) {
  mockDesktop(() => Promise.reject(value as Error));
}

describe('hermes bridge', () => {
  it('fails with no_desktop in the browser (npm run dev)', async () => {
    expect(await failure(hermes.profileList(THIS_MAC))).toMatchObject({ kind: 'no_desktop' });
  });

  it('calls the Rust command with the connection id', async () => {
    const calls: [string, unknown][] = [];
    mockDesktop((cmd, args) => {
      calls.push([cmd, args]);
      return cmd === 'hermes_version' ? 'Hermes Agent v1.1.0' : null;
    });
    await expect(hermes.version(THIS_MAC)).resolves.toBe('Hermes Agent v1.1.0');
    await hermes.setHermesPath(THIS_MAC, '/opt/homebrew/bin/hermes');
    expect(calls).toEqual([
      ['hermes_version', { connectionId: 'this-mac' }],
      ['set_hermes_path', { connectionId: 'this-mac', path: '/opt/homebrew/bin/hermes' }],
    ]);
  });

  it('passes Hermes errors up unchanged', async () => {
    const sent = {
      kind: 'exit',
      command: 'hermes profile list',
      code: 1,
      stdout: '',
      stderr: 'Error: something Hermes said\n',
    };
    rejectWith(sent);
    expect(await failure(hermes.profileList(THIS_MAC))).toEqual(sent);
  });

  it('wraps a plain string rejection', async () => {
    rejectWith('unknown connection');
    expect(await failure(hermes.connections())).toEqual({
      kind: 'spawn',
      command: 'hermes',
      message: 'unknown connection',
    });
  });
});

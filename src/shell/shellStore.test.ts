import { describe, expect, test } from 'vitest';
import { initialShell, shellReducer, type ShellAction, type ShellState } from './shellStore';

function run(...actions: ShellAction[]): ShellState {
  return actions.reduce(shellReducer, initialShell);
}

describe('shell screens', () => {
  test('boot, then welcome, then the desktop', () => {
    expect(initialShell.phase).toBe('boot');
    expect(run({ type: 'bootDone' }).phase).toBe('welcome');
    expect(run({ type: 'bootDone' }, { type: 'logIn' }).phase).toBe('desktop');
  });

  test('log off goes back to welcome and closes the Start menu', () => {
    const state = run(
      { type: 'bootDone' },
      { type: 'logIn' },
      { type: 'toggleStart' },
      {
        type: 'logOff',
      },
    );
    expect(state).toEqual({ phase: 'welcome', startOpen: false });
  });

  test('turn off shows goodbye; start again boots', () => {
    const off = run({ type: 'bootDone' }, { type: 'logIn' }, { type: 'turnOff' });
    expect(off.phase).toBe('goodbye');
    expect(shellReducer(off, { type: 'startAgain' }).phase).toBe('boot');
  });

  test('turn off also works from the welcome screen', () => {
    expect(run({ type: 'bootDone' }, { type: 'turnOff' }).phase).toBe('goodbye');
  });

  test('actions for another screen change nothing', () => {
    expect(run({ type: 'logIn' })).toBe(initialShell);
    expect(run({ type: 'startAgain' })).toBe(initialShell);
    const desktop = run({ type: 'bootDone' }, { type: 'logIn' });
    expect(shellReducer(desktop, { type: 'bootDone' })).toBe(desktop);
  });
});

describe('Start menu', () => {
  const desktop = run({ type: 'bootDone' }, { type: 'logIn' });

  test('toggles open and closed', () => {
    const open = shellReducer(desktop, { type: 'toggleStart' });
    expect(open.startOpen).toBe(true);
    expect(shellReducer(open, { type: 'toggleStart' }).startOpen).toBe(false);
  });

  test('close closes it and is a no-op when already closed', () => {
    const open = shellReducer(desktop, { type: 'toggleStart' });
    expect(shellReducer(open, { type: 'closeStart' }).startOpen).toBe(false);
    expect(shellReducer(desktop, { type: 'closeStart' })).toBe(desktop);
  });

  test('cannot open outside the desktop', () => {
    expect(run({ type: 'toggleStart' }).startOpen).toBe(false);
  });
});

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { apps as registry } from '../apps/registry';
import type { AppDefinition } from '../apps/types';
import { useWindowManager, type WindowManagerApi } from './context';
import { MOVE_STEP, moveStep, tabStops, wrapTarget } from './dialogKeys';
import { WindowManager } from './WindowManager';
import { initialState, wmReducer, type WindowSpec } from './windowStore';

afterEach(cleanup);

function Fields() {
  return (
    <div>
      <input aria-label="Name" />
      <button type="button" disabled>
        Off
      </button>
      <button type="button">OK</button>
      <button type="button">Cancel</button>
    </div>
  );
}

const dialogApp: AppDefinition = {
  id: 'test-dialog',
  name: 'Test Dialog',
  icon: 'desktop',
  component: Fields,
  defaultSize: { width: 300, height: 200 },
  dialog: true,
};
const plainApp: AppDefinition = {
  ...dialogApp,
  id: 'test-plain',
  name: 'Test Plain',
  dialog: false,
};

let wm: WindowManagerApi;
function Grab() {
  const api = useWindowManager();
  useEffect(() => {
    wm = api;
  });
  return null;
}

function openWindow(app: AppDefinition): HTMLElement {
  render(
    <WindowManager apps={[dialogApp, plainApp]}>
      <Grab />
    </WindowManager>,
  );
  act(() => wm.openApp(app.id));
  return screen.getByRole('region', { name: app.name });
}

function sysMenuItems(win: HTMLElement): string[] {
  fireEvent.click(within(win).getByRole('button', { name: 'System menu' }));
  const menu = within(win).getByRole('menu');
  return [...menu.querySelectorAll('[role^="menuitem"]')].map(
    (el) => el.firstChild?.textContent ?? '',
  );
}

const spec = (dialog: boolean): WindowSpec => ({
  appId: 'a',
  title: 'A',
  defaultSize: { width: 300, height: 200 },
  dialog,
});

describe('dialog window type in the store (#138)', () => {
  const opened = (dialog: boolean) =>
    wmReducer(initialState({ width: 1000, height: 700 }), { type: 'open', spec: spec(dialog) });

  it('never maximises or resizes a dialog; a normal window still does', () => {
    const d = opened(true);
    expect(d.windows[0]?.dialog).toBe(true);
    expect(wmReducer(d, { type: 'toggleMaximize', id: 'w1' })).toBe(d);
    const rect = { x: 10, y: 10, width: 600, height: 500 };
    expect(wmReducer(d, { type: 'resize', id: 'w1', rect }).windows[0]?.rect).toEqual(
      d.windows[0]?.rect,
    );
    const n = opened(false);
    expect(n.windows[0]?.dialog).toBeUndefined();
    expect(wmReducer(n, { type: 'toggleMaximize', id: 'w1' }).windows[0]?.maximized).toBe(true);
  });

  it('a saved maximised dialog comes back at its normal size', () => {
    const s = wmReducer(initialState({ width: 1000, height: 700 }), {
      type: 'restore',
      windows: [
        {
          ...spec(true),
          rect: { x: 50, y: 50, width: 300, height: 200 },
          minimized: false,
          maximized: true,
          z: 1,
          active: true,
        },
      ],
    });
    expect(s.windows[0]?.maximized).toBe(false);
    expect(s.windows[0]?.dialog).toBe(true);
  });

  it('keyboard move: Esc puts the window back, Enter keeps it', () => {
    const d = opened(true);
    const start = d.windows[0]!.rect;
    let s = wmReducer(d, { type: 'keyMoveStart', id: 'w1' });
    expect(s.windows[0]?.moveFrom).toEqual(start);
    s = wmReducer(s, { type: 'move', id: 'w1', x: start.x + 16, y: start.y });
    const cancelled = wmReducer(s, { type: 'keyMoveEnd', id: 'w1', cancel: true });
    expect(cancelled.windows[0]?.rect).toEqual(start);
    expect(cancelled.windows[0]?.moveFrom).toBeUndefined();
    const kept = wmReducer(s, { type: 'keyMoveEnd', id: 'w1', cancel: false });
    expect(kept.windows[0]?.rect.x).toBe(start.x + 16);
    expect(kept.windows[0]?.moveFrom).toBeUndefined();
  });
});

describe('dialog keys (#138)', () => {
  it('Tab stops skip disabled, hidden and unchecked radios of a group', () => {
    document.body.innerHTML = `
      <div id="r">
        <button>One</button><button disabled>Off</button>
        <input type="radio" name="g" value="a"><input type="radio" name="g" value="b" checked>
        <span tabindex="-1">no</span><div hidden><button>Hidden</button></div>
        <select aria-label="Pos"></select>
      </div>`;
    const root = document.getElementById('r')!;
    const names = tabStops(root).map(
      (el) => el.textContent || (el as HTMLInputElement).value || el.tagName,
    );
    expect(names).toEqual(['One', 'b', 'SELECT']);
    const [first, , last] = tabStops(root);
    expect(wrapTarget(root, last!, false)).toBe(first);
    expect(wrapTarget(root, first!, true)).toBe(last);
    expect(wrapTarget(root, first!, false)).toBeNull();
    expect(wrapTarget(root, null, true)).toBe(last);
    document.body.innerHTML = '';
  });

  it('arrow keys move by MOVE_STEP, other keys do nothing', () => {
    expect(moveStep('ArrowLeft')).toEqual({ dx: -MOVE_STEP, dy: 0 });
    expect(moveStep('ArrowDown')).toEqual({ dx: 0, dy: MOVE_STEP });
    expect(moveStep('a')).toBeNull();
  });
});

describe('dialog window (#138, XP Display Properties)', () => {
  it('Display Properties is a dialog in the app registry', () => {
    expect(registry.find((a) => a.id === 'display-properties')?.dialog).toBe(true);
  });

  it('has only the Close button and no resize edges; a normal window has all three', () => {
    const win = openWindow(dialogApp);
    const controls = win.querySelector('.title-bar-controls')!;
    expect(
      [...controls.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Close']);
    expect(win.querySelector('.wm-resize')).toBeNull();
    cleanup();
    const plain = openWindow(plainApp);
    expect(plain.querySelectorAll('.title-bar-controls button')).toHaveLength(3);
    expect(plain.querySelectorAll('.wm-resize')).toHaveLength(8);
  });

  it('a title double-click does nothing', () => {
    const win = openWindow(dialogApp);
    fireEvent.doubleClick(win.querySelector('.wm-window__bar')!);
    expect(win.classList.contains('wm-window--maximized')).toBe(false);
  });

  it('system menu = Move and Close (bold, Alt+F4)', () => {
    const win = openWindow(dialogApp);
    expect(sysMenuItems(win)).toEqual(['Move', 'Close']);
    const close = within(within(win).getByRole('menu')).getByRole('menuitem', { name: /Close/ });
    expect(close.classList.contains('desktop-menu__item--default')).toBe(true);
    expect(close.getAttribute('aria-keyshortcuts')).toBe('Alt+F4');
  });

  it('Move: arrows move the window, Esc puts it back, Enter keeps it', () => {
    const win = openWindow(dialogApp);
    const left = () => parseFloat(win.style.left);
    const top = () => parseFloat(win.style.top);
    const x0 = left();
    const y0 = top();

    sysMenuItems(win);
    fireEvent.click(within(within(win).getByRole('menu')).getByRole('menuitem', { name: 'Move' }));
    expect(win.classList.contains('wm-window--moving')).toBe(true);
    // The menu item is gone; focus is back in the window, not on the page.
    expect(win.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect([left(), top()]).toEqual([x0 + MOVE_STEP, y0 + MOVE_STEP]);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect([left(), top()]).toEqual([x0, y0]);
    expect(win.classList.contains('wm-window--moving')).toBe(false);

    sysMenuItems(win);
    fireEvent.click(within(within(win).getByRole('menu')).getByRole('menuitem', { name: 'Move' }));
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(left()).toBe(x0 + MOVE_STEP);
    // Keys work normally again.
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(left()).toBe(x0 + MOVE_STEP);
  });

  it('Tab and Shift+Tab go round inside the dialog', () => {
    const win = openWindow(dialogApp);
    const close = within(win).getByRole('button', { name: 'Close' });
    const cancel = within(win).getByRole('button', { name: 'Cancel' });
    act(() => cancel.focus());
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancel);
    // In the middle the browser moves on by itself: nothing taken over.
    const name = within(win).getByRole('textbox', { name: 'Name' });
    act(() => name.focus());
    expect(fireEvent.keyDown(name, { key: 'Tab' })).toBe(true);
  });
});

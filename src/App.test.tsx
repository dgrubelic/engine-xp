import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { App } from './App';
import { apps } from './apps/registry';
import { APP_TITLE } from './config';

afterEach(cleanup);

function openFromLauncher(name: string) {
  const launcher = screen.getByRole('navigation', { name: 'Apps (temporary)' });
  fireEvent.click(within(launcher).getByRole('button', { name }));
}

function windows(name: string) {
  return screen.queryAllByRole('region', { name });
}

function onlyWindow(name: string) {
  const all = windows(name);
  expect(all).toHaveLength(1);
  return all[0] as HTMLElement;
}

describe('app registry', () => {
  test('every app has a unique id and the fields the shell needs', () => {
    const ids = apps.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const app of apps) {
      expect(app.name).not.toBe('');
      expect(app.icon).not.toBe('');
      expect(app.defaultSize.width).toBeGreaterThan(0);
      expect(app.defaultSize.height).toBeGreaterThan(0);
    }
  });

  test('no app name uses Microsoft product names', () => {
    for (const app of apps) expect(app.name).not.toMatch(/\bwin(dows|xp)?\b/i);
  });
});

describe('desktop', () => {
  test('has the page heading and no windows at start', () => {
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: APP_TITLE })).toBeTruthy();
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });

  test('the launcher opens Notepad with a labelled text box and real labelled buttons', () => {
    render(<App />);
    openFromLauncher('Notepad');

    const win = onlyWindow('Notepad');
    expect(within(win).getByRole('textbox', { name: 'Text' })).toBeTruthy();
    for (const name of ['Minimize', 'Maximize', 'Close']) {
      expect(within(win).getByRole('button', { name }).tagName).toBe('BUTTON');
    }
    expect(document.activeElement).toBe(win);
  });

  test('several Notepads can be open; About stays single-instance', () => {
    render(<App />);
    openFromLauncher('Notepad');
    openFromLauncher('Notepad');
    openFromLauncher('About Engine XP');
    openFromLauncher('About Engine XP');

    // Repeat instances get a unique landmark name.
    expect(windows('Notepad')).toHaveLength(1);
    expect(windows('Notepad (2)')).toHaveLength(1);
    expect(windows('About Engine XP')).toHaveLength(1);
  });

  test('About says what it is, that it is not Microsoft, and credits XP.css', () => {
    render(<App />);
    openFromLauncher('About Engine XP');

    const about = onlyWindow('About Engine XP');
    expect(about.textContent).toMatch(/not affiliated with, endorsed or sponsored by Microsoft/);
    expect(within(about).getByRole('link', { name: 'XP.css' })).toBeTruthy();
    expect(about.textContent).toMatch(/MIT licence/);
  });

  test('clicking a back window makes it active and puts it in front', () => {
    render(<App />);
    openFromLauncher('Notepad');
    openFromLauncher('About Engine XP');
    const notepad = onlyWindow('Notepad');
    const about = onlyWindow('About Engine XP');
    expect(notepad.className).toContain('wm-window--inactive');

    fireEvent.pointerDown(within(notepad).getByRole('textbox'));

    expect(notepad.className).not.toContain('wm-window--inactive');
    expect(about.className).toContain('wm-window--inactive');
    expect(Number(notepad.style.zIndex)).toBeGreaterThan(Number(about.style.zIndex));
  });

  test('dragging the title bar moves the window', () => {
    render(<App />);
    openFromLauncher('Notepad');
    const win = onlyWindow('Notepad');
    const bar = win.querySelector('.title-bar') as HTMLElement;
    const { left, top } = win.style;

    fireEvent.pointerDown(bar, { button: 0, pointerId: 1, clientX: 100, clientY: 40 });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 150, clientY: 90 });
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 150, clientY: 90 });

    expect(win.style.left).toBe(`${parseFloat(left) + 50}px`);
    expect(win.style.top).toBe(`${parseFloat(top) + 50}px`);
  });

  test('dragging the corner resizes the window', () => {
    render(<App />);
    openFromLauncher('Notepad');
    const win = onlyWindow('Notepad');
    const corner = win.querySelector('[data-edge="se"]') as HTMLElement;
    const { width, height } = win.style;

    fireEvent.pointerDown(corner, { button: 0, pointerId: 2, clientX: 500, clientY: 400 });
    fireEvent.pointerMove(corner, { pointerId: 2, clientX: 530, clientY: 420 });
    fireEvent.pointerUp(corner, { pointerId: 2 });

    expect(win.style.width).toBe(`${parseFloat(width) + 30}px`);
    expect(win.style.height).toBe(`${parseFloat(height) + 20}px`);
  });

  test('double-clicking the title bar maximises and restores', () => {
    render(<App />);
    openFromLauncher('Notepad');
    const win = onlyWindow('Notepad');
    const bar = win.querySelector('.title-bar') as HTMLElement;

    fireEvent.doubleClick(bar);
    expect(within(win).getByRole('button', { name: 'Restore' })).toBeTruthy();
    expect(win.style.left).toBe('0px');

    fireEvent.doubleClick(bar);
    expect(within(win).getByRole('button', { name: 'Maximize' })).toBeTruthy();
  });

  test('minimise hides the window and the launcher brings it back', () => {
    render(<App />);
    openFromLauncher('Notepad');
    const win = onlyWindow('Notepad');

    fireEvent.click(within(win).getByRole('button', { name: 'Minimize' }));
    expect(win.hidden).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Restore Notepad' }));
    expect(win.hidden).toBe(false);
  });

  test('close removes the window and focus moves to the next one', () => {
    render(<App />);
    openFromLauncher('Notepad');
    openFromLauncher('About Engine XP');

    fireEvent.click(within(onlyWindow('About Engine XP')).getByRole('button', { name: 'Close' }));

    expect(windows('About Engine XP')).toHaveLength(0);
    expect(document.activeElement).toBe(onlyWindow('Notepad'));
  });

  test('Escape does not close a window', () => {
    render(<App />);
    openFromLauncher('Notepad');
    const text = within(onlyWindow('Notepad')).getByRole('textbox');

    fireEvent.keyDown(text, { key: 'Escape' });

    expect(windows('Notepad')).toHaveLength(1);
  });
});

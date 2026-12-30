import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import { iconUrl } from '../../icons';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { CONTROL_PANEL_APP } from '../controlPanel/ControlPanel';
import { findApp } from '../registry';
import type { AppDefinition } from '../types';
import { OTHER_SKILLS, SKILLS } from './fixtures/skills';
import { Skills, SKILLS_APP, WAIT_TEXT } from './Skills';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

// Made-up profiles only.
const PROFILES = ['writer', 'default', 'coder'].map((name) => ({
  name,
  model: '—',
  gateway: 'stopped',
  active: name === 'default',
}));

let calls: { cmd: string; args: Record<string, unknown> }[];
let failSkills: boolean;
let held: (() => void) | null;

beforeEach(() => {
  calls = [];
  failSkills = false;
  held = null;
  desktop.isTauri = true;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args });
    switch (cmd) {
      case 'profile_list':
        return PROFILES;
      case 'skills_list':
        if (failSkills) {
          // Tauri rejects with the bridge's failure object, not an Error.
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          return Promise.reject({
            kind: 'exit',
            command: 'hermes -p coder skills list',
            code: 1,
            stdout: "Error: Profile 'coder' does not exist.",
            stderr: '',
          });
        }
        if (args.profile === 'writer') {
          return new Promise((resolve) => {
            held = () => resolve(OTHER_SKILLS);
          });
        }
        return SKILLS;
      default:
        return null;
    }
  });
});

afterEach(async () => {
  await tick();
  cleanup();
  clearMocks();
  delete desktop.isTauri;
});

function renderSkills() {
  render(
    <ErrorDialogProvider>
      <Skills windowId="w1" params={{}} />
    </ErrorDialogProvider>,
  );
}

const list = () => screen.getByRole('listbox');
const rows = () => within(list()).queryAllByRole('option');
const names = () => rows().map((r) => r.querySelector('.skills__name')?.textContent);
const row = (name: string) =>
  rows().find((r) => r.querySelector('.skills__name')?.textContent === name) as HTMLElement;

describe('Skills window', () => {
  it('opens on the first agent A to Z and lists its skills by name', async () => {
    renderSkills();
    expect(list().textContent).toBe(WAIT_TEXT);
    expect(list().getAttribute('aria-busy')).toBe('true');
    await tick();
    await tick();
    const agent = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Skills for agent:' });
    expect([...agent.options].map((o) => o.value)).toEqual(['coder', 'default', 'writer']);
    expect(agent.value).toBe('coder');
    expect(calls.filter((c) => c.cmd === 'skills_list').map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', profile: 'coder' },
    ]);
    expect(list().getAttribute('aria-busy')).toBe('false');
    expect(list().getAttribute('aria-label')).toBe('Skills for coder');
    expect(names()).toEqual([
      'ascii-video',
      'claude-code',
      'codex',
      'hermes-agent',
      'model',
      'skill-creator',
    ]);
  });

  it('rows: status word, grey preview of the description, nothing without one', async () => {
    renderSkills();
    await tick();
    await tick();
    const status = (name: string) => row(name).querySelector('.skills__v')?.textContent;
    expect(status('claude-code')).toBe('On');
    expect(status('codex')).toBe('Off');
    expect(status('hermes-agent')).toBe('Always on');
    expect(row('codex').className).toContain('skills__row--off');
    expect(row('claude-code').querySelector('.skills__preview')?.textContent).toBe(
      'Hand coding work to another agent and follow what it does.',
    );
    expect(row('model').querySelector('.skills__preview')).toBeNull();
    expect(row('hermes-agent').querySelector('img')?.getAttribute('src')).toBe(
      iconUrl('skill-essential', 16),
    );
    expect(row('codex').querySelector('img')?.getAttribute('src')).toBe(iconUrl('skill', 16));
    // Screen readers: name, status, then the description (notes-v2).
    expect(row('codex').getAttribute('aria-label')).toBe(
      'codex, Off. A second coding agent for features and fixes.',
    );
    // Read only (#196): no on/off, Find or any other button in the window.
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('a click opens one row: full description, Category, Source and Trust', async () => {
    renderSkills();
    await tick();
    await tick();
    fireEvent.click(row('skill-creator').querySelector('.skills__name')!);
    const open = row('skill-creator');
    expect(open.getAttribute('aria-selected')).toBe('true');
    expect(open.querySelector('.skills__preview')).toBeNull();
    const [detailsId, factsId] = open.getAttribute('aria-describedby')!.split(' ');
    const details = document.getElementById(detailsId!)!;
    expect(details.querySelector('.skills__desc')?.textContent).toBe(
      'Guide for making new skills, step by step, with a template to start from.',
    );
    // Status is the first pair of the one facts list (straight columns); a hub skill has no
    // category, so there is no Category line (never "(none)"); trust is capitalised.
    const facts = (name: string) =>
      [...row(name).querySelectorAll('.skills__side dt, .skills__side dd')].map(
        (el) => el.textContent,
      );
    expect(document.getElementById(factsId!)?.tagName).toBe('DL');
    expect(facts('skill-creator')).toEqual([
      'Status',
      'On',
      'Source',
      'GitHub',
      'Trust',
      'Trusted',
    ]);
    expect(open.querySelector('.skills__kv')).toBeNull();
    expect(list().getAttribute('aria-activedescendant')).toBe(open.id);
    fireEvent.click(row('codex'));
    expect(facts('codex')).toEqual([
      'Status',
      'Off',
      'Category',
      'autonomous-ai-agents',
      'Source',
      'Built-in',
      'Trust',
      'Built-in',
    ]);

    fireEvent.click(row('model'));
    expect(row('skill-creator').getAttribute('aria-selected')).toBe('false');
    // Hermes's note line is shown as is in the open row.
    expect(row('model').textContent).toContain(
      'slash command /model unavailable — name taken by built-in; use /skill model',
    );
    fireEvent.click(row('hermes-agent'));
    expect(row('hermes-agent').textContent).toContain(
      'Hermes keeps this skill on for every agent. It can’t be turned off.',
    );
  });

  it('keyboard: one Tab stop, arrows open the next row, Home/End, Enter', async () => {
    renderSkills();
    await tick();
    await tick();
    const key = (k: string) => fireEvent.keyDown(list(), { key: k });
    const opened = () => rows().filter((r) => r.getAttribute('aria-selected') === 'true');
    expect(list().tabIndex).toBe(0);
    expect(rows().every((r) => !r.hasAttribute('tabindex'))).toBe(true);
    key('Enter');
    expect(opened().map((r) => r.id)).toEqual([row('ascii-video').id]);
    key('ArrowDown');
    expect(opened()).toEqual([row('claude-code')]);
    key('End');
    expect(opened()).toEqual([row('skill-creator')]);
    key('Home');
    expect(opened()).toEqual([row('ascii-video')]);
    key('ArrowUp');
    expect(opened()).toEqual([row('ascii-video')]);
  });

  it('tabbing in before any row is chosen puts the focus rectangle on row 0, not opened', async () => {
    renderSkills();
    await tick();
    await tick();
    const opened = () => rows().filter((r) => r.getAttribute('aria-selected') === 'true');
    list().focus();
    expect(list().getAttribute('aria-activedescendant')).toBe(rows()[0]?.id);
    expect(rows()[0]?.className).toContain('skills__row--cursor');
    expect(rows().filter((r) => r.className.includes('skills__row--cursor'))).toHaveLength(1);
    expect(opened()).toHaveLength(0);
    // The first ↓ opens row 0 (it does not skip to row 1).
    fireEvent.keyDown(list(), { key: 'ArrowDown' });
    expect(opened()).toEqual([row('ascii-video')]);
    // A new agent starts over: rectangle on its row 0, nothing open.
    const agent = screen.getByRole('combobox', { name: 'Skills for agent:' });
    fireEvent.change(agent, { target: { value: 'writer' } });
    await act(async () => {
      held?.();
      await Promise.resolve();
    });
    await tick();
    expect(rows()[0]?.className).toContain('skills__row--cursor');
    expect(opened()).toHaveLength(0);
  });

  it('Sort by reorders and keeps the open row open', async () => {
    renderSkills();
    await tick();
    await tick();
    fireEvent.click(row('claude-code'));
    const sort = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Sort by:' });
    expect([...sort.options].map((o) => o.textContent)).toEqual(['Name', 'Category', 'Source']);
    fireEvent.change(sort, { target: { value: 'source' } });
    expect(names()).toEqual([
      'ascii-video',
      'claude-code',
      'codex',
      'hermes-agent',
      'skill-creator',
      'model',
    ]);
    fireEvent.change(sort, { target: { value: 'category' } });
    expect(names()[0]).toBe('model');
    expect(row('claude-code').getAttribute('aria-selected')).toBe('true');
    expect(list().getAttribute('aria-activedescendant')).toBe(row('claude-code').id);
  });

  it('the agent picker switches the list (waiting text while Hermes reads it)', async () => {
    renderSkills();
    await tick();
    await tick();
    fireEvent.click(row('codex'));
    const agent = screen.getByRole('combobox', { name: 'Skills for agent:' });
    fireEvent.change(agent, { target: { value: 'writer' } });
    expect(list().textContent).toBe(WAIT_TEXT);
    await act(async () => {
      held?.();
      await Promise.resolve();
    });
    await tick();
    expect(names()).toEqual(['arxiv']);
    expect(rows()[0]?.getAttribute('aria-selected')).toBe('false');
    // Back to coder: the list read before is kept while the window is open.
    fireEvent.change(agent, { target: { value: 'coder' } });
    expect(names()).toHaveLength(6);
    expect(calls.filter((c) => c.cmd === 'skills_list')).toHaveLength(2);
  });

  it("a failing list shows Hermes's text in the XP error box", async () => {
    failSkills = true;
    renderSkills();
    await tick();
    await tick();
    await tick();
    const box = screen.getByRole('alertdialog');
    expect(box.textContent).toContain("Error: Profile 'coder' does not exist.");
    expect(list().textContent).toBe('Hermes could not list the skills of coder.');
    expect(rows()).toHaveLength(0);
  });

  it('Option+S and Option+O move to the agent picker and Sort by', async () => {
    renderSkills();
    await tick();
    await tick();
    fireEvent.keyDown(list(), { key: 'ß', code: 'KeyS', altKey: true });
    expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Skills for agent:' }),
    );
    fireEvent.keyDown(list(), { key: 'ø', code: 'KeyO', altKey: true });
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Sort by:' }));
  });
});

function OpenPanel() {
  const { openApp } = useWindowManager();
  useEffect(() => openApp(CONTROL_PANEL_APP), [openApp]);
  return null;
}

describe('Skills from Control Panel', () => {
  it('is a registered single window without a desktop icon or All Programs entry', () => {
    expect(findApp(SKILLS_APP)).toMatchObject({
      name: 'Skills',
      icon: 'skills',
      launcher: false,
      allPrograms: false,
      singleInstance: true,
    });
  });

  it("Control Panel's Skills category opens the window straight away", async () => {
    const apps = [findApp(CONTROL_PANEL_APP), findApp(SKILLS_APP)] as AppDefinition[];
    render(
      <ErrorDialogProvider>
        <WindowManager apps={apps}>
          <OpenPanel />
        </WindowManager>
      </ErrorDialogProvider>,
    );
    const panel = screen.getAllByRole('region', { name: 'Control Panel' })[0] as HTMLElement;
    fireEvent.click(within(panel).getByRole('button', { name: 'Skills' }));
    await tick();
    await tick();
    const win = screen.getByRole('region', { name: 'Skills' });
    expect(within(win).getByRole('listbox', { name: 'Skills for coder' })).toBeTruthy();
  });
});

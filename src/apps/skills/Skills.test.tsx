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
import type { Skill } from '../../hermes/skills';
import { OTHER_SKILLS, SKILLS } from './fixtures/skills';
import { NEW_CHATS_NOTE, Skills, SKILLS_APP, WAIT_TEXT } from './Skills';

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
let failWriter: boolean;
let held: (() => void) | null;
/** coder's list as Hermes would list it now (a switch changes it). */
let coderSkills: Skill[];
/** The answer to `skills_set_enabled`: a function that may throw (Hermes failed) or hold. */
let setAnswer: (args: Record<string, unknown>) => unknown;

/** What the bridge does on success: the list read back; coder's list changes with it. */
function switchOk(args: Record<string, unknown>) {
  coderSkills = coderSkills.map((s) =>
    s.name === args.name ? { ...s, status: args.enabled ? 'enabled' : 'disabled' } : s,
  );
  return coderSkills.filter((s) => s.status === 'disabled').map((s) => s.name);
}

beforeEach(() => {
  calls = [];
  failSkills = false;
  failWriter = false;
  held = null;
  coderSkills = SKILLS;
  setAnswer = switchOk;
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
          return new Promise((resolve, reject) => {
            held = () =>
              failWriter
                ? // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
                  reject({ kind: 'spawn', command: 'hermes skills list', message: 'gone' })
                : resolve(OTHER_SKILLS);
          });
        }
        // default has every skill coder has, except `model`.
        if (args.profile === 'default') return SKILLS.filter((s) => s.name !== 'model');
        return coderSkills;
      case 'skills_set_enabled':
        return setAnswer(args);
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
    // The picked agent's list first; then every other agent's, in the background (Also on).
    expect(calls.filter((c) => c.cmd === 'skills_list').map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', profile: 'coder' },
      { connectionId: 'this-mac', profile: 'default' },
      { connectionId: 'this-mac', profile: 'writer' },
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
    // A closed row has no buttons (Turn Off / Turn On live in the open row only).
    expect(screen.queryAllByRole('button')).toHaveLength(0);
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
    expect(calls.filter((c) => c.cmd === 'skills_list')).toHaveLength(3);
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

const ready = async () => {
  renderSkills();
  await tick();
  await tick();
};
const switchButton = () => screen.queryByRole('button', { name: /^Turn (Off|On) / });
const listCalls = (profile: string) =>
  calls.filter((c) => c.cmd === 'skills_list' && c.args.profile === profile).length;
const releaseWriter = () =>
  act(async () => {
    held?.();
    await Promise.resolve();
  });

describe('Turn Off / Turn On (#197)', () => {
  it('Turn Off: one call for that agent and skill, only that agent re-read, focus kept', async () => {
    await ready();
    fireEvent.click(row('claude-code'));
    const button = switchButton()!;
    expect(button.textContent).toBe('Turn Off');
    expect(button.getAttribute('aria-label')).toBe('Turn Off claude-code for coder');
    expect(row('claude-code').textContent).toContain(
      'To turn this skill off for coder, click Turn Off.',
    );
    button.focus();
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    await tick();
    expect(calls.filter((c) => c.cmd === 'skills_set_enabled').map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', profile: 'coder', name: 'claude-code', enabled: false },
    ]);
    expect(listCalls('coder')).toBe(2);
    expect(listCalls('default')).toBe(1);
    expect(listCalls('writer')).toBe(1);
    // The row shows Hermes's new state and stays open; the same button now turns it on.
    expect(row('claude-code').querySelector('.skills__side .skills__v')?.textContent).toBe('Off');
    expect(document.activeElement).toBe(switchButton());
    expect(switchButton()?.textContent).toBe('Turn On');
  });

  it('Turn On for a skill that is off', async () => {
    await ready();
    fireEvent.click(row('codex'));
    expect(row('codex').textContent).toContain('To turn this skill on for coder, click Turn On.');
    await act(async () => {
      fireEvent.click(switchButton()!);
      await Promise.resolve();
    });
    await tick();
    expect(calls.find((c) => c.cmd === 'skills_set_enabled')?.args).toMatchObject({
      name: 'codex',
      enabled: true,
    });
    expect(row('codex').querySelector('.skills__side .skills__v')?.textContent).toBe('On');
  });

  it('hermes-agent has no switch; the note under the list says changes apply to new chats', async () => {
    await ready();
    fireEvent.click(row('hermes-agent'));
    expect(switchButton()).toBeNull();
    expect(screen.getByText(NEW_CHATS_NOTE)).toBeTruthy();
  });

  it('while Hermes works the button is unavailable and a second click does nothing', async () => {
    let finish: (v: unknown) => void = () => undefined;
    setAnswer = (args) =>
      new Promise((resolve) => {
        finish = () => resolve(switchOk(args));
      });
    await ready();
    fireEvent.click(row('claude-code'));
    fireEvent.click(switchButton()!);
    await tick();
    expect(switchButton()?.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(switchButton()!);
    // Another row's button waits too (one switch at a time).
    fireEvent.click(row('codex'));
    expect(switchButton()?.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(switchButton()!);
    expect(calls.filter((c) => c.cmd === 'skills_set_enabled')).toHaveLength(1);
    await act(async () => {
      finish(undefined);
      await Promise.resolve();
    });
    await tick();
    expect(switchButton()?.hasAttribute('aria-disabled')).toBe(false);
  });

  it("a write the list does not show opens the XP error box with Hermes's text", async () => {
    setAnswer = () =>
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      Promise.reject({
        kind: 'unchanged',
        command: 'hermes -p coder config set skills.disabled',
        message:
          'Hermes reported no error, but skills.disabled does not list claude-code when read again',
        output: '✓ Set skills.disabled = ["claude-code"] in /x/config.yaml',
      });
    await ready();
    fireEvent.click(row('claude-code'));
    await act(async () => {
      fireEvent.click(switchButton()!);
      await Promise.resolve();
    });
    await tick();
    const box = screen.getByRole('alertdialog');
    expect(box.textContent).toContain('does not list claude-code when read again');
    expect(box.textContent).toContain('✓ Set skills.disabled = ["claude-code"] in /x/config.yaml');
    // Nothing re-read, nothing changed on screen.
    expect(listCalls('coder')).toBe(1);
    expect(row('claude-code').querySelector('.skills__side .skills__v')?.textContent).toBe('On');
  });
});

describe('Find (#197)', () => {
  const findBox = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Find:' });
  const status = () => screen.getByRole('status').textContent;

  it('narrows by name and description as you type; live region counts; Esc clears', async () => {
    await ready();
    expect(status()).toBe('');
    fireEvent.change(findBox(), { target: { value: 'CODING' } });
    // claude-code and codex match on their descriptions.
    expect(names()).toEqual(['claude-code', 'codex']);
    expect(status()).toBe('2 skills');
    fireEvent.change(findBox(), { target: { value: 'creator' } });
    expect(names()).toEqual(['skill-creator']);
    expect(status()).toBe('1 skill');
    fireEvent.change(findBox(), { target: { value: 'xlsx' } });
    expect(rows()).toHaveLength(0);
    expect(list().textContent).toBe('No skills match “xlsx”.');
    expect(status()).toBe('No skills match');
    fireEvent.keyDown(findBox(), { key: 'Escape' });
    expect(findBox().value).toBe('');
    expect(names()).toHaveLength(6);
    expect(status()).toBe('');
  });

  it('the open row stays open while it matches; the cursor follows it', async () => {
    await ready();
    fireEvent.click(row('codex'));
    fireEvent.change(findBox(), { target: { value: 'cod' } });
    expect(names()).toEqual(['claude-code', 'codex']);
    expect(list().getAttribute('aria-activedescendant')).toBe(row('codex').id);
    expect(row('codex').getAttribute('aria-selected')).toBe('true');
  });

  it('Option+F moves to Find; Tab order: agent picker, Find, Sort by, list', async () => {
    await ready();
    fireEvent.keyDown(list(), { key: 'ƒ', code: 'KeyF', altKey: true });
    expect(document.activeElement).toBe(findBox());
    const order = [
      ...document.querySelectorAll<HTMLElement>('.skills select, .skills input, [tabindex="0"]'),
    ];
    expect(order.map((el) => el.getAttribute('aria-label') ?? el.id)).toEqual([
      screen.getByRole('combobox', { name: 'Skills for agent:' }).id,
      findBox().id,
      screen.getByRole('combobox', { name: 'Sort by:' }).id,
      'Skills for coder',
    ]);
  });
});

describe('Also on (#197)', () => {
  const alsoLine = () => row('claude-code').querySelector('.skills__also');

  it('"checking…" while other lists load, then the other agents that have the name', async () => {
    await ready();
    fireEvent.click(row('claude-code'));
    // writer's list is still being read: the window is usable, the line says so.
    expect(alsoLine()?.textContent).toBe('Also on: checking…');
    await releaseWriter();
    await tick();
    expect(alsoLine()?.textContent).toBe('Also on: default');
    expect(alsoLine()?.getAttribute('aria-description')).toBe(
      'Other agents with a skill named claude-code',
    );
    // Left out when no other agent has it.
    fireEvent.click(row('model'));
    expect(row('model').querySelector('.skills__also')).toBeNull();
  });

  it('an agent whose list Hermes could not give is named, without an error box per agent', async () => {
    failWriter = true;
    await ready();
    fireEvent.click(row('claude-code'));
    await releaseWriter();
    await tick();
    expect(alsoLine()?.textContent).toBe('Also on: default (could not check writer)');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('after a switch only the switched agent is re-read; the others stay cached', async () => {
    await ready();
    await releaseWriter();
    await tick();
    fireEvent.click(row('claude-code'));
    await act(async () => {
      fireEvent.click(switchButton()!);
      await Promise.resolve();
    });
    await tick();
    expect([listCalls('coder'), listCalls('default'), listCalls('writer')]).toEqual([2, 1, 1]);
    expect(alsoLine()?.textContent).toBe('Also on: default');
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

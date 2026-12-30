import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { HubSkill, InstallCheck, Skill, SkillText } from '../../hermes/skills';
import {
  agentTicks,
  CUT_NOTE,
  FIRST_50_NOTE,
  isHubSource,
  linesText,
  NO_TEXT,
  tickChanges,
  tickNote,
} from './propertiesModel';
import type { ListState } from './skillLists';
import { Skills } from './Skills';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

// Made-up throwaway profiles only. A to Z: coder, default, tester, writer.
const PROFILES = ['writer', 'default', 'coder', 'tester'].map((name) => ({
  name,
  model: '—',
  gateway: 'stopped',
  active: name === 'default',
}));

const skill = (
  name: string,
  source: string,
  status: Skill['status'] = 'enabled',
  category = '',
): Skill => ({
  name,
  category,
  source,
  trust: source === 'github' ? 'trusted' : source,
  status,
  note: null,
  description: `${name} made-up description.`,
});

/** A skill text with a script tag, HTML and Markdown: it must stay characters. */
const NASTY = [
  '---',
  'name: frontend-design',
  'description: <img src=x onerror=alert(1)>',
  '---',
  '',
  '# Frontend design',
  '<script>window.__pwned = true</script>',
  '<b>not bold</b> <i>not italic</i> <a href="https://x.test">not a link</a>',
  '**not bold** _not italic_ [not a link](https://x.test)',
  '',
].join('\n');

let lists: Record<string, Skill[]>;
let calls: { cmd: string; args: Record<string, unknown> }[];
let textAnswer: () => SkillText | null;
let setAnswer: (args: Record<string, unknown>) => unknown;

const READY: InstallCheck = {
  outcome: 'ready',
  name: 'frontend-design',
  verdict: 'SAFE',
  trust: 'trusted',
  report: [
    'Scan: frontend-design (anthropics/skills/skills/frontend-design/trusted)  Verdict: SAFE',
    'Decision: ALLOWED — Allowed (trusted source, safe verdict)',
  ],
  disclaimerTitle: 'Disclaimer',
  disclaimer: ['You are installing a third-party skill at your own risk.'],
};

const HIT: HubSkill = {
  name: 'docx',
  identifier: 'anthropics/skills/skills/docx',
  source: 'github',
  trust: 'trusted',
  description: 'Word documents.',
};

beforeEach(() => {
  calls = [];
  lists = {
    coder: [
      skill('frontend-design', 'github'),
      skill('humanizer', 'builtin', 'enabled', 'creative'),
      skill('hermes-agent', 'builtin', 'enabled', 'autonomous-ai-agents'),
    ],
    default: [skill('frontend-design', 'github', 'disabled'), skill('hermes-agent', 'builtin')],
    tester: [skill('hermes-agent', 'builtin')],
    writer: [skill('frontend-design', 'local'), skill('hermes-agent', 'builtin')],
  };
  textAnswer = () => ({ text: NASTY, cut: false });
  setAnswer = (args) => {
    const profile = args.profile as string;
    lists[profile] = (lists[profile] ?? []).map((s) =>
      s.name === args.name && s.source === 'github'
        ? { ...s, status: args.enabled ? 'enabled' : 'disabled' }
        : s,
    );
    return [];
  };
  desktop.isTauri = true;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args });
    switch (cmd) {
      case 'profile_list':
        return PROFILES;
      case 'skills_list':
        return lists[args.profile as string] ?? [];
      case 'skills_text':
        return textAnswer();
      case 'skills_inspect':
        return { text: 'line 1\n<script>x</script>\n\n... (61 more lines)', cut: false };
      case 'skills_search':
        return [HIT];
      case 'skills_set_enabled':
        return setAnswer(args);
      case 'skills_identifier':
        return 'anthropics/skills/skills/frontend-design';
      case 'skills_install_check':
        return READY;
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
  delete (window as { __pwned?: boolean }).__pwned;
});

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);

async function ready() {
  render(
    <ErrorDialogProvider>
      <Skills windowId="w1" params={{}} />
    </ErrorDialogProvider>,
  );
  await tick();
  await tick();
  await tick();
}

const list = () => screen.getByRole('list', { name: 'Skills' });
const row = (name: string) =>
  within(list())
    .getAllByRole('listitem')
    .find((r) => r.querySelector('.skills__name')?.textContent === name) as HTMLElement;
const dialog = (name: string) => screen.getByRole('dialog', { name: `${name} Properties` });

/** Opens the row and clicks its Properties button. */
async function openProperties(name: string) {
  fireEvent.click(row(name));
  const button = within(row(name)).getByRole('button', { name: 'Properties' });
  await act(async () => {
    fireEvent.click(button);
    await Promise.resolve();
  });
  await tick();
  return button;
}

const agentsTab = () => screen.getByRole('tab', { name: 'Agents' });
const box = (agent: string) =>
  screen.getByRole<HTMLInputElement>('checkbox', { name: new RegExp(`^${agent}\\b`) });
const apply = () => screen.getByRole('button', { name: 'Apply' });

describe('Properties (#204): General tab', () => {
  it("opens from the row's Properties button with General first: facts and the whole text", async () => {
    await ready();
    const button = await openProperties('frontend-design (GitHub)');
    const d = dialog('frontend-design');
    const general = within(d).getByRole('tab', { name: 'General' });
    expect(general.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(general);
    // Facts Hermes gives; a missing one (no category for a hub skill) is left out.
    const facts = [...d.querySelectorAll('dt')].map(
      (dt) => `${dt.textContent} ${dt.nextElementSibling?.textContent}`,
    );
    expect(facts).toEqual(['Source: GitHub', 'Trust: Trusted']);
    // The text comes from the first agent A to Z that has the skill, read on open only.
    expect(of('skills_text')).toEqual([
      { connectionId: 'this-mac', profile: 'coder', name: 'frontend-design', source: 'github' },
    ]);
    const text = within(d).getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Instructions (SKILL.md):',
    });
    expect(text.readOnly).toBe(true);
    expect(text.value).toBe(NASTY);
    expect(d.textContent).toContain(linesText(NASTY));
    // Esc closes; focus returns to the button it was opened from.
    fireEvent.keyDown(d, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('a skill text with <script>, HTML tags and Markdown stays plain text', async () => {
    await ready();
    await openProperties('frontend-design (GitHub)');
    const d = dialog('frontend-design');
    // Nothing of the text became an element, ran, or was rendered.
    expect(d.querySelectorAll('script, b, i, a, strong, em, h1, img[src="x"]')).toHaveLength(0);
    expect((window as { __pwned?: boolean }).__pwned).toBeUndefined();
    expect(d.innerHTML).not.toContain('<script>');
    expect(d.innerHTML).toContain('&lt;script&gt;window.__pwned = true&lt;/script&gt;');
  });

  it('Enter, double-click and Option+Enter on the list open Properties too', async () => {
    await ready();
    const first = within(list()).getAllByRole('listitem')[0]!;
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' }); // row 0 opens
    fireEvent.keyDown(first, { key: 'Enter' });
    await tick();
    expect(screen.getByRole('dialog').getAttribute('aria-labelledby')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(document.activeElement).toBe(first);
    fireEvent.doubleClick(row('humanizer').querySelector('.skills__name')!);
    await tick();
    expect(dialog('humanizer')).toBeTruthy();
    fireEvent.keyDown(dialog('humanizer'), { key: 'Escape' });
    fireEvent.keyDown(list(), { key: 'Enter', altKey: true });
    await tick();
    expect(dialog('humanizer')).toBeTruthy();
    // Space only opens a row (no dialog).
    fireEvent.keyDown(dialog('humanizer'), { key: 'Escape' });
    fireEvent.keyDown(row('humanizer'), { key: ' ' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a click on a blank spot of the dialog keeps the focus in it: Esc and Enter still work', async () => {
    await ready();
    await openProperties('humanizer');
    const d = dialog('humanizer');
    // A browser focuses the nearest focusable ancestor of a blank spot: the dialog frame.
    expect(d.tabIndex).toBe(-1);
    d.focus();
    expect(document.activeElement).toBe(d);
    fireEvent.keyDown(d, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await openProperties('humanizer');
    dialog('humanizer').focus();
    await act(async () => {
      fireEvent.keyDown(dialog('humanizer'), { key: 'Enter' }); // OK, nothing changed
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a built-in skill shows its category; agents without it are greyed "(not installed)"', async () => {
    await ready();
    await openProperties('humanizer');
    const d = dialog('humanizer');
    expect(d.textContent).toContain('Category:creative');
    fireEvent.click(agentsTab());
    expect(box('coder').checked).toBe(true);
    for (const agent of ['default', 'tester', 'writer']) {
      expect(box(agent).disabled).toBe(true);
      expect(box(agent).labels?.[0]?.textContent).toBe(`${agent} (not installed)`);
    }
  });

  it('hermes-agent: General only, "On for: all agents (always on)", OK only', async () => {
    await ready();
    await openProperties('hermes-agent');
    const d = dialog('hermes-agent');
    expect(within(d).queryByRole('tab', { name: 'Agents' })).toBeNull();
    expect(d.textContent).toContain('On for:all agents (always on)');
    expect(
      [...d.querySelectorAll('.skill-props__buttons button')].map((b) => b.textContent),
    ).toEqual(['OK']);
    fireEvent.click(within(d).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(of('skills_set_enabled')).toEqual([]);
  });

  it('no text: only "Hermes doesn\'t show this skill\'s text."; a cut text says so', async () => {
    textAnswer = () => null;
    await ready();
    await openProperties('humanizer');
    expect(dialog('humanizer').textContent).toContain(NO_TEXT);
    expect(screen.queryByRole('textbox', { name: /Instructions/ })).toBeNull();
    fireEvent.keyDown(dialog('humanizer'), { key: 'Escape' });
    textAnswer = () => ({ text: 'a\n'.repeat(5), cut: true });
    await openProperties('humanizer');
    const d = dialog('humanizer');
    expect(d.textContent).toContain(CUT_NOTE);
    expect(d.textContent).not.toContain('lines'); // no line count for a cut text
  });

  it('Option+I goes to the text, Ctrl+Tab / Ctrl+Shift+Tab switch tabs', async () => {
    await ready();
    await openProperties('frontend-design (GitHub)');
    const d = dialog('frontend-design');
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', ctrlKey: true });
    expect(agentsTab().getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(agentsTab());
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', ctrlKey: true, shiftKey: true });
    expect(within(d).getByRole('tab', { name: 'General' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    fireEvent.keyDown(document.activeElement!, { key: 'i', code: 'KeyI', altKey: true });
    await tick();
    expect(document.activeElement).toBe(within(d).getByRole('textbox'));
  });

  it('Enter presses OK from a tab, a tick or the text box; a push button presses itself', async () => {
    await ready();
    // Right after opening (focus on the General tab), also in an OK-only dialog.
    await openProperties('hermes-agent');
    expect(document.activeElement?.getAttribute('role')).toBe('tab');
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    // From the read-only text box.
    await openProperties('frontend-design (GitHub)');
    const text = within(dialog('frontend-design')).getByRole('textbox');
    text.focus();
    fireEvent.keyDown(text, { key: 'Enter' });
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    // From a tick: OK writes the changed tick, then closes.
    await openProperties('frontend-design (GitHub)');
    fireEvent.click(agentsTab());
    box('coder').focus();
    fireEvent.click(box('coder')); // off
    await act(async () => {
      fireEvent.keyDown(box('coder'), { key: 'Enter' });
      await Promise.resolve();
    });
    await tick();
    await tick();
    expect(of('skills_set_enabled')).toEqual([
      { connectionId: 'this-mac', profile: 'coder', name: 'frontend-design', enabled: false },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    // On Cancel, Enter is Cancel's own (the browser presses it): no OK, no write.
    await openProperties('frontend-design (GitHub)');
    fireEvent.click(agentsTab());
    fireEvent.click(box('default')); // on
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.keyDown(cancel, { key: 'Enter' });
    await tick();
    expect(dialog('frontend-design')).toBeTruthy();
    expect(of('skills_set_enabled')).toHaveLength(1);
  });
});

describe('Properties (#204): Agents tab', () => {
  it('one tick per agent A to Z; greyed own copy; nothing written before Apply', async () => {
    await ready();
    await openProperties('frontend-design (GitHub)');
    fireEvent.click(agentsTab());
    const d = dialog('frontend-design');
    expect(d.textContent).toContain('Takes effect in new chats.');
    const group = within(d).getByRole('group', { name: 'Agents:' });
    expect(
      within(group)
        .getAllByRole('checkbox')
        .map((c) => c.getAttribute('id')?.split('-agent-')[1]),
    ).toEqual(['coder', 'default', 'tester', 'writer']);
    expect([box('coder').checked, box('default').checked, box('tester').checked]).toEqual([
      true,
      false,
      false,
    ]);
    expect(box('writer').disabled).toBe(true);
    expect(box('writer').labels?.[0]?.textContent).toBe('writer (own Local copy)');
    // Apply greyed until something changes.
    expect(apply().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(box('coder'));
    expect(box('coder').checked).toBe(false);
    expect(apply().getAttribute('aria-disabled')).toBeNull();
    expect(of('skills_set_enabled')).toEqual([]);
    // Ticking back = no change: Apply greys again.
    fireEvent.click(box('coder'));
    expect(apply().getAttribute('aria-disabled')).toBe('true');
  });

  it('Apply writes one agent at a time, then re-reads only the changed agents', async () => {
    await ready();
    await openProperties('frontend-design (GitHub)');
    fireEvent.click(agentsTab());
    fireEvent.click(box('coder')); // off
    fireEvent.click(box('default')); // on
    const before = of('skills_list').length;
    await act(async () => {
      fireEvent.click(apply());
      await Promise.resolve();
    });
    await tick();
    await tick();
    expect(of('skills_set_enabled')).toEqual([
      { connectionId: 'this-mac', profile: 'coder', name: 'frontend-design', enabled: false },
      { connectionId: 'this-mac', profile: 'default', name: 'frontend-design', enabled: true },
    ]);
    expect(
      of('skills_list')
        .slice(before)
        .map((a) => a.profile),
    ).toEqual(['coder', 'default']);
    // Hermes's new state shows; nothing pending, so Apply is greyed; the dialog stays.
    expect([box('coder').checked, box('default').checked]).toEqual([false, true]);
    expect(apply().getAttribute('aria-disabled')).toBe('true');
    expect(dialog('frontend-design')).toBeTruthy();
    // OK with no change just closes.
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("a failed agent: Hermes's words per agent in the XP error box, the dialog stays", async () => {
    setAnswer = (args) => {
      // Tauri rejects with the bridge's failure object.
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      return Promise.reject({
        kind: 'exit',
        command: `hermes -p ${String(args.profile)} config set skills.disabled`,
        code: 1,
        stdout: 'Error: config.yaml is locked.',
        stderr: '',
      });
    };
    await ready();
    await openProperties('frontend-design (GitHub)');
    fireEvent.click(agentsTab());
    fireEvent.click(box('coder'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'OK' }));
      await Promise.resolve();
    });
    await tick();
    await tick();
    const box_ = screen.getByRole('alertdialog');
    expect(box_.textContent).toContain('Hermes could not change frontend-design for every agent.');
    expect(box_.textContent).toContain('coder: Error: config.yaml is locked.');
    expect(dialog('frontend-design')).toBeTruthy();
    // The tick the user set is kept (Apply still on).
    expect(box('coder').checked).toBe(false);
  });

  it('a tick on an agent without the hub skill opens the install check with it ticked; Cancel keeps the tick', async () => {
    await ready();
    await openProperties('frontend-design (GitHub)');
    fireEvent.click(agentsTab());
    fireEvent.click(box('tester'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'OK' }));
      await Promise.resolve();
    });
    await tick();
    await tick();
    // The identifier from Hermes's snapshot of the first agent that has it, then the #199
    // consent run for the newly ticked agent.
    expect(of('skills_identifier')).toEqual([
      { connectionId: 'this-mac', profile: 'coder', name: 'frontend-design', source: 'github' },
    ]);
    expect(of('skills_install_check')).toEqual([
      {
        connectionId: 'this-mac',
        profile: 'tester',
        identifier: 'anthropics/skills/skills/frontend-design',
      },
    ]);
    const check = screen.getByRole('dialog', { name: 'Add New Skills - Security Warning' });
    const testerBox = within(check).getByRole<HTMLInputElement>('checkbox', { name: 'tester' });
    expect(testerBox.checked).toBe(true);
    fireEvent.click(within(check).getByRole('button', { name: 'Cancel' }));
    await tick();
    expect(of('skills_install')).toEqual([]);
    expect(dialog('frontend-design')).toBeTruthy();
    expect(box('tester').checked).toBe(true);
  });
});

describe('Properties (#204): Add New Skills result', () => {
  it('General only: the first 50 lines from `skills inspect`, the honest line, OK only', async () => {
    await ready();
    fireEvent.click(screen.getByRole('tab', { name: 'Add New Skills' }));
    const search = screen.getByRole('textbox', { name: 'Search for:' });
    fireEvent.change(search, { target: { value: 'docx' } });
    await act(async () => {
      fireEvent.keyDown(search, { key: 'Enter' });
      await Promise.resolve();
    });
    await tick();
    const found = screen.getByRole('listbox', { name: 'Skills found' });
    fireEvent.click(within(found).getAllByRole('option')[0]!);
    await act(async () => {
      fireEvent.click(within(found).getByRole('button', { name: 'Properties' }));
      await Promise.resolve();
    });
    await tick();
    const d = dialog('docx');
    expect(of('skills_inspect')).toEqual([
      { connectionId: 'this-mac', profile: 'coder', identifier: 'anthropics/skills/skills/docx' },
    ]);
    expect(of('skills_text')).toEqual([]);
    expect(within(d).getByRole<HTMLTextAreaElement>('textbox').value).toBe(
      'line 1\n<script>x</script>\n\n... (61 more lines)',
    );
    expect(d.querySelectorAll('script')).toHaveLength(0);
    expect(d.textContent).toContain(FIRST_50_NOTE);
    expect(d.textContent).toContain('From:anthropics/skills/skills/docx');
    expect(within(d).queryByRole('tab', { name: 'Agents' })).toBeNull();
    expect(
      [...d.querySelectorAll('.skill-props__buttons button')].map((b) => b.textContent),
    ).toEqual(['OK']);
  });
});

describe('propertiesModel', () => {
  const ready_ = (skills: Skill[]): ListState => ({ status: 'ready', skills });
  it('ticks: has (on/off), missing (hub), not installed (built-in/local), own copy, unknown', () => {
    const get = (p: string): ListState | undefined =>
      ({
        a: ready_([skill('x', 'github')]),
        b: ready_([skill('x', 'github', 'disabled')]),
        c: ready_([]),
        d: ready_([skill('x', 'local')]),
        e: { status: 'error', error: 1 } as ListState,
        f: ready_([skill('x', 'github', 'revoked')]),
      })[p];
    const hub = agentTicks({ name: 'x', source: 'github' }, ['a', 'b', 'c', 'd', 'e', 'f'], get);
    expect(hub.map((t) => t.state)).toEqual([
      'has',
      'has',
      'missing',
      'clash',
      'unknown',
      'revoked',
    ]);
    expect(hub.map(tickNote)).toEqual([
      '',
      '',
      '',
      '(own Local copy)',
      '(could not check)',
      '(revoked)',
    ]);
    const local = agentTicks({ name: 'x', source: 'local' }, ['c', 'd'], get);
    expect(local.map((t) => t.state)).toEqual(['notInstalled', 'has']);
    expect(tickNote(local[0]!)).toBe('(not installed)');
    expect(
      tickChanges(
        hub,
        new Map([
          ['a', false],
          ['b', true],
          ['c', true],
          ['d', true],
          ['f', true],
        ]),
      ),
    ).toEqual({ turnOff: ['a'], turnOn: ['b'], install: ['c'] });
  });

  it('hub sources, line counts', () => {
    expect(['github', 'official', 'skills.sh'].every(isHubSource)).toBe(true);
    expect(['builtin', 'local', 'project', 'create_dir', 'external'].some(isHubSource)).toBe(false);
    expect([linesText(''), linesText('a'), linesText('a\n'), linesText('a\nb\n')]).toEqual([
      '0 lines',
      '1 line',
      '1 line',
      '2 lines',
    ]);
  });
});

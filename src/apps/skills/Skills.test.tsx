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
import type { HubSkill, Skill } from '../../hermes/skills';
import { NOTHING_HINT, SEARCHING_TEXT } from './AddSkills';
import { OTHER_SKILLS, SKILLS } from './fixtures/skills';
import { REMOVE_TITLE, Skills, SKILLS_APP, WAIT_TEXT } from './Skills';
import { failedText } from './skillsModel';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

// Made-up throwaway profiles only: four agents, A to Z coder, default, tester, writer.
const PROFILES = ['writer', 'default', 'coder', 'tester'].map((name) => ({
  name,
  model: '—',
  gateway: 'stopped',
  active: name === 'default',
}));

/** writer's own local claude-code: the same name as the built-in one, another source. */
const WRITER_CLAUDE: Skill = {
  name: 'claude-code',
  category: '',
  source: 'local',
  trust: 'local',
  status: 'enabled',
  note: null,
  description: 'House rules for coding work in the writer agent.',
};

/** default has every skill coder has except `model`, with codex on. */
const DEFAULT_SKILLS: Skill[] = SKILLS.filter((s) => s.name !== 'model').map((s) =>
  s.name === 'codex' ? { ...s, status: 'enabled' } : s,
);

/** writer's own local skill-creator (#200): the same name as the hub one, another source. */
const WRITER_CREATOR: Skill = {
  name: 'skill-creator',
  category: '',
  source: 'local',
  trust: 'local',
  status: 'enabled',
  note: null,
  description: "The writer's own notes on making skills.",
};

/** Hermes 1.1.0's success line (captured: skills-uninstall-1.1.0-removed.txt). */
const UNINSTALLED = "Uninstalled 'skill-creator' from skill-creator";

let calls: { cmd: string; args: Record<string, unknown> }[];
/** Extra rows in writer's list (per test). */
let writerExtra: Skill[];
/** Agents whose hub skill-creator `skills uninstall` has removed (their lists drop it). */
let removed: Set<string>;
/** The answer to `skills_uninstall` for one agent (may throw). */
let uninstallAnswer: (profile: string) => unknown;
/** Agents whose `skills list` fails (Hermes's own text on stdout, exit 1). */
let failing: Set<string>;
/** writer's read is held until the test releases it (a slow agent). */
let held: (() => void) | null;
/** The answer to `skills_search` (may throw or hold). */
let searchAnswer: (args: Record<string, unknown>) => unknown;

/** Search results in Hermes's shape (trimmed from the live `docx` search, plus one result named
 * like an installed skill for "Installed on"). */
const HUB_DOCX: HubSkill[] = [
  {
    name: 'docx',
    identifier: 'anthropics/skills/skills/docx',
    source: 'github',
    trust: 'trusted',
    description: 'Use this skill whenever the user wants to create, read or edit Word documents.',
  },
  {
    name: 'docx',
    identifier: 'someone/openscience/skills/document-parsing/docx',
    source: 'github',
    trust: 'community',
    description: 'Use this skill whenever the user wants to manipulate Word documents.',
  },
  {
    name: 'claude-code',
    identifier: 'official/autonomous-ai-agents/claude-code',
    source: 'official',
    trust: 'builtin',
    description: '',
  },
];

const listFailure = (profile: string) => ({
  kind: 'exit',
  command: `hermes -p ${profile} skills list`,
  code: 1,
  stdout: `Error: Profile '${profile}' does not exist.`,
  stderr: '',
});

beforeEach(() => {
  calls = [];
  failing = new Set();
  held = null;
  searchAnswer = () => HUB_DOCX;
  writerExtra = [];
  removed = new Set();
  uninstallAnswer = (profile) => {
    removed.add(profile);
    return UNINSTALLED;
  };
  desktop.isTauri = true;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args });
    switch (cmd) {
      case 'profile_list':
        return PROFILES;
      case 'skills_list': {
        const profile = args.profile as string;
        // Tauri rejects with the bridge's failure object, not an Error.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        const fail = () => Promise.reject(listFailure(profile));
        const kept = (list: Skill[]) =>
          removed.has(profile)
            ? list.filter((s) => !(s.name === 'skill-creator' && s.source === 'github'))
            : list;
        if (profile === 'writer') {
          return new Promise((resolve, reject) => {
            held = () =>
              failing.has('writer')
                ? // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
                  reject(listFailure('writer'))
                : resolve([...OTHER_SKILLS, WRITER_CLAUDE, ...writerExtra]);
          });
        }
        if (failing.has(profile)) return fail();
        if (profile === 'default') return kept(DEFAULT_SKILLS);
        if (profile === 'tester') return SKILLS.filter((s) => s.name === 'hermes-agent');
        return kept(SKILLS);
      }
      case 'skills_uninstall':
        return uninstallAnswer(args.profile as string);
      case 'skills_search':
        return searchAnswer(args);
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

const releaseWriter = () =>
  act(async () => {
    held?.();
    await Promise.resolve();
  });
/** Opens the window and lets every agent's read end. */
const ready = async () => {
  renderSkills();
  await tick();
  await tick();
  await releaseWriter();
  await tick();
};

const list = () => screen.getByRole('list', { name: 'Skills' });
/** The scroll box around the list (its notes: wait text, no match, no agents list). */
const box = () => document.querySelector('.skills__list--installed') as HTMLElement;
const rows = () => within(list()).queryAllByRole('listitem');
/** Keys go to the focused row, as in a browser. */
const press = (key: string, init: object = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
const names = () => rows().map((r) => r.querySelector('.skills__name')?.textContent);
const row = (name: string) =>
  rows().find((r) => r.querySelector('.skills__name')?.textContent === name) as HTMLElement;
const onFor = (name: string) =>
  [...row(name).querySelectorAll('.skills__kv > span')].map((s) => s.textContent);
const listCalls = (profile: string) =>
  calls.filter((c) => c.cmd === 'skills_list' && c.args.profile === profile).length;
/** The controls Tab reaches, in DOM order (the page that is not shown is `hidden`). */
const tabOrder = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '.skills select, .skills input, .skills button:not([tabindex="-1"]), .skills [tabindex="0"]',
    ),
  ]
    .filter((el) => !el.closest('[hidden]'))
    .filter((el, i, all) => all.indexOf(el) === i)
    .map((el) => el.getAttribute('aria-label') || el.id || el.textContent);

describe('One list (#208)', () => {
  it('reads every agent once, in parallel, and waits until every read has ended', async () => {
    renderSkills();
    expect(box().textContent).toBe(WAIT_TEXT);
    expect(list().getAttribute('aria-busy')).toBe('true');
    await tick();
    await tick();
    // One read per agent, each with its own profile; coder, default and tester are done, writer
    // is still being read: still the wait text, no rows filling in.
    expect(calls.filter((c) => c.cmd === 'skills_list').map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', profile: 'coder' },
      { connectionId: 'this-mac', profile: 'default' },
      { connectionId: 'this-mac', profile: 'tester' },
      { connectionId: 'this-mac', profile: 'writer' },
    ]);
    expect(box().textContent).toBe(WAIT_TEXT);
    expect(rows()).toHaveLength(0);
    await releaseWriter();
    await tick();
    expect(list().getAttribute('aria-busy')).toBe('false');
    expect(names()).toEqual([
      'arxiv',
      'ascii-video',
      'claude-code (Built-in)',
      'claude-code (Local)',
      'codex',
      'hermes-agent',
      'model',
      'skill-creator',
    ]);
    // No agent drop-down on any page.
    expect(screen.queryByRole('combobox', { name: /agent/i })).toBeNull();
    expect(screen.queryAllByRole('combobox')).toHaveLength(1); // Sort by only
  });

  it('"On for N of M" counts each agent\'s list; hermes-agent is always on', async () => {
    await ready();
    expect(onFor('claude-code (Built-in)')).toEqual(['On for', '2 of 4']);
    expect(onFor('claude-code (Local)')).toEqual(['On for', '1 of 4']);
    expect(onFor('codex')).toEqual(['On for', '1 of 4']); // off on coder, on on default
    expect(onFor('model')).toEqual(['On for', '1 of 4']);
    expect(onFor('arxiv')).toEqual(['On for', '1 of 4']);
    expect(onFor('skill-creator')).toEqual(['On for', '2 of 4']);
    expect(onFor('hermes-agent')).toEqual(['Status', 'Always on']);
    expect(row('hermes-agent').querySelector('img')?.getAttribute('src')).toBe(
      iconUrl('skill-essential', 16),
    );
    expect(row('codex').querySelector('img')?.getAttribute('src')).toBe(iconUrl('skill', 16));
    // The source shows only where one name comes from two sources.
    expect(row('claude-code (Local)').querySelector('.skills__src')?.textContent).toBe('(Local)');
    expect(row('codex').querySelector('.skills__src')).toBeNull();
    // Screen readers: "<name>, <source>, on for N of M agents".
    expect(row('claude-code (Local)').getAttribute('aria-label')).toBe(
      'claude-code, Local, on for 1 of 4 agents',
    );
    expect(row('hermes-agent').getAttribute('aria-label')).toBe(
      'hermes-agent, Built-in, always on',
    );
    // A closed row: grey 2-line preview of the description, nothing without one.
    expect(row('codex').querySelector('.skills__preview')?.textContent).toBe(
      'A second coding agent for features and fixes.',
    );
    expect(row('model').querySelector('.skills__preview')).toBeNull();
    // No buttons anywhere in the list, no failed line.
    expect(within(list()).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('off on every agent that has it: greyed icon and the count in bold (class)', async () => {
    failing = new Set(['default']); // only coder has codex then, and it is off there
    await ready();
    expect(onFor('codex')).toEqual(['On for', '0 of 3']);
    expect(row('codex').className).toContain('skills__row--off');
    expect(row('model').className).not.toContain('skills__row--off');
    expect(row('hermes-agent').className).not.toContain('skills__row--off');
  });

  it('a failing agent: named above the list with Try Again, never counted; no error box', async () => {
    failing = new Set(['tester']);
    await ready();
    const line = screen.getByRole('alert');
    expect(line.querySelector('p')?.textContent).toBe(failedText(['tester']));
    expect(failedText(['tester', 'writer'])).toBe(
      'Hermes could not list the skills of: tester, writer.',
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // M counts the agents Hermes gave a list for.
    expect(onFor('claude-code (Built-in)')).toEqual(['On for', '2 of 3']);
    // Try Again re-reads only the failed agent; the list waits again until it ends.
    failing = new Set();
    await act(async () => {
      fireEvent.click(within(line).getByRole('button', { name: 'Try Again' }));
      await Promise.resolve();
    });
    await tick();
    expect([listCalls('coder'), listCalls('default'), listCalls('tester')]).toEqual([1, 1, 2]);
    expect(listCalls('writer')).toBe(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onFor('claude-code (Built-in)')).toEqual(['On for', '2 of 4']);
  });

  it('Try Again: the list waits while the failed agent is read again', async () => {
    failing = new Set(['writer']);
    await ready();
    expect(screen.getByRole('alert').textContent).toContain(failedText(['writer']));
    expect(names()).not.toContain('arxiv');
    failing = new Set();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await tick();
    expect(box().textContent).toBe(WAIT_TEXT);
    expect(screen.queryByRole('alert')).toBeNull();
    // The button went with its line: the focus waits in the list box, not on the page.
    expect(document.activeElement).toBe(box());
    await releaseWriter();
    await tick();
    expect(names()).toContain('arxiv');
    // Read: the focus goes onto the list's row.
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('Try Again for an agent that fails again: the focus on Try Again; no error box', async () => {
    failing = new Set(['tester']);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await tick();
    await tick();
    // The line stays (tester failed again): the focus on its Try Again.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Try Again' }));
    // The other agents' lists are on screen, so this is no all-failed window: no error box.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(listCalls('tester')).toBe(2);
  });

  it('no agents at all: the plain empty list, no text in it', async () => {
    clearMocks();
    mockIPC((cmd) => (cmd === 'profile_list' ? [] : null));
    renderSkills();
    await tick();
    await tick();
    expect(box().textContent).toBe('');
    expect(rows()).toHaveLength(0);
    expect(list().getAttribute('aria-busy')).toBe('false');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it("every agent failing: the XP error box with Hermes's text, and the line names them all", async () => {
    failing = new Set(['coder', 'default', 'tester', 'writer']);
    await ready();
    await tick();
    const boxes = screen.getAllByRole('alertdialog');
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.textContent).toContain("Error: Profile 'coder' does not exist.");
    expect(screen.getByRole('alert').textContent).toContain(
      failedText(['coder', 'default', 'tester', 'writer']),
    );
    expect(rows()).toHaveLength(0);
    expect(list().getAttribute('aria-busy')).toBe('false');
  });

  it('a click opens one row as in Add or Remove Programs: the full description and Properties', async () => {
    await ready();
    fireEvent.click(row('ascii-video').querySelector('.skills__name')!);
    const open = row('ascii-video');
    expect(open.getAttribute('aria-current')).toBe('true');
    expect(open.className).toContain('skills__row--open');
    // The whole description, read out with the row, and a built-in row's one button: Properties
    // (Remove... is on hub rows only); no facts, ticks or sentences.
    const desc = document.getElementById(open.getAttribute('aria-describedby')!)!;
    expect(desc.textContent).toBe(SKILLS.find((s) => s.name === 'ascii-video')?.description);
    expect(open.textContent).toBe(`ascii-videoOn for2 of 4${desc.textContent}Properties`);
    expect(
      within(open)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Properties']);
    expect(open.querySelectorAll('input, dl')).toHaveLength(0);
    // The clicked row has the focus (and the list's one Tab stop).
    expect(document.activeElement).toBe(open);
    expect(open.tabIndex).toBe(0);
    // One open row at a time.
    fireEvent.click(row('model'));
    expect(row('ascii-video').hasAttribute('aria-current')).toBe(false);
    expect(row('model').getAttribute('aria-current')).toBe('true');
    // No description: nothing to describe it with. A local row: Properties only.
    expect(row('model').hasAttribute('aria-describedby')).toBe(false);
    expect(row('model').textContent).toBe('modelOn for1 of 4Properties');
    // A hub row: Properties and Remove...
    fireEvent.click(row('skill-creator'));
    expect(
      within(row('skill-creator'))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Properties', 'Remove...']);
    // hermes-agent: Properties only.
    fireEvent.click(row('hermes-agent'));
    expect(
      within(row('hermes-agent'))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Properties']);
    // Only the open row has buttons.
    expect(within(row('ascii-video')).queryAllByRole('button')).toHaveLength(0);
    expect(within(row('skill-creator')).queryAllByRole('button')).toHaveLength(0);
  });

  it('the buttons are not inside an option: rows are list items that take the focus', async () => {
    await ready();
    expect(within(box()).queryAllByRole('option')).toHaveLength(0);
    expect(document.querySelector('[role="option"] button, [role="listbox"] button')).toBeNull();
    fireEvent.click(row('skill-creator'));
    expect(row('skill-creator').getAttribute('aria-label')).toBe(
      'skill-creator, GitHub, on for 2 of 4 agents',
    );
    // Tab order inside the list: the open row, then its Properties, then Remove...
    expect(tabOrder().slice(-3)).toEqual([
      'skill-creator, GitHub, on for 2 of 4 agents',
      'Properties',
      'Remove...',
    ]);
  });

  it('no hint sentence anywhere in the window', async () => {
    await ready();
    fireEvent.click(row('hermes-agent'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Find:' }), {
      target: { value: 'xlsx' },
    });
    const text = () => document.querySelector('.skills')?.textContent ?? '';
    expect(text()).not.toMatch(/click|Turn (On|Off)|turned off|new chats/i);
    expect(box().textContent).toBe('No skills match “xlsx”.');
    fireEvent.click(screen.getByRole('tab', { name: 'Add New Skills' }));
    expect(text()).not.toMatch(/click/i);
  });

  it('keyboard: one Tab stop, arrows open the next row, Home/End, Enter', async () => {
    await ready();
    const opened = () => rows().filter((r) => r.getAttribute('aria-current') === 'true');
    // One Tab stop: row 0's.
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1, -1]);
    rows()[0]!.focus();
    press('Enter');
    await tick();
    expect(opened()).toEqual([row('arxiv')]);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    press('ArrowDown');
    expect(opened()).toEqual([row('ascii-video')]);
    expect(document.activeElement).toBe(row('ascii-video'));
    expect(row('ascii-video').tabIndex).toBe(0);
    press('End');
    expect(opened()).toEqual([row('skill-creator')]);
    expect(document.activeElement).toBe(row('skill-creator'));
    press('Home');
    expect(opened()).toEqual([row('arxiv')]);
    press('ArrowUp');
    expect(opened()).toEqual([row('arxiv')]);
    expect(rows().filter((r) => r.tabIndex === 0)).toEqual([row('arxiv')]);
  });

  it('tabbing in before any row is chosen focuses row 0 without opening it', async () => {
    await ready();
    const opened = () => rows().filter((r) => r.getAttribute('aria-current') === 'true');
    rows()[0]!.focus();
    expect(opened()).toHaveLength(0);
    // The first ↓ opens row 0 (it does not skip to row 1).
    press('ArrowDown');
    expect(opened()).toEqual([row('arxiv')]);
  });

  it('Sort by reorders the merged rows and keeps the open row open', async () => {
    await ready();
    fireEvent.click(row('claude-code (Local)'));
    const sort = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Sort by:' });
    expect([...sort.options].map((o) => o.textContent)).toEqual(['Name', 'Category', 'Source']);
    fireEvent.change(sort, { target: { value: 'source' } });
    expect(names()).toEqual([
      'arxiv',
      'ascii-video',
      'claude-code (Built-in)',
      'codex',
      'hermes-agent',
      'skill-creator',
      'claude-code (Local)',
      'model',
    ]);
    fireEvent.change(sort, { target: { value: 'category' } });
    // "(none)" first: the local claude-code, model, skill-creator.
    expect(names().slice(0, 3)).toEqual(['claude-code (Local)', 'model', 'skill-creator']);
    expect(row('claude-code (Local)').getAttribute('aria-current')).toBe('true');
    expect(row('claude-code (Local)').tabIndex).toBe(0);
  });

  it('Option+O moves to Sort by; there is no Option+S any more', async () => {
    await ready();
    fireEvent.keyDown(list(), { key: 'ß', code: 'KeyS', altKey: true });
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(list(), { key: 'ø', code: 'KeyO', altKey: true });
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Sort by:' }));
  });

  it('the profile list failing: its text in the error box and one line in the list', async () => {
    clearMocks();
    mockIPC((cmd) => {
      if (cmd === 'profile_list') {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        return Promise.reject({ kind: 'spawn', command: 'hermes profile list', message: 'gone' });
      }
      return null;
    });
    renderSkills();
    await tick();
    await tick();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(box().textContent).toBe('Hermes could not list your agents.');
  });
});

describe('Remove (#200)', () => {
  const confirmBox = () => screen.getByRole('alertdialog', { name: REMOVE_TITLE });
  const uninstalls = () => calls.filter((c) => c.cmd === 'skills_uninstall').map((c) => c.args);
  const openCreator = () => fireEvent.click(row('skill-creator (GitHub)'));
  const removeButton = () =>
    within(row('skill-creator (GitHub)')).getByRole('button', { name: 'Remove...' });
  beforeEach(() => {
    writerExtra = [WRITER_CREATOR];
  });
  const yes = async () => {
    await act(async () => {
      fireEvent.click(within(confirmBox()).getByRole('button', { name: 'Yes' }));
      await Promise.resolve();
    });
    await tick();
    await tick();
  };

  it('Yes removes the hub skill from every agent that has it, one by one; an own copy stays', async () => {
    await ready();
    openCreator();
    fireEvent.click(removeButton());
    // Plain XP Yes/No: question icon, the question naming the skill, focus on No, no hint.
    const box = confirmBox();
    expect(box.querySelector('.confirm-delete__text')?.textContent).toBe(
      'Are you sure you want to remove “skill-creator” from 2 agents?',
    );
    expect(box.querySelector('img')?.getAttribute('src')).toBe(iconUrl('question', 32));
    expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'No' }));
    expect(uninstalls()).toEqual([]);
    await yes();
    // coder and default have the hub copy (A to Z, one after another); writer's own local copy
    // is another skill and is never asked.
    expect(uninstalls()).toEqual([
      { connectionId: 'this-mac', profile: 'coder', name: 'skill-creator' },
      { connectionId: 'this-mac', profile: 'default', name: 'skill-creator' },
    ]);
    // All removed: no box, only the agents it ran for read again.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect([listCalls('coder'), listCalls('default'), listCalls('tester')]).toEqual([2, 2, 1]);
    expect(listCalls('writer')).toBe(1);
    expect(names()).not.toContain('skill-creator (GitHub)');
    // writer's copy stays (now the only skill-creator, so no source after the name).
    expect(names()).toContain('skill-creator');
    expect(onFor('skill-creator')).toEqual(['On for', '1 of 4']);
    // The focus goes to the next row, which opens.
    expect(document.activeElement).toBe(row('skill-creator'));
    expect(row('skill-creator').getAttribute('aria-current')).toBe('true');
  });

  it('No (or Esc) does nothing and gives the focus back to Remove...', async () => {
    await ready();
    openCreator();
    const button = removeButton();
    fireEvent.click(button);
    fireEvent.click(within(confirmBox()).getByRole('button', { name: 'No' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.keyDown(confirmBox(), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(uninstalls()).toEqual([]);
  });

  it("cancelled and failed per agent: one result line each with Hermes's text, never success", async () => {
    // Hermes 1.1.0 output captured on throwaway profiles (bridge fixtures
    // skills-uninstall-1.1.0-cancelled.txt / -not-hub.txt), as the bridge passes it on.
    uninstallAnswer = (profile) =>
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      Promise.reject(
        profile === 'coder'
          ? {
              kind: 'unchanged',
              command: 'hermes -p coder skills uninstall',
              message: 'Hermes cancelled the removal',
              output: "Uninstall 'skill-creator'?\nConfirm [y/N]: Cancelled.",
            }
          : {
              kind: 'exit',
              command: 'hermes -p default skills uninstall',
              code: 1,
              stdout: "Error: 'skill-creator' is not a hub-installed skill (may be a builtin)\n",
              stderr: '',
            },
      );
    await ready();
    openCreator();
    fireEvent.click(removeButton());
    await yes();
    const box = screen.getByRole('alertdialog', { name: 'Skills' });
    expect(box.querySelector('.skill-blocked__lead')?.textContent).toBe(
      'Hermes did not remove “skill-creator” from every agent.',
    );
    expect([...box.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'coder: failed: Cancelled.',
      "default: failed: Error: 'skill-creator' is not a hub-installed skill (may be a builtin)",
    ]);
    expect(box.querySelector('img')?.getAttribute('src')).toBe(iconUrl('error', 32));
    expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'OK' }));
    // Both agents were read again; the row is still there; OK gives it the focus.
    expect([listCalls('coder'), listCalls('default')]).toEqual([2, 2]);
    fireEvent.click(within(box).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(row('skill-creator (GitHub)'));
  });

  it('mixed: removed on one agent, failed on the other; the list shows what Hermes did', async () => {
    uninstallAnswer = (profile) => {
      if (profile === 'default') {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        return Promise.reject({
          kind: 'exit',
          command: 'hermes -p default skills uninstall',
          code: 1,
          stdout: "Error: 'skill-creator' is not a hub-installed skill (may be a builtin)\n",
          stderr: '',
        });
      }
      removed.add(profile);
      return UNINSTALLED;
    };
    await ready();
    openCreator();
    fireEvent.click(removeButton());
    await yes();
    const box = screen.getByRole('alertdialog', { name: 'Skills' });
    expect([...box.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'coder: removed',
      "default: failed: Error: 'skill-creator' is not a hub-installed skill (may be a builtin)",
    ]);
    fireEvent.click(within(box).getByRole('button', { name: 'OK' }));
    // default still has it: one row, on for 1 of 4.
    expect(onFor('skill-creator (GitHub)')).toEqual(['On for', '1 of 4']);
  });

  it('Delete and Option+R on a hub row open the box; built-in, local and hermes-agent rows: never', async () => {
    await ready();
    for (const name of ['codex', 'model', 'hermes-agent']) {
      fireEvent.click(row(name));
      press('Delete');
      fireEvent.keyDown(row(name), { key: '®', code: 'KeyR', altKey: true });
      expect(screen.queryByRole('alertdialog')).toBeNull();
    }
    fireEvent.click(row('skill-creator (GitHub)'));
    press('Delete');
    expect(confirmBox()).toBeTruthy();
    fireEvent.keyDown(confirmBox(), { key: 'Escape' });
    // Focus back on the row (the box was opened from it).
    expect(document.activeElement).toBe(row('skill-creator (GitHub)'));
    fireEvent.keyDown(row('skill-creator (GitHub)'), { key: '®', code: 'KeyR', altKey: true });
    expect(confirmBox()).toBeTruthy();
    expect(uninstalls()).toEqual([]);
  });
});

describe('Find (#197)', () => {
  const findBox = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Find:' });
  const status = () => screen.getByRole('status').textContent;

  it('narrows the merged rows by name and description; live region counts; Esc clears', async () => {
    await ready();
    expect(status()).toBe('');
    fireEvent.change(findBox(), { target: { value: 'CODING' } });
    // Both claude-code rows and codex match on their descriptions.
    expect(names()).toEqual(['claude-code (Built-in)', 'claude-code (Local)', 'codex']);
    expect(status()).toBe('3 skills');
    fireEvent.change(findBox(), { target: { value: 'creator' } });
    expect(names()).toEqual(['skill-creator']);
    expect(status()).toBe('1 skill');
    fireEvent.change(findBox(), { target: { value: 'xlsx' } });
    expect(rows()).toHaveLength(0);
    // No hint under it (founder rule): the sentence only.
    expect(box().textContent).toBe('No skills match “xlsx”.');
    expect(status()).toBe('No skills match');
    fireEvent.keyDown(findBox(), { key: 'Escape' });
    expect(findBox().value).toBe('');
    expect(names()).toHaveLength(8);
    expect(status()).toBe('');
  });

  it('the open row stays open while it matches; the cursor follows it', async () => {
    await ready();
    fireEvent.click(row('codex'));
    fireEvent.change(findBox(), { target: { value: 'cod' } });
    expect(names()).toEqual(['claude-code (Built-in)', 'claude-code (Local)', 'codex']);
    expect(row('codex').tabIndex).toBe(0);
    expect(row('codex').getAttribute('aria-current')).toBe('true');
  });

  it('Option+F moves to Find; Tab order: left bar, Find, Sort by, Try Again, list', async () => {
    failing = new Set(['tester']);
    await ready();
    fireEvent.keyDown(list(), { key: 'ƒ', code: 'KeyF', altKey: true });
    expect(document.activeElement).toBe(findBox());
    expect(tabOrder()).toEqual([
      screen.getByRole('tab', { name: 'Change or Remove Skills' }).id,
      findBox().id,
      screen.getByRole('combobox', { name: 'Sort by:' }).id,
      'Try Again',
      'arxiv, Built-in, on for 1 of 3 agents',
    ]);
  });
});

describe('Left bar (#198)', () => {
  const tab = (name: string) => screen.getByRole('tab', { name });

  it('two pages, one Tab stop; ↑/↓ move the focus, Enter/click opens; Option+N opens Add New', async () => {
    await ready();
    const change = tab('Change or Remove Skills');
    const add = tab('Add New Skills');
    expect(screen.getByRole('tablist', { name: 'Skills pages' })).toBeTruthy();
    expect([change.getAttribute('aria-selected'), add.getAttribute('aria-selected')]).toEqual([
      'true',
      'false',
    ]);
    expect([change.tabIndex, add.tabIndex]).toEqual([0, -1]);
    // The current page is named for screen readers too (#207: Luna's own cue is faint).
    expect([change.getAttribute('aria-current'), add.getAttribute('aria-current')]).toEqual([
      'page',
      null,
    ]);
    change.focus();
    fireEvent.keyDown(change, { key: 'ArrowDown' });
    // The focus moved; the page did not (XP: Enter or a click opens it).
    expect(document.activeElement).toBe(add);
    expect([change.tabIndex, add.tabIndex]).toEqual([-1, 0]);
    expect(add.getAttribute('aria-selected')).toBe('false');
    fireEvent.click(add); // Enter/Space on a button is a click
    expect(add.getAttribute('aria-selected')).toBe('true');
    expect([change.getAttribute('aria-current'), add.getAttribute('aria-current')]).toEqual([
      null,
      'page',
    ]);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(add.id);
    expect(screen.queryByRole('textbox', { name: 'Find:' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Search for:' })).toBeTruthy();
    fireEvent.keyDown(add, { key: 'ArrowUp' });
    fireEvent.click(change);
    expect(screen.getByRole('textbox', { name: 'Find:' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Search for:' })).toBeNull();
    // Option+N from anywhere in the window: Add New Skills, focus on its tile.
    fireEvent.keyDown(list(), { key: '˜', code: 'KeyN', altKey: true });
    expect(add.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(add);
  });
});

describe('Add New Skills (#198)', () => {
  const box = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Search for:' });
  const searchButton = () => screen.getByRole('button', { name: 'Search' });
  const hub = () => screen.getByRole('listbox', { name: 'Skills found' });
  const hubRows = () => within(hub()).queryAllByRole('option');
  const status = () => screen.getByRole('status').textContent;
  const searches = () => calls.filter((c) => c.cmd === 'skills_search').map((c) => c.args);
  const openAdd = async () => {
    await ready();
    fireEvent.click(screen.getByRole('tab', { name: 'Add New Skills' }));
  };
  const searchFor = async (text: string) => {
    fireEvent.change(box(), { target: { value: text } });
    await act(async () => {
      fireEvent.keyDown(box(), { key: 'Enter' });
      await Promise.resolve();
    });
    await tick();
  };

  it('no drop-down, no sentence on top; Enter searches with -p the first agent A to Z', async () => {
    await openAdd();
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    // The page starts with "Search for:" (no lead sentence).
    const page = document.querySelector('.skills__add')!;
    expect(page.firstElementChild?.className).toBe('skills__top');
    expect(hubRows()).toHaveLength(0);
    await searchFor('  docx ');
    expect(searches()).toEqual([{ connectionId: 'this-mac', profile: 'coder', text: 'docx' }]);
    expect(hubRows().map((r) => r.querySelector('.skills__name')?.textContent)).toEqual([
      'docx',
      'docx',
      'claude-code',
    ]);
    expect(screen.getByText('3 skills found for “docx”.')).toBeTruthy();
    expect(status()).toBe('3 skills found');
    // Rows: name, Trust where Status was, the preview; screen-reader name with the trust.
    const first = hubRows()[0] as HTMLElement;
    expect(first.querySelector('.skills__kv')?.textContent).toBe('TrustTrusted');
    expect(first.querySelector('.skills__preview')?.textContent).toBe(HUB_DOCX[0]?.description);
    expect(first.getAttribute('aria-label')).toBe(`docx, Trusted. ${HUB_DOCX[0]?.description}`);
    expect(hubRows()[2]?.getAttribute('aria-label')).toBe('claude-code, Built-in');
    // Add lives in the open row only (#199); no row is open yet.
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
  });

  it('the open row: full text, Trust / Source / From, and Installed on from every agent', async () => {
    await openAdd();
    await searchFor('docx');
    fireEvent.click(hubRows()[1] as HTMLElement);
    const open = hubRows()[1] as HTMLElement;
    expect(open.getAttribute('aria-selected')).toBe('true');
    expect(hub().getAttribute('aria-activedescendant')).toBe(open.id);
    const facts = [...open.querySelectorAll('.skills__side dt, .skills__side dd')].map(
      (el) => el.textContent,
    );
    expect(facts).toEqual([
      'Trust',
      'Community',
      'Source',
      'GitHub',
      'From',
      'someone/openscience/skills/document-parsing/docx',
    ]);
    // From wraps after a "/" (a <wbr> after each one), never mid-word.
    expect(open.querySelector('.skills__from')?.innerHTML).toBe(
      'someone/<wbr>openscience/<wbr>skills/<wbr>document-parsing/<wbr>docx',
    );
    expect(open.querySelector('.skills__desc')?.textContent).toBe(HUB_DOCX[1]?.description);
    // No agent has a docx: no Installed on line.
    expect(open.querySelector('.skills__also')).toBeNull();
    // ↓ opens the next row: a skill named claude-code is on coder, default and writer.
    fireEvent.keyDown(hub(), { key: 'ArrowDown' });
    const cc = hubRows()[2] as HTMLElement;
    expect(cc.getAttribute('aria-selected')).toBe('true');
    expect(cc.querySelector('.skills__also')?.textContent).toBe(
      'Installed on: coder, default and 1 more',
    );
  });

  it('while Hermes searches: the hourglass line, Search greyed, a second Search does nothing', async () => {
    let finish: (hits: HubSkill[]) => void = () => undefined;
    searchAnswer = () => new Promise<HubSkill[]>((resolve) => (finish = resolve));
    await openAdd();
    await searchFor('docx');
    expect(hub().textContent).toBe(SEARCHING_TEXT.padStart(SEARCHING_TEXT.length + 1));
    expect(hub().getAttribute('aria-busy')).toBe('true');
    expect(searchButton().getAttribute('aria-disabled')).toBe('true');
    expect(status()).toBe('Searching the skills hub');
    fireEvent.click(searchButton());
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(searches()).toHaveLength(1);
    await act(async () => {
      finish(HUB_DOCX);
      await Promise.resolve();
    });
    expect(hubRows()).toHaveLength(3);
    expect(searchButton().getAttribute('aria-disabled')).toBeNull();
  });

  it('nothing found: says so with a hint; blank text never searches', async () => {
    searchAnswer = () => [];
    await openAdd();
    fireEvent.click(searchButton());
    await searchFor('   ');
    expect(searches()).toHaveLength(0);
    await searchFor('wordperfect');
    expect(hub().textContent).toBe(`No skills found for “wordperfect”.${NOTHING_HINT}`);
    expect(NOTHING_HINT).toBe('Try a single word, for example pdf or word.');
    expect(status()).toBe('No skills found');
    expect(document.querySelector('.skills__count')?.textContent).toBe('');
  });

  it("Hermes's failure: its text in the XP error box, the list keeps what it showed", async () => {
    await openAdd();
    await searchFor('docx');
    searchAnswer = () =>
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      Promise.reject({
        kind: 'exit',
        command: 'hermes -p coder skills search',
        code: 1,
        stdout: '',
        stderr: 'Error: hub index unavailable',
      });
    await searchFor('pdf');
    await tick();
    expect(screen.getByRole('alertdialog').textContent).toContain('Error: hub index unavailable');
    expect(hubRows()).toHaveLength(3);
    expect(screen.getByText('3 skills found for “docx”.')).toBeTruthy();
  });

  it('Option+O goes to the box, Option+A searches; Tab order; results survive a page switch', async () => {
    await openAdd();
    fireEvent.change(box(), { target: { value: 'docx' } });
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Add New Skills' }), {
      key: 'ø',
      code: 'KeyO',
      altKey: true,
    });
    expect(document.activeElement).toBe(box());
    await act(async () => {
      fireEvent.keyDown(box(), { key: 'å', code: 'KeyA', altKey: true });
      await Promise.resolve();
    });
    await tick();
    expect(searches()).toHaveLength(1);
    expect(tabOrder()).toEqual([
      screen.getByRole('tab', { name: 'Add New Skills' }).id,
      box().id,
      searchButton().textContent,
      'Skills found',
    ]);
    fireEvent.click(hubRows()[0] as HTMLElement);
    fireEvent.click(screen.getByRole('tab', { name: 'Change or Remove Skills' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Add New Skills' }));
    expect(hubRows()).toHaveLength(3);
    expect(hubRows()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(box().value).toBe('docx');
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
    expect(within(win).getByRole('list', { name: 'Skills' })).toBeTruthy();
  });
});

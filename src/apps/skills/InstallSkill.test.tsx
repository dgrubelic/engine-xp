import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HermesError } from '../../hermes/bridge';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { HubSkill, InstallCheck, InstallResult, Skill } from '../../hermes/skills';
import {
  agentRows,
  checkAgent,
  failureMessage,
  NO_FORCE_LINE,
  offersForce,
  resultText,
  rowNote,
} from './installModel';
import { CHECKING_TEXT } from './InstallSkillDialog';
import { Skills } from './Skills';

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

// Made-up profiles only. A to Z: coder, default, tester, writer.
const PROFILES = ['writer', 'default', 'coder', 'tester'].map((name) => ({
  name,
  model: '—',
  gateway: 'stopped',
  active: name === 'default',
}));

const skill = (name: string, source: string, category = ''): Skill => ({
  name,
  category,
  source,
  trust: source === 'local' ? 'local' : 'trusted',
  status: 'enabled',
  note: null,
  description: null,
});

/** default has its own local `docx` (same name: refused); writer has this hub docx. */
const LISTS: Record<string, Skill[]> = {
  coder: [skill('humanizer', 'builtin', 'creative')],
  default: [skill('docx', 'local', 'office')],
  tester: [],
  writer: [skill('docx', 'github')],
};

const DOCX: HubSkill = {
  name: 'docx',
  identifier: 'anthropics/skills/skills/docx',
  source: 'github',
  trust: 'trusted',
  description: 'Use this skill whenever the user wants to create, read or edit Word documents.',
};

/** The bridge's answer for the live docx check (Hermes 1.1.0 text, trimmed to 2 findings). */
const READY: InstallCheck = {
  outcome: 'ready',
  name: 'docx',
  verdict: 'CAUTION',
  trust: 'trusted',
  report: [
    'Scan: docx (anthropics/skills/skills/docx/trusted)  Verdict: CAUTION',
    '  HIGH     exfiltration   scripts/office/soffice.py:33   "env = os.environ.copy()"',
    '  MEDIUM   structural     (directory):0                  "61 files"',
    'Decision: ALLOWED — Allowed (trusted source, caution verdict)',
  ],
  disclaimerTitle: 'Disclaimer',
  disclaimer: [
    'You are installing a third-party skill at your own risk.',
    'External skills can contain instructions that influence agent behavior, shell commands, and scripts. Even after automated scanning, you should review the installed files before use.',
  ],
};

/** Hermes 1.1.0's block sentence for a community CAUTION skill (`_scan_block_message`). */
const BLOCKED_FORCE: InstallCheck = {
  outcome: 'blocked',
  report: [
    'Scan: docx (anthropics/skills/skills/docx/community)  Verdict: CAUTION',
    '  HIGH     network        run.sh:3                       "curl x"',
    'Decision: BLOCKED — Blocked (community source + caution verdict, 1 findings). Use --force to override.',
  ],
  message:
    "Not installed: the security scan found 1 high-risk pattern(s) in 'anthropics/skills/skills/docx' (listed above). Re-run with --force to install anyway. Review the findings or ask the author to fix them; to read the skill without installing, run `hermes skills inspect anthropics/skills/skills/docx`.",
};

let calls: { cmd: string; args: Record<string, unknown> }[];
let checkAnswer: () => unknown;
let installAnswer: (profile: string) => unknown;

beforeEach(() => {
  calls = [];
  checkAnswer = () => READY;
  installAnswer = (): InstallResult => ({ outcome: 'installed', message: 'Installed: docx' });
  desktop.isTauri = true;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args });
    switch (cmd) {
      case 'profile_list':
        return PROFILES;
      case 'skills_list':
        return LISTS[args.profile as string] ?? [];
      case 'skills_search':
        return [DOCX];
      case 'skills_install_check':
        return checkAnswer();
      case 'skills_install':
        return installAnswer(args.profile as string);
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

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);

/** Opens Add New Skills, searches for docx, opens the result and clicks Add. */
async function addDocx() {
  render(
    <ErrorDialogProvider>
      <Skills windowId="w1" params={{}} />
    </ErrorDialogProvider>,
  );
  await tick();
  await tick();
  await tick();
  fireEvent.click(screen.getByRole('tab', { name: 'Add New Skills' }));
  const box = screen.getByRole('textbox', { name: 'Search for:' });
  fireEvent.change(box, { target: { value: 'docx' } });
  await act(async () => {
    fireEvent.keyDown(box, { key: 'Enter' });
    await Promise.resolve();
  });
  await tick();
  const hub = screen.getByRole('listbox', { name: 'Skills found' });
  fireEvent.click(within(hub).getAllByRole('option')[0] as HTMLElement);
  const add = screen.getByRole('button', { name: 'Add docx from anthropics/skills/skills/docx' });
  add.focus();
  await act(async () => {
    fireEvent.click(add);
    await Promise.resolve();
  });
  await tick();
  return add;
}

const dialog = () => screen.getByRole('dialog', { name: 'Add New Skills - Security Warning' });
const box = (agent: string) =>
  within(dialog()).getByRole<HTMLInputElement>('checkbox', { name: new RegExp(`^${agent}\\b`) });
const button = (name: string) => within(dialog()).getByRole('button', { name });

describe('Install check (#199)', () => {
  it('Add runs ONE consent run for the first free agent; Hermes report and disclaimer as printed', async () => {
    let finish: (c: InstallCheck) => void = () => undefined;
    checkAnswer = () => new Promise<InstallCheck>((r) => (finish = r));
    await addDocx();
    expect(of('skills_install_check')).toEqual([
      { connectionId: 'this-mac', profile: 'coder', identifier: 'anthropics/skills/skills/docx' },
    ]);
    // Focus starts on Cancel; while Hermes checks, Install is unavailable.
    expect(document.activeElement).toBe(button('Cancel'));
    expect(dialog().textContent).toContain(CHECKING_TEXT);
    expect(button('Install').getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      finish(READY);
      await Promise.resolve();
    });
    expect(dialog().querySelector('.skill-install__badge')?.textContent).toBe('CAUTION');
    expect(dialog().querySelector('.skill-install__report')?.textContent).toBe(
      READY.outcome === 'ready' ? READY.report.join('\n') : '',
    );
    const band = within(dialog()).getByRole('note', { name: 'Disclaimer' });
    expect([...band.querySelectorAll('p')].map((p) => p.textContent)).toEqual(
      READY.outcome === 'ready' ? READY.disclaimer : [],
    );
    // No sentence that only repeats the Add button (founder rule).
    expect(screen.queryByText(/click Add/)).toBeNull();
    // Nothing is ticked at the start (#208): Install stays greyed until an agent is ticked.
    expect(button('Install').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(box('coder'));
    expect(button('Install').getAttribute('aria-disabled')).toBeNull();
  });

  it('Install for: nothing ticked; installed greyed + ticked; same name refused; ↑/↓ skip greyed', async () => {
    await addDocx();
    expect(box('coder').checked).toBe(false);
    expect(box('coder').disabled).toBe(false);
    expect(box('tester').checked).toBe(false);
    expect(box('writer').checked).toBe(true);
    expect(box('writer').disabled).toBe(true);
    expect(box('writer').labels?.[0]?.textContent).toBe('writer (installed)');
    expect(box('default').checked).toBe(false);
    expect(box('default').disabled).toBe(true);
    expect(box('default').labels?.[0]?.textContent).toBe(
      'default (has its own \u201cdocx\u201d: Local. Remove that first.)',
    );
    // One Tab stop in the list: ↓ from coder skips default (greyed) to tester.
    expect(box('coder').tabIndex).toBe(0);
    expect(box('tester').tabIndex).toBe(-1);
    box('coder').focus();
    fireEvent.keyDown(box('coder'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(box('tester'));
    expect(box('tester').tabIndex).toBe(0);
    // Ticking and unticking the only box greys Install again; a click then does nothing.
    expect(button('Install').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(box('tester'));
    expect(button('Install').getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(box('tester'));
    expect(button('Install').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button('Install'));
    expect(of('skills_install')).toHaveLength(0);
  });

  it('Esc = Cancel: nothing installed, focus back to Add', async () => {
    const add = await addDocx();
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(add);
    expect(of('skills_install')).toHaveLength(0);
  });

  it('Install: one agent after another, progress per agent, result list, lists read again', async () => {
    const release: Record<string, (r: unknown) => void> = {};
    installAnswer = (profile) => new Promise((resolve) => (release[profile] = resolve));
    await addDocx();
    fireEvent.click(box('coder'));
    fireEvent.click(box('tester'));
    await act(async () => {
      fireEvent.click(button('Install'));
      await Promise.resolve();
    });
    // One at a time: tester waits until coder's run ends.
    expect(of('skills_install').map((a) => a.profile)).toEqual(['coder']);
    expect(dialog().querySelector('.skill-install__progress')?.textContent).toBe(
      'Installing for 1 of 2 agents...',
    );
    expect(box('coder').labels?.[0]?.textContent).toBe('coder: installing\u2026');
    expect(box('tester').labels?.[0]?.textContent).toBe('tester: waiting');
    // While Install runs, Esc and Cancel do nothing.
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    const listsBefore = of('skills_list').length;
    await act(async () => {
      release.coder?.({ outcome: 'installed', message: 'Installed: docx' });
      await Promise.resolve();
    });
    await tick();
    expect(of('skills_install').map((a) => a.profile)).toEqual(['coder', 'tester']);
    await act(async () => {
      // Hermes 1.1.0 exits 0 for "already installed": the bridge says `already`.
      release.tester?.({
        outcome: 'already',
        message: "Warning: 'docx' is already installed at docx\nUse --force to reinstall.",
      });
      await Promise.resolve();
    });
    await tick();
    expect(box('coder').labels?.[0]?.textContent).toBe('coder: installed');
    expect(box('tester').labels?.[0]?.textContent).toBe('tester: skipped: already there');
    expect(dialog().querySelector('.skill-install__progress')?.textContent).toBe('Done.');
    expect(within(dialog()).queryByRole('button', { name: 'Install' })).toBeNull();
    // The window's ✕ is also named Close; the button row's Close is the last one.
    expect(document.activeElement).toBe(
      within(dialog()).getAllByRole('button', { name: 'Close' }).at(-1),
    );
    // Only the agents Install ran for are read again.
    expect(
      of('skills_list')
        .slice(listsBefore)
        .map((a) => a.profile),
    ).toEqual(['coder', 'tester']);
  });

  it("a failed agent shows Hermes's message; the others still run, nothing is rolled back", async () => {
    installAnswer = (profile) =>
      profile === 'coder'
        ? // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          Promise.reject({
            kind: 'exit',
            command: 'hermes -p coder skills install',
            code: 1,
            stdout:
              "\nFetching: anthropics/skills/skills/docx\nError: Could not download 'anthropics/skills/skills/docx'.\nCheck the name with hermes skills search docx and check your internet connection.\n",
            stderr: '',
          })
        : { outcome: 'installed', message: 'Installed: docx' };
    await addDocx();
    fireEvent.click(box('coder'));
    fireEvent.click(box('tester'));
    await act(async () => {
      fireEvent.click(button('Install'));
      await Promise.resolve();
    });
    await tick();
    await tick();
    expect(box('coder').labels?.[0]?.textContent).toBe(
      "coder: failed: Error: Could not download 'anthropics/skills/skills/docx'.",
    );
    expect(box('tester').labels?.[0]?.textContent).toBe('tester: installed');
    expect(of('skills_install').map((a) => a.profile)).toEqual(['coder', 'tester']);
  });

  it('a block during Install shows the no-force line in that row; Error + Hint lines as printed', async () => {
    installAnswer = (profile) =>
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      Promise.reject(
        profile === 'coder'
          ? {
              // Hermes re-scans per agent with --yes: a block offers --force there too.
              kind: 'exit',
              command: 'hermes -p coder skills install --yes',
              code: 1,
              stdout: `\nFetching: x\n${BLOCKED_FORCE.outcome === 'blocked' ? BLOCKED_FORCE.message : ''}\n`,
              stderr: 'WARNING: a library warning\n',
            }
          : {
              // Live Hermes 1.1.0 text (GitHub rate limit), stdout only.
              kind: 'exit',
              command: 'hermes -p tester skills install --yes',
              code: 1,
              stdout:
                "\nFetching: x\nError: Could not download 'x'.\nHint: GitHub API rate limit exhausted (unauthenticated: 60 requests/hour).\nSet GITHUB_TOKEN in your .env or install the gh CLI and run gh auth login to raise the limit to 5,000/hr.\n\n",
              stderr: '',
            },
      );
    await addDocx();
    fireEvent.click(box('coder'));
    fireEvent.click(box('tester'));
    await act(async () => {
      fireEvent.click(button('Install'));
      await Promise.resolve();
    });
    await tick();
    await tick();
    const coder = box('coder').labels?.[0]?.textContent ?? '';
    expect(coder.startsWith('coder: failed: Not installed: the security scan found 1')).toBe(true);
    expect(coder.endsWith(`\n${NO_FORCE_LINE}`)).toBe(true);
    expect(coder).not.toContain('WARNING');
    expect(box('tester').labels?.[0]?.textContent).toBe(
      "tester: failed: Error: Could not download 'x'.\nHint: GitHub API rate limit exhausted (unauthenticated: 60 requests/hour).\nSet GITHUB_TOKEN in your .env or install the gh CLI and run gh auth login to raise the limit to 5,000/hr.",
    );
  });

  it('Alt+I = Install (underlined I); Install for is one named group; after Done free rows grey', async () => {
    await addDocx();
    fireEvent.click(box('coder'));
    const install = button('Install');
    expect(install.querySelector('u')?.textContent).toBe('I');
    expect(install.getAttribute('aria-keyshortcuts')).toBe('Alt+I');
    // One group named "Install for" (the fieldset), not a group inside a group of that name.
    expect(within(dialog()).getAllByRole('group', { name: 'Install for' })).toHaveLength(1);
    // The Skills window's own access keys behind the dialog do not act (Alt+N = Add New page).
    const stray = new KeyboardEvent('keydown', {
      key: 'n',
      code: 'KeyN',
      altKey: true,
      bubbles: true,
    });
    const seen: string[] = [];
    const spy = (e: Event) => seen.push((e as KeyboardEvent).code);
    document.addEventListener('keydown', spy);
    box('coder').dispatchEvent(stray);
    await act(async () => {
      fireEvent.keyDown(box('coder'), { key: 'i', code: 'KeyI', altKey: true });
      await Promise.resolve();
    });
    document.removeEventListener('keydown', spy);
    expect(seen).toEqual([]);
    await tick();
    await tick();
    expect(of('skills_install').map((a) => a.profile)).toEqual(['coder']);
    expect(dialog().querySelector('.skill-install__progress')?.textContent).toBe('Done.');
    // tester could have been ticked: now disabled, and greyed like the other greyed rows.
    expect(box('tester').disabled).toBe(true);
    expect(
      box('tester')
        .closest('.skill-install__agent')
        ?.classList.contains('skill-install__agent--off'),
    ).toBe(true);
  });

  it("Hermes's block: XP error box with its text as is, OK only, and the no-force line", async () => {
    checkAnswer = () => BLOCKED_FORCE;
    const add = await addDocx();
    const box = screen.getByRole('alertdialog', { name: 'Add New Skills' });
    expect(box.textContent).toContain('Hermes did not install \u201cdocx\u201d.');
    expect(box.querySelector('.skill-install__report')?.textContent).toBe(
      BLOCKED_FORCE.outcome === 'blocked' ? BLOCKED_FORCE.report.join('\n') : '',
    );
    expect(box.querySelector('.skill-blocked__hermes')?.textContent).toBe(
      BLOCKED_FORCE.outcome === 'blocked' ? BLOCKED_FORCE.message : '',
    );
    expect(within(box).getByText(NO_FORCE_LINE)).toBeTruthy();
    expect(
      within(box)
        .getAllByRole('button', { name: /./ })
        .map((b) => b.textContent),
    ).toEqual(['', 'OK']);
    expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'OK' }));
    fireEvent.click(within(box).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(add);
    expect(of('skills_install')).toHaveLength(0);
  });

  it('a dangerous block (no --force offered) has no extra line', async () => {
    checkAnswer = () => ({
      outcome: 'blocked',
      report: ['Scan: docx (x/community)  Verdict: DANGEROUS', 'Decision: BLOCKED — Blocked'],
      message:
        "Not installed: the security scan found 2 high-risk pattern(s) in 'x' (listed above). Hermes never installs unverified skills with high-risk findings, even with --force.",
    });
    await addDocx();
    const box = screen.getByRole('alertdialog', { name: 'Add New Skills' });
    expect(box.querySelector('.skill-install__badge')?.textContent).toBe('DANGEROUS');
    expect(within(box).queryByText(NO_FORCE_LINE)).toBeNull();
  });

  it("a failing check opens the XP error box with Hermes's text; nothing installed", async () => {
    checkAnswer = () =>
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      Promise.reject({
        kind: 'exit',
        command: 'hermes -p coder skills install',
        code: 1,
        stdout: "Error: Could not download 'anthropics/skills/skills/docx'.",
        stderr: '',
      });
    await addDocx();
    expect(screen.queryByRole('dialog', { name: /Security Warning/ })).toBeNull();
    expect(screen.getByRole('alertdialog').textContent).toContain('Could not download');
    expect(of('skills_install')).toHaveLength(0);
  });

  it('the app never passes --force: every install call sends only agent + identifier', async () => {
    await addDocx();
    fireEvent.click(box('coder'));
    fireEvent.click(box('tester'));
    await act(async () => {
      fireEvent.click(button('Install'));
      await Promise.resolve();
    });
    await tick();
    await tick();
    const installs = calls.filter((c) => c.cmd.startsWith('skills_install'));
    expect(installs.length).toBe(3);
    for (const c of installs) {
      expect(Object.keys(c.args).sort()).toEqual(['connectionId', 'identifier', 'profile']);
    }
    expect(JSON.stringify(calls)).not.toContain('--force');
    expect(JSON.stringify(calls)).not.toMatch(/"force"/);
  });
});

describe('installModel', () => {
  const lists = (profile: string) =>
    profile === 'gone'
      ? { status: 'error' as const, error: new Error('x') }
      : profile === 'later'
        ? { status: 'loading' as const }
        : { status: 'ready' as const, skills: LISTS[profile] ?? [] };

  it('rows by name: same hub source = installed, any other source = refused', () => {
    const rows = agentRows(DOCX, ['coder', 'default', 'writer', 'gone', 'later'], lists);
    expect(rows.map((r) => r.state)).toEqual(['free', 'clash', 'installed', 'unknown', 'checking']);
    expect(rows.map((r) => rowNote(r, 'docx'))).toEqual([
      '',
      '(has its own \u201cdocx\u201d: Local. Remove that first.)',
      '(installed)',
      '(could not check)',
      '(checking\u2026)',
    ]);
    // A built-in of the same name (hub over bundled shadows it silently in Hermes): refused.
    const builtin = agentRows({ ...DOCX, name: 'humanizer' }, ['coder'], lists);
    expect(builtin[0]?.state).toBe('clash');
    // An official skill lists under its category (live: `communication/one-three-one-rule`).
    const official = { ...DOCX, name: 'one-three-one-rule', source: 'official', trust: 'builtin' };
    const has = () => ({
      status: 'ready' as const,
      skills: [skill('one-three-one-rule', 'official', 'communication')],
    });
    expect(agentRows(official, ['coder'], has)[0]?.state).toBe('installed');
  });

  it('the consent run goes to the first agent A to Z that may get it', () => {
    expect(checkAgent(agentRows(DOCX, ['coder', 'default', 'tester', 'writer'], lists))).toBe(
      'coder',
    );
    expect(checkAgent(agentRows(DOCX, ['default', 'tester', 'writer'], lists))).toBe('tester');
    expect(checkAgent(agentRows(DOCX, ['default', 'writer'], lists))).toBeNull();
  });

  it("failure text: Hermes's own sentence (+ its Hint lines), stdout before stderr", () => {
    const exit = (stdout: string, stderr = '') =>
      new HermesError({ kind: 'exit', command: 'hermes x', code: 1, stdout, stderr });
    expect(
      failureMessage(exit("\nFetching: x\nError: Could not download 'x'.\nCheck the name.")),
    ).toBe("Error: Could not download 'x'.");
    expect(
      failureMessage(exit("Error: Could not download 'x'.\nHint: limit.\nSet a token.\n\nmore\n")),
    ).toBe("Error: Could not download 'x'.\nHint: limit.\nSet a token.");
    // A warning on stderr never hides the sentence on stdout.
    expect(failureMessage(exit('Not installed: revoked\n', 'UserWarning: x\n'))).toBe(
      'Not installed: revoked',
    );
    expect(failureMessage(exit('', 'Error: on stderr\n'))).toBe('Error: on stderr');
    expect(failureMessage(exit('', 'Traceback (most recent call last):\n'))).toBe(
      'Traceback (most recent call last):',
    );
    expect(failureMessage(new Error('boom'))).toBe('Error: boom');
    expect(resultText({ agent: 'a', state: 'failed', message: '… Re-run with --force …' })).toBe(
      `failed: … Re-run with --force …\n${NO_FORCE_LINE}`,
    );
    expect(offersForce('… Re-run with --force to install anyway. …')).toBe(true);
    expect(offersForce('… even with --force.')).toBe(false);
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { useWindowManager } from '../../wm/context';
import { LAYOUT_KEY, LAYOUT_VERSION, type SavedLayout } from '../../wm/desktopLayout';
import { WindowManager } from '../../wm/WindowManager';
import { apps } from '../registry';

const desktop = globalThis as { isTauri?: boolean };

afterEach(() => {
  cleanup();
  clearMocks();
  delete desktop.isTauri;
});

/** Tauri rejects with the Rust error value as is (an object or a string), not an Error. */
function reject(value: unknown) {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

// Made-up profiles, paths and titles only.
const coderProject = (id: string, name: string, primary: string) => ({
  profile: 'coder',
  id,
  slug: name,
  name,
  primary,
  folders: [primary],
});

const chat = (
  id: string,
  title: string,
  folder: string | null,
  source: string,
  pinned = false,
) => ({
  profile: 'coder',
  id,
  title,
  source,
  cwd: folder ?? '/Users/someone',
  gitRepoRoot: null,
  lastActive: 1798500000,
  startedAt: 1798400000,
  pinned,
  compressed: false,
  projectId: folder ? 'p' : null,
  folder,
});

const SNAPSHOT: ProjectsSnapshot = {
  folders: [
    {
      key: '/w/bakery',
      name: 'bakery-site',
      path: '/w/bakery',
      alsoCalled: [],
      sameName: false,
      projects: [coderProject('p_1', 'bakery-site', '/w/bakery')],
    },
    {
      key: '/w/lab',
      name: 'home-lab',
      path: '/w/lab',
      alsoCalled: [],
      sameName: false,
      projects: [coderProject('p_2', 'home-lab', '/w/lab')],
    },
  ],
  chats: [
    chat('s-fix', 'Fix the menu', '/w/bakery', 'cli'),
    chat('s-pin', 'Price list', '/w/bakery', 'local', true),
    chat('s-hole', 'Pi-hole on the old laptop', '/w/lab', 'cli'),
    chat('s-tg', 'Regex for postcodes', null, 'telegram'),
    chat('s-acp', 'What is ACP?', null, 'local'),
    { ...chat('s-other', 'Not coder’s', null, 'cli'), profile: 'writer' },
  ],
  errors: [],
};

interface Bridge {
  snapshot?: ProjectsSnapshot;
  failProjects?: unknown;
  failNew?: unknown;
  /** coder's model in `hermes profile list` (`—` = none shown). */
  model?: string;
}

function fakeBridge(state: Bridge) {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
    switch (cmd) {
      case 'projects':
        return state.failProjects ? reject(state.failProjects) : (state.snapshot ?? SNAPSHOT);
      case 'profile_list':
        return [
          { name: 'coder', model: state.model ?? '—', gateway: 'stopped', active: true },
          { name: 'writer', model: 'other-model', gateway: 'stopped', active: false },
        ];
      case 'acp_new_session':
        return state.failNew ? reject(state.failNew) : 'sess-new-1';
      case 'plugin:path|resolve_directory':
        return '/Users/someone';
      case 'session_pin':
      case 'session_rename':
        return 'ok\n';
      default:
        return null;
    }
  });
  return calls;
}

function OpenAgent() {
  const { openApp } = useWindowManager();
  useEffect(
    () =>
      openApp('agent', {
        title: 'coder',
        key: 'this-mac/coder',
        params: { profile: 'coder', model: 'claude-sonnet-5' },
      }),
    [openApp],
  );
  return null;
}

/** As on the desktop: one shared projects store above the windows. */
function renderDesktop() {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <OpenAgent />
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
}

async function renderAgent() {
  renderDesktop();
  const win = screen.getAllByRole('region', { name: 'coder' })[0] as HTMLElement;
  await within(win).findByText('Fix the menu');
  return win;
}

/** Header text plus its tooltip (the count lives in `data-tip`, as in the Explorer groups). */
const groupTitles = (win: HTMLElement) =>
  [...win.querySelectorAll('.agent-window__group-title')].map(
    (h) => `${h.textContent} · ${h.getAttribute('data-tip')}`,
  );

const row = (win: HTMLElement, title: string) =>
  within(win).getByText(title).closest('button') as HTMLButtonElement;

describe('agent window', () => {
  it('shows only this agent’s chats grouped by project, Pinned and No project', async () => {
    fakeBridge({});
    const win = await renderAgent();
    expect(groupTitles(win)).toEqual([
      'Pinned · 1 chat',
      'bakery-site · 1 chat',
      'home-lab · 1 chat',
      'No project · 2 chats',
    ]);
    expect(within(win).queryByText('Not coder’s')).toBeNull();
    expect(within(win).getByText('claude-sonnet-5 · Hermes profile “coder”')).toBeTruthy();
    expect(within(win).getByRole('status').textContent).toBe(
      '5 chats · double-click a chat to open it in its own window',
    );
  });

  it('the project filter narrows the list to one group', async () => {
    fakeBridge({});
    const win = await renderAgent();
    const show = within(win).getByLabelText<HTMLSelectElement>('Show');
    expect([...show.options].map((o) => o.textContent)).toEqual([
      'All projects',
      'bakery-site (2)',
      'home-lab (1)',
      'No project (2)',
    ]);
    fireEvent.change(show, { target: { value: '1' } });
    expect(groupTitles(win)).toEqual(['bakery-site · 2 chats']);
    expect(within(win).queryByText('Regex for postcodes')).toBeNull();
    fireEvent.change(show, { target: { value: '3' } });
    expect(groupTitles(win)).toEqual(['No project · 2 chats']);
  });

  it('New chat calls session/new in the project folder and opens its chat window', async () => {
    const calls = fakeBridge({});
    const win = await renderAgent();
    fireEvent.click(within(win).getByRole('button', { name: 'New chat menu' }));
    const menu = within(win).getByRole('menu', { name: 'New chat' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['New chat (no project)', 'New chat in bakery-site', 'New chat in home-lab']);
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: 'New chat in home-lab' }));
      await Promise.resolve();
    });
    const created = await screen.findAllByRole('region', { name: 'New chat · coder' });
    expect(created).toHaveLength(1);
    expect(calls.find((c) => c.cmd === 'acp_new_session')?.args).toEqual({
      connectionId: 'this-mac',
      profile: 'coder',
      cwd: '/w/lab',
    });
    // A new chat has nothing to replay: no session/load.
    expect(within(created[0] as HTMLElement).getByText('home-lab · new chat')).toBeTruthy();
    expect(calls.some((c) => c.cmd === 'acp_load_session')).toBe(false);
  });

  it('New chat without a project starts in the home folder', async () => {
    const calls = fakeBridge({});
    const win = await renderAgent();
    fireEvent.click(within(win).getByRole('button', { name: 'New chat menu' }));
    fireEvent.click(within(win).getByRole('menuitem', { name: 'New chat (no project)' }));
    await screen.findAllByRole('region', { name: 'New chat · coder' });
    expect(calls.find((c) => c.cmd === 'acp_new_session')?.args.cwd).toBe('/Users/someone');
  });

  it('double-click (or Enter) on a chat opens its own chat window, once per chat', async () => {
    const calls = fakeBridge({});
    const win = await renderAgent();
    fireEvent.doubleClick(row(win, 'Fix the menu'));
    const chatWin = screen.getAllByRole('region', { name: 'Fix the menu · coder' });
    expect(chatWin).toHaveLength(1);
    expect(
      within(chatWin[0] as HTMLElement).getByText('bakery-site · started in cli'),
    ).toBeTruthy();
    fireEvent.doubleClick(row(win, 'Fix the menu'));
    expect(screen.getAllByRole('region', { name: 'Fix the menu · coder' })).toHaveLength(1);
    fireEvent.keyDown(row(win, 'What is ACP?'), { key: 'Enter' });
    expect(screen.getAllByRole('region', { name: 'What is ACP? · coder' })).toHaveLength(1);
    // Each window replays its own chat, one after another on the agent's process, the window
    // in front first (#82).
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(calls.filter((c) => c.cmd === 'acp_load_session').map((c) => c.args.sessionId)).toEqual([
      's-acp',
      's-fix',
    ]);
    // Never a chat pane inside the agent window.
    expect(within(win).queryByRole('log')).toBeNull();
  });

  it('marks chats Hermes was not seen to resume, without hiding them', async () => {
    fakeBridge({});
    const win = await renderAgent();
    const telegram = row(win, 'Regex for postcodes');
    expect(telegram.classList.contains('agent-window__chat--unchecked')).toBe(true);
    expect(telegram.getAttribute('data-tip')).toMatch(
      /^Regex for postcodes\nNot checked: Hermes may not resume telegram chats/,
    );
    const acp = row(win, 'What is ACP?');
    expect(acp.classList.contains('agent-window__chat--unchecked')).toBe(false);
    // The full title as tooltip (long titles are cut with an ellipsis).
    expect(acp.getAttribute('data-tip')).toBe('What is ACP?');
    // Selected, the reason shows in the status bar too (keyboard users never hover).
    const status = within(win).getByRole('status');
    fireEvent.focus(telegram);
    expect(status.textContent).toMatch(/^Not checked: Hermes may not resume telegram chats/);
    // One line, cut with an ellipsis (#48): the full note is the tooltip.
    expect(status.getAttribute('data-tip')).toBe(status.textContent);
    fireEvent.focus(acp);
    expect(status.textContent).toBe('5 chats · double-click a chat to open it in its own window');
  });

  it('the New chat menu: first item focused, arrows move, Esc and outside click close it', async () => {
    fakeBridge({});
    const win = await renderAgent();
    const button = within(win).getByRole('button', { name: 'New chat menu' });
    fireEvent.click(button);
    // Scoped to the menu: the menu bar's File is a menuitem too (#62).
    const items = within(within(win).getByRole('menu', { name: 'New chat' })).getAllByRole(
      'menuitem',
    );
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1] as HTMLElement, { key: 'ArrowUp' });
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[2]);
    // Esc closes it and gives focus back to the button.
    fireEvent.keyDown(items[2] as HTMLElement, { key: 'Escape' });
    expect(within(win).queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    // A press outside closes it; one inside does not.
    fireEvent.click(button);
    fireEvent.pointerDown(
      within(within(win).getByRole('menu')).getAllByRole('menuitem')[1] as HTMLElement,
    );
    expect(within(win).getByRole('menu')).toBeTruthy();
    fireEvent.pointerDown(row(win, 'Fix the menu'));
    expect(within(win).queryByRole('menu')).toBeNull();
  });

  it('toolbar (#64): New chat is a split button, its main part starts a chat without a project', async () => {
    const calls = fakeBridge({});
    const win = await renderAgent();
    const bar = within(win).getByRole('toolbar', { name: 'Standard Buttons' });
    const main = within(bar).getByRole('button', { name: 'New chat' });
    expect(main.querySelector('img')).not.toBeNull();
    expect(within(win).queryByRole('button', { name: 'Refresh' })).toBeNull();
    // The Show filter sits inside the toolbar band (fix 5).
    expect(within(bar).getByRole('combobox', { name: 'Show' })).toBeTruthy();
    fireEvent.click(main);
    await screen.findAllByRole('region', { name: 'New chat · coder' });
    expect(calls.find((c) => c.cmd === 'acp_new_session')?.args.cwd).toBe('/Users/someone');
  });

  it('Refresh moved to View (F5), and F5 reads Hermes again', async () => {
    const calls = fakeBridge({});
    const win = await renderAgent();
    await act(() => new Promise((r) => setTimeout(r, 0)));
    const before = calls.filter((c) => c.cmd === 'projects').length;
    fireEvent.click(within(win).getByRole('menuitem', { name: 'View' }));
    const refresh = within(win).getByRole('menuitem', { name: 'Refresh' });
    expect(refresh.getAttribute('aria-keyshortcuts')).toBe('F5');
    fireEvent.click(refresh);
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(calls.filter((c) => c.cmd === 'projects').length).toBe(before + 1);
    fireEvent.keyDown(row(win, 'Fix the menu'), { key: 'F5' });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(calls.filter((c) => c.cmd === 'projects').length).toBe(before + 2);
  });

  it('reads the desktop’s shared projects: no second load when the window opens', async () => {
    const calls = fakeBridge({});
    await renderAgent();
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(calls.filter((c) => c.cmd === 'projects')).toHaveLength(1);
  });

  it('Pin/Unpin and Rename are in a chat’s right-click menu, not the toolbar', async () => {
    fakeBridge({});
    const win = await renderAgent();
    expect(within(win).queryByRole('button', { name: 'Pin' })).toBeNull();
    expect(within(win).queryByRole('button', { name: 'Rename…' })).toBeNull();
    fireEvent.contextMenu(row(win, 'Fix the menu'), { clientX: 40, clientY: 60 });
    const menu = within(win).getByRole('menu', { name: 'Fix the menu' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((m) => m.textContent)).toEqual(['Pin', 'Rename…']);
    expect(document.activeElement).toBe(items[0]);
    // Right-click selects the row, as in XP.
    expect(row(win, 'Fix the menu').classList.contains('agent-window__chat--selected')).toBe(true);
    // A pinned chat offers Unpin.
    fireEvent.pointerDown(document.body);
    fireEvent.contextMenu(row(win, 'Price list'), { clientX: 40, clientY: 80 });
    expect(
      within(within(win).getByRole('menu', { name: 'Price list' }))
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['Unpin', 'Rename…']);
  });

  it('the chat menu: Shift+F10 or the context-menu key opens it, Esc and outside click close it', async () => {
    fakeBridge({});
    const win = await renderAgent();
    const fix = row(win, 'Fix the menu');
    fix.focus();
    fireEvent.keyDown(fix, { key: 'F10', shiftKey: true });
    const items = within(within(win).getByRole('menu', { name: 'Fix the menu' })).getAllByRole(
      'menuitem',
    );
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    // Esc closes it and gives focus back to the chat.
    fireEvent.keyDown(items[1] as HTMLElement, { key: 'Escape' });
    expect(within(win).queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(fix);
    // F10 alone does nothing; the context-menu key opens it.
    fireEvent.keyDown(fix, { key: 'F10' });
    expect(within(win).queryByRole('menu')).toBeNull();
    fireEvent.keyDown(fix, { key: 'ContextMenu' });
    const menu = within(win).getByRole('menu', { name: 'Fix the menu' });
    // A press inside keeps it, one outside closes it.
    fireEvent.pointerDown(within(menu).getAllByRole('menuitem')[1] as HTMLElement);
    expect(within(win).getByRole('menu')).toBeTruthy();
    fireEvent.pointerDown(row(win, 'Price list'));
    expect(within(win).queryByRole('menu')).toBeNull();
  });

  it('Pin and Rename run Hermes’s commands for the right-clicked chat, then read again', async () => {
    const calls = fakeBridge({});
    const win = await renderAgent();
    fireEvent.contextMenu(row(win, 'Fix the menu'), { clientX: 40, clientY: 60 });
    await act(async () => {
      fireEvent.click(within(win).getByRole('menuitem', { name: 'Pin' }));
      await Promise.resolve();
    });
    expect(within(win).queryByRole('menu')).toBeNull();
    expect(calls.find((c) => c.cmd === 'session_pin')?.args).toEqual({
      connectionId: 'this-mac',
      profile: 'coder',
      sessionId: 's-fix',
      pinned: true,
    });

    fireEvent.contextMenu(row(win, 'Price list'), { clientX: 40, clientY: 80 });
    fireEvent.click(within(win).getByRole('menuitem', { name: 'Rename…' }));
    const input = within(win).getByLabelText('New title');
    fireEvent.change(input, { target: { value: '-Prices 2027' } });
    await act(async () => {
      fireEvent.click(within(win).getByRole('button', { name: 'OK' }));
      await Promise.resolve();
    });
    expect(calls.find((c) => c.cmd === 'session_rename')?.args).toEqual({
      connectionId: 'this-mac',
      profile: 'coder',
      sessionId: 's-pin',
      title: '-Prices 2027',
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(calls.filter((c) => c.cmd === 'projects').length).toBeGreaterThanOrEqual(3);
  });

  it('Hermes failures go to the error dialog as Hermes wrote them', async () => {
    fakeBridge({
      snapshot: {
        ...SNAPSHOT,
        errors: [
          {
            profile: 'coder',
            error: {
              kind: 'exit',
              command: 'hermes sessions export',
              code: 1,
              stdout: 'Error: export is over sessions.max_export_messages\n',
              stderr: '',
            },
          },
        ],
      },
      failNew: {
        kind: 'acp',
        command: 'session/new',
        message: 'Hermes refused',
        output: '{"code":-32603}',
      },
    });
    const win = await renderAgent();
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Error: export is over sessions.max_export_messages');
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    fireEvent.click(within(win).getByRole('button', { name: 'New chat menu' }));
    fireEvent.click(within(win).getByRole('menuitem', { name: 'New chat in bakery-site' }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('Hermes refused');
    expect(screen.queryAllByRole('region', { name: 'New chat · coder' })).toHaveLength(0);
  });

  it('a failed read shows the dialog and an empty window', async () => {
    fakeBridge({
      failProjects: {
        kind: 'exit',
        command: 'hermes profile list',
        code: 1,
        stdout: '',
        stderr: 'Error: profiles directory is not readable\n',
      },
    });
    renderDesktop();
    expect((await screen.findByRole('alertdialog')).textContent).toContain(
      'Error: profiles directory is not readable',
    );
  });

  it('restore (#82): the model is not saved; a restored window shows the one Hermes reports now', async () => {
    const state: Bridge = { model: 'claude-sonnet-5' };
    fakeBridge(state);
    const desktopWith = (children: ReactNode) => (
      <ErrorDialogProvider>
        <ProjectsProvider>
          <WindowManager apps={apps} persist>
            {children}
          </WindowManager>
        </ProjectsProvider>
      </ErrorDialogProvider>
    );
    const first = render(desktopWith(<OpenAgent />));
    const detail = () =>
      screen.getByRole('region', { name: 'coder' }).querySelector('.agent-window__detail')
        ?.textContent;
    expect(detail()).toBe('claude-sonnet-5 · Hermes profile “coder”');
    // Quit: the saved window keeps the profile, not the model it showed.
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null') as SavedLayout;
    expect(saved.windows.map((w) => w.params)).toEqual([{ profile: 'coder' }]);
    first.unmount();
    // The model changes outside the app (e.g. `hermes config set`), then the next start.
    state.model = 'gpt-6-mini';
    render(desktopWith(null));
    await waitFor(() => expect(detail()).toBe('gpt-6-mini · Hermes profile “coder”'));
  });

  it('restore (#82): a model Hermes does not report is not shown', async () => {
    fakeBridge({ model: '—' });
    localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({
        v: LAYOUT_VERSION,
        windows: [
          {
            appId: 'agent',
            title: 'coder',
            key: 'this-mac/coder',
            params: { profile: 'coder' },
            rect: { x: 10, y: 10, width: 600, height: 420 },
            minimized: false,
            maximized: false,
            z: 1,
          },
        ],
        active: 0,
      } satisfies SavedLayout),
    );
    render(
      <ErrorDialogProvider>
        <ProjectsProvider>
          <WindowManager apps={apps} persist />
        </ProjectsProvider>
      </ErrorDialogProvider>,
    );
    const win = screen.getByRole('region', { name: 'coder' });
    await within(win).findByText('Fix the menu');
    expect(win.querySelector('.agent-window__detail')?.textContent).toBe('Hermes profile “coder”');
  });
});

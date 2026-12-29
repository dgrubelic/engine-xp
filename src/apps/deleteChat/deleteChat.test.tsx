import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AcpEvent, AcpPayload } from '../../hermes/acp';
import { THIS_MAC } from '../../hermes/bridge';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { Chat, ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { useWindowManager } from '../../wm/context';
import { WindowManager } from '../../wm/WindowManager';
import { MY_COMPUTER_APP } from '../MyComputer';
import { apps } from '../registry';
import { isDeleteKey } from './deleteChatContext';
import { DeleteChatProvider } from './DeleteChatProvider';
import { busyText, compressedText, confirmLines } from './deleteChatText';

const desktop = globalThis as { isTauri?: boolean };

const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));
const settle = async () => {
  for (let i = 0; i < 5; i++) await tick();
};

afterEach(async () => {
  cleanup();
  await tick(); // closed windows send session/close before the mocks go
  clearMocks();
  delete desktop.isTauri;
});

/** Tauri rejects with the Rust error value as is (an object or a string), not an Error. */
function reject(value: unknown) {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

// Made-up profiles, paths and titles only.
const chat = (id: string, title: string | null, pinned = false): Chat => ({
  profile: 'coder',
  id,
  title,
  source: 'cli',
  cwd: '/Users/someone',
  gitRepoRoot: null,
  lastActive: 1798500000,
  startedAt: 1798400000,
  pinned,
  compressed: false,
  projectId: null,
  folder: null,
});

function snapshot(): ProjectsSnapshot {
  return {
    folders: [],
    chats: [chat('s-fix', 'Fix login bug'), chat('s-pin', 'Price list', true)],
    errors: [],
  };
}

interface Call {
  cmd: string;
  args: Record<string, unknown>;
}

/** The desktop app's commands. `session_delete` removes the chat from the next `projects`
 * read, unless `refuse` is set (then Hermes's refusal comes back). */
function fakeBridge(opts: { refuse?: unknown; chats?: Chat[] } = {}) {
  const calls: Call[] = [];
  const state = snapshot();
  if (opts.chats) state.chats = opts.chats;
  desktop.isTauri = true;
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args: a });
      switch (cmd) {
        case 'projects':
          return structuredClone(state);
        case 'session_delete':
          if (opts.refuse) return reject(opts.refuse);
          state.chats = state.chats.filter((c) => c.id !== a.sessionId);
          return `Deleted session '${String(a.sessionId)}'.\n`;
        case 'acp_prompt':
          return new Promise(() => {}); // a turn that keeps running
        case 'acp_load_session':
          return {};
        case 'connections':
          return [
            {
              id: 'this-mac',
              name: 'This Mac',
              hermesPath: '/Users/someone/.local/bin/hermes',
              pathSource: 'probed',
              version: 'Hermes Agent v1.1.0',
            },
          ];
        case 'plugin:path|resolve_directory':
          return '/Users/someone';
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
  return calls;
}

const deletes = (calls: Call[]) => calls.filter((c) => c.cmd === 'session_delete');
const reads = (calls: Call[]) => calls.filter((c) => c.cmd === 'projects').length;

function Open({ app }: { app: 'agent' | 'my-computer' }) {
  const { openApp } = useWindowManager();
  useEffect(() => {
    if (app === 'agent') {
      openApp('agent', {
        title: 'coder',
        key: 'this-mac/coder',
        params: { profile: 'coder', model: 'm' },
      });
    } else openApp(MY_COMPUTER_APP);
  }, [openApp, app]);
  return null;
}

/** As on the desktop: errors, projects, Delete, then the windows. */
async function renderDesktop(app: 'agent' | 'my-computer' = 'agent') {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <DeleteChatProvider>
          <WindowManager apps={apps}>
            <Open app={app} />
          </WindowManager>
        </DeleteChatProvider>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
  const name = app === 'agent' ? 'coder' : 'My Computer';
  const win = screen.getAllByRole('region', { name })[0] as HTMLElement;
  await within(win).findByText('Fix login bug');
  return win;
}

const row = (win: HTMLElement, title: string) =>
  within(win).getByText(title).closest('button') as HTMLButtonElement;

const confirm = () => screen.getByRole('alertdialog', { name: 'Confirm Chat Delete' });
const noConfirm = () => screen.queryByRole('alertdialog', { name: 'Confirm Chat Delete' });

/** Right-click › Delete on a row of the agent window. */
function menuDelete(win: HTMLElement, title: string) {
  fireEvent.contextMenu(row(win, title), { clientX: 40, clientY: 60 });
  const menu = within(win).getByRole('menu');
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
}

describe('Delete chat (#131)', () => {
  it('Delete sits after a line under Pin and Rename… in the agent window’s chat menu', async () => {
    fakeBridge();
    const win = await renderDesktop();
    fireEvent.contextMenu(row(win, 'Fix login bug'), { clientX: 40, clientY: 60 });
    const menu = within(win).getByRole('menu');
    const items = [...menu.querySelectorAll('[role^="menuitem"]')].map((m) => m.textContent);
    expect(items).toEqual(['Pin', 'Rename…', 'Delete']);
    expect(menu.querySelector('.desktop-menu__separator, [role="separator"]')).not.toBeNull();
  });

  it('the dialog names chat and agent, says it cannot be undone, and focuses No', async () => {
    fakeBridge();
    const win = await renderDesktop();
    menuDelete(win, 'Fix login bug');
    const dialog = confirm();
    expect(dialog.textContent).toContain(
      "Are you sure you want to permanently delete the chat 'Fix login bug' with the agent 'coder'?",
    );
    expect(dialog.textContent).toContain('This cannot be undone.');
    expect(dialog.textContent).not.toContain('pinned');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'No' }));
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      '', // the title bar's Close
      'Yes',
      'No',
    ]);
  });

  it('a pinned chat gets "This chat is pinned."', async () => {
    fakeBridge();
    const win = await renderDesktop();
    menuDelete(win, 'Price list');
    expect(confirm().textContent).toContain('This chat is pinned.');
  });

  it('Esc, Enter, No and the Close box cancel: Hermes is never called', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop();
    const ways: ((d: HTMLElement) => void)[] = [
      (d) => fireEvent.keyDown(document.activeElement ?? d, { key: 'Escape' }),
      (d) => fireEvent.keyDown(document.activeElement ?? d, { key: 'Enter' }), // on No
      (d) => fireEvent.keyDown(d, { key: 'Enter' }), // on the dialog box itself
      (d) => fireEvent.click(within(d).getByRole('button', { name: 'No' })),
      (d) => fireEvent.click(within(d).getByRole('button', { name: 'Close' })),
    ];
    for (const way of ways) {
      menuDelete(win, 'Fix login bug');
      way(confirm());
      expect(noConfirm()).toBeNull();
      await settle();
    }
    expect(deletes(calls)).toHaveLength(0);
    expect(within(win).getByText('Fix login bug')).toBeTruthy();
  });

  it('Yes deletes exactly once with the id as an argument, then every list reads again', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop();
    const before = reads(calls);
    menuDelete(win, 'Fix login bug');
    const yes = within(confirm()).getByRole('button', { name: 'Yes' });
    fireEvent.click(yes);
    fireEvent.click(yes); // a double click, or a click on the closing dialog
    await settle();
    expect(deletes(calls)).toEqual([
      {
        cmd: 'session_delete',
        args: { connectionId: THIS_MAC, profile: 'coder', sessionId: 's-fix' },
      },
    ]);
    expect(reads(calls)).toBe(before + 1);
    expect(within(win).queryByText('Fix login bug')).toBeNull();
    expect(within(win).getByText('Price list')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('Enter on a focused Yes deletes once', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop();
    menuDelete(win, 'Fix login bug');
    const yes = within(confirm()).getByRole('button', { name: 'Yes' });
    fireEvent.keyDown(confirm(), { key: 'Tab', shiftKey: true }); // No -> Yes
    expect(document.activeElement).toBe(yes);
    fireEvent.keyDown(yes, { key: 'Enter' });
    await settle();
    expect(deletes(calls)).toHaveLength(1);
  });

  it('the Delete key (and ⌘⌫) on a selected chat opens the same dialog', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop();
    fireEvent.keyDown(row(win, 'Fix login bug'), { key: 'Delete' });
    expect(confirm().textContent).toContain("'Fix login bug'");
    fireEvent.keyDown(confirm(), { key: 'Escape' });
    fireEvent.keyDown(row(win, 'Fix login bug'), { key: 'Backspace', metaKey: true });
    expect(confirm()).toBeTruthy();
    fireEvent.keyDown(confirm(), { key: 'Escape' });
    // Plain ⌫ is not Delete.
    fireEvent.keyDown(row(win, 'Fix login bug'), { key: 'Backspace' });
    expect(noConfirm()).toBeNull();
    await settle();
    expect(deletes(calls)).toHaveLength(0);
  });

  it('Hermes’s refusal is shown word for word, and the lists still read again', async () => {
    const refusal =
      "Cannot delete session 's-fix': it has a queued or running turn. Wait for it to finish (or stop it), then retry.\n";
    const calls = fakeBridge({
      refuse: {
        kind: 'exit',
        command: 'hermes sessions delete',
        code: 1,
        stdout: refusal,
        stderr: '',
      },
    });
    const win = await renderDesktop();
    const before = reads(calls);
    menuDelete(win, 'Fix login bug');
    fireEvent.click(within(confirm()).getByRole('button', { name: 'Yes' }));
    const box = await screen.findByRole('alertdialog', { name: 'Error Deleting Chat' });
    expect(within(box).getByTestId('hermes-text').textContent).toBe(refusal);
    await settle();
    expect(deletes(calls)).toHaveLength(1);
    expect(reads(calls)).toBe(before + 1);
    expect(within(win).getByText('Fix login bug')).toBeTruthy();
  });

  it('an open idle chat: the dialog says so, Yes closes its window first, then deletes', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop();
    fireEvent.doubleClick(row(win, 'Fix login bug'));
    await settle();
    expect(screen.getByRole('region', { name: 'Fix login bug - coder' })).toBeTruthy();
    menuDelete(win, 'Fix login bug');
    expect(confirm().textContent).toContain('Its window will be closed.');
    fireEvent.click(within(confirm()).getByRole('button', { name: 'Yes' }));
    await settle();
    expect(screen.queryByRole('region', { name: 'Fix login bug - coder' })).toBeNull();
    const order = calls
      .map((c) => c.cmd)
      .filter((c) => c === 'acp_close_session' || c === 'session_delete');
    expect(order).toEqual(['acp_close_session', 'session_delete']);
  });

  it('a running turn: the XP error box, the window stays, no Hermes call', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop();
    fireEvent.doubleClick(row(win, 'Fix login bug'));
    await settle();
    const chatWin = screen.getByRole('region', { name: 'Fix login bug - coder' });
    fireEvent.change(within(chatWin).getByRole('textbox', { name: 'Message coder' }), {
      target: { value: 'hi' },
    });
    fireEvent.click(within(chatWin).getByRole('button', { name: 'Send' }));
    await settle();
    menuDelete(win, 'Fix login bug');
    expect(noConfirm()).toBeNull();
    const box = screen.getByRole('alertdialog', { name: 'Error Deleting Chat' });
    expect(box.textContent).toContain(busyText(chat('s-fix', 'Fix login bug')));
    await settle();
    expect(deletes(calls)).toHaveLength(0);
    expect(calls.some((c) => c.cmd === 'acp_close_session')).toBe(false);
    expect(screen.getByRole('region', { name: 'Fix login bug - coder' })).toBeTruthy();
  });

  it('a pending approval counts as working too', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop();
    fireEvent.doubleClick(row(win, 'Fix login bug'));
    await settle();
    const ask: AcpEvent = {
      type: 'permission_request',
      generation: 1,
      requestId: 0,
      sessionId: 's-fix',
      toolCall: { title: 'patch: a.ts' },
      options: [{ optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' }],
    };
    await act(async () => {
      await emit('acp', {
        connectionId: THIS_MAC,
        profile: 'coder',
        event: ask,
      } satisfies AcpPayload);
    });
    fireEvent.keyDown(row(win, 'Fix login bug'), { key: 'Delete' });
    expect(noConfirm()).toBeNull();
    expect(screen.getByRole('alertdialog', { name: 'Error Deleting Chat' })).toBeTruthy();
    await settle();
    expect(deletes(calls)).toHaveLength(0);
  });

  it('the chat window’s File menu has Delete, which asks the same way', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop();
    fireEvent.doubleClick(row(win, 'Price list'));
    await settle();
    const chatWin = screen.getByRole('region', { name: 'Price list - coder' });
    fireEvent.click(within(chatWin).getByRole('menuitem', { name: 'File' }));
    const menu = within(chatWin).getByRole('menu');
    expect([...menu.querySelectorAll('[role^="menuitem"]')].map((m) => m.textContent)).toEqual([
      'Delete',
      'Close',
    ]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    expect(confirm().textContent).toContain('This chat is pinned.');
    expect(confirm().textContent).toContain('Its window will be closed.');
    fireEvent.click(within(confirm()).getByRole('button', { name: 'Yes' }));
    await settle();
    expect(deletes(calls).map((c) => c.args.sessionId)).toEqual(['s-pin']);
    expect(screen.queryByRole('region', { name: 'Price list - coder' })).toBeNull();
  });

  it('My Computer rows: Open and Delete in the right-click menu, and the Delete key', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop('my-computer');
    fireEvent.contextMenu(row(win, 'Fix login bug'), { clientX: 40, clientY: 60 });
    const menu = within(win).getByRole('menu');
    expect([...menu.querySelectorAll('[role^="menuitem"]')].map((m) => m.textContent)).toEqual([
      'Open',
      'Delete',
    ]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    expect(confirm().textContent).toContain("'Fix login bug' with the agent 'coder'");
    fireEvent.keyDown(confirm(), { key: 'Escape' });
    fireEvent.keyDown(row(win, 'Price list'), { key: 'Delete' });
    fireEvent.click(within(confirm()).getByRole('button', { name: 'Yes' }));
    await settle();
    expect(deletes(calls).map((c) => c.args.sessionId)).toEqual(['s-pin']);
    expect(within(win).queryByText('Price list')).toBeNull();
  });

  it('a compressed chat: the XP error box instead of the dialog, no Hermes call', async () => {
    const old = { ...chat('s-old', 'Old notes'), compressed: true };
    const calls = fakeBridge({ chats: [...snapshot().chats, old] });
    const win = await renderDesktop();
    menuDelete(win, 'Old notes');
    expect(noConfirm()).toBeNull();
    const box = screen.getByRole('alertdialog', { name: 'Cannot Delete Chat' });
    expect(box.textContent).toContain(
      "Cannot delete 'Old notes': Hermes compressed it into several parts and cannot delete " +
        'them all at once yet.',
    );
    // Opened from the menu: OK puts focus back on the row, not on the page.
    fireEvent.click(within(box).getByRole('button', { name: 'OK' }));
    expect(document.activeElement).toBe(row(win, 'Old notes'));
    await settle();
    fireEvent.keyDown(row(win, 'Old notes'), { key: 'Delete' });
    expect(noConfirm()).toBeNull();
    const again = screen.getByRole('alertdialog', { name: 'Cannot Delete Chat' });
    fireEvent.click(within(again).getByRole('button', { name: 'OK' }));
    await settle();
    // Right-click › Delete again, then Esc: focus back on the row too.
    menuDelete(win, 'Old notes');
    fireEvent.keyDown(screen.getByRole('alertdialog', { name: 'Cannot Delete Chat' }), {
      key: 'Escape',
    });
    expect(document.activeElement).toBe(row(win, 'Old notes'));
    await settle();
    expect(deletes(calls)).toHaveLength(0);
    expect(within(win).getByText('Old notes')).toBeTruthy();
  });

  it('the second click of a double-click never presses Yes; a key press (detail 0) does', async () => {
    const calls = fakeBridge();
    const win = await renderDesktop();
    menuDelete(win, 'Fix login bug');
    const yes = within(confirm()).getByRole('button', { name: 'Yes' });
    fireEvent.click(yes, { detail: 2 });
    await settle();
    expect(deletes(calls)).toHaveLength(0);
    expect(confirm()).toBeTruthy();
    fireEvent.click(yes, { detail: 0 }); // Space on Yes
    await settle();
    expect(deletes(calls)).toHaveLength(1);
  });

  it('No / Esc / Close after a menu: focus goes back to the chat row', async () => {
    fakeBridge();
    const win = await renderDesktop();
    // Right-click › Delete › Esc.
    menuDelete(win, 'Fix login bug');
    fireEvent.keyDown(document.activeElement ?? confirm(), { key: 'Escape' });
    expect(document.activeElement).toBe(row(win, 'Fix login bug'));
    // Shift+F10 › Delete › Enter on No.
    fireEvent.keyDown(row(win, 'Price list'), { key: 'F10', shiftKey: true });
    fireEvent.click(
      within(within(win).getByRole('menu')).getByRole('menuitem', { name: 'Delete' }),
    );
    fireEvent.keyDown(document.activeElement ?? confirm(), { key: 'Enter' });
    expect(noConfirm()).toBeNull();
    expect(document.activeElement).toBe(row(win, 'Price list'));
    // Right-click › Delete › the Close box.
    menuDelete(win, 'Fix login bug');
    fireEvent.click(within(confirm()).getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(row(win, 'Fix login bug'));
    await settle();
  });

  it('My Computer and the chat window get focus back too (row, message box)', async () => {
    fakeBridge();
    const win = await renderDesktop('my-computer');
    fireEvent.contextMenu(row(win, 'Fix login bug'), { clientX: 40, clientY: 60 });
    fireEvent.click(
      within(within(win).getByRole('menu')).getByRole('menuitem', { name: 'Delete' }),
    );
    fireEvent.keyDown(document.activeElement ?? confirm(), { key: 'Escape' });
    expect(document.activeElement).toBe(row(win, 'Fix login bug'));

    fireEvent.doubleClick(row(win, 'Price list'));
    await settle();
    const chatWin = screen.getByRole('region', { name: 'Price list - coder' });
    fireEvent.click(within(chatWin).getByRole('menuitem', { name: 'File' }));
    fireEvent.click(
      within(within(chatWin).getByRole('menu')).getByRole('menuitem', { name: 'Delete' }),
    );
    fireEvent.keyDown(document.activeElement ?? confirm(), { key: 'Escape' });
    expect(document.activeElement).toBe(
      within(chatWin).getByRole('textbox', { name: 'Message coder' }),
    );
    await settle();
  });

  it('after Yes, focus moves to the next row, or the previous one when it was the last', async () => {
    const chats = [chat('s-fix', 'Fix login bug'), chat('s-two', 'Menu ideas'), chat('s-3', 'Tax')];
    fakeBridge({ chats });
    const win = await renderDesktop();
    const titles = () =>
      [...win.querySelectorAll<HTMLElement>('[data-chat-row]')].map(
        (r) => r.querySelector('.agent-window__chat-title')?.textContent,
      );
    const [first, second, third] = titles() as [string, string, string];

    // The first row goes: the next one (the old second) gets focus.
    menuDelete(win, first);
    fireEvent.click(within(confirm()).getByRole('button', { name: 'Yes' }));
    await settle();
    expect(within(win).queryByText(first)).toBeNull();
    expect(document.activeElement).toBe(row(win, second));

    // The last row goes: the previous one gets focus.
    fireEvent.keyDown(row(win, third), { key: 'Delete' });
    fireEvent.click(within(confirm()).getByRole('button', { name: 'Yes' }));
    await settle();
    expect(within(win).queryByText(third)).toBeNull();
    expect(document.activeElement).toBe(row(win, second));
  });

  it('after Yes in My Computer, focus moves to the next row', async () => {
    const chats = [chat('s-fix', 'Fix login bug'), chat('s-two', 'Menu ideas'), chat('s-3', 'Tax')];
    fakeBridge({ chats });
    const win = await renderDesktop('my-computer');
    const rows = [...win.querySelectorAll<HTMLElement>('[data-chat-row]')];
    expect(rows).toHaveLength(3);
    const [first, second] = rows as [HTMLElement, HTMLElement];
    fireEvent.contextMenu(first, { clientX: 40, clientY: 60 });
    fireEvent.click(
      within(within(win).getByRole('menu')).getByRole('menuitem', { name: 'Delete' }),
    );
    fireEvent.click(within(confirm()).getByRole('button', { name: 'Yes' }));
    await settle();
    expect(first.isConnected).toBe(false);
    expect(document.activeElement).toBe(second);
  });
});

describe('Delete chat words and keys', () => {
  it('lines: question, pinned, window, cannot be undone', () => {
    expect(confirmLines(chat('a', null, true), true)).toEqual([
      "Are you sure you want to permanently delete the chat 'Untitled chat' with the agent 'coder'?",
      'This chat is pinned.',
      'Its window will be closed.',
      'This cannot be undone.',
    ]);
  });

  it("names Hermes's first agent 'default' as an agent (#168)", () => {
    const first = { ...chat('a', 'Plan the week'), profile: 'default' };
    expect(confirmLines(first, false)).toEqual([
      "Are you sure you want to permanently delete the chat 'Plan the week' with the agent 'default'?",
      'This cannot be undone.',
    ]);
  });

  it('compressed: short and honest, names the chat', () => {
    expect(compressedText(chat('a', null))).toBe(
      "Cannot delete 'Untitled chat': Hermes compressed it into several parts and cannot " +
        'delete them all at once yet.',
    );
  });

  it('Delete key: ⌦ and ⌘⌫ only', () => {
    const k = (
      key: string,
      mods: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey', boolean>> = {},
    ) =>
      isDeleteKey({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });
    expect(k('Delete')).toBe(true);
    expect(k('Backspace', { metaKey: true })).toBe(true);
    expect(k('Backspace')).toBe(false);
    expect(k('Delete', { shiftKey: true })).toBe(false);
    expect(k('Delete', { metaKey: true })).toBe(false);
  });
});

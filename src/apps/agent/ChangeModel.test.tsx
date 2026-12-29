import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { ProjectsSnapshot } from '../../hermes/projects';
import { ProjectsProvider } from '../../hermes/ProjectsProvider';
import { useWindowManager } from '../../wm/context';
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

const SNAPSHOT: ProjectsSnapshot = { folders: [], chats: [], errors: [] };

/** `models` as Hermes 1.1.0 answers `session/new` (shape recorded live, made-up names). */
const MODELS = {
  availableModels: [
    {
      modelId: 'anthropic:claude-sonnet-5',
      name: 'Anthropic · claude-sonnet-5',
      description: 'Provider: Anthropic • current',
    },
    {
      modelId: 'anthropic:claude-opus-5',
      name: 'Anthropic · claude-opus-5',
      description: 'Provider: Anthropic',
    },
    { modelId: 'custom:lab:qwen-9b', name: 'qwen-9b', description: 'Provider: Lab box' },
  ],
  currentModelId: 'anthropic:claude-sonnet-5',
};

/** Hermes's write refused (made-up text), printed on stdout with exit 1. */
const REFUSED = {
  kind: 'exit',
  command:
    'hermes -p coder config set -- model.provider custom:lab (model.default was set back to claude-sonnet-5)',
  code: 1,
  stdout: '✗ config.yaml is managed by your administrator\n',
  stderr: '',
};

interface Bridge {
  models?: unknown;
  failModels?: unknown;
  failSet?: unknown;
}

function fakeBridge(state: Bridge) {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  desktop.isTauri = true;
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: (args ?? {}) as Record<string, unknown> });
    switch (cmd) {
      case 'projects':
        return SNAPSHOT;
      case 'acp_model_choices':
        return state.failModels ? reject(state.failModels) : (state.models ?? MODELS);
      case 'set_default_model':
        return state.failSet ? reject(state.failSet) : '✓ Set\n✓ Set\n';
      case 'plugin:path|resolve_directory':
        return '/Users/someone';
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

function openDialog() {
  render(
    <ErrorDialogProvider>
      <ProjectsProvider>
        <WindowManager apps={apps}>
          <OpenAgent />
        </WindowManager>
      </ProjectsProvider>
    </ErrorDialogProvider>,
  );
  const win = screen.getAllByRole('region', { name: 'coder' })[0] as HTMLElement;
  fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
  fireEvent.click(within(win).getByRole('menuitem', { name: 'Change model…' }));
  const dialog = within(win).getByRole('dialog', { name: 'Change model' });
  return { win, dialog };
}

const sets = (calls: ReturnType<typeof fakeBridge>) =>
  calls.filter((c) => c.cmd === 'set_default_model');

describe('Change model', () => {
  it('lists the models Hermes offers with the current one ticked', async () => {
    const calls = fakeBridge({});
    const { dialog } = openDialog();
    expect(within(dialog).getByRole('status').textContent).toBe('Asking Hermes for its models…');
    const current = await within(dialog).findByRole<HTMLInputElement>('radio', {
      name: /claude-sonnet-5/,
    });
    expect(current.checked).toBe(true);
    // One line per model: Hermes's name, "(current)" on that row, no provider line again.
    expect(current.labels?.[0]?.textContent).toBe('Anthropic · claude-sonnet-5 (current)');
    expect(
      within(dialog).getByRole<HTMLInputElement>('radio', { name: 'qwen-9b' }).labels?.[0]
        ?.textContent,
    ).toBe('qwen-9b');
    // The opening sentence comes before the list, the provider note after it.
    const notes = dialog.querySelectorAll('.change-model__note');
    const list = dialog.querySelector('fieldset');
    expect(notes).toHaveLength(2);
    expect(
      notes[0]!.compareDocumentPosition(list!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      notes[1]!.compareDocumentPosition(list!) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
    expect(within(dialog).getAllByRole('radio')).toHaveLength(3);
    // Focus lands on the ticked model once the list is in (an effect after that render).
    await waitFor(() => expect(document.activeElement).toBe(current));
    expect(calls.find((c) => c.cmd === 'acp_model_choices')?.args).toEqual({
      connectionId: 'this-mac',
      profile: 'coder',
      cwd: '/Users/someone',
    });
    // What happens to chats, and where other providers come from: said in the dialog.
    expect(dialog.textContent).toContain(
      'New chats use the model you pick. Chats already open keep the model they started with.',
    );
    expect(dialog.textContent).toContain('run hermes model in Terminal');
  });

  it('OK sets model.default and model.provider, then the window shows the new model', async () => {
    const calls = fakeBridge({});
    const { win, dialog } = openDialog();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /qwen-9b/ }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
      await Promise.resolve();
    });
    expect(sets(calls).map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', profile: 'coder', model: 'qwen-9b', provider: 'custom:lab' },
    ]);
    expect(within(win).queryByRole('dialog')).toBeNull();
    expect(within(win).getByText('qwen-9b · Hermes profile “coder”')).toBeTruthy();
    expect(within(win).getByRole('status').textContent).toBe(
      'New chats use qwen-9b. Chats already open keep their model.',
    );
  });

  it('Cancel, Esc and OK on the current model change nothing', async () => {
    const calls = fakeBridge({});
    let { win, dialog } = openDialog();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /claude-opus-5/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(win).queryByRole('dialog')).toBeNull();

    fireEvent.click(within(win).getByRole('menuitem', { name: 'File' }));
    fireEvent.click(within(win).getByRole('menuitem', { name: 'Change model…' }));
    dialog = within(win).getByRole('dialog', { name: 'Change model' });
    fireEvent.click(await within(dialog).findByRole('radio', { name: /claude-opus-5/ }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(within(win).queryByRole('dialog')).toBeNull();

    cleanup();
    ({ win, dialog } = openDialog());
    await within(dialog).findByRole('radio', { name: /claude-opus-5/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    expect(within(win).queryByRole('dialog')).toBeNull();
    expect(sets(calls)).toEqual([]);
    expect(within(win).getByText('claude-sonnet-5 · Hermes profile “coder”')).toBeTruthy();
  });

  it('a Hermes error goes to the XP error dialog as written, and the dialog stays open', async () => {
    fakeBridge({ failSet: REFUSED });
    const { dialog } = openDialog();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /qwen-9b/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    const error = await screen.findByRole('alertdialog');
    expect(within(error).getByTestId('hermes-text').textContent).toBe(REFUSED.stdout);
    expect(error.textContent).toContain('(model.default was set back to claude-sonnet-5)');
    expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: /qwen-9b/ }).checked).toBe(
      true,
    );
    expect(within(dialog).getByRole('button', { name: 'OK' }).hasAttribute('disabled')).toBe(false);
  });

  it('the rows sit in their own list box inside the group box; the legend is outside it', async () => {
    fakeBridge({});
    const { dialog } = openDialog();
    await within(dialog).findAllByRole('radio');
    const group = within(dialog).getByRole('group', { name: 'Model for coder' });
    const legend = group.querySelector(':scope > legend');
    const list = group.querySelector(':scope > .change-model__list');
    expect(legend?.textContent).toBe('Model for coder');
    expect(list).not.toBeNull();
    expect(list!.contains(legend)).toBe(false);
    for (const radio of within(dialog).getAllByRole('radio'))
      expect(list!.contains(radio)).toBe(true);
  });

  it('opens with the current model focused and scrolled into view; focus moves keep it in view', async () => {
    // 24 models, current the 14th: rows 18 px, list box shows 8 (144 px inside the frame).
    const ROW = 18;
    const SHOWN = 144;
    const models = Array.from({ length: 24 }, (_, i) => ({
      modelId: `p${i}:model-${i}`,
      name: `Provider ${i} · model-${i}`,
      description: `Provider: Provider ${i}`,
    }));
    fakeBridge({ models: { availableModels: models, currentModelId: 'p13:model-13' } });
    // Geometry from here on (jsdom has no layout); the list is still loading.
    const { dialog } = openDialog();
    const rect = (top: number, height: number) =>
      ({ top, bottom: top + height, left: 0, right: 400, width: 400, height }) as DOMRect;
    const rects = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const list = this.closest<HTMLElement>('.change-model__list');
        if (this.classList.contains('change-model__list')) return rect(100, SHOWN + 2);
        if (list && this.classList.contains('change-model__row')) {
          const at = [...list.children].indexOf(this);
          return rect(101 + at * ROW - list.scrollTop, ROW);
        }
        return rect(0, 0);
      });
    const heights = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('change-model__list') ? SHOWN : 0;
      });
    const tops = vi.spyOn(HTMLElement.prototype, 'clientTop', 'get').mockReturnValue(1);
    try {
      const current = await within(dialog).findByRole<HTMLInputElement>('radio', {
        name: /· model-13\b/,
      });
      expect(current.labels?.[0]?.textContent).toBe('Provider 13 · model-13 (current)');
      const list = dialog.querySelector<HTMLElement>('.change-model__list')!;
      expect(current.checked).toBe(true);
      await waitFor(() => expect(document.activeElement).toBe(current));
      // Nearest edge: row 13 ends at the bottom of the box, rows 6-13 whole.
      expect(list.scrollTop).toBe(14 * ROW - SHOWN);

      // A row above the box (arrow keys move focus with the tick) scrolls it back in at the top.
      const first = within(dialog).getByRole('radio', { name: 'Provider 0 · model-0' });
      fireEvent.focus(first);
      expect(list.scrollTop).toBe(0);
      // One already in view leaves the scroll alone.
      fireEvent.focus(within(dialog).getByRole('radio', { name: 'Provider 5 · model-5' }));
      expect(list.scrollTop).toBe(0);
      // The last one: whole, at the bottom.
      fireEvent.focus(within(dialog).getByRole('radio', { name: 'Provider 23 · model-23' }));
      expect(list.scrollTop).toBe(24 * ROW - SHOWN);
    } finally {
      rects.mockRestore();
      heights.mockRestore();
      tops.mockRestore();
    }
  });

  it('wrapped rows: scrolling down still starts the box on a whole row; an arrow at the edge shows the focused row', async () => {
    // Narrow window: every 3rd row wraps to 2 lines (34 px), the rest are 18 px. 144 px shown.
    const SHOWN = 144;
    const height = (i: number) => (i % 3 === 2 ? 34 : 18);
    const starts = Array.from({ length: 13 }, (_, i) =>
      Array.from({ length: i }, (_, j) => height(j)).reduce((a, b) => a + b, 0),
    );
    const models = Array.from({ length: 12 }, (_, i) => ({
      modelId: `p${i}:model-${i}`,
      name: `Provider ${i} · model-${i}`,
      description: `Provider: Provider ${i}`,
    }));
    fakeBridge({ models: { availableModels: models, currentModelId: 'p0:model-0' } });
    const { dialog } = openDialog();
    const rect = (top: number, h: number) =>
      ({ top, bottom: top + h, left: 0, right: 400, width: 400, height: h }) as DOMRect;
    const rects = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const list = this.closest<HTMLElement>('.change-model__list');
        if (this.classList.contains('change-model__list')) return rect(100, SHOWN + 2);
        if (list && this.classList.contains('change-model__row')) {
          const at = [...list.children].indexOf(this);
          return rect(101 + starts[at]! - list.scrollTop, height(at));
        }
        return rect(0, 0);
      });
    const heights = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('change-model__list') ? SHOWN : 0;
      });
    const tops = vi.spyOn(HTMLElement.prototype, 'clientTop', 'get').mockReturnValue(1);
    try {
      const first = await within(dialog).findByRole('radio', { name: /· model-0\b/ });
      await waitFor(() => expect(document.activeElement).toBe(first));
      const list = dialog.querySelector<HTMLElement>('.change-model__list')!;
      const radio = (i: number) =>
        within(dialog).getByRole('radio', { name: `Provider ${i} · model-${i}` });
      // Rows start at 0 18 36 70 88 106 140 158 176 210 228 246 (end 280).
      // Row 8 (176-210): bottom-aligned would be scrollTop 66, inside row 2 (36-70).
      // XP rounds up to row 3's top (70): rows 3-8 whole, row 8 still fully in view.
      fireEvent.focus(radio(8));
      expect(list.scrollTop).toBe(70);
      expect(starts[9]! - list.scrollTop).toBeLessThanOrEqual(SHOWN);
      // The last row (246-280): bottom-aligned 136 is inside row 5 (106-140), so 140.
      fireEvent.focus(radio(11));
      expect(list.scrollTop).toBe(140);
      expect(starts[12]! - list.scrollTop).toBeLessThanOrEqual(SHOWN);

      // Wheel the focused last row out of view; ↓ at the end moves no focus but shows it again.
      list.scrollTop = 0;
      radio(11).focus({ preventScroll: true });
      fireEvent.keyDown(radio(11), { key: 'ArrowDown' });
      expect(list.scrollTop).toBe(140);
    } finally {
      rects.mockRestore();
      heights.mockRestore();
      tops.mockRestore();
    }
  });

  it('no models: says so, OK stays off; a failed list shows Hermes’s error', async () => {
    fakeBridge({
      failModels: { kind: 'acp', command: 'session/new', message: 'boom', output: '{"x":1}' },
    });
    const { dialog } = openDialog();
    const error = await screen.findByRole('alertdialog');
    expect(error.textContent).toContain('session/new: boom');
    expect(within(dialog).getByText('Hermes lists no models for this agent.')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'OK' }).hasAttribute('disabled')).toBe(true);
  });
});

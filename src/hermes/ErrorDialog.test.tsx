import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { iconUrl } from '../icons';
import { HermesError, type HermesFailure } from './bridge';
import { ErrorDialog, ErrorDialogProvider } from './ErrorDialog';
import { useShowError } from './errorContext';
import { copyText, errorText } from './errorText';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const STDERR =
  '  Error: Claude login expired.\n\tRun `hermes model` to sign in again.\n\n<b>not html</b>  \n';

const exit: HermesFailure = {
  kind: 'exit',
  command: 'hermes profile list',
  code: 1,
  stdout: '',
  stderr: STDERR,
};

function hermesText() {
  return screen.getByTestId('hermes-text').textContent;
}

describe('errorText', () => {
  it('keeps stderr exactly as Hermes wrote it', () => {
    expect(errorText(exit)).toEqual({
      summary: 'hermes profile list failed (exit code 1).',
      hermes: STDERR,
    });
  });

  it('falls back to stdout when Hermes wrote its error there', () => {
    expect(errorText({ ...exit, stderr: '', stdout: 'No such profile: x\n' }).hermes).toBe(
      'No such profile: x\n',
    );
  });

  it('names a timeout and keeps what Hermes wrote so far', () => {
    expect(
      errorText({ kind: 'timeout', command: 'hermes --version', seconds: 15, stderr: 'slow\n' }),
    ).toEqual({ summary: 'hermes --version did not answer within 15 seconds.', hermes: 'slow\n' });
  });

  it('says Chats could not read the answer and shows the raw text', () => {
    const text = errorText({
      kind: 'parse',
      command: 'hermes kanban list --json',
      message: 'expected value at line 1 column 1',
      output: 'Traceback (most recent call last):\n  ...',
    });
    expect(text.summary).toBe("Chats could not read Hermes's answer.");
    expect(text.hermes).toContain('Traceback (most recent call last):\n  ...');
  });

  it('copies our line, then Hermes text unchanged', () => {
    expect(copyText(errorText(exit))).toBe(
      `hermes profile list failed (exit code 1).\n\n${STDERR}`,
    );
  });
});

describe('ErrorDialog', () => {
  it('shows stderr verbatim, as text, in an alert dialog', () => {
    render(<ErrorDialog text={errorText(exit)} onClose={() => {}} />);
    const dialog = screen.getByRole('alertdialog', { name: 'Hermes' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(hermesText()).toBe(STDERR);
    expect(dialog.querySelector('b')).toBeNull();
  });

  it('moves focus to OK, Enter = OK, Esc closes', () => {
    const onClose = vi.fn();
    render(<ErrorDialog text={errorText(exit)} onClose={onClose} />);
    const ok = screen.getByRole('button', { name: 'OK' });
    expect(document.activeElement).toBe(ok);

    fireEvent.keyDown(ok, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(ok, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('keeps Tab inside the dialog', () => {
    render(<ErrorDialog text={errorText(exit)} onClose={() => {}} />);
    const ok = screen.getByRole('button', { name: 'OK' });
    const copy = screen.getByRole('button', { name: 'Copy text' });
    copy.focus();
    fireEvent.keyDown(copy, { key: 'Tab' });
    expect(document.activeElement).toBe(ok);
    fireEvent.keyDown(ok, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(copy);
  });

  it('a click on the backdrop keeps focus and keys in the dialog', () => {
    const onClose = vi.fn();
    render(<ErrorDialog text={errorText(exit)} onClose={onClose} />);
    const dialog = screen.getByRole('alertdialog');
    const ok = screen.getByRole('button', { name: 'OK' });
    // fireEvent returns false when the default (moving focus away) was prevented.
    expect(fireEvent.mouseDown(dialog.parentElement as HTMLElement)).toBe(false);
    expect(document.activeElement).toBe(ok);
    // A click on the dialog's text puts focus on the dialog box, where the keys still work.
    dialog.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(ok);
    dialog.focus();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the error icon from the icon set', () => {
    render(<ErrorDialog text={errorText(exit)} onClose={() => {}} />);
    const img = screen.getByRole('alertdialog').querySelector('img.error-dialog__icon');
    expect(img?.getAttribute('src')).toBe(iconUrl('error', 32));
    expect(iconUrl('error', 32)).not.toBe(iconUrl('file', 32));
    expect(img?.getAttribute('alt')).toBe('');
  });

  it('Copy text puts the full text on the clipboard', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const onClose = vi.fn();
    render(<ErrorDialog text={errorText(exit)} onClose={onClose} />);
    const copy = screen.getByRole('button', { name: 'Copy text' });
    // Enter on Copy text does not close (the button's own click copies).
    fireEvent.keyDown(copy, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
    await act(() => {
      fireEvent.click(copy);
      return Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(copyText(errorText(exit)));
    expect(screen.getByRole('status').textContent).toBe('Copied.');
  });
});

function Thrower({ error }: { error: unknown }) {
  const showError = useShowError();
  return (
    <button type="button" onClick={() => showError(error)}>
      fail
    </button>
  );
}

describe('ErrorDialogProvider', () => {
  it('shows a HermesError from any call and returns focus on OK', () => {
    render(
      <ErrorDialogProvider>
        <Thrower error={new HermesError(exit)} />
      </ErrorDialogProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'fail' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(hermesText()).toBe(STDERR);
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('shows failures one after the other', () => {
    render(
      <ErrorDialogProvider>
        <Thrower error={new HermesError(exit)} />
      </ErrorDialogProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'fail' });
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('button', { name: 'OK' }), { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: 'OK' }), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('never stays silent on a non-Hermes error', () => {
    render(
      <ErrorDialogProvider>
        <Thrower error={new Error('bug')} />
      </ErrorDialogProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'fail' }));
    expect(screen.getByText('Something went wrong in Chats.')).toBeTruthy();
    expect(hermesText()).toBe('Error: bug');
  });
});

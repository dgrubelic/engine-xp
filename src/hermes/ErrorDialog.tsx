import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { iconUrl } from '../icons';
import { ErrorDialogContext, type ShowErrorOptions } from './errorContext';
import { copyText, toErrorText, type ErrorText } from './errorText';

interface Props {
  text: ErrorText;
  onClose: () => void;
  /** Title bar text; default "Hermes" (see `ShowErrorOptions.title`). */
  title?: string;
  /** Where focus goes back to (see `ShowErrorOptions.returnTo`). */
  returnTo?: HTMLElement | null;
}

/**
 * XP error dialog for one Hermes failure: our one-line summary, then Hermes's text exactly as
 * it wrote it, OK and Copy text. Modal: focus moves to OK, Tab stays inside, Enter = OK,
 * Esc closes, focus goes back to where it was.
 */
export function ErrorDialog({ text, onClose, title = 'Hermes', returnTo }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const back = returnTo ?? document.activeElement;
    okRef.current?.focus();
    return () => {
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, [returnTo]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText(text));
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  }

  // Native listener: the dialog box itself is not an interactive element for jsx-a11y.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Enter') {
        // OK is the default button; Enter on Copy text still copies.
        if (e.target === copyRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Tab') {
        // Modal: Tab cycles between OK and Copy text.
        const buttons = el?.querySelectorAll<HTMLButtonElement>('.error-dialog__buttons button');
        const first = buttons?.[0];
        const last = buttons?.[buttons.length - 1];
        if (!first || !last) return;
        if (document.activeElement === el) {
          // Focus is on the dialog box itself (after a click on its text).
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Modal: a click on the backdrop must not take focus out of the dialog, or the keys stop working.
  useEffect(() => {
    const backdrop = ref.current?.parentElement;
    if (!backdrop) return;
    function onMouseDown(e: MouseEvent) {
      if (e.target === backdrop) e.preventDefault();
    }
    backdrop.addEventListener('mousedown', onMouseDown);
    return () => backdrop.removeEventListener('mousedown', onMouseDown);
  }, []);

  return (
    <div className="error-dialog__backdrop">
      <div
        ref={ref}
        className="window error-dialog"
        role="alertdialog"
        aria-modal="true"
        // A click on the dialog's text keeps focus in the dialog (and the keys working).
        tabIndex={-1}
        aria-labelledby={titleId}
        aria-describedby={bodyId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            {title}
          </div>
          <div className="title-bar-controls">
            <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} />
          </div>
        </div>
        <div className="window-body error-dialog__body">
          <div className="error-dialog__message" id={bodyId}>
            <img
              className="error-dialog__icon"
              src={iconUrl('error', 32)}
              alt=""
              width={32}
              height={32}
            />
            <div className="error-dialog__text">
              <p className="error-dialog__summary">{text.summary}</p>
              {text.hermes !== '' && (
                <pre className="error-dialog__hermes" data-testid="hermes-text">
                  {text.hermes}
                </pre>
              )}
            </div>
          </div>
          <p className="error-dialog__copied" role="status">
            {copied === 'yes' && 'Copied.'}
            {copied === 'failed' && 'Could not copy the text.'}
          </p>
          <div className="error-dialog__buttons">
            <button type="button" className="xp-default" ref={okRef} onClick={onClose}>
              OK
            </button>
            <button type="button" ref={copyRef} onClick={() => void copy()}>
              Copy text
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Holds the error dialog for the whole desktop. Failures that arrive while one is open wait
 * in line and show one after the other.
 */
export function ErrorDialogProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<
    { id: number; text: ErrorText; title?: string; returnTo?: HTMLElement | null }[]
  >([]);
  const nextId = useRef(0);
  const show = useCallback((error: unknown, options?: ShowErrorOptions) => {
    const id = nextId.current++;
    setQueue((q) => [
      ...q,
      { id, text: toErrorText(error), title: options?.title, returnTo: options?.returnTo },
    ]);
  }, []);
  const close = useCallback(() => setQueue((q) => q.slice(1)), []);
  const current = queue[0];

  return (
    <ErrorDialogContext value={show}>
      {children}
      {/* A new key per failure: focus moves into each new dialog. */}
      {current && (
        <ErrorDialog
          key={current.id}
          text={current.text}
          title={current.title}
          returnTo={current.returnTo}
          onClose={close}
        />
      )}
    </ErrorDialogContext>
  );
}

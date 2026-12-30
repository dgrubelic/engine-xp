import { useEffect, useId, useRef } from 'react';
import { iconUrl, type IconName } from '../../icons';
import { CONFIRM_TITLE } from './deleteChatText';

interface Props {
  /** `confirmLines(...)`: the question first. */
  lines: string[];
  /** Title bar text; Confirm Chat Delete by default. Take Off Agent (#193) passes its own. */
  title?: string;
  /** 32 px message icon: `warning` for the permanent delete, `question` for a plain Yes/No
   * question (XP's MB_ICONQUESTION, #193). */
  icon?: IconName;
  /** Focused when the dialog closes (the chat row or message box it was opened for). Without
   * it, the element focused at open, if it is still there. */
  returnTo?: HTMLElement | null;
  onYes: () => void;
  onNo: () => void;
}

/**
 * XP's "Confirm File Delete" for one chat (#131): warning icon, the question, Yes / No.
 *
 * One deliberate change from XP: XP focuses Yes; here the default and first focus is No, so
 * Enter and Esc both cancel (the delete is permanent; ticket #131). XP's Y / N access keys are
 * left out for the same reason: a stray Y must never delete.
 *
 * One chat only. The lists have no multi-select; if one is ever added, deleting several needs
 * this dialog naming the count ("…permanently delete these 3 chats?", XP's Confirm Multiple
 * File Delete), never one dialog per chat or none.
 */
export function ConfirmDeleteDialog({
  lines,
  title = CONFIRM_TITLE,
  icon = 'warning',
  returnTo,
  onYes,
  onNo,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const noRef = useRef<HTMLButtonElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();

  // Focus starts on No, and goes back to the chat's row or message box when the dialog closes
  // (opened from a menu, the element focused at open is the menu item, which is gone by then).
  useEffect(() => {
    const opener = document.activeElement;
    noRef.current?.focus();
    return () => {
      const back = returnTo ?? opener;
      if (back instanceof HTMLElement && back !== document.body && back.isConnected) back.focus();
    };
  }, [returnTo]);

  // Native listener: the dialog box itself is not an interactive element for jsx-a11y.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onNo();
      } else if (e.key === 'Enter') {
        // Enter presses the focused button; anywhere else in the dialog it presses the default
        // button, No. Handled here (and the browser's own click stopped), so it runs once.
        e.preventDefault();
        e.stopPropagation();
        if (e.target === yesRef.current) onYes();
        else onNo();
      } else if (e.key === 'Tab' && el) {
        // Modal: Tab and Shift+Tab stay on Yes and No.
        const stops = [...el.querySelectorAll<HTMLElement>('.confirm-delete__buttons button')];
        const at = stops.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        const next = at < 0 ? 0 : (at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length;
        stops[next]?.focus();
      }
    }
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [onNo, onYes]);

  // Modal: a click on the backdrop must not take focus out of the dialog.
  useEffect(() => {
    const backdrop = ref.current?.parentElement;
    if (!backdrop) return;
    function onMouseDown(e: MouseEvent) {
      if (e.target === backdrop) e.preventDefault();
    }
    backdrop.addEventListener('mousedown', onMouseDown);
    return () => backdrop.removeEventListener('mousedown', onMouseDown);
  }, []);

  const [question, ...rest] = lines;
  return (
    <div className="error-dialog__backdrop">
      <div
        ref={ref}
        className="window confirm-delete"
        role="alertdialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby={titleId}
        aria-describedby={textId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            {title}
          </div>
          <div className="title-bar-controls">
            <button type="button" aria-label="Close" tabIndex={-1} onClick={onNo} />
          </div>
        </div>
        <div className="window-body confirm-delete__body">
          <div className="confirm-delete__message">
            <img
              className="confirm-delete__icon"
              src={iconUrl(icon, 32)}
              alt=""
              width={32}
              height={32}
            />
            <div className="confirm-delete__text" id={textId}>
              <p>{question}</p>
              {rest.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </div>
          <div className="confirm-delete__buttons">
            <button
              type="button"
              ref={yesRef}
              onClick={(e) => {
                // The second click of a double-click on Delete… can land here (the dialog opens
                // under the pointer): only a single click, Enter or Space presses Yes.
                if (e.detail > 1) return;
                onYes();
              }}
            >
              Yes
            </button>
            <button type="button" className="xp-default" ref={noRef} onClick={onNo}>
              No
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useId, useRef } from 'react';
import { iconUrl } from '../../icons';

/**
 * What `hermes pause` does, in Hermes's words: the description of `hermes pause --help`
 * (Hermes 1.1.0, `hermes_cli/subcommands/pause.py`), unchanged.
 */
export const PAUSE_HELP =
  'Engage the global emergency stop. Halts NEW work only — cron dispatch, kanban dispatch, ' +
  'and new gateway turns — until `hermes resume`. Interactive CLI, TUI and Desktop turns are ' +
  'gateway turns, so they are held too: each gets "Hermes is paused" with the reason. Turns ' +
  'already running finish; in-flight work is never killed.';

interface Props {
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Pause all (#26) asks first, with Hermes's own description of `hermes pause`. Nothing runs
 * until the user clicks Pause all; focus starts on Cancel, so Enter alone pauses nothing.
 */
export function PauseAllDialog({ onConfirm, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();

  // Focus goes to Cancel, and back to the opener when the dialog closes.
  useEffect(() => {
    const back = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      if (back instanceof HTMLElement && back !== document.body && back.isConnected) back.focus();
    };
  }, []);

  // Native listener: the dialog box itself is not an interactive element for jsx-a11y.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Tab' && el) {
        // Modal: Tab and Shift+Tab stay on the two buttons.
        const stops = [...el.querySelectorAll<HTMLElement>('.pause-all__buttons button')];
        const at = stops.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        const next = at < 0 ? 0 : (at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length;
        stops[next]?.focus();
      }
    }
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="add-agent__backdrop">
      <div
        ref={ref}
        className="window pause-all"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            Pause all of Hermes?
          </div>
          <div className="title-bar-controls">
            <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} />
          </div>
        </div>
        <div className="window-body pause-all__body">
          {/* XP's warning message box: a 32 px icon column, the text 12 px to its right (#139). */}
          <div className="pause-all__message">
            <img
              className="pause-all__icon"
              src={iconUrl('warning', 32)}
              alt=""
              width={32}
              height={32}
            />
            <div className="pause-all__text">
              <div id={textId}>
                <p>
                  <strong>New work stops. Work already running finishes.</strong>
                </p>
                <p className="pause-all__source">{PAUSE_HELP}</p>
              </div>
              <p className="pause-all__source">
                Hermes runs <code>hermes pause</code>. Text from <code>hermes pause --help</code>.
              </p>
            </div>
          </div>
          <div className="pause-all__buttons">
            <button type="button" onClick={onConfirm}>
              Pause all
            </button>
            <button type="button" className="xp-default" ref={cancelRef} onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { hermes, type Profile } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { fitTextBox, roomInDialog } from '../chat/sendBoxHeight';
import { checkAgentName } from './agentName';

/** The "Copy settings from" value for a bare agent (a profile name never starts with `-`). */
const NONE = '-none';
/** The dialog's margin to the window it sits in: `.add-agent` max-height `calc(100% - 16px)`. */
const DIALOG_MARGIN = 16;
/** What Tab can reach in the dialog (disabled controls and tabIndex -1 are skipped). */
const FOCUSABLE =
  'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])';

interface Props {
  connectionId: string;
  /** Hermes's profiles, for "Copy settings from". */
  profiles: readonly Profile[];
  /** Hermes created the agent (`name` as Hermes stores it). */
  onCreated: (name: string) => void;
  onClose: () => void;
}

/**
 * Add agent (#27), the only place v1 changes the user's Hermes: name + description, and copy
 * settings from a profile (the active one by default) or none. Nothing runs until Create;
 * a name Hermes would refuse is refused here first; Hermes's own errors go to the XP error
 * dialog as it wrote them, and the dialog stays open with what was typed.
 */
export function AddAgentDialog({ connectionId, profiles, onCreated, onClose }: Props) {
  const showError = useShowError();
  const ref = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [source, setSource] = useState(
    () => (profiles.find((p) => p.active) ?? profiles[0])?.name ?? NONE,
  );
  const [nameError, setNameError] = useState('');
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const nameId = useId();
  const nameErrorId = useId();
  const descriptionId = useId();
  const sourceId = useId();
  const sourceNoteId = useId();

  // Focus moves to Name here (not with autoFocus, which runs first and would hide the opener),
  // and goes back to the opener (the Add button) when the dialog closes. If the opener is gone,
  // it goes to the window the dialog sits in, never to the page body.
  // A layout effect, so the cleanup runs in the same commit that removes the dialog, while it
  // is still in the page. A passive effect's cleanup runs later as its own task: after Create,
  // the dialog going and the reloaded list arrive in one commit, and until that task ran focus
  // sat on the page body (the removed Name box had it).
  useLayoutEffect(() => {
    const back = document.activeElement;
    const host = ref.current?.parentElement?.parentElement;
    nameRef.current?.focus();
    return () => {
      if (back instanceof HTMLElement && back !== document.body && back.isConnected) {
        back.focus();
      } else if (host?.isConnected) {
        host.querySelector<HTMLElement>('button:not([disabled])')?.focus();
      }
    };
  }, []);

  // The description box grows with its text (#134, the chat box's #100 mechanism): up to 8
  // lines or the room the dialog has left in its window, then it scrolls. The dialog grows with
  // it, so Create and Cancel stay on screen. Anything that changes the dialog's height refits.
  useLayoutEffect(() => {
    const box = descriptionRef.current;
    if (box) fitDescription(box);
  }, [description, source, nameError, busy]);

  useLayoutEffect(() => {
    const box = descriptionRef.current;
    const backdrop = ref.current?.parentElement;
    if (!box || !backdrop || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => fitDescription(box));
    observer.observe(backdrop);
    return () => observer.disconnect();
  }, []);

  // Native listener: the dialog box itself is not an interactive element for jsx-a11y.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      // Esc, and Alt+F4 as in an XP dialog: close the dialog only, never the window (#67).
      const altF4 = e.key === 'F4' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if ((e.key === 'Escape' || altF4) && !busy) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Tab' && el) {
        // Modal: Tab and Shift+Tab wrap inside the dialog (Name ↔ Cancel).
        const stops = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
          (node) => node.tabIndex >= 0,
        );
        const first = stops[0];
        const last = stops[stops.length - 1];
        const at = document.activeElement;
        if (!first || !last) {
          e.preventDefault();
        } else if (!(at instanceof Node) || !el.contains(at) || at === el) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && at === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && at === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  // Modal: a click on the backdrop, or on a part of the dialog that takes no focus (its title
  // bar, text), must not take focus out of the dialog to the window behind it (#67: Alt+F4
  // would then close the window).
  useEffect(() => {
    const backdrop = ref.current?.parentElement;
    if (!backdrop) return;
    function onMouseDown(e: MouseEvent) {
      const t = e.target instanceof Element ? e.target : null;
      if (!t?.closest(`${FOCUSABLE}, label`)) e.preventDefault();
    }
    backdrop.addEventListener('mousedown', onMouseDown);
    return () => backdrop.removeEventListener('mousedown', onMouseDown);
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    const check = checkAgentName(name);
    if (!check.ok) {
      setNameError(check.message);
      document.getElementById(nameId)?.focus();
      return;
    }
    setNameError('');
    setBusy(true);
    try {
      await hermes.profileCreate(connectionId, {
        name: check.name,
        description,
        cloneFrom: source === NONE ? null : source,
      });
      onCreated(check.name);
    } catch (error) {
      setBusy(false);
      showError(error);
    }
  }

  return (
    <div className="add-agent__backdrop">
      <div
        ref={ref}
        className="window add-agent"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            Add an agent
          </div>
          <div className="title-bar-controls">
            <button
              type="button"
              aria-label="Close"
              tabIndex={-1}
              disabled={busy}
              onClick={onClose}
            />
          </div>
        </div>
        <form className="window-body add-agent__body" onSubmit={(e) => void create(e)}>
          <label htmlFor={nameId}>Name:</label>
          <input
            id={nameId}
            type="text"
            value={name}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            ref={nameRef}
            aria-invalid={nameError !== ''}
            aria-describedby={nameError ? nameErrorId : undefined}
            onChange={(e) => {
              setName(e.target.value);
              setNameError('');
            }}
          />
          {nameError && (
            <p className="add-agent__error" id={nameErrorId} role="alert">
              {nameError}
            </p>
          )}

          <label htmlFor={descriptionId}>Description:</label>
          <textarea
            id={descriptionId}
            ref={descriptionRef}
            rows={2}
            value={description}
            disabled={busy}
            placeholder="What this agent is good at (optional)"
            onChange={(e) => setDescription(e.target.value)}
          />

          <label htmlFor={sourceId}>Copy settings from:</label>
          <select
            id={sourceId}
            value={source}
            disabled={busy}
            aria-describedby={sourceNoteId}
            onChange={(e) => setSource(e.target.value)}
          >
            {profiles.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
                {p.active ? ' (active)' : ''}
              </option>
            ))}
            <option value={NONE}>None (a bare agent)</option>
          </select>
          <p className="add-agent__note" id={sourceNoteId}>
            {source === NONE
              ? "A bare agent has no model or API keys yet (Hermes still shares the default profile's logins). Set it up later with the agent's own setup in Hermes."
              : `Copies ${source}'s model, API keys, SOUL.md and skills, not its messaging channels.`}
          </p>

          <p className="add-agent__status" role="status">
            {busy ? 'Hermes is creating the agent…' : ''}
          </p>
          <div className="add-agent__buttons">
            <button type="submit" className="xp-default" disabled={busy}>
              Create
            </button>
            <button type="button" disabled={busy} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Fits the description box to its text, within the room the dialog has in its window. */
function fitDescription(box: HTMLTextAreaElement) {
  const dialog = box.closest<HTMLElement>('.add-agent');
  const backdrop = dialog?.parentElement;
  const body = box.parentElement;
  // The body scrolls only when even the start height does not fit; keep its place.
  const keep = body?.scrollTop ?? 0;
  fitTextBox(box, {
    room: () =>
      dialog && backdrop
        ? roomInDialog({
            start: box.offsetHeight,
            dialog: dialog.offsetHeight,
            available: backdrop.clientHeight - DIALOG_MARGIN,
          })
        : 0,
  });
  if (body) body.scrollTop = keep;
}

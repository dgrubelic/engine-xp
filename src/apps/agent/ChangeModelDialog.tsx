import { homeDir } from '@tauri-apps/api/path';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useShowError } from '../../hermes/errorContext';
import {
  modelChoices,
  setDefaultModel,
  type ModelChoice,
  type ModelChoices,
} from '../../hermes/models';

/** What Tab can reach: enabled buttons, and of a radio group only the checked radio. */
const FOCUSABLE = 'button:not([disabled]), input[type="radio"]:not([disabled])';

/**
 * Scrolls the list box just enough to show the radio's whole row (XP list boxes scroll to the
 * nearest edge). The browser can't do it on focus: the radio itself is hidden, its circle is
 * drawn by the label. Like XP, the box always starts on a whole row: scrolling down goes on to
 * the top of the next row, which never passes the target row's own top.
 */
function revealRow(radio: HTMLElement) {
  const row = radio.closest<HTMLElement>('.change-model__row');
  const list = row?.closest<HTMLElement>('.change-model__list');
  if (!row || !list) return;
  const box = list.getBoundingClientRect();
  const at = row.getBoundingClientRect();
  const top = box.top + list.clientTop;
  const bottom = top + list.clientHeight;
  if (at.top < top) {
    list.scrollTop -= top - at.top;
  } else if (at.bottom > bottom) {
    // Offsets from the top of the scrolled content.
    const origin = top - list.scrollTop;
    let next = list.scrollTop + Math.min(at.bottom - bottom, at.top - top);
    for (const each of list.querySelectorAll<HTMLElement>('.change-model__row')) {
      const start = each.getBoundingClientRect().top - origin;
      if (start >= next - 0.5) {
        next = start;
        break;
      }
    }
    list.scrollTop = next;
  }
}

interface Props {
  connectionId: string;
  profile: string;
  /** Hermes saved the new default. */
  onChanged: (choice: ModelChoice) => void;
  onClose: () => void;
}

/**
 * Change model (#62), agent window > File: the models Hermes offers this agent (ACP
 * `availableModels`, so only providers Hermes is signed in to), the current one ticked. Nothing
 * runs until OK; OK on the current model or Cancel changes nothing. Hermes's errors go to the
 * XP error dialog as it wrote them, and the dialog stays open. The app never sees a key: a
 * missing provider is set up with `hermes model` in Terminal.
 */
export function ChangeModelDialog({ connectionId, profile, onChanged, onClose }: Props) {
  const showError = useShowError();
  const ref = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [choices, setChoices] = useState<ModelChoices | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const noteId = useId();
  const providersId = useId();

  // Asked once on open; a late answer after Cancel is dropped.
  useEffect(() => {
    let alive = true;
    homeDir()
      .then((home) => modelChoices(connectionId, profile, home))
      .then(
        (read) => {
          if (!alive) return;
          setChoices(read);
          setPicked(read.current);
        },
        (error: unknown) => {
          if (!alive) return;
          setChoices({ current: null, models: [] });
          showError(error);
        },
      );
    return () => {
      alive = false;
    };
  }, [connectionId, profile, showError]);

  // Focus starts on Cancel (nothing to pick yet) and goes back to the opener on close.
  useEffect(() => {
    const back = document.activeElement;
    const host = ref.current?.parentElement?.parentElement;
    cancelRef.current?.focus();
    return () => {
      if (back instanceof HTMLElement && back !== document.body && back.isConnected) {
        back.focus();
      } else if (host?.isConnected) {
        host.querySelector<HTMLElement>('button:not([disabled])')?.focus();
      }
    };
  }, []);

  // Once the list is in, focus moves to the ticked model, scrolled into view.
  const loaded = choices !== null;
  useEffect(() => {
    if (!loaded) return;
    const checked = listRef.current?.querySelector<HTMLElement>('input[type="radio"]:checked');
    if (!checked) return;
    checked.focus({ preventScroll: true });
    revealRow(checked);
  }, [loaded]);

  // Native listener: the dialog box itself is not an interactive element for jsx-a11y.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key.startsWith('Arrow') && e.target instanceof HTMLInputElement) {
        // At the list's edge an arrow moves no focus (no onFocus): show the focused row anyway.
        if (e.target.type === 'radio') revealRow(e.target);
      } else if (e.key === 'Tab' && el) {
        // Modal: Tab and Shift+Tab wrap inside the dialog.
        const stops = [...el.querySelectorAll<HTMLInputElement>(FOCUSABLE)].filter(
          (node) => node.tabIndex >= 0 && (node.type !== 'radio' || node.checked),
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

  async function save(e: FormEvent) {
    e.preventDefault();
    const choice = choices?.models.find((m) => m.id === picked);
    if (!choice || choice.id === choices?.current) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await setDefaultModel(connectionId, profile, choice);
      onChanged(choice);
    } catch (error) {
      setBusy(false);
      showError(error);
    }
  }

  const status = !choices
    ? 'Asking Hermes for its models…'
    : busy
      ? 'Hermes is saving the model…'
      : '';

  return (
    <div className="add-agent__backdrop">
      <div
        ref={ref}
        className="window change-model"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${noteId} ${providersId}`}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            Change model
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
        <form className="window-body change-model__body" onSubmit={(e) => void save(e)}>
          <p className="change-model__note" id={noteId}>
            New chats use the model you pick. Chats already open keep the model they started with.
          </p>
          <fieldset className="change-model__group" disabled={busy}>
            <legend>Model for {profile}</legend>
            {/* XP group box around a framed list box: only the rows scroll, the legend stays. */}
            <div className="change-model__list" ref={listRef}>
              {choices?.models.map((m) => {
                const id = `${titleId}-${m.id}`;
                return (
                  <div className="change-model__row" key={m.id}>
                    <input
                      type="radio"
                      id={id}
                      name={`${titleId}-model`}
                      value={m.id}
                      checked={picked === m.id}
                      onChange={() => setPicked(m.id)}
                      onFocus={(e) => revealRow(e.currentTarget)}
                    />
                    <label htmlFor={id}>
                      {m.name}
                      {m.id === choices.current && <strong> (current)</strong>}
                    </label>
                  </div>
                );
              })}
              {choices && choices.models.length === 0 && (
                <p className="change-model__empty">Hermes lists no models for this agent.</p>
              )}
            </div>
          </fieldset>
          <p className="change-model__note" id={providersId}>
            Only providers Hermes is signed in to are listed. For another provider, run{' '}
            <code>hermes model</code> in Terminal, then open Change model again.
          </p>
          <p className="add-agent__status" role="status">
            {status}
          </p>
          <div className="add-agent__buttons">
            <button type="submit" disabled={busy || !choices || choices.models.length === 0}>
              OK
            </button>
            <button type="button" ref={cancelRef} disabled={busy} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

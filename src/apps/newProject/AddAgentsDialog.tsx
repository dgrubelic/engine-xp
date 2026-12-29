import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { iconUrl } from '../../icons';
import { useModal } from './useModal';

interface Props {
  /** The profiles not in the list yet, A–Z. */
  agents: readonly string[];
  /** OK: the ticked ones (maybe none). */
  onAdd: (ticked: string[]) => void;
  onCancel: () => void;
}

/**
 * Add... of New Project (#61): the profiles that don't have the project yet, each with a tick
 * box, all unticked. OK adds the ticked ones, Cancel / Esc / close changes nothing.
 *
 * It renders inside New Project's `<form>`, so it has no form of its own (a nested form's
 * native submit reloads the whole app): OK is a plain button, and Enter = OK is a key handler.
 */
export function AddAgentsDialog({ agents, onAdd, onCancel }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLInputElement>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const titleId = useId();
  const listId = useId();
  const boxId = useId();
  useModal(ref, firstRef, onCancel, false);

  function ok() {
    onAdd(agents.filter((a) => ticked.has(a)));
  }

  // XP: Enter = the default button (OK), except on another button, which Enter presses.
  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Enter' || e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    ok();
  }

  return (
    <div className="new-project__backdrop new-project__backdrop--inner">
      <div
        ref={ref}
        className="window new-project__add"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            Add Agents
          </div>
          <div className="title-bar-controls">
            <button type="button" aria-label="Close" tabIndex={-1} onClick={onCancel} />
          </div>
        </div>
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Enter = OK for the controls inside */}
        <div className="window-body new-project__add-body" onKeyDown={keyDown}>
          <p className="new-project__label" id={listId}>
            Agents who don&apos;t have this project yet:
          </p>
          <ul className="new-project__list new-project__list--short" aria-labelledby={listId}>
            {agents.map((agent, i) => (
              <li key={agent} className="new-project__item">
                <input
                  type="checkbox"
                  id={`${boxId}-${i}`}
                  ref={i === 0 ? firstRef : undefined}
                  checked={ticked.has(agent)}
                  onChange={(e) => {
                    const next = new Set(ticked);
                    if (e.target.checked) next.add(agent);
                    else next.delete(agent);
                    setTicked(next);
                  }}
                />
                <label htmlFor={`${boxId}-${i}`}>
                  <img src={iconUrl('agent', 16)} alt="" width={16} height={16} />
                  <span className="new-project__item-name">{agent}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="new-project__foot">
            <button type="button" onClick={ok}>
              OK
            </button>
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

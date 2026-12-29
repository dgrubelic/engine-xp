import { useId, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { iconUrl } from '../../icons';
import { AddAgentsDialog } from './AddAgentsDialog';
import {
  addAgents,
  missingAgents,
  moveSelection,
  removeSelected,
  type AgentList,
} from './newProject';

interface Props {
  /** Every profile Hermes listed when the dialog opened. */
  all: readonly string[];
  list: AgentList;
  onChange: (list: AgentList) => void;
  /** While Hermes runs (Create): nothing can change. */
  disabled: boolean;
  /** Add Agents opened or closed: New Project draws itself inactive meanwhile (XP owner look). */
  onAddingChange?: (adding: boolean) => void;
}

/**
 * "Agents who get this project" of New Project (#61): the list (A–Z, one selected), Add... /
 * Remove, and the read-only box under it. Kept on its own so a tick-box list can replace the
 * Add... picker later without touching the dialog: the dialog only sees `list`.
 */
export function AgentsBox({ all, list, onChange, disabled, onAddingChange }: Props) {
  // Add Agents is drawn into New Project's backdrop, beside its window (not inside its <form>):
  // the host element while it is open.
  const [adding, setAddingHost] = useState<Element | null>(null);
  const labelId = useId();
  const optionId = useId();
  const missing = missingAgents(all, list);
  const selectedIndex = list.selected === null ? -1 : list.names.indexOf(list.selected);

  function setAdding(host: Element | null) {
    setAddingHost(host);
    onAddingChange?.(host !== null);
  }

  function keyDown(e: KeyboardEvent<HTMLUListElement>) {
    const moves: Record<string, Parameters<typeof moveSelection>[1]> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      Home: 'first',
      End: 'last',
    };
    const to = moves[e.key];
    if (to) {
      e.preventDefault();
      onChange(moveSelection(list, to));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      // XP: Delete = Remove while the list has focus (Backspace too, the Mac's delete key).
      e.preventDefault();
      onChange(removeSelected(list));
    }
  }

  return (
    <div className="new-project__agents">
      <p className="new-project__label" id={labelId}>
        <u>A</u>gents who get this project:
      </p>
      <ul
        className="new-project__list"
        role="listbox"
        aria-labelledby={labelId}
        aria-disabled={disabled || undefined}
        aria-activedescendant={selectedIndex >= 0 ? `${optionId}-${selectedIndex}` : undefined}
        tabIndex={disabled ? -1 : 0}
        onKeyDown={disabled ? undefined : keyDown}
        onClick={(e) => {
          if (disabled || !(e.target instanceof Element)) return;
          const name = e.target.closest<HTMLElement>('[data-agent]')?.dataset.agent;
          if (name) onChange({ names: list.names, selected: name });
        }}
      >
        {list.names.map((name, i) => (
          <li
            key={name}
            id={`${optionId}-${i}`}
            role="option"
            aria-selected={name === list.selected}
            data-agent={name}
            className={`new-project__item${name === list.selected ? ' new-project__item--selected' : ''}`}
          >
            <img src={iconUrl('agent', 16)} alt="" width={16} height={16} />
            <span className="new-project__item-name">{name}</span>
          </li>
        ))}
      </ul>
      <div className="new-project__row-buttons">
        <button
          type="button"
          disabled={disabled || missing.length === 0}
          onClick={(e) =>
            setAdding(e.currentTarget.closest('.new-project__backdrop') ?? document.body)
          }
        >
          A<u>d</u>d...
        </button>
        <button
          type="button"
          disabled={disabled || list.selected === null}
          onClick={() => onChange(removeSelected(list))}
        >
          <u>R</u>emove
        </button>
      </div>

      {/* Read-only (spec): being listed is all Hermes knows, so Allow is a fact, not a choice. */}
      <div className="new-project__perm-head" aria-hidden="true">
        <span className="new-project__perm-name">
          {list.selected === null ? 'Permissions' : `Permissions for ${list.selected}`}
        </span>
        <span className="new-project__perm-col">Allow</span>
        <span className="new-project__perm-col">Deny</span>
      </div>
      <div
        className="new-project__perm"
        role="group"
        aria-label={list.selected === null ? 'Permissions' : `Permissions for ${list.selected}`}
      >
        {list.selected !== null && (
          <div className="new-project__perm-row">
            <span className="new-project__perm-name">Gets this project</span>
            <span className="new-project__perm-col">
              <input type="checkbox" id={`${optionId}-allow`} checked disabled readOnly />
              <label htmlFor={`${optionId}-allow`}>
                <span className="visually-hidden">Gets this project: Allow</span>
              </label>
            </span>
            <span className="new-project__perm-col">
              <input type="checkbox" id={`${optionId}-deny`} checked={false} disabled readOnly />
              <label htmlFor={`${optionId}-deny`}>
                <span className="visually-hidden">Gets this project: Deny</span>
              </label>
            </span>
          </div>
        )}
      </div>

      {adding &&
        createPortal(
          <AddAgentsDialog
            agents={missing}
            onCancel={() => setAdding(null)}
            onAdd={(ticked) => {
              setAdding(null);
              onChange(addAgents(list, ticked));
            }}
          />,
          adding,
        )}
    </div>
  );
}

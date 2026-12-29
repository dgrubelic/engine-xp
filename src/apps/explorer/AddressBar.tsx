/**
 * XP Address band (#64, spec part 1): grip, "Address" label, an editable combo box with the
 * place's icon and a drop-down tree, and Go. Typed text is resolved by the window (`onGo`).
 */
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { iconUrl, type IconName } from '../../icons';
import { Grip } from './Toolbar';
import { described } from '../../shell/described';

export interface AddressEntry {
  key: string;
  /** A tree row shows a name ("src"), never a full path; the path goes in `title`. */
  label: string;
  /** Tooltip; defaults to `label`. */
  title?: string;
  icon: IconName;
  /** Tree level (indented 10 px each). */
  depth: number;
  /** The place the window shows. */
  current?: boolean;
  pick: () => void;
}

interface Props {
  icon: IconName;
  /** The place's name (our places) or full path (real folders). */
  text: string;
  entries: AddressEntry[];
  /** Enter or Go with the typed text. */
  onGo: (typed: string) => void;
  /** A change drops the typed text (the box shows `text` again) without rebuilding the box,
   * so the keyboard focus stays in it (#65 item 0). */
  resetKey?: number;
}

export function AddressBar({ icon, text, entries, onGo, resetKey = 0 }: Props) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const [shownReset, setShownReset] = useState(resetKey);
  if (shownReset !== resetKey) {
    setShownReset(resetKey);
    setTyped(null);
  }
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const comboRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const value = typed ?? text;

  function toggle(to = !open) {
    setOpen(to);
    setActive(to ? entries.findIndex((e) => e.current) : -1);
  }

  function pick(entry: AddressEntry) {
    setOpen(false);
    setTyped(null);
    entry.pick();
  }

  function go() {
    setOpen(false);
    onGo(value);
  }

  function keyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        toggle(true);
        return;
      }
      const stepBy = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => Math.max(0, Math.min(entries.length - 1, a + stepBy)));
    } else if (e.key === 'F4') {
      e.preventDefault();
      toggle();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const entry = open ? entries[active] : undefined;
      if (entry) pick(entry);
      else go();
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      } else if (typed !== null) {
        e.preventDefault();
        setTyped(null);
      }
    }
  }

  const listId = `${id}-list`;
  const inputId = `${id}-input`;
  return (
    <div className="explorer__address xp-band xp-band--addr">
      <Grip />
      <label className="explorer__address-label" htmlFor={inputId}>
        Address
      </label>
      <div
        className="address-combo"
        ref={comboRef}
        onBlur={(e) => {
          if (!comboRef.current?.contains(e.relatedTarget)) setOpen(false);
        }}
      >
        <img src={iconUrl(icon, 16)} alt="" width={16} height={16} draggable={false} />
        <input
          id={inputId}
          ref={inputRef}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="none"
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          spellCheck={false}
          autoComplete="off"
          value={value}
          data-tip={value}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={keyDown}
        />
        <button
          type="button"
          className="xp-plain address-combo__drop"
          tabIndex={-1}
          aria-label="Show the address list"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            // The list belongs to the combo box: Esc, arrows and a click elsewhere close it.
            inputRef.current?.focus();
            toggle();
          }}
        />
        {open && (
          <ul className="address-combo__list" role="listbox" id={listId} aria-label="Address">
            {entries.map((entry, i) => (
              // Keyboard: ↑/↓ + Enter in the combo box (aria-activedescendant).
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={entry.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'address-combo__option--active' : undefined}
                style={{ paddingLeft: 3 + entry.depth * 10 }}
                data-tip={entry.title ?? entry.label}
                {...described(entry.title)}
                onMouseDown={(e) => e.preventDefault()}
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(entry)}
              >
                <img
                  src={iconUrl(entry.icon, 16)}
                  alt=""
                  width={16}
                  height={16}
                  draggable={false}
                />
                <span>{entry.label}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <span className="tb tb--go">
        <button
          type="button"
          className="xp-plain tb__part"
          data-tip={`Go to '${value}'`}
          {...described(`Go to '${value}'`)}
          onClick={go}
        >
          <span className="tb__main">
            <img src={iconUrl('go', 24)} alt="" width={18} height={18} draggable={false} />
            <span className="tb__label">Go</span>
          </span>
        </button>
      </span>
    </div>
  );
}

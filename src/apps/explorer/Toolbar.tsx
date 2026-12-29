/**
 * XP's flat "Standard Buttons" toolbar (#64, designer spec part 1): a band with a grip, flat
 * buttons that are raised on hover and sunken while pressed or while their menu is open, and
 * etched separators. One Tab stop (`role="toolbar"`): ←/→ move between the buttons.
 */
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { iconUrl, TOOLBAR_ICONS, type IconName } from '../../icons';
import type { ContextMenuItem } from '../../shell/ContextMenu';
import { useDropMenu, useToggleGuard } from './dropMenu';
import { described } from '../../shell/described';

/** The roving buttons of a toolbar (split ▾ parts are not Tab/arrow stops: ↓ opens them). */
const STOP = 'button[data-tb-stop]:not(:disabled)';

/** Drawn grip at the left of every band (no drag: our bands cannot move). */
export function Grip() {
  return <span className="xp-grip" aria-hidden="true" />;
}

export function Toolbar({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const current = useRef(0);

  // Exactly one button is the Tab stop: the last one used, or the first enabled one.
  useLayoutEffect(() => {
    const stops = [...(ref.current?.querySelectorAll<HTMLElement>('button[data-tb-stop]') ?? [])];
    const enabled = stops.filter((b) => !(b as HTMLButtonElement).disabled);
    const keep = enabled.includes(stops[current.current] as HTMLElement)
      ? stops[current.current]
      : enabled[0];
    for (const b of stops) b.tabIndex = b === keep ? 0 : -1;
  });

  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const enabled = [...e.currentTarget.querySelectorAll<HTMLElement>(STOP)];
    // Esc from a split menu returns focus to its ▾ part: count it as its main part.
    const active = document.activeElement as HTMLElement | null;
    const from = active?.classList.contains('tb__arrow')
      ? (active.previousElementSibling as HTMLElement | null)
      : active;
    const at = enabled.indexOf(from as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    const next =
      enabled[(at + (e.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length];
    if (!next) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button[data-tb-stop]')];
    for (const b of all) b.tabIndex = b === next ? 0 : -1;
    current.current = all.indexOf(next);
    next.focus();
  }

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={label}
      className="explorer__toolbar xp-band xp-band--std"
      onKeyDown={keyDown}
    >
      <Grip />
      {children}
    </div>
  );
}

export function ToolbarSeparator() {
  return <span className="tb-sep" role="separator" aria-orientation="vertical" />;
}

interface ToolbarButtonProps {
  icon: IconName;
  /** Accessible name; shown on the right of the icon with `showLabel` (XP: Back only). */
  label: string;
  showLabel?: boolean;
  /** Tooltip, e.g. "Back to bakery-site". */
  tooltip?: string;
  disabled?: boolean;
  onClick?: () => void;
  /** Split button: the ▾ part opens this menu (the main part runs `onClick`). */
  split?: ContextMenuItem[];
  /** Whole-button menu (Views ▾): the entries, or `load` them on open (null = do not open). */
  menu?: ContextMenuItem[] | (() => Promise<ContextMenuItem[] | null>);
  /** Name of the drop-down menu; defaults to `label`. */
  menuLabel?: string;
}

/** One flat toolbar button (spec: 36 high, 24 px icon). */
export function ToolbarButton({
  icon,
  label,
  showLabel,
  tooltip,
  disabled,
  onClick,
  split,
  menu: whole,
  menuLabel,
}: ToolbarButtonProps) {
  const menu = useDropMenu(menuLabel ?? label);
  const guard = useToggleGuard(menu.anchor);
  const isOpen = menu.anchor !== null;
  // The XP tooltip (#140) is drawn for the mouse only; screen readers get it as a description
  // when it says more than the name ("Back to bakery-site", "Up one level").
  const description = tooltip && tooltip !== label ? tooltip : undefined;
  // One `load` at a time: a double click while Hermes answers must not ask twice.
  const loading = useRef(false);

  async function show(anchor: HTMLElement, list: ToolbarButtonProps['menu']) {
    if (Array.isArray(list)) {
      if (list.length > 0) menu.open(anchor, list);
      return;
    }
    if (!list || loading.current) return;
    loading.current = true;
    try {
      const items = await list();
      if (items && items.length > 0) menu.open(anchor, items);
    } finally {
      loading.current = false;
    }
  }

  const face = (
    <span className="tb__main">
      {/* Toolbar slots are drawn at 24; other line icons (New chat) scale down from 32. */}
      <img
        src={iconUrl(icon, (TOOLBAR_ICONS as readonly string[]).includes(icon) ? 24 : 32)}
        alt=""
        width={24}
        height={24}
        draggable={false}
      />
      {showLabel && <span className="tb__label">{label}</span>}
    </span>
  );
  const cls = [
    'tb',
    whole ? 'tb--whole' : '',
    split ? 'tb--split' : '',
    showLabel ? 'tb--labelled' : '',
    isOpen ? 'tb--open' : '',
    disabled ? 'tb--disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');

  if (whole) {
    return (
      <span className={cls} data-menu-anchor="">
        <button
          type="button"
          className="xp-plain tb__part"
          data-tb-stop=""
          aria-label={showLabel ? undefined : label}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          data-tip={tooltip}
          {...described(description)}
          disabled={disabled}
          onPointerDown={guard.onPointerDown}
          onClick={(e) => {
            if (guard.consume()) return;
            if (isOpen) menu.close();
            else void show(e.currentTarget, whole);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown') return;
            e.preventDefault();
            void show(e.currentTarget, whole);
          }}
        >
          {face}
          <span className="tb__arrow" aria-hidden="true" />
        </button>
        {menu.render()}
      </span>
    );
  }

  return (
    <span className={cls} data-menu-anchor="">
      <button
        type="button"
        className="xp-plain tb__part"
        data-tb-stop=""
        aria-label={showLabel ? undefined : label}
        data-tip={tooltip}
        {...described(description)}
        disabled={disabled}
        onClick={onClick}
        onKeyDown={(e) => {
          if (!split || e.key !== 'ArrowDown') return;
          e.preventDefault();
          const arrow = e.currentTarget.nextElementSibling;
          if (arrow instanceof HTMLElement) void show(arrow, split);
        }}
      >
        {face}
      </button>
      {split && (
        <button
          type="button"
          className="xp-plain tb__part tb__arrow"
          tabIndex={-1}
          aria-label={`${label} menu`}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          data-tip={tooltip}
          disabled={disabled}
          onPointerDown={guard.onPointerDown}
          onClick={(e) => {
            if (guard.consume()) return;
            if (isOpen) menu.close();
            else void show(e.currentTarget, split);
          }}
        />
      )}
      {menu.render()}
    </span>
  );
}

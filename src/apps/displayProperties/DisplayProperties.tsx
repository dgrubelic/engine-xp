import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useShowError } from '../../hermes/errorContext';
import { iconUrl } from '../../icons';
import {
  backgroundOf,
  POSITIONS,
  sourceKey,
  withBrowsed,
  wallpaper as appWallpaper,
  type Picture,
  type Position,
  type Source,
  type Wallpaper,
  type WallpaperState,
} from '../../shell/wallpaper';
import { useWindowManager } from '../../wm/context';
import type { AppProps } from '../types';
import './displayProperties.css';

/** The preview monitor's screen, in CSS px (XP's 4:3 picture of the screen). */
const SCREEN_WIDTH = 152;

/** Rows a PageUp/PageDown moves in the Background list. */
const PAGE = 5;

/**
 * Display Properties (#69), XP's Desktop tab: a preview monitor, the Background list (every
 * wallpaper in the own folder, our photo, (None) and the Browse... picture), Browse... (the
 * Mac file picker, through Rust), Position (Center / Tile / Stretch), and OK / Cancel / Apply.
 * Nothing changes until OK or Apply; the choice is remembered (`src/shell/wallpaper.ts`).
 * Only the Desktop tab exists: XP's other tabs (Themes, Screen Saver, Appearance, Settings),
 * Color and Customize Desktop... have nothing behind them here, so they are left out.
 */
export function DisplayProperties({
  windowId,
  store = appWallpaper,
}: AppProps & { store?: Wallpaper }) {
  const { dispatch } = useWindowManager();
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const showError = useShowError();
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const browseRef = useRef<HTMLButtonElement>(null);
  /** Set when the file picker closed: Browse... takes the focus back once enabled. */
  const refocusBrowse = useRef(false);
  const [pending, setPending] = useState<{ source: Source; position: Position } | null>(null);
  const [preview, setPreview] = useState<{ key: string; picture: Picture | null } | null>(null);
  const [browsing, setBrowsing] = useState(false);
  /** The Browse... picture waiting for OK/Apply: only in this dialog's list until then. */
  const [browsed, setBrowsed] = useState<string | null>(null);
  /** Counts Browse... picks: a second pick with the same file name still needs a new preview. */
  const [picks, setPicks] = useState(0);

  const selected = pending?.source ?? state.current;
  const position = pending?.position ?? state.position;
  const selectedKey = sourceKey(selected);
  const dirty =
    pending !== null &&
    (sourceKey(pending.source) !== sourceKey(state.current) || pending.position !== state.position);
  const entries = withBrowsed(state.entries, browsed);
  const index = Math.max(
    0,
    entries.findIndex((e) => e.key === selectedKey),
  );

  // The selected picture for the preview (read once, cached by the store).
  useEffect(() => {
    let live = true;
    void store.preview(selected).then((picture) => {
      if (live) setPreview({ key: selectedKey, picture });
    });
    return () => {
      live = false;
    };
    // `selected` is rebuilt each render; its key says when it really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, selectedKey, picks]);

  // The list has the focus when the window opens (keyboard users start choosing at once).
  useEffect(() => {
    listRef.current?.focus();
  }, []);

  // Keep the selected row in view.
  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedKey]);

  const close = () => dispatch({ type: 'close', id: windowId });
  /** Commits the pending choice; false when that failed (the dialog stays open). */
  const apply = async () => {
    if (pending && dirty) {
      try {
        await store.choose(pending.source, pending.position);
      } catch (e) {
        showError(e, { title: 'Display Properties' });
        return false;
      }
      // An applied Browse... picture is now the store's own picture entry.
      if (pending.source.kind === 'browsed') setBrowsed(null);
    }
    setPending(null);
    return true;
  };
  const ok = async () => {
    if (await apply()) close();
  };

  // XP dialog keys: Esc = Cancel, Enter = OK (a focused button does its own Enter).
  const okRef = useRef(ok);
  const closeRef = useRef(close);
  useEffect(() => {
    okRef.current = ok;
    closeRef.current = close;
  });
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
      } else if (
        e.key === 'Enter' &&
        !(e.target instanceof Element && e.target.closest('button, select'))
      ) {
        e.preventDefault();
        void okRef.current();
      }
    }
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, []);

  const choose = (source: Source) => setPending({ source, position });
  const chooseAt = (i: number) => {
    const entry = entries[Math.min(entries.length - 1, Math.max(0, i))];
    if (entry) choose(entry.source);
  };

  function onListKey(e: React.KeyboardEvent) {
    const keys: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: entries.length - 1,
      PageDown: index + PAGE,
      PageUp: index - PAGE,
    };
    const to = keys[e.key];
    if (to !== undefined) {
      e.preventDefault();
      chooseAt(to);
      return;
    }
    // Type a letter: the next entry starting with it (XP list boxes).
    if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const ch = e.key.toLowerCase();
      const n = entries.length;
      for (let step = 1; step <= n; step++) {
        const entry = entries[(index + step) % n]!;
        if (entry.label.replace(/^\(/, '').toLowerCase().startsWith(ch)) {
          e.preventDefault();
          choose(entry.source);
          return;
        }
      }
    }
  }

  async function browse() {
    setBrowsing(true);
    let failed = false;
    try {
      // Cancel in the file picker = null: nothing changes at all.
      const source = await store.browse();
      if (source?.kind === 'browsed') {
        setBrowsed(source.file);
        setPicks((n) => n + 1);
        choose(source);
      }
    } catch (e) {
      failed = true;
      showError(e, { title: 'Display Properties' });
    } finally {
      // XP: after the file dialog closes (pick or cancel), focus is back on Browse... so
      // Enter or Esc work at once (#67). An error dialog keeps the focus it took.
      refocusBrowse.current = !failed;
      setBrowsing(false);
    }
  }

  // Browse... is disabled while the picker is open, so it can take the focus only once it
  // is enabled again: after the render that ends `browsing`.
  useEffect(() => {
    if (browsing || !refocusBrowse.current) return;
    refocusBrowse.current = false;
    browseRef.current?.focus();
  }, [browsing]);

  const shown: WallpaperState['shown'] =
    selected.kind === 'ours' || selected.kind === 'none'
      ? { kind: selected.kind }
      : preview?.key === selectedKey && preview.picture
        ? { kind: 'picture', picture: preview.picture }
        : { kind: 'none' };
  const scale = SCREEN_WIDTH / Math.max(SCREEN_WIDTH, window.innerWidth || 1024);
  const screen = backgroundOf(shown, position, scale);
  const unreadable =
    selected.kind !== 'none' &&
    selected.kind !== 'ours' &&
    preview?.key === selectedKey &&
    preview.picture === null;

  return (
    <div className="display-props" ref={rootRef}>
      {/* XP.css draws tabs only for `menu[role=tablist]`. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role */}
      <menu role="tablist" aria-label="Display Properties">
        <button
          type="button"
          role="tab"
          id={`${id}-tab`}
          aria-selected
          aria-controls={`${id}-panel`}
        >
          Desktop
        </button>
      </menu>
      <article
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-tab`}
        className="display-props__panel"
      >
        <div className="display-props__monitor" aria-hidden="true">
          <div
            className={
              screen.ours ? 'display-props__screen wallpaper-ours' : 'display-props__screen'
            }
            data-position={position}
            style={screen.style}
          />
          <span className="display-props__led" />
        </div>
        <p className="display-props__note" role="status">
          {unreadable ? 'This picture could not be read.' : ''}
        </p>
        <div className="display-props__label" id={`${id}-bg`}>
          Background:
        </div>
        <div className="display-props__row">
          <ul
            ref={listRef}
            className="display-props__list"
            role="listbox"
            tabIndex={0}
            aria-labelledby={`${id}-bg`}
            aria-activedescendant={`${id}-opt-${index}`}
            onKeyDown={onListKey}
          >
            {entries.map((entry, i) => (
              // Keyboard choosing is on the listbox (aria-activedescendant).
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={entry.key}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={entry.key === selectedKey}
                className="display-props__option"
                onClick={() => {
                  choose(entry.source);
                  listRef.current?.focus();
                }}
              >
                {entry.source.kind !== 'none' && (
                  <img src={iconUrl('picture', 16)} alt="" width={16} height={16} />
                )}
                <span>{entry.label}</span>
              </li>
            ))}
          </ul>
          <div className="display-props__side">
            <button ref={browseRef} type="button" disabled={browsing} onClick={() => void browse()}>
              Browse...
            </button>
            <label htmlFor={`${id}-pos`} className="display-props__label">
              Position:
            </label>
            <select
              id={`${id}-pos`}
              value={position}
              disabled={selected.kind === 'none'}
              onChange={(e) =>
                setPending({ source: selected, position: e.target.value as Position })
              }
            >
              {POSITIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </article>
      <div className="display-props__buttons">
        <button type="button" onClick={() => void ok()}>
          OK
        </button>
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button type="button" disabled={!dirty} onClick={() => void apply()}>
          Apply
        </button>
      </div>
    </div>
  );
}

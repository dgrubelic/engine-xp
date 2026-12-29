import { useRef, useState } from 'react';
import { iconUrl } from '../../icons';
import { downloadOrder, downloadPath } from '../../icons/collection';
import {
  OWN_SIZES,
  OWN_SLOTS,
  type Candidate,
  type Origin,
  type OwnIconsState,
  type SlotInfo,
} from '../../icons/ownIcons';
import type { OwnFolderInfo, OwnSource } from '../../hermes/ownFolder';
import { labelOf, type WallpaperState } from '../../shell/wallpaper';
import { described } from '../../shell/described';

interface Props {
  id: string;
  state: OwnIconsState;
  wallpaper: WallpaperState;
  onPick: () => void;
  /** Forget only the folder of this source (Remove). */
  onRemove: (source: OwnSource) => void;
  onReset: () => void;
  onChangeBackground: () => void;
}

const PROBLEM_TEXT: Record<SlotInfo['problems'][number]['problem'], string> = {
  outside: 'leads outside the folder',
  not_a_file: 'is not a file',
  too_big: 'is too big',
  unreadable: 'could not be read',
  broken: 'is not a usable image',
};

/** What each kind of folder is called in the setting (#106). */
const SOURCE_LABEL: Record<OwnSource, string> = {
  own: 'Your icon set',
  marchmountain: 'High-resolution icon pack',
  'windows-ui-assets': 'XP icon collection',
};

/** Where a used file came from, for the preview (#106). */
const ORIGIN_TEXT: Record<Origin, string> = {
  file: 'your file',
  marchmountain: 'high-resolution pack',
  'windows-ui-assets': 'XP collection',
};

/** Last part of a file name, for the short status line. */
const short = (name: string) => name.replace(/^.*\//, '');

/**
 * The files a slot uses with their source: one name when one file serves every size, else each
 * file with its sizes (`16: agent-16.png · 24, 32: agent.svg`), then where they came from.
 */
function usedText(info: SlotInfo): string | null {
  const byFile = new Map<string, { used: Candidate; sizes: number[] }>();
  for (const size of OWN_SIZES) {
    const used = info.used[size];
    if (!used) continue;
    const key = `${used.source}\n${used.name}`;
    const entry = byFile.get(key) ?? { used, sizes: [] };
    entry.sizes.push(size);
    byFile.set(key, entry);
  }
  const files = [...byFile.values()];
  if (files.length === 0) return null;
  const origins = [...new Set(files.map((f) => ORIGIN_TEXT[f.used.origin]))].join(', ');
  if (files.length === 1 && files[0]!.sizes.length === OWN_SIZES.length) {
    return `${short(files[0]!.used.name)} (${origins})`;
  }
  // No-break spaces keep each "sizes: file" pair on one line; lines break only at the " · ".
  const list = files
    .map(({ used, sizes }) => `${sizes.join(',\u00a0')}:\u00a0${short(used.name)}`)
    .join(' · ');
  return `${list} (${origins})`;
}

/** What the slot looks for when nothing was found. */
function looksFor(slot: string): string {
  const known = downloadOrder(slot)
    .map((d) => downloadPath(d, slot))
    .filter((p): p is string => p !== null)
    .map(short);
  return [`${slot}.png (or .svg, .ico)`, ...known].join(' or ');
}

/** The wallpaper row's text: what the folders gave (Bliss first), or why ours is used. */
function wallpaperText(w: WallpaperState): { found: boolean; text: string; title: string } {
  const f = w.folder;
  if (f.status !== 'ready') {
    const title =
      f.status === 'out_of_reach'
        ? 'This folder holds icons only; choose the whole collection for its wallpapers'
        : 'Looks for a wallpapers folder in your folder';
    return { found: false, text: 'Using ours', title };
  }
  const usable = f.files.filter((x) => x.problem === null).map((x) => short(x.name));
  if (usable.length === 0) {
    return { found: false, text: 'Using ours', title: 'No .bmp, .jpg or .png wallpapers found' };
  }
  const first = f.bliss ?? usable[0]!;
  const more = usable.length - 1;
  return {
    found: true,
    text: `Found: ${first}${more > 0 ? ` and ${more} more` : ''}`,
    title: usable.map(labelOf).join('\n'),
  };
}

/**
 * The Icons setting (#68, #106): the chosen folders (one per kind), Choose / Reset, and a
 * preview of every slot as it is drawn right now (through the one lookup), with the file and
 * where it came from.
 */
export function IconsSetting({
  id,
  state,
  wallpaper,
  onPick,
  onRemove,
  onReset,
  onChangeBackground,
}: Props) {
  const busy = state.status === 'loading';
  const folders = state.status === 'off' ? [] : state.folders;
  const slots = state.status === 'ready' ? state.slots : null;
  const bySlot = new Map(slots?.map((s) => [s.slot, s]));

  return (
    <section className="cpanel__section" aria-labelledby={`${id}-title`}>
      <h3 className="cpanel__section-title" id={`${id}-title`}>
        Icons and desktop background
      </h3>
      <p>
        Show your own icons from a folder on your Mac: files named after the slots below, like{' '}
        <code>folder.png</code> or <code>folder-16.png</code> (<code>.png</code>, <code>.ico</code>{' '}
        or <code>.svg</code>), or an unzipped icon download Engine XP knows. A{' '}
        <code>wallpapers</code> folder inside adds its pictures to Display Properties. Engine XP
        reads only those names, never changes the folder, and keeps only its path. Anything missing
        uses our icon. You can choose one folder of each kind (your own set, the high-resolution
        pack, the XP collection); choosing the same kind again replaces it, and your own files come
        first.
      </p>
      <FolderList
        id={id}
        folders={folders}
        busy={busy}
        onPick={onPick}
        onRemove={onRemove}
        onReset={onReset}
      />
      {state.status === 'error' && (
        <p className="cpanel__note" role="alert">
          A folder could not be read ({state.message}). Engine XP&rsquo;s own icons are in use.
        </p>
      )}

      <h4 className="cpanel__preview-title" id={`${id}-preview`}>
        Preview {busy && <span className="cpanel__busy">(reading the folder…)</span>}
      </h4>
      <ul className="cpanel__slots" aria-labelledby={`${id}-preview`}>
        <WallpaperRow wallpaper={wallpaper} onChange={onChangeBackground} />
        {OWN_SLOTS.map((slot) => {
          const info = bySlot.get(slot);
          const used = info ? usedText(info) : null;
          const usedFiles = info
            ? [...new Set(OWN_SIZES.map((z) => info.used[z]?.name ?? null))]
            : [];
          const problems = info?.problems ?? [];
          return (
            <li key={slot} className="cpanel__slot" data-found={used ? 'yes' : 'no'}>
              <span className="cpanel__slot-icons">
                <img src={iconUrl(slot, 32)} alt="" width={32} height={32} />
                <img src={iconUrl(slot, 16)} alt="" width={16} height={16} />
              </span>
              <span className="cpanel__slot-name">{slot}</span>
              <span className="cpanel__slot-state">
                {used ? (
                  <span
                    data-tip={usedFiles.filter(Boolean).join('\n')}
                    {...described(usedFiles.filter(Boolean).join(', '))}
                  >
                    Found: {used}
                  </span>
                ) : (
                  <span
                    data-tip={`Looks for ${looksFor(slot)}`}
                    {...described(`Looks for ${looksFor(slot)}`)}
                  >
                    Using ours
                  </span>
                )}
                {problems.map((p) => (
                  <span
                    key={`${p.source}\n${p.name}`}
                    className="cpanel__problem"
                    data-tip={p.name}
                    {...described(p.name)}
                  >
                    {short(p.name)} {PROBLEM_TEXT[p.problem]}
                  </span>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The chosen folders as an XP list box with its buttons (#106 round 1), the form of Display
 * Properties > Desktop > Customize Desktop > Web tab ("Web pages:" list, Delete greyed until a
 * row is selected): one row per folder, Choose folder... adds or replaces one, Remove forgets
 * the selected one only, Reset forgets them all.
 */
function FolderList({
  id,
  folders,
  busy,
  onPick,
  onRemove,
  onReset,
}: {
  id: string;
  folders: readonly OwnFolderInfo[];
  busy: boolean;
  onPick: () => void;
  onRemove: (source: OwnSource) => void;
  onReset: () => void;
}) {
  const [picked, setPicked] = useState<OwnSource | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  // A removed or replaced folder is no longer selected.
  const index = folders.findIndex((f) => f.source === picked);
  const selected = index >= 0 ? folders[index]! : null;
  const optionId = (i: number) => `${id}-folder-${i}`;

  function onListKey(e: React.KeyboardEvent) {
    const last = folders.length - 1;
    const keys: Record<string, number> = {
      ArrowDown: index < 0 ? 0 : Math.min(last, index + 1),
      ArrowUp: index < 0 ? 0 : Math.max(0, index - 1),
      Home: 0,
      End: last,
    };
    const to = keys[e.key];
    if (to !== undefined && last >= 0) {
      e.preventDefault();
      setPicked(folders[to]!.source);
    } else if (e.key === 'Delete' && selected && !busy) {
      e.preventDefault();
      remove(selected.source);
    }
  }

  function remove(source: OwnSource) {
    setPicked(null);
    // The Remove button greys out: keep the focus in the form (the list, or Choose folder...
    // when the last folder goes).
    (folders.length > 1 ? listRef.current : chooseRef.current)?.focus();
    onRemove(source);
  }

  return (
    <div className="cpanel__folder">
      <div className="cpanel__label" id={`${id}-folders`}>
        Folders:
      </div>
      {folders.length === 0 ? (
        <p className="cpanel__folders cpanel__folders--empty">
          None chosen: Engine XP&rsquo;s own icons.
        </p>
      ) : (
        <ul
          ref={listRef}
          className="cpanel__folders"
          role="listbox"
          tabIndex={0}
          aria-labelledby={`${id}-folders`}
          aria-activedescendant={selected ? optionId(index) : undefined}
          onKeyDown={onListKey}
        >
          {folders.map((f, i) => (
            // Keyboard choosing is on the listbox (aria-activedescendant).
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events
            <li
              key={f.source}
              id={optionId(i)}
              role="option"
              aria-selected={f.source === picked}
              className="cpanel__folder-row"
              data-tip={f.path}
              onClick={() => {
                setPicked(f.source);
                listRef.current?.focus();
              }}
            >
              <span className="cpanel__folder-kind">{SOURCE_LABEL[f.source]}</span>
              {/* The path's tail stays visible (`…/Icon Pack`); the whole path is the tip,
                  with no described(): the full path is already this row's text. */}
              <span className="cpanel__path">
                <bdi dir="ltr">{f.path}</bdi>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="cpanel__buttons">
        <button type="button" ref={chooseRef} disabled={busy} onClick={onPick}>
          Choose folder…
        </button>
        <button
          type="button"
          disabled={!selected || busy}
          onClick={() => selected && remove(selected.source)}
        >
          Remove
        </button>
        <button type="button" disabled={folders.length === 0} onClick={onReset}>
          Reset
        </button>
      </div>
    </div>
  );
}

/** The preview's desktop background row (#69): found / using ours, and the way to change it. */
function WallpaperRow({
  wallpaper,
  onChange,
}: {
  wallpaper: WallpaperState;
  onChange: () => void;
}) {
  const { found, text, title } = wallpaperText(wallpaper);
  const problems = wallpaper.folder.status === 'ready' ? wallpaper.folder.files : [];
  return (
    <li className="cpanel__slot" data-found={found ? 'yes' : 'no'} data-slot="wallpaper">
      <span className="cpanel__slot-icons">
        <img src={iconUrl('desktop', 32)} alt="" width={32} height={32} />
        <img src={iconUrl('desktop', 16)} alt="" width={16} height={16} />
      </span>
      <span className="cpanel__slot-name">wallpaper</span>
      <span className="cpanel__slot-state">
        <span data-tip={title} {...described(title)}>
          {text}
        </span>
        {problems
          .filter((p) => p.problem !== null)
          .map((p) => (
            <span key={p.name} className="cpanel__problem" data-tip={p.name} {...described(p.name)}>
              {short(p.name)} {PROBLEM_TEXT[p.problem!]}
            </span>
          ))}
        <button type="button" className="xp-plain cpanel__link" onClick={onChange}>
          Change the desktop background
        </button>
      </span>
    </li>
  );
}

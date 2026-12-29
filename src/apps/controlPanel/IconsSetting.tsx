import { iconUrl } from '../../icons';
import {
  OWN_SIZES,
  OWN_SLOTS,
  mappedFile,
  type OwnIconsState,
  type SlotInfo,
} from '../../icons/ownIcons';
import { labelOf, type WallpaperState } from '../../shell/wallpaper';

interface Props {
  id: string;
  state: OwnIconsState;
  wallpaper: WallpaperState;
  onPick: () => void;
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

/** Last part of a file name, for the short status line. */
const short = (name: string) => name.replace(/^.*\//, '');

/**
 * The files a slot uses: one name when one file serves every size, else each file with its
 * sizes (`16: agent-16.png · 24, 32: agent.ico`).
 */
function usedText(info: SlotInfo): string | null {
  const sizesByFile = new Map<string, number[]>();
  for (const size of OWN_SIZES) {
    const file = info.used[size];
    if (file) sizesByFile.set(file, [...(sizesByFile.get(file) ?? []), size]);
  }
  const files = [...sizesByFile];
  if (files.length === 0) return null;
  if (files.length === 1 && files[0]![1].length === OWN_SIZES.length) return short(files[0]![0]);
  // No-break spaces keep each "sizes: file" pair on one line; lines break only at the " · ".
  return files.map(([file, sizes]) => `${sizes.join(',\u00a0')}:\u00a0${short(file)}`).join(' · ');
}

/** What the slot looks for when nothing was found. */
function looksFor(slot: string): string {
  const mapped = mappedFile(slot);
  return mapped ? `${short(mapped)} or ${slot}.png` : `${slot}.png`;
}

/** The wallpaper row's text: what the folder gave (Bliss first), or why ours is used. */
function wallpaperText(w: WallpaperState): { found: boolean; text: string; title: string } {
  const f = w.folder;
  if (f.status !== 'ready') {
    const title =
      f.status === 'out_of_reach'
        ? 'This folder holds icons only; choose the whole collection for its wallpapers'
        : 'Looks for Wallpapers/Windows XP/Desktop in the folder';
    return { found: false, text: 'Using ours', title };
  }
  const usable = f.files.filter((x) => x.problem === null).map((x) => short(x.name));
  if (usable.length === 0) {
    return { found: false, text: 'Using ours', title: 'No .bmp or .jpg wallpapers found' };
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
 * The Icons setting (#68): the chosen folder, Choose / Reset, and a preview of every slot as
 * it is drawn right now (through the one lookup), with where each came from.
 */
export function IconsSetting({ id, state, wallpaper, onPick, onReset, onChangeBackground }: Props) {
  const busy = state.status === 'loading';
  const slots = state.status === 'ready' ? state.slots : null;
  const bySlot = new Map(slots?.map((s) => [s.slot, s]));

  return (
    <section className="cpanel__section" aria-labelledby={`${id}-title`}>
      <h3 className="cpanel__section-title" id={`${id}-title`}>
        Icons and desktop background
      </h3>
      <p>
        Show XP&rsquo;s own icons from a folder of XP icon files (<code>.ico</code> or{' '}
        <code>.png</code>) on your Mac. Engine XP looks for the XP file names in its icon mapping
        (point at a slot below to see which), or files named after the slots below, like{' '}
        <code>folder.png</code> or <code>folder-16.png</code>. It reads only those names, never
        changes the folder, and keeps only its path. Anything missing uses our icon. The same
        folder&rsquo;s <code>Wallpapers/Windows XP/Desktop</code> pictures (<code>.bmp</code>,{' '}
        <code>.jpg</code>) are offered in Display Properties; Bliss is shown when it is there.
      </p>
      <p className="cpanel__folder">
        <span className="cpanel__label">Folder:</span>{' '}
        {state.status === 'off' ? (
          <span>None chosen: Engine XP&rsquo;s own icons.</span>
        ) : (
          <span className="cpanel__path" title={state.folder}>
            {state.folder}
          </span>
        )}
      </p>
      {state.status === 'error' && (
        <p className="cpanel__note" role="alert">
          The folder could not be read ({state.message}). Engine XP&rsquo;s own icons are in use.
        </p>
      )}
      <div className="cpanel__buttons">
        <button type="button" disabled={busy} onClick={onPick}>
          Choose folder…
        </button>
        <button type="button" disabled={state.status === 'off'} onClick={onReset}>
          Reset
        </button>
      </div>

      <h4 className="cpanel__preview-title" id={`${id}-preview`}>
        Preview {busy && <span className="cpanel__busy">(reading the folder…)</span>}
      </h4>
      <ul className="cpanel__slots" aria-labelledby={`${id}-preview`}>
        <WallpaperRow wallpaper={wallpaper} onChange={onChangeBackground} />
        {OWN_SLOTS.map((slot) => {
          const info = bySlot.get(slot);
          const used = info ? usedText(info) : null;
          const usedFiles = info ? [...new Set(OWN_SIZES.map((z) => info.used[z]))] : [];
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
                  <span title={usedFiles.filter(Boolean).join('\n')}>Found: {used}</span>
                ) : (
                  <span title={`Looks for ${looksFor(slot)}`}>Using ours</span>
                )}
                {problems.map((p) => (
                  <span key={p.name} className="cpanel__problem" title={p.name}>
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
        <span title={title}>{text}</span>
        {problems
          .filter((p) => p.problem !== null)
          .map((p) => (
            <span key={p.name} className="cpanel__problem" title={p.name}>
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

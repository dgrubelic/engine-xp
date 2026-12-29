import type { ShellFont } from '../../shell/shellFont';

interface Props {
  id: string;
  /** The font this Mac draws the shell in (null = can't be told). */
  font: ShellFont | null;
}

/**
 * Font (#69): which font the shell is drawn in. Tahoma is the Mac's own (macOS ships it);
 * Engine XP has no font file and no font picker. A Mac without Tahoma gets our substitute.
 */
export function FontSetting({ id, font }: Props) {
  const text =
    font === 'Tahoma'
      ? 'Tahoma (the Tahoma that comes with macOS)'
      : font === null
        ? 'Tahoma if this Mac has it, else Verdana'
        : `${font} (Tahoma was not found on this Mac, so Engine XP uses ${font})`;
  return (
    <section className="cpanel__section" aria-labelledby={`${id}-title`}>
      <h3 className="cpanel__section-title" id={`${id}-title`}>
        Font
      </h3>
      <p className="cpanel__folder">
        <span className="cpanel__label">In use:</span> <span>{text}</span>
      </p>
    </section>
  );
}

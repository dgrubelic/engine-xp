/**
 * Which font the shell draws with (#69). `--shell-font` (index.css) names the Mac's own Tahoma
 * first (macOS ships it; Engine XP has no font file and no font picker), then our substitutes.
 * Control Panel shows which one this Mac actually uses.
 */

/** `--shell-font` in index.css, in order (the generic family last). */
export const SHELL_FONTS = ['Tahoma', 'Segoe UI', 'Verdana'] as const;

export type ShellFont = (typeof SHELL_FONTS)[number] | 'sans-serif';

/** Width of a sample in `font` (null when the canvas can't measure, e.g. jsdom). */
export type Measure = (font: string) => number | null;

function canvasMeasure(): Measure {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = document.createElement('canvas').getContext('2d');
  } catch {
    ctx = null;
  }
  return (font) => {
    if (!ctx) return null;
    ctx.font = font;
    return ctx.measureText('mmmmmmmmmmlli WWW 0123456789').width;
  };
}

/**
 * True when `family` is installed: text in "family, generic" measures differently from the
 * generic alone, for both a monospace and a serif fallback. null when nothing can be measured.
 */
export function hasFont(family: string, measure: Measure): boolean | null {
  let measured = false;
  for (const generic of ['monospace', 'serif']) {
    const base = measure(`72px ${generic}`);
    const withFont = measure(`72px '${family}', ${generic}`);
    if (base === null || withFont === null) return null;
    measured = true;
    if (base !== withFont) return true;
  }
  return measured ? false : null;
}

/** The first font of `--shell-font` this Mac has, or null when it can't be told. */
export function shellFont(measure: Measure = canvasMeasure()): ShellFont | null {
  for (const family of SHELL_FONTS) {
    const has = hasFont(family, measure);
    if (has === null) return null;
    if (has) return family;
  }
  return 'sans-serif';
}

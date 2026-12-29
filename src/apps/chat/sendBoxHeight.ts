/** A growing text box grows up to this many lines (#100), or the room it is given, then scrolls. */
export const MAX_LINES = 8;

export interface TextBoxMeasure {
  /** The box's height with no text grown into it (the CSS height), border box. */
  start: number;
  /** `scrollHeight` measured at the start height: text plus padding. */
  scrollHeight: number;
  lineHeight: number;
  /** Top + bottom padding. */
  padding: number;
  /** Top + bottom border. */
  border: number;
  /** The most the box may take (border box), measured at the start height. */
  room: number;
}

export interface SendBoxMeasure extends Omit<TextBoxMeasure, 'room'> {
  /** Content height of the chat window (inside its padding). */
  windowContent: number;
}

/**
 * Border-box height for a growing text box: the text's height, never below the start height,
 * capped at 8 lines or `room` (whichever is smaller). `scrolls` = the text is taller than the
 * cap, so the box scrolls inside itself.
 */
export function textBoxHeight(m: TextBoxMeasure): { height: number; scrolls: boolean } {
  const lines = MAX_LINES * m.lineHeight + m.padding + m.border;
  const cap = Math.max(m.start, Math.min(lines, Math.floor(m.room)));
  const wanted = Math.max(m.start, Math.ceil(m.scrollHeight + m.border));
  return { height: Math.min(wanted, cap), scrolls: wanted > cap };
}

/** The chat's message box (#100): capped at 8 lines or a third of the window content. */
export function sendBoxHeight({ windowContent, ...m }: SendBoxMeasure) {
  return textBoxHeight({ ...m, room: windowContent / 3 });
}

/**
 * Room for the Add an agent description box (#134): its start height plus what the dialog has
 * left before it reaches its max height (`available`), so the dialog grows with the box and
 * Create and Cancel stay on screen. All measured with the box at its start height.
 */
export function roomInDialog(m: { start: number; dialog: number; available: number }) {
  return m.start + Math.max(0, m.available - m.dialog);
}

export interface FitOptions {
  /** The most the box may take (border box). Called while the box is at its start height. */
  room: () => number;
  /** Held at its current height while measuring, so nothing around the box moves. */
  hold?: HTMLElement | null;
  /** Start height if layout gives none (jsdom). */
  startFallback?: number;
}

const LINE_FALLBACK = 15;

const px = (value: string) => parseFloat(value) || 0;

/** Measures a growing text box and sets its height and overflow. */
export function fitTextBox(
  box: HTMLTextAreaElement,
  { room, hold, startFallback = 0 }: FitOptions,
) {
  const keep = box.scrollTop;
  // Measuring needs the box back at its start height for a moment.
  if (hold) hold.style.height = `${hold.offsetHeight}px`;
  box.style.height = '';
  const cs = getComputedStyle(box);
  const padding = px(cs.paddingTop) + px(cs.paddingBottom);
  const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
  const start = box.offsetHeight || startFallback;
  if (!start) {
    // No layout and no fallback (jsdom): leave the box at its CSS height.
    if (hold) hold.style.height = '';
    return;
  }
  const { height, scrolls } = textBoxHeight({
    start,
    scrollHeight: box.scrollHeight,
    // `line-height: normal` (the app's) reads as no number: 1.25 em is never less than the
    // real line pitch of its fonts (14-15 px at 12 px), so 8 whole lines always fit.
    lineHeight: px(cs.lineHeight) || px(cs.fontSize) * 1.25 || LINE_FALLBACK,
    padding,
    border,
    room: room(),
  });
  const contentBox = cs.boxSizing !== 'border-box';
  box.style.height = `${contentBox ? height - padding - border : height}px`;
  box.style.overflowY = scrolls ? 'auto' : 'hidden';
  if (hold) hold.style.height = '';
  if (!scrolls) return;
  // Keep the caret in view: typing at the end follows the text, otherwise stay put.
  box.scrollTop = box.selectionEnd >= box.value.length ? box.scrollHeight : keep;
}

/** Starting height if layout gives none (jsdom); matches `.chat-window__send textarea`. */
const START_FALLBACK = 58;

/** Fits the chat's message box. The window itself never changes size. */
export function fitSendBox(box: HTMLTextAreaElement) {
  fitTextBox(box, {
    // The form holds its current height meanwhile, or the messages panel would grow for that
    // layout and lose its scroll position (a view at the bottom would come loose).
    hold: box.parentElement,
    startFallback: START_FALLBACK,
    room: () => {
      const windowEl = box.closest<HTMLElement>('.chat-window');
      if (!windowEl) return 0;
      const wcs = getComputedStyle(windowEl);
      return (windowEl.clientHeight - px(wcs.paddingTop) - px(wcs.paddingBottom)) / 3;
    },
  });
}

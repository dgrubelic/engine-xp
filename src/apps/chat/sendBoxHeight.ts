/** The message box grows up to this many lines (#100), or a third of the window, then scrolls. */
export const MAX_LINES = 8;

export interface SendBoxMeasure {
  /** The box's height with no text grown into it (the CSS height), border box. */
  start: number;
  /** `scrollHeight` measured at the start height: text plus padding. */
  scrollHeight: number;
  lineHeight: number;
  /** Top + bottom padding. */
  padding: number;
  /** Top + bottom border. */
  border: number;
  /** Content height of the chat window (inside its padding). */
  windowContent: number;
}

/**
 * Border-box height for the message box: the text's height, never below the start height,
 * capped at 8 lines or a third of the window content (whichever is smaller). `scrolls` = the
 * text is taller than the cap, so the box scrolls inside itself.
 */
export function sendBoxHeight(m: SendBoxMeasure): { height: number; scrolls: boolean } {
  const lines = MAX_LINES * m.lineHeight + m.padding + m.border;
  const cap = Math.max(m.start, Math.min(lines, Math.floor(m.windowContent / 3)));
  const wanted = Math.max(m.start, Math.ceil(m.scrollHeight + m.border));
  return { height: Math.min(wanted, cap), scrolls: wanted > cap };
}

/** Starting height if layout gives none (jsdom); matches `.chat-window__send textarea`. */
const START_FALLBACK = 58;
const LINE_FALLBACK = 15;

const px = (value: string) => parseFloat(value) || 0;

/** Measures the box and sets its height and overflow. The window itself never changes size. */
export function fitSendBox(box: HTMLTextAreaElement) {
  const keep = box.scrollTop;
  // Measuring needs the box back at its start height for a moment. The form holds its current
  // height meanwhile, or the messages panel would grow for that layout and lose its scroll
  // position (a view at the bottom would come loose).
  const form = box.parentElement;
  if (form) form.style.height = `${form.offsetHeight}px`;
  box.style.height = '';
  const cs = getComputedStyle(box);
  const padding = px(cs.paddingTop) + px(cs.paddingBottom);
  const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
  const windowEl = box.closest<HTMLElement>('.chat-window');
  const wcs = windowEl ? getComputedStyle(windowEl) : null;
  const windowContent = windowEl
    ? windowEl.clientHeight - px(wcs?.paddingTop ?? '') - px(wcs?.paddingBottom ?? '')
    : 0;
  const { height, scrolls } = sendBoxHeight({
    start: box.offsetHeight || START_FALLBACK,
    scrollHeight: box.scrollHeight,
    // `line-height: normal` (the app's) reads as no number: 1.25 em is never less than the
    // real line pitch of its fonts (14-15 px at 12 px), so 8 whole lines always fit.
    lineHeight: px(cs.lineHeight) || px(cs.fontSize) * 1.25 || LINE_FALLBACK,
    padding,
    border,
    windowContent,
  });
  const contentBox = cs.boxSizing !== 'border-box';
  box.style.height = `${contentBox ? height - padding - border : height}px`;
  box.style.overflowY = scrolls ? 'auto' : 'hidden';
  if (form) form.style.height = '';
  if (!scrolls) return;
  // Keep the caret in view: typing at the end follows the text, otherwise stay put.
  box.scrollTop = box.selectionEnd >= box.value.length ? box.scrollHeight : keep;
}

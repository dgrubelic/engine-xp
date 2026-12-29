import { describe, expect, it } from 'vitest';
import { MAX_LINES, sendBoxHeight } from './sendBoxHeight';

// A 48 px box, 15 px lines, 2+2 px padding, 1+1 px border.
const base = { start: 48, lineHeight: 15, padding: 4, border: 2, windowContent: 900 };

describe('message box height (#100)', () => {
  it('stays at the start height while the text fits', () => {
    expect(sendBoxHeight({ ...base, scrollHeight: 19 })).toEqual({ height: 48, scrolls: false });
    expect(sendBoxHeight({ ...base, scrollHeight: 46 })).toEqual({ height: 48, scrolls: false });
  });

  it('grows with the text, line by line', () => {
    expect(sendBoxHeight({ ...base, scrollHeight: 4 + 4 * 15 })).toEqual({
      height: 66,
      scrolls: false,
    });
    expect(sendBoxHeight({ ...base, scrollHeight: 4 + 5 * 15 })).toEqual({
      height: 81,
      scrolls: false,
    });
  });

  it(`stops at ${MAX_LINES} lines and scrolls from there`, () => {
    const cap = MAX_LINES * 15 + 4 + 2;
    expect(sendBoxHeight({ ...base, scrollHeight: 4 + MAX_LINES * 15 })).toEqual({
      height: cap,
      scrolls: false,
    });
    expect(sendBoxHeight({ ...base, scrollHeight: 4 + 20 * 15 })).toEqual({
      height: cap,
      scrolls: true,
    });
  });

  it('stops at a third of the window when that is smaller', () => {
    expect(sendBoxHeight({ ...base, windowContent: 240, scrollHeight: 400 })).toEqual({
      height: 80,
      scrolls: true,
    });
  });

  it('never goes below the start height, even in a tiny window', () => {
    expect(sendBoxHeight({ ...base, windowContent: 90, scrollHeight: 400 })).toEqual({
      height: 48,
      scrolls: true,
    });
  });
});

import { describe, expect, it } from 'vitest';
import { MAX_LINES, roomInDialog, textBoxHeight } from '../chat/sendBoxHeight';

// Add an agent's description box (#134): a 2-row box of 37 px, 14 px lines, 3+3 px padding,
// 1+1 px border. The dialog is 260 px tall with the box at its start height.
const box = { start: 37, lineHeight: 14, padding: 6, border: 2 };
const eightLines = MAX_LINES * 14 + 6 + 2;
const lines = (n: number) => 6 + n * 14;

describe('Add an agent description box (#134)', () => {
  it('grows line by line from its start height up to 8 lines when the dialog has room', () => {
    const room = roomInDialog({ start: 37, dialog: 260, available: 700 });
    expect(textBoxHeight({ ...box, room, scrollHeight: lines(2) })).toEqual({
      height: 37,
      scrolls: false,
    });
    expect(textBoxHeight({ ...box, room, scrollHeight: lines(3) })).toEqual({
      height: lines(3) + 2,
      scrolls: false,
    });
    expect(textBoxHeight({ ...box, room, scrollHeight: lines(20) })).toEqual({
      height: eightLines,
      scrolls: true,
    });
  });

  it('stops at the room the dialog has left on screen when that is less than 8 lines', () => {
    // 300 px of room for the dialog: 40 px to spare, so the box tops out at 37 + 40.
    const room = roomInDialog({ start: 37, dialog: 260, available: 300 });
    expect(room).toBe(77);
    expect(textBoxHeight({ ...box, room, scrollHeight: lines(20) })).toEqual({
      height: 77,
      scrolls: true,
    });
  });

  it('keeps its start height when the dialog has no room left at all', () => {
    const room = roomInDialog({ start: 37, dialog: 320, available: 300 });
    expect(textBoxHeight({ ...box, room, scrollHeight: lines(6) })).toEqual({
      height: 37,
      scrolls: true,
    });
  });

  it('shrinks back to its start height when the text is deleted', () => {
    const room = roomInDialog({ start: 37, dialog: 260, available: 700 });
    expect(textBoxHeight({ ...box, room, scrollHeight: lines(6) }).height).toBe(lines(6) + 2);
    expect(textBoxHeight({ ...box, room, scrollHeight: lines(1) })).toEqual({
      height: 37,
      scrolls: false,
    });
  });
});

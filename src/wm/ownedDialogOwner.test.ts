import { describe, expect, it } from 'vitest';
import { centreOver, resizeOwned } from './ownedDialogOwner';

const screen = { width: 1000, height: 700 };
const min = { width: 420, height: 440 };

describe('owned dialog rules (#214)', () => {
  it('opens centred over its owner', () => {
    expect(centreOver({ x: 100, y: 50, width: 700, height: 500 }, min, screen)).toEqual({
      x: 240,
      y: 80,
      width: 420,
      height: 440,
    });
  });

  it('is moved just enough to be fully on the work area, and never bigger than it', () => {
    // Owner partly off the right edge: the dialog stays fully on-screen.
    expect(centreOver({ x: 900, y: 500, width: 400, height: 300 }, min, screen)).toEqual({
      x: 580,
      y: 260,
      width: 420,
      height: 440,
    });
    expect(
      centreOver({ x: 0, y: 0, width: 300, height: 200 }, min, { width: 400, height: 300 }),
    ).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
  });

  it('resizes like a window, between its minimum and the work area', () => {
    const start = { x: 200, y: 100, width: 420, height: 440 };
    expect(resizeOwned(start, 'se', 100, 50, min, screen)).toEqual({
      ...start,
      width: 520,
      height: 490,
    });
    // Below the minimum: stays at it, the opposite edge put.
    expect(resizeOwned(start, 'nw', 300, 300, min, screen)).toEqual(start);
    // Past the work area: capped at it.
    expect(resizeOwned(start, 'e', 5000, 0, min, screen).width).toBe(1000);
    expect(resizeOwned(start, 's', 0, 5000, min, screen).height).toBe(700);
    // Left edge past the work area width: the right edge stays put.
    const wide = resizeOwned(start, 'w', -5000, 0, min, screen);
    expect(wide.width).toBe(1000);
    expect(wide.x + wide.width).toBe(start.x + start.width);
  });
});

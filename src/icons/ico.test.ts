import { describe, expect, test } from 'vitest';
import {
  MAX_DIMENSION,
  MAX_PNG_FILE_DIMENSION,
  decodeBmpFrame,
  decodeIco,
  decodePng,
  pngDataUrl,
  pngSize,
} from './ico';
import { bmpFrame, icoFile, pixelAt, readPng, solidPng } from './testImages';

const RED: [number, number, number, number] = [220, 30, 30, 255];
const BLUE: [number, number, number, number] = [30, 60, 220, 255];
const GREEN: [number, number, number, number] = [30, 160, 60, 255];

/** A frame whose colour tells which one was picked; top-left pixel transparent. */
function frame(size: number, colour: typeof RED, bpp: 4 | 32 = 32) {
  const data = bmpFrame({
    size,
    bpp,
    palette: bpp === 4 ? [[0, 0, 0, 0], colour] : undefined,
    pixel: (x, y) => (x === 0 && y === 0 ? [0, 0, 0, 0] : colour),
    masked: (x, y) => x === 0 && y === 0,
  });
  return { width: size, bitCount: bpp, data };
}

function decoded(bytes: Uint8Array, size: number) {
  const result = decodeIco(bytes, size);
  expect(result).not.toBeNull();
  return readPng(result!.png);
}

describe('.ico decoding (generated files only)', () => {
  test('picks the exact size, else the next larger, else the largest smaller frame', () => {
    const ico = icoFile([frame(16, RED), frame(32, BLUE), frame(48, GREEN)]);
    expect(pixelAt(decoded(ico, 16), 5, 5)).toEqual(RED);
    expect(pixelAt(decoded(ico, 32), 5, 5)).toEqual(BLUE);
    // 24 px (toolbar): the 32 px frame, scaled down by the browser, never the 16 upscaled.
    const for24 = decoded(ico, 24);
    expect(for24.width).toBe(32);
    expect(pixelAt(for24, 5, 5)).toEqual(BLUE);
    const small = icoFile([frame(16, RED), frame(32, BLUE)]);
    expect(decoded(small, 48).width).toBe(32);
  });

  test('one picture at every size: 16-colour frames only when nothing else fits (#117)', () => {
    // Laid out like shell32's chat icon (ICON282): the only exact 32 px frame is the old
    // 16-colour art (RED, another drawing); the XP art (BLUE) has 48, 31 and 16 px frames.
    const ico = icoFile([
      frame(32, RED, 4),
      frame(16, RED, 4),
      frame(48, BLUE),
      frame(31, BLUE),
      frame(16, BLUE),
    ]);
    for (const size of [16, 24, 32]) expect(pixelAt(decoded(ico, size), 5, 5)).toEqual(BLUE);
    // 32 px takes the 31 px XP frame (one pixel off), not the 48 scaled down.
    expect(decoded(ico, 32).width).toBe(31);
    expect(decoded(ico, 24).width).toBe(31);
    // A directory that says 0 bits: the frame's own header decides.
    const zeroed = ico.slice();
    for (let i = 0; i < 5; i++) zeroed[6 + i * 16 + 6] = 0;
    expect(pixelAt(decoded(zeroed, 32), 5, 5)).toEqual(BLUE);
    // A file with nothing but 16-colour frames still works.
    expect(pixelAt(decoded(icoFile([frame(32, RED, 4)]), 16), 5, 5)).toEqual(RED);
  });

  test('more colours win among frames of the same size', () => {
    const ico = icoFile([frame(32, RED, 4), frame(32, BLUE, 32)]);
    expect(pixelAt(decoded(ico, 32), 5, 5)).toEqual(BLUE);
  });

  test('palette frames use the AND mask for transparency; 32-bit frames their alpha', () => {
    const four = decoded(icoFile([frame(16, RED, 4)]), 16);
    expect(pixelAt(four, 0, 0)[3]).toBe(0);
    expect(pixelAt(four, 3, 3)).toEqual(RED);
    const alpha = bmpFrame({ size: 16, bpp: 32, pixel: (x) => [10, 20, 30, x * 16] });
    const img = readPng(decodeBmpFrame(alpha)!.png);
    expect(pixelAt(img, 0, 0)).toEqual([10, 20, 30, 0]);
    expect(pixelAt(img, 15, 7)).toEqual([10, 20, 30, 240]);
    // 32-bit without any alpha (old style): the mask decides.
    const flat = bmpFrame({
      size: 16,
      bpp: 32,
      pixel: () => [1, 2, 3, 0],
      masked: (x) => x < 8,
    });
    const flatImg = readPng(decodeBmpFrame(flat)!.png);
    expect(pixelAt(flatImg, 2, 2)[3]).toBe(0);
    expect(pixelAt(flatImg, 12, 2)).toEqual([1, 2, 3, 255]);
  });

  test('1, 8 and 24 bit frames decode, rows top-down', () => {
    const palette: (typeof RED)[] = [RED, BLUE];
    const one = bmpFrame({ size: 16, bpp: 1, palette, pixel: (_x, y) => (y < 8 ? RED : BLUE) });
    const oneImg = readPng(decodeBmpFrame(one)!.png);
    expect(pixelAt(oneImg, 4, 0)).toEqual(RED);
    expect(pixelAt(oneImg, 4, 15)).toEqual(BLUE);
    const eight = bmpFrame({ size: 16, bpp: 8, palette, pixel: (x) => (x < 8 ? BLUE : RED) });
    expect(pixelAt(readPng(decodeBmpFrame(eight)!.png), 12, 3)).toEqual(RED);
    const rgb = bmpFrame({ size: 16, bpp: 24, pixel: () => GREEN });
    expect(pixelAt(readPng(decodeBmpFrame(rgb)!.png), 9, 9)).toEqual(GREEN);
  });

  test('PNG frames (Vista style) and PNG files pass through after a header check', () => {
    const png = solidPng(32, BLUE);
    const ico = icoFile([{ width: 32, bitCount: 32, data: png }]);
    expect(decodeIco(ico, 32)?.png).toEqual(png);
    expect(decodePng(png)).toEqual({ width: 32, height: 32, png });
    expect(pngDataUrl(png)).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
  });

  test('bad headers and huge sizes give null, never an exception', () => {
    const good = icoFile([frame(16, RED)]);
    const broken = (edit: (b: Uint8Array, v: DataView) => void) => {
      const copy = good.slice();
      edit(copy, new DataView(copy.buffer));
      return copy;
    };
    const cases: Uint8Array[] = [
      new Uint8Array(0),
      new Uint8Array(5),
      broken((_b, v) => v.setUint16(0, 1, true)), // reserved
      broken((_b, v) => v.setUint16(2, 2, true)), // cursor, not icon
      broken((_b, v) => v.setUint16(4, 0, true)), // no frames
      broken((_b, v) => v.setUint16(4, 5000, true)), // more frames than the file holds
      broken((_b, v) => v.setUint32(6 + 12, 0xfffffff0, true)), // offset past the end
      broken((_b, v) => v.setUint32(6 + 8, 0xffffff, true)), // size past the end
      broken((_b, v) => v.setInt32(22 + 4, 40000, true)), // width huge
      broken((_b, v) => v.setInt32(22 + 8, 40000, true)), // height huge
      broken((_b, v) => v.setInt32(22 + 8, -32, true)), // negative height
      broken((_b, v) => v.setUint16(22 + 14, 7, true)), // bit count
      broken((_b, v) => v.setUint32(22 + 16, 1, true)), // RLE compression
      broken((_b, v) => v.setUint32(22, 0xffffff, true)), // header larger than the frame
      good.subarray(0, good.length - 40), // pixel data cut off
    ];
    for (const bytes of cases) {
      expect(decodeIco(bytes, 16)).toBeNull();
    }
    // A palette index beyond the palette.
    const index = bmpFrame({ size: 16, bpp: 4, palette: [RED], pixel: () => RED });
    index[40 + 4] = 0xff;
    expect(decodeBmpFrame(index)).toBeNull();
    // PNG: wrong chunk, zero or huge size.
    const png = solidPng(16, RED);
    const bigPng = png.slice();
    new DataView(bigPng.buffer).setUint32(16, MAX_DIMENSION + 1);
    expect(pngSize(bigPng)).toBeNull();
    // A whole .png file may be as big as the high-resolution pack's 1024 px (#106), no bigger.
    const packSized = png.slice();
    new DataView(packSized.buffer).setUint32(16, 1024);
    new DataView(packSized.buffer).setUint32(20, 1024);
    expect(pngSize(packSized)).toBeNull();
    expect(pngSize(packSized, MAX_PNG_FILE_DIMENSION)).toEqual({ width: 1024, height: 1024 });
    new DataView(packSized.buffer).setUint32(16, MAX_PNG_FILE_DIMENSION + 1);
    expect(pngSize(packSized, MAX_PNG_FILE_DIMENSION)).toBeNull();
    const zero = png.slice();
    new DataView(zero.buffer).setUint32(20, 0);
    expect(pngSize(zero)).toBeNull();
    const notIhdr = png.slice();
    notIhdr[12] = 0x58;
    expect(pngSize(notIhdr)).toBeNull();
    expect(decodePng(new TextEncoder().encode('not a png at all, just text bytes'))).toBeNull();
  });

  test('random and truncated bytes never throw', () => {
    let seed = 68;
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 0xff;
    const good = icoFile([frame(16, RED, 4), frame(32, BLUE)]);
    for (let n = 0; n < 300; n++) {
      const bytes = good.slice(0, random() * 8 + random());
      const noisy = good.slice();
      for (let k = 0; k < 8; k++) noisy[(random() << 4) % noisy.length] = random();
      const junk = Uint8Array.from({ length: random() + 6 }, random);
      junk.set([0, 0, 1, 0, 1, 0]);
      for (const b of [bytes, noisy, junk]) {
        expect(() => decodeIco(b, 16)).not.toThrow();
        expect(() => decodePng(b)).not.toThrow();
      }
    }
  });
});

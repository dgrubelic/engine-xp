/**
 * Generated test images for the own-folder tests (#68): tiny .ico files built byte by byte and
 * a reader for the PNGs our encoder writes. Never a real (Microsoft) file.
 */
import { crc32, encodePng, pngDataUrl } from './ico';

type Rgba = [number, number, number, number];

export interface FrameSpec {
  size: number;
  bpp: 1 | 4 | 8 | 24 | 32;
  /** Colour of a pixel (palette frames: the nearest palette colour is not computed; give one of
   * `palette`). */
  pixel: (x: number, y: number) => Rgba;
  /** AND mask: true = transparent. */
  masked?: (x: number, y: number) => boolean;
  palette?: Rgba[];
  /** Leave the AND mask out (32-bit only). */
  noMask?: boolean;
}

/** One BMP icon frame (BITMAPINFOHEADER + palette + XOR rows + AND rows, bottom-up). */
export function bmpFrame(spec: FrameSpec): Uint8Array {
  const { size, bpp } = spec;
  const palette = spec.palette ?? [];
  const xorStride = Math.floor((size * bpp + 31) / 32) * 4;
  const andStride = Math.floor((size + 31) / 32) * 4;
  const length = 40 + palette.length * 4 + xorStride * size + (spec.noMask ? 0 : andStride * size);
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 40, true);
  view.setInt32(4, size, true);
  view.setInt32(8, size * 2, true);
  view.setUint16(12, 1, true);
  view.setUint16(14, bpp, true);
  view.setUint32(32, palette.length, true);
  palette.forEach(([r, g, b], i) => out.set([b, g, r, 0], 40 + i * 4));
  const pixelsAt = 40 + palette.length * 4;
  const andAt = pixelsAt + xorStride * size;
  for (let y = 0; y < size; y++) {
    const row = pixelsAt + (size - 1 - y) * xorStride;
    const mrow = andAt + (size - 1 - y) * andStride;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = spec.pixel(x, y);
      if (bpp === 32) out.set([b, g, r, a], row + x * 4);
      else if (bpp === 24) out.set([b, g, r], row + x * 3);
      else {
        const index = palette.findIndex((p) => p[0] === r && p[1] === g && p[2] === b);
        const bit = x * bpp;
        out[row + (bit >> 3)]! |= index << (8 - bpp - (bit & 7));
      }
      if (!spec.noMask && spec.masked?.(x, y)) out[mrow + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  }
  return out;
}

/** An .ico file holding the given frames (`width` = directory entry, 0 means 256). */
export function icoFile(frames: { width: number; bitCount: number; data: Uint8Array }[]) {
  const header = 6 + frames.length * 16;
  const out = new Uint8Array(header + frames.reduce((n, f) => n + f.data.length, 0));
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, frames.length, true);
  let offset = header;
  frames.forEach((f, i) => {
    const at = 6 + i * 16;
    out[at] = f.width & 0xff;
    out[at + 1] = f.width & 0xff;
    view.setUint16(at + 4, 1, true);
    view.setUint16(at + 6, f.bitCount, true);
    view.setUint32(at + 8, f.data.length, true);
    view.setUint32(at + 12, offset, true);
    out.set(f.data, offset);
    offset += f.data.length;
  });
  return out;
}

/** A solid-colour PNG of `size` px from our own encoder. */
export function solidPng(size: number, rgba: Rgba): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) pixels.set(rgba, i * 4);
  return encodePng(size, size, pixels);
}

/** Reads a PNG written by `encodePng` (stored deflate blocks, filter 0) back to RGBA. */
export function readPng(png: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = 8;
  let width = 0;
  let height = 0;
  const idat: number[] = [];
  while (at < png.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const body = png.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
    }
    if (type === 'IDAT') for (const b of body) idat.push(b);
    at += 12 + len;
  }
  const raw: number[] = [];
  let p = 2;
  for (;;) {
    const final = idat[p]! & 1;
    const len = idat[p + 1]! | (idat[p + 2]! << 8);
    raw.push(...idat.slice(p + 5, p + 5 + len));
    p += 5 + len;
    if (final) break;
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 4);
    rgba.set(raw.slice(row + 1, row + 1 + width * 4), y * width * 4);
  }
  return { width, height, rgba };
}

/** `solidPng` with one byte of its pixel data flipped: the header is fine, the image is not. */
export function corruptPng(size: number, rgba: Rgba): Uint8Array {
  const png = solidPng(size, rgba);
  png[33 + 8 + 10] = (png[33 + 8 + 10] ?? 0) ^ 0xff; // inside IDAT (IHDR chunk ends at 33)
  return png;
}

/**
 * A stand-in for the browser's decode + redraw (jsdom has none): refuses a PNG whose chunk CRCs
 * do not match (as browsers do), else scales it to `size` px (nearest pixel) as a data URL.
 */
export function testRasterize(
  png: Uint8Array,
  size: number,
  type: 'image/png' | 'image/svg+xml' = 'image/png',
): Promise<string | null> {
  if (type === 'image/svg+xml') return Promise.resolve(svgRasterize(png, size));
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let at = 8; at < png.length;) {
    const len = view.getUint32(at);
    if (at + 12 + len > png.length) return Promise.resolve(null);
    if (crc32(png.subarray(at + 4, at + 8 + len)) !== view.getUint32(at + 8 + len)) {
      return Promise.resolve(null);
    }
    at += 12 + len;
  }
  const img = readPng(png);
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = Math.floor((x * img.width) / size);
      const sy = Math.floor((y * img.height) / size);
      out.set(pixelAt(img, sx, sy), (y * size + x) * 4);
    }
  }
  return Promise.resolve(pngDataUrl(encodePng(size, size, out)));
}

/**
 * A generated test SVG of one colour (#106): `<svg ... fill="#rrggbb">`. jsdom draws no SVG, so
 * `svgRasterize` stands in for the browser: a well-formed `<svg>` root gives a solid PNG of its
 * `fill`, anything else is broken (null).
 */
export function solidSvg([r, g, b]: Rgba, extra = ''): Uint8Array {
  const hex = [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="#${hex}">${extra}<rect width="16" height="16"/></svg>`,
  );
}

function svgRasterize(bytes: Uint8Array, size: number): string | null {
  const text = new TextDecoder().decode(bytes);
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(text) || !text.trimEnd().endsWith('</svg>')) {
    return null;
  }
  const fill = /fill="#([0-9a-f]{6})"/.exec(text)?.[1];
  if (!fill) return null;
  const rgba: Rgba = [
    parseInt(fill.slice(0, 2), 16),
    parseInt(fill.slice(2, 4), 16),
    parseInt(fill.slice(4, 6), 16),
    255,
  ];
  return pngDataUrl(solidPng(size, rgba));
}

/** RGBA of one pixel. */
export function pixelAt(img: { width: number; rgba: Uint8Array }, x: number, y: number) {
  const i = (y * img.width + x) * 4;
  return [...img.rgba.subarray(i, i + 4)];
}

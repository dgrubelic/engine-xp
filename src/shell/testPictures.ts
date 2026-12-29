/**
 * Picture HEADERS for tests (#69): just enough bytes for `pictureType` and `pictureSize`; the
 * tests fake the decode, so no real image data follows.
 */
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le32 = (n: number) => [...le16(n & 0xffff), ...le16((n >>> 16) & 0xffff)];
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [...be16((n >>> 16) & 0xffff), ...be16(n & 0xffff)];

/** A BMP header (BITMAPINFOHEADER); `height` may be negative (top-down). */
export function bmpHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0x42,
    0x4d,
    ...le32(54),
    0,
    0,
    0,
    0,
    ...le32(54),
    ...le32(40),
    ...le32(width),
    ...le32(height),
    ...le16(1),
    ...le16(24),
  ]);
}

/** A JPEG header: SOI, an APP0 segment, then a baseline SOF0 frame (or `sof` marker). */
export function jpegHeader(width: number, height: number, sof = 0xc0): Uint8Array {
  const app0 = [0xff, 0xe0, ...be16(16), 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const frame = [0xff, sof, ...be16(17), 8, ...be16(height), ...be16(width), 3];
  return new Uint8Array([0xff, 0xd8, ...app0, ...frame, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
}

/** A PNG signature and IHDR. */
export function pngHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...be32(13),
    0x49,
    0x48,
    0x44,
    0x52,
    ...be32(width),
    ...be32(height),
    8,
    2,
    0,
    0,
    0,
  ]);
}

/** A GIF89a logical screen descriptor. */
export function gifHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...le16(width), ...le16(height), 0]);
}

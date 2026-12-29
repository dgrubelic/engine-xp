/**
 * Local, defensive image decoding for the own icon folder (#68). Files come from the user's
 * disk, so every header field is checked before use: a bad or odd file gives `null` (the slot
 * falls back to our icon), never an exception or a huge allocation.
 *
 * - `.ico`: pick the frame nearest the size asked for among the 256+ colour frames (16-colour
 *   frames only as a last resort; see `byFit`), then decode it ourselves (BMP frames: 1/4/8/24/32
 *   bit with the AND mask) and re-encode as PNG. PNG frames are checked and passed on.
 * - `.png`: signature and IHDR size checked, bytes passed on. A `.png` file may be up to
 *   `MAX_PNG_FILE_DIMENSION` (#106: the high-resolution pack draws at 1024 px); a frame inside
 *   an `.ico` stays at `MAX_DIMENSION`.
 *
 * The result is a `data:` URL (the app's CSP allows `data:` images, not `blob:`).
 */

/** Largest width/height accepted (XP icons are at most 48; Vista-style ones 256). */
export const MAX_DIMENSION = 256;
/** Largest width/height of a `.png` icon file (#106: the high-resolution pack is 1024 px). */
export const MAX_PNG_FILE_DIMENSION = 1024;
/** Largest file accepted (Rust caps the read at the same size, #106: 1 MB). */
export const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FRAMES = 64;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export interface Decoded {
  width: number;
  height: number;
  png: Uint8Array;
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

/**
 * Size of a PNG from its IHDR, or null when the header is wrong or the image is larger than
 * `max` px on a side.
 */
export function pngSize(
  bytes: Uint8Array,
  max: number = MAX_DIMENSION,
): { width: number; height: number } | null {
  if (bytes.length < 33 || bytes.length > MAX_FILE_BYTES || !isPng(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = String.fromCharCode(...bytes.subarray(12, 16));
  if (view.getUint32(8) !== 13 || type !== 'IHDR') return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width < 1 || height < 1 || width > max || height > max) return null;
  return { width, height };
}

/** A checked PNG (an .ico frame, or with `max` a whole .png file), unchanged. */
export function decodePng(bytes: Uint8Array, max: number = MAX_DIMENSION): Decoded | null {
  const size = pngSize(bytes, max);
  return size ? { ...size, png: bytes } : null;
}

interface Entry {
  width: number;
  bitCount: number;
  data: Uint8Array;
}

/** The directory of an .ico file, or null when the header is not a sane icon directory. */
function icoEntries(bytes: Uint8Array): Entry[] | null {
  if (bytes.length < 6 || bytes.length > MAX_FILE_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4, true);
  if (view.getUint16(0, true) !== 0 || view.getUint16(2, true) !== 1) return null;
  if (count < 1 || count > MAX_FRAMES || 6 + count * 16 > bytes.length) return null;
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16;
    const size = view.getUint32(at + 8, true);
    const offset = view.getUint32(at + 12, true);
    if (size < 1 || offset < 6 + count * 16 || offset + size > bytes.length) continue;
    const data = bytes.subarray(offset, offset + size);
    // The frame's own colour depth (the directory field is often 0): PNG frames are true colour.
    const header = data.length >= 16 ? (data[14] ?? 0) | ((data[15] ?? 0) << 8) : 0;
    entries.push({
      width: bytes[at] || 256,
      bitCount: isPng(data) ? 32 : header || view.getUint16(at + 6, true),
      data,
    });
  }
  return entries;
}

/**
 * Frames in the order to try for `size`, so one file gives one picture at every size (#117):
 *
 * 1. 256+ colour frames before 16-colour ones (4 bit and less). XP files keep the older
 *    16-colour art as extra frames, and it can be another drawing: shell32's chat icon has a
 *    32 px 16-colour monitor with a white bubble, but its XP frames (48/31/16) show a yellow
 *    bubble. Taking a frame by size alone mixed the two looks across sizes.
 * 2. Exact size, then one pixel off (XP draws some "32 px" frames at 31), then the next
 *    larger (scaled down), then the largest smaller one.
 * 3. More bits first.
 */
function byFit(entries: Entry[], size: number): Entry[] {
  const legacy = (e: Entry) => (e.bitCount > 0 && e.bitCount <= 4 ? 1 : 0);
  const off = (e: Entry) => Math.abs(e.width - size);
  const rank = (e: Entry) => (off(e) <= 1 ? 0 : e.width > size ? 1 : 2);
  return [...entries].sort(
    (a, b) =>
      legacy(a) - legacy(b) ||
      rank(a) - rank(b) ||
      (rank(a) === 0 ? off(a) - off(b) : rank(a) === 1 ? a.width - b.width : b.width - a.width) ||
      b.bitCount - a.bitCount,
  );
}

/** The best frame of an .ico for `size` px, as PNG; null when no frame decodes. */
export function decodeIco(bytes: Uint8Array, size: number): Decoded | null {
  const entries = icoEntries(bytes);
  if (!entries) return null;
  for (const entry of byFit(entries, size)) {
    const decoded = isPng(entry.data) ? decodePng(entry.data) : decodeBmpFrame(entry.data);
    if (decoded) return decoded;
  }
  return null;
}

/** A BMP icon frame (BITMAPINFOHEADER, height doubled for the AND mask) as PNG, or null. */
export function decodeBmpFrame(data: Uint8Array): Decoded | null {
  if (data.length < 40) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const headerSize = view.getUint32(0, true);
  const width = view.getInt32(4, true);
  const doubled = view.getInt32(8, true);
  const planes = view.getUint16(12, true);
  const bpp = view.getUint16(14, true);
  const compression = view.getUint32(16, true);
  const colorsUsed = view.getUint32(32, true);
  if (headerSize < 40 || headerSize > data.length || planes !== 1) return null;
  if (width < 1 || width > MAX_DIMENSION || doubled < 2 || doubled % 2 !== 0) return null;
  const height = doubled / 2;
  if (height > MAX_DIMENSION) return null;
  if (![1, 4, 8, 24, 32].includes(bpp)) return null;
  // BI_RGB, or BI_BITFIELDS on 32-bit frames (read as BGRA like XP did).
  if (!(compression === 0 || (compression === 3 && bpp === 32))) return null;
  const paletteSize = bpp <= 8 ? colorsUsed || 1 << bpp : 0;
  if (paletteSize > 1 << Math.min(bpp, 8)) return null;
  const masks = compression === 3 && headerSize === 40 ? 12 : 0;
  const paletteAt = headerSize + masks;
  const pixelsAt = paletteAt + paletteSize * 4;
  const xorStride = Math.floor((width * bpp + 31) / 32) * 4;
  const andStride = Math.floor((width + 31) / 32) * 4;
  const andAt = pixelsAt + xorStride * height;
  if (andAt > data.length) return null;
  // 32-bit frames may come without an AND mask; the others need it for transparency.
  const hasMask = andAt + andStride * height <= data.length;
  if (!hasMask && bpp !== 32) return null;

  const u8 = (i: number) => data[i] ?? 0;
  const rgba = new Uint8Array(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const row = pixelsAt + (height - 1 - y) * xorStride; // rows are stored bottom-up
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;
      let b: number, g: number, r: number;
      let a = 255;
      if (bpp === 32) {
        const p = row + x * 4;
        [b, g, r, a] = [u8(p), u8(p + 1), u8(p + 2), u8(p + 3)];
        if (a !== 0) anyAlpha = true;
      } else if (bpp === 24) {
        const p = row + x * 3;
        [b, g, r] = [u8(p), u8(p + 1), u8(p + 2)];
      } else {
        const bitPos = x * bpp;
        const byte = u8(row + (bitPos >> 3));
        const index = (byte >> (8 - bpp - (bitPos & 7))) & ((1 << bpp) - 1);
        if (index >= paletteSize) return null;
        const p = paletteAt + index * 4;
        [b, g, r] = [u8(p), u8(p + 1), u8(p + 2)];
      }
      rgba.set([r, g, b, a], out);
    }
  }
  // The AND mask decides transparency unless a 32-bit frame carries real alpha.
  if (bpp !== 32 || !anyAlpha) {
    for (let y = 0; y < height; y++) {
      const row = andAt + (height - 1 - y) * andStride;
      for (let x = 0; x < width; x++) {
        const masked = hasMask && (u8(row + (x >> 3)) >> (7 - (x & 7))) & 1;
        rgba[(y * width + x) * 4 + 3] = masked ? 0 : 255;
      }
    }
  }
  return { width, height, png: encodePng(width, height, rgba) };
}

// --- A minimal PNG encoder (RGBA, stored deflate blocks): no canvas needed, testable in jsdom.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

/** zlib stream of stored (uncompressed) deflate blocks. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  out.set([0x78, 0x01]);
  let at = 2;
  for (let i = 0; i < blocks; i++) {
    const part = raw.subarray(i * 65535, (i + 1) * 65535);
    out[at] = i === blocks - 1 ? 1 : 0;
    out[at + 1] = part.length & 0xff;
    out[at + 2] = part.length >> 8;
    out[at + 3] = ~part.length & 0xff;
    out[at + 4] = (~part.length >> 8) & 0xff;
    out.set(part, at + 5);
    at += 5 + part.length;
  }
  let a = 1;
  let b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  new DataView(out.buffer).setUint32(at, ((b << 16) | a) >>> 0);
  return out;
}

/** RGBA pixels (row-major, top-down) as a PNG file. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  }
  const parts = [
    Uint8Array.from(PNG_SIGNATURE),
    chunk('IHDR', header),
    chunk('IDAT', zlibStored(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A PNG as a `data:` URL. */
export function pngDataUrl(png: Uint8Array): string {
  let text = '';
  for (let i = 0; i < png.length; i += 0x8000) {
    text += String.fromCharCode(...png.subarray(i, i + 0x8000));
  }
  return `data:image/png;base64,${btoa(text)}`;
}

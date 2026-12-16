/**
 * PixelShield Studio — print-resolution metadata for exported files
 * ---------------------------------------------------------------------------
 * Browsers write PNG and JPEG pixels but never a print resolution, so a 300 dpi
 * ID photo would print at whatever the print dialog guesses. These two patchers
 * write the real value into the file:
 *
 *   PNG  — a `pHYs` chunk (pixels per metre, unit = 1), inserted after IHDR with
 *          a recomputed CRC32. An existing pHYs is replaced, never duplicated.
 *   JPEG — the JFIF `APP0` density fields (units = 1 → dots per inch).
 *
 * Everything is byte-level, so it is fully testable without a renderer.
 *
 * @module src/png
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});

  const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes, start, end) {
    let crc = 0xffffffff;
    for (let i = start; i < end; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function isPng(bytes) {
    if (bytes.length < 8) return false;
    return PNG_SIGNATURE.every((value, index) => bytes[index] === value);
  }

  function isJpeg(bytes) {
    return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
  }

  function readU32(bytes, at) {
    return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  }

  function writeU32(bytes, at, value) {
    bytes[at] = (value >>> 24) & 0xff;
    bytes[at + 1] = (value >>> 16) & 0xff;
    bytes[at + 2] = (value >>> 8) & 0xff;
    bytes[at + 3] = value & 0xff;
  }

  function chunkType(bytes, at) {
    return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  }

  /** @returns {Array<{type:string, at:number, dataStart:number, dataLength:number, end:number}>} */
  function walkChunks(bytes) {
    const chunks = [];
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = readU32(bytes, offset);
      const type = chunkType(bytes, offset + 4);
      const end = offset + 12 + length;
      if (end > bytes.length) break;
      chunks.push({ type, at: offset, dataStart: offset + 8, dataLength: length, end });
      if (type === 'IEND') break;
      offset = end;
    }
    return chunks;
  }

  /**
   * Insert or replace pHYs so the PNG prints at `dpi`.
   * @param {Uint8Array} bytes
   * @param {number} dpi
   * @returns {Uint8Array}
   */
  function patchPngDpi(bytes, dpi) {
    if (!isPng(bytes)) return bytes;
    const perMetre = Math.max(1, Math.round(dpi / 0.0254));
    const data = new Uint8Array(9);
    writeU32(data, 0, perMetre);
    writeU32(data, 4, perMetre);
    data[8] = 1; // unit: metre

    const chunks = walkChunks(bytes);
    const pieces = [bytes.subarray(0, 8)];
    let inserted = false;

    for (const chunk of chunks) {
      if (chunk.type === 'pHYs') continue; // drop the old one
      pieces.push(bytes.subarray(chunk.at, chunk.end));
      if (chunk.type === 'IHDR' && !inserted) {
        const chunkBytes = new Uint8Array(12 + data.length);
        writeU32(chunkBytes, 0, data.length);
        chunkBytes.set([0x70, 0x48, 0x59, 0x73], 4); // 'pHYs'
        chunkBytes.set(data, 8);
        writeU32(chunkBytes, 8 + data.length, crc32(chunkBytes, 4, 8 + data.length));
        pieces.push(chunkBytes);
        inserted = true;
      }
    }

    const total = pieces.reduce((sum, piece) => sum + piece.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const piece of pieces) {
      out.set(piece, at);
      at += piece.length;
    }
    return out;
  }

  /** @returns {number|null} dots per inch, or null when the file carries none. */
  function readPngDpi(bytes) {
    if (!isPng(bytes)) return null;
    for (const chunk of walkChunks(bytes)) {
      if (chunk.type !== 'pHYs') continue;
      const ppu = readU32(bytes, chunk.dataStart);
      const unit = bytes[chunk.dataStart + 8];
      if (unit !== 1) return null;
      return Math.round(ppu * 0.0254);
    }
    return null;
  }

  /** @returns {boolean} true when every chunk CRC matches its contents. */
  function pngCrcValid(bytes) {
    if (!isPng(bytes)) return false;
    for (const chunk of walkChunks(bytes)) {
      const expected = readU32(bytes, chunk.end - 4);
      const actual = crc32(bytes, chunk.at + 4, chunk.end - 4);
      if (expected !== actual) return false;
    }
    return true;
  }

  /**
   * Write the JFIF density fields so the JPEG prints at `dpi`.
   * @param {Uint8Array} bytes
   * @param {number} dpi
   * @returns {Uint8Array}
   */
  function patchJpegDpi(bytes, dpi) {
    if (!isJpeg(bytes)) return bytes;
    const value = Math.max(1, Math.min(65535, Math.round(dpi)));

    // Existing JFIF APP0 right after SOI?
    if (bytes[2] === 0xff && bytes[3] === 0xe0) {
      const length = (bytes[4] << 8) | bytes[5];
      const start = 6;
      if (length >= 16 && bytes[start] === 0x4a && bytes[start + 1] === 0x46 && bytes[start + 2] === 0x49) {
        const out = bytes.slice();
        out[start + 7] = 1; // units: dots per inch
        out[start + 8] = (value >> 8) & 0xff;
        out[start + 9] = value & 0xff;
        out[start + 10] = (value >> 8) & 0xff;
        out[start + 11] = value & 0xff;
        return out;
      }
    }

    // No JFIF header: add a minimal one.
    const app0 = new Uint8Array(18);
    app0[0] = 0xff;
    app0[1] = 0xe0;
    app0[2] = 0x00;
    app0[3] = 0x10;
    app0.set([0x4a, 0x46, 0x49, 0x46, 0x00], 4); // 'JFIF\0'
    app0[9] = 0x01; // version 1.1
    app0[10] = 0x01;
    app0[11] = 0x01; // units: dpi
    app0[12] = (value >> 8) & 0xff;
    app0[13] = value & 0xff;
    app0[14] = (value >> 8) & 0xff;
    app0[15] = value & 0xff;
    app0[16] = 0;
    app0[17] = 0;
    const out = new Uint8Array(bytes.length + app0.length);
    out.set(bytes.subarray(0, 2), 0);
    out.set(app0, 2);
    out.set(bytes.subarray(2), 2 + app0.length);
    return out;
  }

  /** @returns {number|null} dots per inch from the JFIF header. */
  function readJpegDpi(bytes) {
    if (!isJpeg(bytes)) return null;
    if (!(bytes[2] === 0xff && bytes[3] === 0xe0)) return null;
    const length = (bytes[4] << 8) | bytes[5];
    const start = 6;
    if (length < 16) return null;
    if (!(bytes[start] === 0x4a && bytes[start + 1] === 0x46 && bytes[start + 2] === 0x49)) return null;
    if (bytes[start + 7] !== 1) return null;
    return (bytes[start + 8] << 8) | bytes[start + 9];
  }

  PPS.Png = Object.freeze({
    patchPngDpi,
    readPngDpi,
    pngCrcValid,
    patchJpegDpi,
    readJpegDpi,
    crc32,
    walkChunks,
    isPng,
    isJpeg,
  });
})(window);

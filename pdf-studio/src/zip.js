/**
 * Local PDF Studio — a tiny ZIP writer
 * ---------------------------------------------------------------------------
 * Splitting one document into six PDFs should not fire six browser downloads:
 * Chrome blocks the second automatic download and the user ends up with one
 * part and no explanation. So the parts are packed into one `.zip` and saved in
 * a single gesture.
 *
 * The archive is stored, not deflated — PDFs are already compressed, so the
 * gain would be noise, and this keeps the writer small enough to audit: one
 * local header per file, a central directory, an end record, and a CRC-32.
 *
 * Spec: PKWARE APPNOTE 4.3.16 §4.3 (store method).
 *
 * @module src/zip
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosTime(date) {
    const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | (Math.floor(date.getSeconds() / 2) & 0x1f);
    const day = (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
    return { time, day };
  }

  /**
   * @param {Array<{name: string, bytes: Uint8Array}>} entries
   * @param {Date} [when]
   * @returns {Uint8Array}
   */
  function create(entries, when) {
    const date = when instanceof Date ? when : new Date();
    const { time, day } = dosTime(date);
    const encoder = new TextEncoder();
    const locals = [];
    const central = [];
    let offset = 0;

    for (const entry of entries) {
      const name = encoder.encode(String(entry.name || 'file'));
      const bytes = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
      const crc = crc32(bytes);

      const local = new Uint8Array(30 + name.length + bytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);        // version needed
      lv.setUint16(6, 0x0800, true);    // UTF-8 names
      lv.setUint16(8, 0, true);         // store
      lv.setUint16(10, time, true);
      lv.setUint16(12, day, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, bytes.length, true);
      lv.setUint32(22, bytes.length, true);
      lv.setUint16(26, name.length, true);
      lv.setUint16(28, 0, true);
      local.set(name, 30);
      local.set(bytes, 30 + name.length);
      locals.push(local);

      const head = new Uint8Array(46 + name.length);
      const hv = new DataView(head.buffer);
      hv.setUint32(0, 0x02014b50, true);
      hv.setUint16(4, 20, true);        // version made by
      hv.setUint16(6, 20, true);        // version needed
      hv.setUint16(8, 0x0800, true);
      hv.setUint16(10, 0, true);
      hv.setUint16(12, time, true);
      hv.setUint16(14, day, true);
      hv.setUint32(16, crc, true);
      hv.setUint32(20, bytes.length, true);
      hv.setUint32(24, bytes.length, true);
      hv.setUint16(28, name.length, true);
      hv.setUint16(30, 0, true);
      hv.setUint16(32, 0, true);
      hv.setUint16(34, 0, true);
      hv.setUint16(36, 0, true);
      hv.setUint32(38, 0, true);
      hv.setUint32(42, offset, true);
      head.set(name, 46);
      central.push(head);

      offset += local.length;
    }

    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, central.length, true);
    ev.setUint16(10, central.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const total = offset + centralSize + end.length;
    const out = new Uint8Array(total);
    let cursor = 0;
    for (const part of [...locals, ...central, end]) {
      out.set(part, cursor);
      cursor += part.length;
    }
    return out;
  }

  LPS.Zip = Object.freeze({ create, crc32 });
})(window);

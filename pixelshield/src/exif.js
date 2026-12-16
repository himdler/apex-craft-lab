/**
 * PixelShield Studio — metadata (EXIF / GPS / XMP) reader, verifier, writer
 * ---------------------------------------------------------------------------
 * Two jobs:
 *
 *   read()        what a file carries besides the picture — camera, lens, time,
 *                 GPS position, software, orientation — parsed straight from
 *                 the JPEG APP1 / TIFF IFD structure (no library).
 *   verifyClean() proof that an exported file carries none of it. The app
 *                 re-draws every pixel through a canvas, which drops metadata by
 *                 construction; this function checks the actual bytes anyway, so
 *                 the promise is tested instead of assumed.
 *
 * injectExif() writes a genuine APP1 segment. It exists for the built-in sample
 * photo and for fixtures, so the reader, the UI and the tests all exercise real
 * EXIF bytes rather than a mock object.
 *
 * @module src/exif
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});

  const TAG_NAMES = {
    0x010f: 'Make',
    0x0110: 'Model',
    0x0112: 'Orientation',
    0x0131: 'Software',
    0x0132: 'DateTime',
    0x8769: 'ExifIFDPointer',
    0x8825: 'GPSInfoIFDPointer',
    0x9003: 'DateTimeOriginal',
    0x9004: 'DateTimeDigitized',
    0xa434: 'LensModel',
    0x0001: 'GPSLatitudeRef',
    0x0002: 'GPSLatitude',
    0x0003: 'GPSLongitudeRef',
    0x0004: 'GPSLongitude',
    0x0005: 'GPSAltitudeRef',
    0x0006: 'GPSAltitude',
  };

  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

  const XMP_SIGNATURE = 'http://ns.adobe.com/xap';

  /* ------------------------------------------------------------------------ */
  /* Byte helpers                                                             */
  /* ------------------------------------------------------------------------ */

  function ascii(bytes, offset, length) {
    let out = '';
    for (let i = 0; i < length; i += 1) {
      const code = bytes[offset + i];
      if (code === 0) break;
      out += String.fromCharCode(code);
    }
    return out.trim();
  }

  function containsAscii(bytes, text) {
    const limit = bytes.length - text.length;
    outer: for (let i = 0; i <= limit; i += 1) {
      for (let k = 0; k < text.length; k += 1) {
        if (bytes[i + k] !== text.charCodeAt(k)) continue outer;
      }
      return true;
    }
    return false;
  }

  function u16(bytes, at, littleEndian) {
    return littleEndian
      ? bytes[at] | (bytes[at + 1] << 8)
      : (bytes[at] << 8) | bytes[at + 1];
  }

  function u32(bytes, at, littleEndian) {
    return littleEndian
      ? bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)
      : (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
  }

  /* ------------------------------------------------------------------------ */
  /* JPEG segment walk                                                        */
  /* ------------------------------------------------------------------------ */

  /**
   * Every marker segment between SOI and the start of scan.
   * @returns {Array<{marker:number, payloadStart:number, payloadLength:number}>}
   */
  function walkSegments(bytes) {
    const segments = [];
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return segments;
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xd9 || marker === 0xda || marker === 0xff) break;
      const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (length < 2) break;
      const payloadStart = offset + 4;
      const payloadLength = Math.min(length - 2, bytes.length - payloadStart);
      segments.push({ marker, payloadStart, payloadLength });
      offset = payloadStart + payloadLength;
    }
    return segments;
  }

  /* ------------------------------------------------------------------------ */
  /* TIFF / IFD reader                                                        */
  /* ------------------------------------------------------------------------ */

  function readIfd(bytes, tiffStart, ifdOffset, littleEndian, values) {
    const base = tiffStart + ifdOffset;
    if (base + 2 > bytes.length) return;
    const count = u16(bytes, base, littleEndian);
    for (let i = 0; i < count; i += 1) {
      const entry = base + 2 + i * 12;
      if (entry + 12 > bytes.length) break;
      const tag = u16(bytes, entry, littleEndian);
      const type = u16(bytes, entry + 2, littleEndian);
      const valueCount = u32(bytes, entry + 4, littleEndian);
      const size = (TYPE_SIZE[type] || 1) * valueCount;
      if (!size) continue;
      const valueOffset = size > 4 ? tiffStart + u32(bytes, entry + 8, littleEndian) : entry + 8;
      if (valueOffset + size > bytes.length) continue;

      const name = TAG_NAMES[tag];
      if (!name) continue;

      if (type === 2) {
        values[name] = ascii(bytes, valueOffset, size);
      } else if (type === 3) {
        values[name] = u16(bytes, valueOffset, littleEndian);
      } else if (type === 4) {
        values[name] = u32(bytes, valueOffset, littleEndian);
      } else if (type === 5) {
        const parts = [];
        for (let k = 0; k < valueCount; k += 1) {
          const num = u32(bytes, valueOffset + k * 8, littleEndian);
          const den = u32(bytes, valueOffset + k * 8 + 4, littleEndian);
          parts.push(den === 0 ? 0 : num / den);
        }
        values[name] = parts;
      } else if (type === 1) {
        values[name] = bytes[valueOffset];
      }
    }
  }

  function parseTiff(bytes, tiffStart) {
    if (tiffStart + 8 > bytes.length) return null;
    const littleEndian = bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49;
    const bigEndian = bytes[tiffStart] === 0x4d && bytes[tiffStart + 1] === 0x4d;
    if (!littleEndian && !bigEndian) return null;
    const values = {};
    const ifd0 = u32(bytes, tiffStart + 4, littleEndian);
    readIfd(bytes, tiffStart, ifd0, littleEndian, values);
    if (values.ExifIFDPointer) readIfd(bytes, tiffStart, values.ExifIFDPointer, littleEndian, values);
    if (values.GPSInfoIFDPointer) readIfd(bytes, tiffStart, values.GPSInfoIFDPointer, littleEndian, values);
    return values;
  }

  /** GPS degrees/minutes/seconds → signed decimal degrees. */
  function dms(parts, ref) {
    if (!Array.isArray(parts) || parts.length < 3) return null;
    const [d, m, s] = parts;
    let value = d + m / 60 + s / 3600;
    if (ref === 'S' || ref === 'W') value *= -1;
    return Math.round(value * 1e6) / 1e6;
  }

  /* ------------------------------------------------------------------------ */
  /* Public: read                                                             */
  /* ------------------------------------------------------------------------ */

  /**
   * @param {ArrayBuffer|Uint8Array} input
   * @returns {{
   *   hasExif: boolean, hasGps: boolean, hasXmp: boolean, count: number,
   *   camera: string|null, lens: string|null, taken: string|null,
   *   software: string|null, orientation: number|null,
   *   gps: {lat:number, lon:number, altitude:number|null}|null,
   *   fields: Array<{label: string, value: string, sensitive?: boolean}>
   * }}
   */
  function read(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const report = {
      hasExif: false,
      hasGps: false,
      hasXmp: containsAscii(bytes, XMP_SIGNATURE),
      count: 0,
      camera: null,
      lens: null,
      taken: null,
      software: null,
      orientation: null,
      gps: null,
      fields: [],
    };

    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      for (const segment of walkSegments(bytes)) {
        if (segment.marker !== 0xe1) continue;
        if (ascii(bytes, segment.payloadStart, 5) !== 'Exif') continue;
        const values = parseTiff(bytes, segment.payloadStart + 6);
        if (!values) continue;
        report.hasExif = true;
        report.camera = [values.Make, values.Model].filter(Boolean).join(' ') || null;
        report.lens = values.LensModel || null;
        const taken = values.DateTimeOriginal || values.DateTimeDigitized || values.DateTime || null;
        report.taken = taken ? taken.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3') : null;
        report.software = values.Software || null;
        report.orientation = typeof values.Orientation === 'number' ? values.Orientation : null;
        const lat = dms(values.GPSLatitude, values.GPSLatitudeRef);
        const lon = dms(values.GPSLongitude, values.GPSLongitudeRef);
        if (lat != null && lon != null) {
          report.gps = {
            lat,
            lon,
            altitude: Array.isArray(values.GPSAltitude) ? Math.round(values.GPSAltitude[0] * 10) / 10 : null,
          };
        }
        break;
      }
    }

    if (report.gps) {
      report.fields.push({
        label: 'gps',
        value:
          `${report.gps.lat.toFixed(4)}, ${report.gps.lon.toFixed(4)}` +
          (report.gps.altitude != null ? ` · ${report.gps.altitude} m` : ''),
        sensitive: true,
      });
    }
    if (report.camera) report.fields.push({ label: 'camera', value: report.camera });
    if (report.lens) report.fields.push({ label: 'lens', value: report.lens });
    if (report.taken) report.fields.push({ label: 'taken', value: report.taken });
    if (report.software) report.fields.push({ label: 'software', value: report.software });
    if (report.orientation != null) {
      report.fields.push({ label: 'orientation', value: String(report.orientation) });
    }
    if (report.hasXmp) report.fields.push({ label: 'software', value: 'XMP', sensitive: true });
    report.hasGps = Boolean(report.gps);
    report.count = report.fields.length;
    return report;
  }

  /* ------------------------------------------------------------------------ */
  /* Public: verifyClean                                                      */
  /* ------------------------------------------------------------------------ */

  /**
   * @returns {{clean:boolean, exif:boolean, gps:boolean, xmp:boolean, pngExif:boolean}}
   */
  function verifyClean(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    let exif = false;
    let gps = false;
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      for (const segment of walkSegments(bytes)) {
        if (segment.marker !== 0xe1) continue;
        if (ascii(bytes, segment.payloadStart, 5) !== 'Exif') continue;
        exif = true;
        const values = parseTiff(bytes, segment.payloadStart + 6);
        if (values && values.GPSLatitude) gps = true;
      }
    }
    const xmp = containsAscii(bytes, XMP_SIGNATURE);
    const pngExif = containsAscii(bytes, 'eXIf');
    return { clean: !exif && !gps && !xmp && !pngExif, exif, gps, xmp, pngExif };
  }

  /* ------------------------------------------------------------------------ */
  /* Public: injectExif — a real APP1 segment                                 */
  /* ------------------------------------------------------------------------ */

  function writeU16(target, at, value) {
    target[at] = value & 0xff;
    target[at + 1] = (value >> 8) & 0xff;
  }

  function writeU32(target, at, value) {
    target[at] = value & 0xff;
    target[at + 1] = (value >> 8) & 0xff;
    target[at + 2] = (value >> 16) & 0xff;
    target[at + 3] = (value >> 24) & 0xff;
  }

  function asciiBytes(text) {
    const out = new Uint8Array(text.length + 1);
    for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0x7f;
    out[text.length] = 0;
    return out;
  }

  function shortBytes(value) {
    const out = new Uint8Array(2);
    writeU16(out, 0, value);
    return out;
  }

  function longBytes(value) {
    const out = new Uint8Array(4);
    writeU32(out, 0, value);
    return out;
  }

  function dmsBytes(value) {
    const deg = Math.floor(value);
    const minutesFloat = (value - deg) * 60;
    const minutes = Math.floor(minutesFloat);
    const seconds = Math.round((minutesFloat - minutes) * 60 * 100);
    const out = new Uint8Array(24);
    const pairs = [[deg, 1], [minutes, 1], [seconds, 100]];
    pairs.forEach((pair, index) => {
      writeU32(out, index * 8, pair[0]);
      writeU32(out, index * 8 + 4, pair[1]);
    });
    return out;
  }

  function rationalBytes(value) {
    const out = new Uint8Array(8);
    writeU32(out, 0, Math.round(value * 10));
    writeU32(out, 4, 10);
    return out;
  }

  function entry(tag, type, count, bytes) {
    return { tag, type, count, bytes };
  }

  /**
   * Build a little-endian TIFF block: IFD0 (Make, Model, Orientation,
   * Software?, Exif/GPS pointers), Exif IFD and GPS IFD.
   */
  function buildTiff(fields) {
    const make = fields.make || 'Apex Camera';
    const model = fields.model || 'Phone 12 Pro';
    const taken = fields.taken || '2026:12:10 08:41:12';

    const ifd0 = [
      entry(0x010f, 2, make.length + 1, asciiBytes(make)),
      entry(0x0110, 2, model.length + 1, asciiBytes(model)),
      entry(0x0112, 3, 1, shortBytes(1)),
    ];
    if (fields.software) {
      ifd0.push(entry(0x0131, 2, fields.software.length + 1, asciiBytes(fields.software)));
    }
    ifd0.push(entry(0x8769, 4, 1, longBytes(0)));
    ifd0.push(entry(0x8825, 4, 1, longBytes(0)));

    const exifIfd = [entry(0x9003, 2, taken.length + 1, asciiBytes(taken))];
    if (fields.lens) exifIfd.push(entry(0xa434, 2, fields.lens.length + 1, asciiBytes(fields.lens)));

    const gpsIfd = [];
    if (fields.lat != null && fields.lon != null) {
      gpsIfd.push(entry(0x0001, 2, 2, asciiBytes(fields.lat >= 0 ? 'N' : 'S')));
      gpsIfd.push(entry(0x0002, 5, 3, dmsBytes(Math.abs(fields.lat))));
      gpsIfd.push(entry(0x0003, 2, 2, asciiBytes(fields.lon >= 0 ? 'E' : 'W')));
      gpsIfd.push(entry(0x0004, 5, 3, dmsBytes(Math.abs(fields.lon))));
      if (fields.altitude != null) {
        gpsIfd.push(entry(0x0005, 1, 1, new Uint8Array([0])));
        gpsIfd.push(entry(0x0006, 5, 1, rationalBytes(fields.altitude)));
      }
    }

    ifd0.sort((a, b) => a.tag - b.tag);
    exifIfd.sort((a, b) => a.tag - b.tag);
    gpsIfd.sort((a, b) => a.tag - b.tag);

    const ifdBytes = (list) => 2 + list.length * 12 + 4;
    const ifd0Offset = 8;
    const exifOffset = ifd0Offset + ifdBytes(ifd0);
    const gpsOffset = exifOffset + ifdBytes(exifIfd);
    let cursor = gpsOffset + ifdBytes(gpsIfd);

    const setPointer = (tag, value) => {
      const found = ifd0.find((item) => item.tag === tag);
      if (found) found.bytes = longBytes(value);
    };
    setPointer(0x8769, exifOffset);
    setPointer(0x8825, gpsOffset);

    const blobs = [];
    const encodeIfd = (list) => {
      const buffer = new Uint8Array(ifdBytes(list));
      writeU16(buffer, 0, list.length);
      list.forEach((item, index) => {
        const at = 2 + index * 12;
        writeU16(buffer, at, item.tag);
        writeU16(buffer, at + 2, item.type);
        writeU32(buffer, at + 4, item.count);
        if (item.bytes.length <= 4) {
          buffer.set(item.bytes, at + 8);
        } else {
          writeU32(buffer, at + 8, cursor);
          blobs.push({ at: cursor, bytes: item.bytes });
          cursor += item.bytes.length + (item.bytes.length % 2);
        }
      });
      return buffer;
    };

    const blocks = [
      { at: ifd0Offset, bytes: encodeIfd(ifd0) },
      { at: exifOffset, bytes: encodeIfd(exifIfd) },
      { at: gpsOffset, bytes: encodeIfd(gpsIfd) },
    ];

    const out = new Uint8Array(cursor);
    out[0] = 0x49;
    out[1] = 0x49;
    writeU16(out, 2, 42);
    writeU32(out, 4, ifd0Offset);
    for (const block of blocks.concat(blobs)) out.set(block.bytes, block.at);
    return out;
  }

  /**
   * Insert an APP1/EXIF segment right after SOI.
   * @param {Uint8Array} jpeg
   * @param {Object} fields {make, model, taken, lens, software, lat, lon, altitude}
   * @returns {Uint8Array}
   */
  function injectExif(jpeg, fields) {
    const tiff = buildTiff(fields || {});
    const payload = new Uint8Array(6 + tiff.length);
    payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0); // "Exif\0\0"
    payload.set(tiff, 6);
    const segmentLength = payload.length + 2;
    const out = new Uint8Array(jpeg.length + 4 + payload.length);
    out[0] = 0xff;
    out[1] = 0xd8;
    out[2] = 0xff;
    out[3] = 0xe1;
    out[4] = (segmentLength >> 8) & 0xff;
    out[5] = segmentLength & 0xff;
    out.set(payload, 6);
    out.set(jpeg.subarray(2), 6 + payload.length);
    return out;
  }

  PPS.Exif = Object.freeze({
    read,
    readAsync: async (blob) => read(new Uint8Array(await blob.arrayBuffer())),
    verifyClean,
    injectExif,
    containsAscii,
    /** Exposed for unit tests. */
    internals: Object.freeze({ walkSegments, parseTiff, dms, buildTiff, TAG_NAMES }),
  });
})(window);

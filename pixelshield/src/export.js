/**
 * PixelShield Studio — export pipeline
 * ---------------------------------------------------------------------------
 * One place that turns a canvas into a file the user owns:
 *
 *   · encode (PNG lossless or JPEG at a chosen quality),
 *   · write the print resolution into the bytes (`src/png.js`),
 *   · verify the result carries no EXIF/GPS/XMP before it is handed over,
 *   · name it predictably, and download it without any server.
 *
 * @module src/export
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function stamp(date = new Date()) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  /** `pixelshield-redact-2026-12-16.png` */
  function filename(kind, extension, date = new Date()) {
    const safeKind = String(kind || 'image').replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'image';
    const ext = String(extension || 'png').replace(/^\./, '').toLowerCase();
    return `pixelshield-${safeKind}-${stamp(date)}.${ext}`;
  }

  function sanitizeBaseName(name) {
    return String(name || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[^\w가-힣 .-]+/g, '')
      .trim()
      .slice(0, 60);
  }

  /** JPEG has no alpha: composite onto white so a transparent mockup never
      exports as black blocks. */
  function flatten(canvas) {
    const flat = PPS.Image.createCanvas(canvas.width, canvas.height);
    const ctx = flat.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, flat.width, flat.height);
    ctx.drawImage(canvas, 0, 0);
    return flat;
  }

  function toBlob(canvas, format, quality) {
    const target = format === 'jpeg' ? flatten(canvas) : canvas;
    return new Promise((resolve, reject) => {
      const type = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      target.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('encode'))),
        type,
        format === 'jpeg' ? quality : undefined
      );
    });
  }

  /**
   * Encode + tag + verify.
   * @param {HTMLCanvasElement} canvas
   * @param {{format?: 'png'|'jpeg', quality?: number, dpi?: number}} opts
   * @returns {Promise<{blob: Blob, bytes: Uint8Array, dpi: number|null, clean: boolean, verified: Object}>}
   */
  async function encode(canvas, opts = {}) {
    const format = opts.format === 'jpeg' ? 'jpeg' : 'png';
    const quality = Math.min(1, Math.max(0.4, opts.quality ?? 0.92));
    const dpi = Math.max(1, Math.round(opts.dpi || 72));
    const blob = await toBlob(canvas, format, quality);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const tagged = format === 'png' ? PPS.Png.patchPngDpi(bytes, dpi) : PPS.Png.patchJpegDpi(bytes, dpi);
    const verified = PPS.Exif.verifyClean(tagged);
    const outBlob = new Blob([tagged], { type: format === 'jpeg' ? 'image/jpeg' : 'image/png' });
    const readDpi = format === 'png' ? PPS.Png.readPngDpi(tagged) : PPS.Png.readJpegDpi(tagged);
    return { blob: outBlob, bytes: tagged, dpi: readDpi, clean: verified.clean, verified, format };
  }

  /** The Free cap: scale down so the long side is at most `limit`. */
  function clampForFree(canvas, limit) {
    const longSide = Math.max(canvas.width, canvas.height);
    if (!limit || longSide <= limit) return { canvas, scaled: false, longSide };
    return { canvas: PPS.Image.limitCanvas(canvas, limit), scaled: true, longSide: limit };
  }

  /**
   * Stamp the studio credit into the bottom-right corner. Free exports carry it;
   * Pro passes an empty string and nothing is drawn.
   * @param {HTMLCanvasElement} canvas
   * @param {string} text
   */
  function stampCredit(canvas, text) {
    if (!text) return canvas;
    const ctx = canvas.getContext('2d');
    const size = Math.max(10, Math.round(canvas.width * 0.012));
    ctx.save();
    ctx.font = `600 ${size}px ${PPS.Image.FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = size * 0.6;
    ctx.fillText(text, canvas.width - size, canvas.height - size);
    ctx.restore();
    return canvas;
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Batch: re-draw one file, optionally stamp a watermark, encode as JPEG with
   * a 300 dpi tag. Metadata is dropped because the pixels go through a canvas.
   *
   * @param {File} file
   * @param {{watermark?: string, dpi?: number, maxLongSide?: number, quality?: number}} opts
   * @returns {Promise<{name: string, blob: Blob, clean: boolean, bytes: number}>}
   */
  async function processBatchFile(file, opts = {}) {
    const decoded = await PPS.Image.decode(file, opts.maxLongSide || PPS.CONFIG.limits.maxWorkingLongSide);
    const canvas = decoded.canvas;
    if (opts.watermark) {
      const ctx = canvas.getContext('2d');
      const size = Math.max(12, Math.round(canvas.width * 0.022));
      ctx.save();
      ctx.font = `600 ${size}px ${PPS.Image.FONT}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = size * 0.6;
      ctx.fillText(opts.watermark, canvas.width - size, canvas.height - size * 0.8);
      ctx.restore();
    }
    const result = await encode(canvas, {
      format: 'jpeg',
      quality: opts.quality ?? 0.92,
      dpi: opts.dpi || PPS.CONFIG.limits.proDpi,
    });
    const base = sanitizeBaseName(file.name) || 'image';
    return {
      name: `pixelshield-${base}-${stamp()}.jpg`,
      blob: result.blob,
      clean: result.clean,
      bytes: result.bytes.length,
    };
  }

  /**
   * Print a canvas at an exact paper size. The canvas is placed in a print-only
   * container and `@page` is rewritten for the duration of the print.
   */
  function printCanvas(canvas, mm) {
    const mount = document.getElementById('printSheet');
    const style = document.getElementById('printPage');
    if (!mount || !style) return false;
    mount.innerHTML = '';
    const clone = document.createElement('canvas');
    clone.width = canvas.width;
    clone.height = canvas.height;
    clone.getContext('2d').drawImage(canvas, 0, 0);
    clone.className = 'print-canvas';
    clone.style.width = `${mm[0]}mm`;
    clone.style.height = `${mm[1]}mm`;
    mount.appendChild(clone);
    style.textContent = `@page { size: ${mm[0]}mm ${mm[1]}mm; margin: 0; }`;
    document.body.dataset.printing = 'true';
    const cleanup = () => {
      document.body.dataset.printing = 'false';
      mount.innerHTML = '';
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 1500);
    return true;
  }

  PPS.Export = Object.freeze({
    filename,
    sanitizeBaseName,
    stamp,
    toBlob,
    encode,
    clampForFree,
    stampCredit,
    download,
    delay,
    processBatchFile,
    printCanvas,
  });
})(window);

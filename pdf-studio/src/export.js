/**
 * Local PDF Studio — building the PDF
 * ---------------------------------------------------------------------------
 * One engine, two outputs:
 *
 *   · **Keep text** — every page is re-composed into a fresh page of the size it
 *     is shown at, with the original page embedded as a form object (rotation
 *     baked in, no /Rotate flag left behind) and the overlays drawn on top as
 *     real drawing objects. Text stays selectable and the file stays small.
 *   · **Flatten** — every finished page is drawn to a canvas and embedded as a
 *     JPEG. Nothing is selectable afterwards; that is what flattening means.
 *
 * A page that cannot be embedded (an encrypted or unusual structure) falls back
 * to the flattening path on its own, so one awkward PDF never fails a merge.
 *
 * @module src/export
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});
  const CFG = LPS.CONFIG;

  const pdfLib = () => global.PDFLib;

  const docCache = new WeakMap();
  const failedSources = new WeakSet();

  function sourceDoc(source) {
    if (!docCache.has(source)) {
      const promise = pdfLib().PDFDocument.load(source.bytes.slice(0), {
        updateMetadata: false,
        throwOnInvalidObject: false,
      }).catch((error) => {
        docCache.delete(source);
        failedSources.add(source);
        throw error;
      });
      docCache.set(source, promise);
    }
    return docCache.get(source);
  }

  function forgetSource(source) {
    docCache.delete(source);
    failedSources.delete(source);
  }

  /* ------------------------------------------------------------------------ */
  /* geometry                                                                 */
  /* ------------------------------------------------------------------------ */

  /**
   * Where the unrotated page's origin goes, and how far to turn the content,
   * so that the exported page (already the size the user sees) shows the page
   * the way the stage showed it.
   */
  function quadrant(W, H, rotation) {
    const r = ((Number(rotation) % 360) + 360) % 360;
    let x;
    let y;
    let rotate;
    switch (r) {
      case 90: x = 0; y = W; rotate = 270; break;
      case 180: x = W; y = H; rotate = 180; break;
      case 270: x = H; y = 0; rotate = 90; break;
      default: x = 0; y = 0; rotate = 0;
    }
    return { x, y, rotate };
  }

  /** A point in page space → the same point in the displayed page (y-up). */
  function mapPoint(X, Y, W, H, rotation) {
    const r = ((Number(rotation) % 360) + 360) % 360;
    switch (r) {
      case 90: return { x: Y, y: W - X };
      case 180: return { x: W - X, y: H - Y };
      case 270: return { x: H - Y, y: X };
      default: return { x: X, y: Y };
    }
  }

  function hexToRgb(hex) {
    const text = String(hex || '#000000').replace('#', '');
    const full = text.length === 3 ? text.split('').map((c) => c + c).join('') : text.padEnd(6, '0').slice(0, 6);
    const int = parseInt(full, 16);
    return {
      r: ((int >> 16) & 255) / 255,
      g: ((int >> 8) & 255) / 255,
      b: (int & 255) / 255,
    };
  }

  function dataUrlBytes(dataUrl) {
    const comma = String(dataUrl).indexOf(',');
    const meta = String(dataUrl).slice(0, comma);
    const binary = atob(String(dataUrl).slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return { bytes, mime: /png/i.test(meta) ? 'image/png' : 'image/jpeg' };
  }

  function canvasJpeg(canvas, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('encode'));
          return;
        }
        blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
      }, 'image/jpeg', quality);
    });
  }

  function qualityPreset(id) {
    return CFG.quality.find((item) => item.id === id) || CFG.quality[1];
  }

  /* ------------------------------------------------------------------------ */
  /* build                                                                    */
  /* ------------------------------------------------------------------------ */

  async function embedAsset(out, cache, dataUrl) {
    if (cache.has(dataUrl)) return cache.get(dataUrl);
    const promise = (async () => {
      const { bytes, mime } = dataUrlBytes(dataUrl);
      return mime === 'image/png' ? out.embedPng(bytes) : out.embedJpg(bytes);
    })();
    cache.set(dataUrl, promise);
    return promise;
  }

  /** Embed a picture source at its original quality when the format allows. */
  async function embedPicture(out, cache, source) {
    if (cache.has(source.id)) return cache.get(source.id);
    const promise = (async () => {
      const bytes = source.bytes;
      const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
      const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
      try {
        if (isPng) return await out.embedPng(bytes);
        if (isJpeg) return await out.embedJpg(bytes);
      } catch (error) {
        /* fall through to a canvas re-encode */
      }
      const canvas = await LPS.Doc.renderPage(source, 0, { pixelWidth: source.imageWidth, rotation: 0 });
      const jpeg = await canvasJpeg(canvas, 0.92);
      return out.embedJpg(jpeg);
    })();
    cache.set(source.id, promise);
    return promise;
  }

  async function drawOps(outPage, ops, fonts, colors) {
    const { degrees, rgb } = pdfLib();
    const imageCache = colors.images;
    for (const op of ops) {
      if (op.kind === 'text') {
        const font = op.weight === 500 ? fonts.regular : fonts.bold;
        const color = hexToRgb(op.color);
        outPage.drawText(op.text, {
          x: op.x,
          y: op.y,
          size: op.size,
          font,
          color: rgb(color.r, color.g, color.b),
          rotate: degrees(op.rotate || 0),
          opacity: op.opacity == null ? 1 : op.opacity,
        });
      } else if (op.kind === 'image') {
        /* eslint-disable no-await-in-loop */
        const image = await embedAsset(colors.doc, imageCache, op.dataUrl);
        outPage.drawImage(image, {
          x: op.x,
          y: op.y,
          width: op.width,
          height: op.height,
          rotate: degrees(op.rotate || 0),
          opacity: op.opacity == null ? 1 : op.opacity,
        });
      }
    }
  }

  /**
   * @param {Object} options
   * @param {Array}  options.pages          page records, in output order
   * @param {Map}    options.sources        sourceId → source
   * @param {Map}    options.stamps         stampId → stamp
   * @param {Object} [options.placements]   pageUid → placement[]
   * @param {Function} [options.opsForPage] async (page, index) → ops[]
   * @param {boolean}[options.raster]
   * @param {string} [options.quality]      quality preset id
   * @param {boolean}[options.grayscale]
   * @param {Function} [options.onProgress] (done, total) → void
   * @param {string} [options.title]
   * @returns {Promise<{bytes:Uint8Array, pageWidths:number[], pageHeights:number[], raster:boolean, fellBack:number}>}
   */
  async function build(options) {
    const { PDFDocument, StandardFonts } = pdfLib();
    const out = await PDFDocument.create();
    out.setProducer(`Local PDF Studio ${CFG.product.version}`);
    out.setCreator('Local PDF Studio');
    out.setSubject('Built locally — no server involved');
    if (options.title) out.setTitle(options.title);
    out.setCreationDate(new Date());

    const fonts = {
      bold: await out.embedFont(StandardFonts.HelveticaBold),
      regular: await out.embedFont(StandardFonts.Helvetica),
    };
    const images = new Map();
    const stampImages = new Map();
    const preset = qualityPreset(options.quality);
    const pages = options.pages || [];
    const placements = options.placements || {};
    const stamps = options.stamps || new Map();
    const pageWidths = [];
    const pageHeights = [];
    let fellBack = 0;
    let rasterised = 0;

    for (let index = 0; index < pages.length; index += 1) {
      const page = pages[index];
      const source = options.sources.get(page.sourceId);
      /* eslint-disable no-await-in-loop */
      if (!source) continue;
      const display = LPS.Pages.displaySize(page);
      const W = page.width;
      const H = page.height;
      const ops = options.opsForPage ? await options.opsForPage(page, index) : [];
      const pagePlacements = placements[page.uid] || [];
      const outPage = out.addPage([display.width, display.height]);
      const raster = Boolean(options.raster);

      let vectorDone = false;
      if (!raster && !failedSources.has(source)) {
        try {
          if (source.kind === 'pdf') {
            const doc = await sourceDoc(source);
            const meta = source.pages[page.index] || {};
            const view = meta.view;
            const embedded = view
              ? await out.embedPage(doc.getPage(page.index), {
                left: view.left, bottom: view.bottom, right: view.right, top: view.top,
              })
              : await out.embedPage(doc.getPage(page.index));
            const quad = quadrant(W, H, page.rotation);
            outPage.drawPage(embedded, {
              x: quad.x,
              y: quad.y,
              width: W,
              height: H,
              rotate: pdfLib().degrees(quad.rotate),
            });
          } else {
            const image = await embedPicture(out, images, source);
            const rect = LPS.Doc.imageRect(source, W, H);
            const mapped = mapPoint(rect.x, rect.y, W, H, page.rotation);
            const quad = quadrant(W, H, page.rotation);
            outPage.drawImage(image, {
              x: mapped.x,
              y: mapped.y,
              width: rect.width,
              height: rect.height,
              rotate: pdfLib().degrees(quad.rotate),
            });
          }
          vectorDone = true;
        } catch (error) {
          fellBack += 1;
        }
      }

      if (!vectorDone) {
        rasterised += 1;
        const canvas = await LPS.Render.compose({
          page,
          source,
          pixelWidth: Math.max(64, Math.round((display.width * preset.dpi) / 72)),
          ops,
          placements: pagePlacements,
          stamps,
          grayscale: Boolean(options.grayscale),
          maxPixels: 4800 * 4800,
        });
        const jpeg = await canvasJpeg(canvas, preset.jpeg);
        const image = await out.embedJpg(jpeg);
        outPage.drawImage(image, { x: 0, y: 0, width: display.width, height: display.height });
      } else {
        if (ops.length) await drawOps(outPage, ops, fonts, { doc: out, images });
        for (const placement of pagePlacements) {
          const stamp = stamps.get(placement.stampId);
          if (!stamp) continue;
          const box = LPS.Sign.rect(stamp, placement, display.width, display.height);
          const image = await embedAsset(out, stampImages, stamp.dataUrl);
          outPage.drawImage(image, {
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
          });
        }
      }

      pageWidths.push(display.width);
      pageHeights.push(display.height);
      options.onProgress?.(index + 1, pages.length);
    }

    const bytes = await out.save({ useObjectStreams: true, addDefaultPage: false });
    return {
      bytes,
      pageWidths,
      pageHeights,
      raster: rasterised > 0,
      rasterised,
      fellBack,
    };
  }

  /* ------------------------------------------------------------------------ */
  /* saving                                                                   */
  /* ------------------------------------------------------------------------ */

  function safeName(name, fallback) {
    const cleaned = String(name || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+/, '');
    const base = cleaned || fallback || `localpdf-${new Date().toISOString().slice(0, 10)}`;
    return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
  }

  function download(bytes, filename, mime) {
    const name = String(filename || '').toLowerCase().endsWith('.pdf') || !mime
      ? safeName(filename)
      : String(filename).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-');
    const blob = new Blob([bytes], { type: mime || 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return { name, size: blob.size };
  }

  function estimate(pages, qualityId, grayscale) {
    const preset = qualityPreset(qualityId);
    let total = 0;
    for (const page of pages) {
      const display = LPS.Pages.displaySize(page);
      const px = (display.width * preset.dpi) / 72;
      const py = (display.height * preset.dpi) / 72;
      const bytesPerPixel = (grayscale ? 0.28 : 0.5) * preset.jpeg * preset.jpeg;
      total += px * py * bytesPerPixel;
    }
    return Math.round(total + pages.length * 900);
  }

  LPS.Export = Object.freeze({
    build,
    download,
    estimate,
    safeName,
    qualityPreset,
    quadrant,
    mapPoint,
    forgetSource,
    canvasJpeg,
    hexToRgb,
  });
})(window);

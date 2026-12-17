/**
 * Local PDF Studio — reading and drawing documents
 * ---------------------------------------------------------------------------
 * pdf.js does the reading and the drawing. Everything here is about turning a
 * picked File into a source the workspace can use, and turning one page of it
 * into a canvas at a requested size — the stage, the thumbnail strip and the
 * flattening exporter all go through `renderPage`, so a page looks the same
 * everywhere it appears.
 *
 * The worker is handed to pdf.js as a blob built from the vendored worker
 * source. That keeps the page working when a buyer opens index.html straight
 * from disk (file://, where Chrome refuses to start a worker from a file URL)
 * and when it is served from GitHub Pages.
 *
 * @module src/pdfdoc
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});
  const CFG = LPS.CONFIG;

  const PDFJS = global.pdfjsLib || null;

  let workerReady = false;

  function configureWorker() {
    if (workerReady || !PDFJS) return;
    if (!global.PDFJS_WORKER_SOURCE) {
      throw new Error('pdf.js worker source is missing');
    }
    const url = URL.createObjectURL(
      new Blob([global.PDFJS_WORKER_SOURCE], { type: 'text/javascript' })
    );
    PDFJS.GlobalWorkerOptions.workerSrc = url;
    workerReady = true;
  }

  function bytesOf(buffer) {
    return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  }

  function sniff(bytes, name) {
    const head = bytes.subarray(0, 8);
    const signature = String.fromCharCode.apply(null, head.subarray(0, 5));
    if (signature === '%PDF-') return 'pdf';
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image';
    if (head[0] === 0xff && head[1] === 0xd8) return 'image';
    const ext = String(name || '').toLowerCase().split('.').pop();
    if (['.pdf', 'pdf'].includes(ext) && /pdf$/.test(name)) return 'pdf';
    if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'avif'].includes(ext || '')) return 'image';
    return null;
  }

  function pageSizeFor(mode, imageWidth, imageHeight) {
    const preset = CFG.pageSizes[mode];
    if (mode === 'match' || !preset) {
      return {
        width: Math.max(24, imageWidth * CFG.images.matchPxToPt),
        height: Math.max(24, imageHeight * CFG.images.matchPxToPt),
      };
    }
    const [shortSide, longSide] = preset;
    return imageWidth > imageHeight
      ? { width: longSide, height: shortSide }
      : { width: shortSide, height: longSide };
  }

  /** Where the picture sits inside its page box, in points. */
  function imageRect(source, pageWidth, pageHeight) {
    const margin = CFG.images.fitMargin;
    const boxW = Math.max(1, pageWidth - margin * 2);
    const boxH = Math.max(1, pageHeight - margin * 2);
    if (source.pageMode === 'match') {
      return { x: 0, y: 0, width: pageWidth, height: pageHeight };
    }
    const scale = Math.min(boxW / source.imageWidth, boxH / source.imageHeight);
    const width = source.imageWidth * scale;
    const height = source.imageHeight * scale;
    return {
      x: (pageWidth - width) / 2,
      y: (pageHeight - height) / 2,
      width,
      height,
    };
  }

  /** Read a File (or Blob) into a source the workspace can use. */
  async function open(blob, name, options = {}) {
    const bytes = bytesOf(await blob.arrayBuffer());
    const kind = options.kind || sniff(bytes, name || blob.name || '');
    if (!kind) {
      const error = new Error('unsupported');
      error.reason = 'unsupported';
      throw error;
    }
    if (kind === 'image') return openImage(bytes, name || blob.name || 'image', blob.type);

    configureWorker();
    let pdf;
    try {
      pdf = await PDFJS.getDocument({
        data: bytes.slice(0),
        isEvalSupported: false,
        useSystemFonts: true,
        disableFontFace: false,
      }).promise;
    } catch (error) {
      const reason = error && error.name === 'PasswordException' ? 'encrypted' : 'corrupt';
      const wrapped = new Error(reason);
      wrapped.reason = reason;
      throw wrapped;
    }

    const pages = [];
    for (let i = 1; i <= pdf.numPages; i += 1) {
      /* eslint-disable no-await-in-loop */
      const page = await pdf.getPage(i);
      const view = page.view.slice();
      const vp = page.getViewport({ scale: 1, rotation: 0 });
      pages.push({
        width: vp.width,
        height: vp.height,
        view: { left: view[0], bottom: view[1], right: view[2], top: view[3] },
        rotate: page.rotate || 0,
      });
    }

    return {
      id: LPS.Pages.nextUid('s'),
      kind: 'pdf',
      name: name || blob.name || 'document.pdf',
      size: bytes.length,
      bytes,
      pageCount: pages.length,
      pages,
      pdf,
    };
  }

  async function openImage(bytes, name, type) {
    const blob = new Blob([bytes], { type: type || 'image/png' });
    let bitmap;
    try {
      bitmap = await createImageBitmap(blob);
    } catch (error) {
      try {
        bitmap = await decodeWithImageElement(blob);
      } catch (inner) {
        const wrapped = new Error('image');
        wrapped.reason = 'image';
        throw wrapped;
      }
    }
    const pageMode = CFG.images.pageMode;
    const box = pageSizeFor(pageMode, bitmap.width, bitmap.height);
    return {
      id: LPS.Pages.nextUid('s'),
      kind: 'image',
      name: name || 'picture.png',
      size: bytes.length,
      bytes,
      pageCount: 1,
      pageMode,
      image: bitmap,
      imageWidth: bitmap.width,
      imageHeight: bitmap.height,
      pages: [{ width: box.width, height: box.height, view: null, rotate: 0 }],
    };
  }

  function decodeWithImageElement(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('image'));
      };
      img.src = url;
    });
  }

  /** Recompute page boxes for a picture source after the page mode changes. */
  function applyImageMode(source, mode) {
    if (!source || source.kind !== 'image') return null;
    const box = pageSizeFor(mode, source.imageWidth, source.imageHeight);
    source.pageMode = mode;
    source.pages = [{ width: box.width, height: box.height, view: null, rotate: 0 }];
    return box;
  }

  /**
   * Draw one page into a canvas at `pixelWidth` device pixels wide.
   * `rotation` is added on top of whatever the PDF itself declares.
   */
  async function renderPage(source, index, options = {}) {
    const targetWidth = Math.max(24, Math.round(options.pixelWidth || 800));
    const extra = LPS.Pages.normalizeRotation(options.rotation || 0);
    if (source.kind === 'image') {
      return renderImagePage(source, targetWidth, extra);
    }

    const page = await source.pdf.getPage(Math.min(source.pageCount, Math.max(1, index + 1)));
    const base = page.getViewport({ scale: 1 });
    const rotation = (base.rotation + extra) % 360;
    const probe = page.getViewport({ scale: 1, rotation });
    const scale = targetWidth / probe.width;
    const viewport = page.getViewport({ scale, rotation });

    let pixelWidth = Math.max(1, Math.round(viewport.width));
    let pixelHeight = Math.max(1, Math.round(viewport.height));
    const maxPixels = options.maxPixels || CFG.limits.previewMaxPixels;
    if (pixelWidth * pixelHeight > maxPixels) {
      const shrink = Math.sqrt(maxPixels / (pixelWidth * pixelHeight));
      pixelWidth = Math.max(1, Math.floor(pixelWidth * shrink));
      pixelHeight = Math.max(1, Math.floor(pixelHeight * shrink));
    }

    const canvas = document.createElement('canvas');
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, pixelWidth, pixelHeight);

    const finalViewport = page.getViewport({
      scale: Math.min(pixelWidth / probe.width, pixelHeight / probe.height),
      rotation,
    });
    await page.render({
      canvasContext: context,
      viewport: finalViewport,
      background: '#ffffff',
    }).promise;
    return canvas;
  }

  function renderImagePage(source, targetWidth, rotation) {
    const quarter = ((Number(rotation) || 0) % 360 + 360) % 360;
    const pageBox = source.pages[0];
    const pageW = quarter % 180 === 0 ? pageBox.width : pageBox.height;
    const pageH = quarter % 180 === 0 ? pageBox.height : pageBox.width;
    const scale = targetWidth / pageW;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(pageW * scale));
    canvas.height = Math.max(1, Math.round(pageH * scale));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.save();
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate((quarter * Math.PI) / 180);
    const rect = imageRect(source, pageBox.width, pageBox.height);
    const w = rect.width * scale;
    const h = rect.height * scale;
    context.drawImage(
      source.image,
      -w / 2 + (rect.x + rect.width / 2 - pageBox.width / 2) * scale,
      -h / 2 + (pageBox.height / 2 - rect.y - rect.height / 2) * scale,
      w,
      h
    );
    context.restore();
    return canvas;
  }

  function destroy(source) {
    try {
      if (source && source.pdf && typeof source.pdf.destroy === 'function') source.pdf.destroy();
    } catch (error) {
      /* the document is going away either way */
    }
    try {
      if (source && source.image && typeof source.image.close === 'function') source.image.close();
    } catch (error) {
      /* ignore */
    }
  }

  LPS.Doc = Object.freeze({
    open,
    openImage,
    applyImageMode,
    pageSizeFor,
    imageRect,
    renderPage,
    destroy,
    sniff,
    configureWorker,
  });
})(window);

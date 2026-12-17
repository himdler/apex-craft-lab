/**
 * Local PDF Studio — watermarks and page numbers
 * ---------------------------------------------------------------------------
 * The same plan is drawn twice: once onto the preview canvas and once into the
 * PDF that gets saved. A plan is a list of ops in page points with the origin
 * at the bottom-left (PDF space), each anchored at its left baseline and turned
 * counter-clockwise around that anchor — the exact semantics of pdf-lib's
 * `drawText` / `drawImage`. The canvas renderer mirrors it (translate, rotate
 * by the negative angle because canvas y points down), so what the user sees on
 * the stage is what the file carries.
 *
 * Latin text stays real text (selectable, tiny). Anything outside ASCII —
 * Korean, Japanese, Chinese, emoji — is rasterised through a canvas at high
 * resolution and placed as an image, because the PDF standard fonts cannot
 * carry those glyphs and a missing font would print boxes instead.
 *
 * @module src/stamp
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});
  const CFG = LPS.CONFIG;

  /* Helvetica's cap/descender proportions, so a plan can be laid out before a
     PDF font exists (the exporter uses the same numbers for its font). */
  const ASCENT = 0.75;
  const DESCENT = 0.22;
  const FONT_STACK = '"Helvetica Neue", Helvetica, Arial, "Liberation Sans", "DejaVu Sans", '
    + '"Noto Sans", "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

  let measureContext = null;

  function textContext() {
    if (!measureContext) {
      const canvas = document.createElement('canvas');
      canvas.width = 8;
      canvas.height = 8;
      measureContext = canvas.getContext('2d');
    }
    return measureContext;
  }

  function isAscii(text) {
    return /^[\x20-\x7E]*$/.test(String(text ?? ''));
  }

  function fontString(size, weight) {
    return `${weight || 700} ${Math.max(1, size)}px ${FONT_STACK}`;
  }

  /** Width of a text run in points, measured with the same font stack as the plan. */
  function measure(text, size, weight) {
    const context = textContext();
    context.font = fontString(size, weight);
    return context.measureText(String(text ?? '')).width;
  }

  function needsImage(text) {
    return !isAscii(text);
  }

  /**
   * Rasterise a text run for PDFs that cannot carry the glyphs. Returns a PNG
   * data URL plus its size in points, with a little padding so antialiasing is
   * never clipped.
   */
  function renderTextImage(text, size, color, weight) {
    const points = Math.max(2, Number(size) || 12);
    const scale = Math.min(6, Math.max(3, 36 / points));
    const width = Math.max(4, measure(text, points, weight) + points * 0.4);
    const height = points * (ASCENT + DESCENT + 0.2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.ceil(width * scale));
    canvas.height = Math.max(2, Math.ceil(height * scale));
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = color || '#000000';
    context.font = fontString(points * scale, weight);
    context.textBaseline = 'alphabetic';
    context.fillText(String(text), points * 0.2 * scale, (ASCENT + 0.1) * points * scale);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      width,
      height,
      baseline: (ASCENT + 0.1) * points,
    };
  }

  function rotatePoint(x, y, angleDeg) {
    const a = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    return { x: x * cos - y * sin, y: x * sin + y * cos };
  }

  /** Centre point for one of the nine anchors, with the box kept inside the page. */
  function positionPoint(position, pageW, pageH, halfW, halfH, margin) {
    const key = String(position || 'mc');
    const col = key.includes('l') && key !== 'tile' ? 'left' : key.includes('r') ? 'right' : 'center';
    const row = key.includes('t') ? 'top' : key.includes('b') ? 'bottom' : 'middle';
    const clampX = (value) => Math.min(Math.max(value, margin + halfW), Math.max(margin + halfW, pageW - margin - halfW));
    const clampY = (value) => Math.min(Math.max(value, margin + halfH), Math.max(margin + halfH, pageH - margin - halfH));
    let cx = pageW / 2;
    let cy = pageH / 2;
    if (col === 'left') cx = margin + halfW;
    if (col === 'right') cx = pageW - margin - halfW;
    if (row === 'top') cy = pageH - margin - halfH;
    if (row === 'bottom') cy = margin + halfH;
    return { x: clampX(cx), y: clampY(cy) };
  }

  /**
   * Turn a text run into ops anchored at `center` (the centre of its rotated
   * bounding box) at `angle` degrees counter-clockwise.
   */
  async function textOps(text, options) {
    const size = Math.max(2, Number(options.size) || 12);
    const angle = Number(options.angle) || 0;
    const color = options.color || '#000000';
    const opacity = Math.min(1, Math.max(0.02, (Number(options.opacity) || 100) / 100));
    if (!String(text || '').trim()) return [];

    const width = measure(text, size);
    const height = size * (ASCENT + DESCENT);
    const localCenter = { x: width / 2, y: (ASCENT - DESCENT) / 2 * size };
    const rotated = rotatePoint(localCenter.x, localCenter.y, angle);

    if (needsImage(text)) {
      const image = renderTextImage(text, size, color);
      const anchor = { x: options.center.x - rotated.x, y: options.center.y - rotated.y };
      /* The image carries the text with a small padding on its left and the
         baseline above its bottom edge; offset its corner so the baseline lands
         exactly where the text path would have put it. */
      const pad = size * 0.2;
      const offset = rotatePoint(pad, image.baseline, angle);
      return [{
        kind: 'image',
        dataUrl: image.dataUrl,
        width: image.width,
        height: image.height,
        x: anchor.x - offset.x,
        y: anchor.y - offset.y,
        rotate: angle,
        opacity,
      }];
    }

    return [{
      kind: 'text',
      text: String(text),
      size,
      color,
      opacity,
      x: options.center.x - rotated.x,
      y: options.center.y - rotated.y,
      rotate: angle,
    }];
  }

  /**
   * @param {{text:string, size:number, opacity:number, rotate:number, color:string,
   *          position:string, tile:boolean}} settings
   * @param {number} pageW
   * @param {number} pageH
   * @returns {Promise<Array>} ops in PDF points
   */
  async function planWatermark(settings, pageW, pageH) {
    const text = String(settings?.text ?? '').trim();
    if (!text) return [];
    /* "Size" is a percentage of the shorter side, capped so a stray number
       cannot draw a watermark bigger than the paper. */
    const size = Math.min(
      Math.min(pageW, pageH) * 0.45,
      Math.max(2, (Number(settings.size) || 8) / 100 * Math.min(pageW, pageH) * 0.9)
    );
    const angle = Math.max(-90, Math.min(90, Number(settings.rotate) || 0));
    const color = settings.color || CFG.watermark.color;
    const opacity = Math.min(100, Math.max(2, Number(settings.opacity) || CFG.watermark.opacity));

    const width = measure(text, size);
    const height = size * (ASCENT + DESCENT);
    const rotatedHalf = {
      x: (width / 2) * Math.abs(Math.cos((angle * Math.PI) / 180)) +
         (height / 2) * Math.abs(Math.sin((angle * Math.PI) / 180)),
      y: (width / 2) * Math.abs(Math.sin((angle * Math.PI) / 180)) +
         (height / 2) * Math.abs(Math.cos((angle * Math.PI) / 180)),
    };
    const margin = Math.max(6, size * 0.25);

    if (settings.tile) {
      const stepX = Math.max(rotatedHalf.x * 1.7, 24);
      const stepY = Math.max(rotatedHalf.y * 2.9, 24);
      const columns = Math.max(1, Math.ceil((pageW + stepX) / stepX));
      const rows = Math.max(1, Math.ceil((pageH + stepY) / stepY));
      const startX = (pageW - (columns - 1) * stepX) / 2;
      const startY = (pageH - (rows - 1) * stepY) / 2;
      const ops = [];
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < columns; col += 1) {
          /* eslint-disable no-await-in-loop */
          const group = await textOps(text, {
            size,
            angle,
            color,
            opacity,
            center: { x: startX + col * stepX, y: startY + row * stepY },
          });
          ops.push({ ...group[0], tileIndex: ops.length });
        }
      }
      return ops;
    }

    const center = positionPoint(settings.position || 'mc', pageW, pageH, rotatedHalf.x, rotatedHalf.y, margin);
    return textOps(text, { size, angle, color, opacity, center });
  }

  /** The literal text a page number line shows for one page. */
  function numberText(format, number, total) {
    const pattern = (CFG.numbers.formats.find((item) => item.id === format) || CFG.numbers.formats[1]).pattern;
    return pattern.replace('{n}', String(number)).replace('{total}', String(total));
  }

  function planNumbers(settings, pageW, pageH, number, total) {
    if (!settings?.enabled) return [];
    const text = numberText(settings.format, number, total);
    if (!text) return [];
    const size = Math.max(5, Number(settings.size) || CFG.numbers.size);
    const margin = Math.max(4, Number(settings.margin) || CFG.numbers.margin);
    const width = measure(text, size, 500);
    const height = size * (ASCENT + DESCENT);
    const position = settings.position || 'bc';
    const col = position.includes('l') ? 'left' : position.includes('r') ? 'right' : 'center';
    const row = position.includes('t') ? 'top' : 'bottom';
    const x = col === 'left' ? margin : col === 'right' ? pageW - margin - width : (pageW - width) / 2;
    const y = row === 'top' ? pageH - margin - height * ASCENT : margin;
    const group = [];
    const textValue = { kind: 'text', text, size, color: settings.color || CFG.numbers.color, opacity: 1, x, y, rotate: 0 };
    if (needsImage(text)) {
      const image = renderTextImage(text, size, settings.color || CFG.numbers.color, 500);
      group.push({
        kind: 'image',
        dataUrl: image.dataUrl,
        width: image.width,
        height: image.height,
        x: x - size * 0.2,
        y: y - image.baseline,
        rotate: 0,
        opacity: 1,
      });
    } else {
      group.push(textValue);
    }
    return group;
  }

  /* ------------------------------------------------------------------------ */
  /* canvas renderer                                                          */
  /* ------------------------------------------------------------------------ */

  const imageCache = new Map();
  const imageReady = new Map();

  function loadImage(dataUrl) {
    if (imageReady.has(dataUrl)) return Promise.resolve(imageReady.get(dataUrl));
    if (imageCache.has(dataUrl)) return imageCache.get(dataUrl);
    const promise = new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        imageReady.set(dataUrl, image);
        resolve(image);
      };
      image.onerror = () => reject(new Error('image'));
      image.src = dataUrl;
    });
    imageCache.set(dataUrl, promise);
    return promise;
  }

  /** Make sure every image op can be drawn synchronously afterwards. */
  async function preload(ops) {
    for (const op of ops) {
      if (op.kind === 'image' && op.dataUrl) {
        /* eslint-disable no-await-in-loop */
        await loadImage(op.dataUrl);
      }
    }
  }

  /**
   * Paint ops onto a canvas whose page box is `pageHeight` points tall and
   * `scale` device pixels per point.
   */
  function draw(ctx, ops, options) {
    const scale = Number(options?.scale) || 1;
    const pageHeight = Number(options?.pageHeight) || 0;
    for (const op of ops || []) {
      ctx.save();
      ctx.globalAlpha = op.opacity == null ? 1 : op.opacity;
      ctx.translate(op.x * scale, (pageHeight - op.y) * scale);
      if (op.rotate) ctx.rotate((-op.rotate * Math.PI) / 180);
      if (op.kind === 'text') {
        ctx.fillStyle = op.color || '#000000';
        ctx.font = fontString(op.size * scale, 700);
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(op.text, 0, 0);
      } else if (op.kind === 'image') {
        const image = imageReady.get(op.dataUrl);
        if (image) ctx.drawImage(image, 0, -op.height * scale, op.width * scale, op.height * scale);
      }
      ctx.restore();
    }
  }

  LPS.Stamp = Object.freeze({
    measure,
    isAscii,
    needsImage,
    renderTextImage,
    planWatermark,
    planNumbers,
    numberText,
    draw,
    preload,
    loadImage,
    positionPoint,
    fontString,
  });
})(window);

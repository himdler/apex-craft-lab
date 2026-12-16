/**
 * PixelShield Studio — images: decode, scale, and the built-in samples
 * ---------------------------------------------------------------------------
 * The samples are drawn, not bundled: no binary assets in the repo, no licence
 * questions, and every one of them can be regenerated at any size. The sample
 * photo deliberately carries a fake GPS tag (written by `src/exif.js`) so the
 * privacy feature can be seen working without the user handing over a real
 * photo first.
 *
 * @module src/image
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});

  const SANS = '"Inter", "Helvetica Neue", "Noto Sans CJK KR", "Noto Sans KR", Arial, sans-serif';

  function createCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    return canvas;
  }

  function context(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    return ctx;
  }

  /**
   * Decode a File/Blob into a canvas. The image is drawn once, so the result is
   * orientation-corrected and free of the original file's metadata.
   * @param {Blob} blob
   * @param {number} [maxLongSide]
   * @returns {Promise<{canvas: HTMLCanvasElement, width: number, height: number, scaled: boolean}>}
   */
  async function decode(blob, maxLongSide) {
    let source = null;
    let width = 0;
    let height = 0;

    if (typeof createImageBitmap === 'function') {
      try {
        source = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        width = source.width;
        height = source.height;
      } catch (error) {
        source = null;
      }
    }
    if (!source) {
      const url = URL.createObjectURL(blob);
      try {
        source = await new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = () => reject(new Error('decode'));
          image.src = url;
        });
        width = source.naturalWidth || source.width;
        height = source.naturalHeight || source.height;
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    }

    const longSide = Math.max(width, height);
    const limit = maxLongSide || 0;
    const ratio = limit && longSide > limit ? limit / longSide : 1;
    const canvas = createCanvas(width * ratio, height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    if (source.close) source.close();
    return {
      canvas,
      width: canvas.width,
      height: canvas.height,
      scaled: ratio < 1,
    };
  }

  /** Scale a canvas down so its long side is at most `limit`. */
  function limitCanvas(source, limit) {
    const longSide = Math.max(source.width, source.height);
    if (!limit || longSide <= limit) return source;
    const ratio = limit / longSide;
    const canvas = createCanvas(source.width * ratio, source.height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  /** Draw `source` so it covers the destination box, centred (object-fit: cover). */
  function drawCover(ctx, source, dx, dy, dw, dh) {
    const scale = Math.max(dw / source.width, dh / source.height);
    const sw = dw / scale;
    const sh = dh / scale;
    const sx = (source.width - sw) / 2;
    const sy = (source.height - sh) / 2;
    ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
  }

  function roundRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  /* ------------------------------------------------------------------------ */
  /* Sample 1 — a delivery slip on a desk (the privacy demo)                  */
  /* ------------------------------------------------------------------------ */

  function drawDesk(ctx, width, height) {
    const base = ctx.createLinearGradient(0, 0, width, height);
    base.addColorStop(0, '#3a3f46');
    base.addColorStop(0.55, '#2a2e34');
    base.addColorStop(1, '#1c1f23');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(width * 0.3, height * 0.2, 10, width * 0.3, height * 0.2, width * 0.75);
    glow.addColorStop(0, 'rgba(255, 236, 200, 0.20)');
    glow.addColorStop(1, 'rgba(255, 236, 200, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // wood grain
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.strokeStyle = '#000';
    for (let i = 0; i < 40; i += 1) {
      const y = (i / 40) * height + Math.sin(i) * 6;
      ctx.lineWidth = 1 + (i % 3);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(width * 0.3, y + 18, width * 0.6, y - 14, width, y + 8);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawDeliverySlip(ctx, width, height) {
    const sheetW = width * 0.68;
    const sheetH = height * 0.78;
    const x = width * 0.09;
    const y = height * 0.09;
    const pad = sheetW * 0.075;

    ctx.save();
    ctx.translate(x + sheetW / 2, y + sheetH / 2);
    ctx.rotate(-0.028);
    ctx.translate(-(sheetW / 2), -(sheetH / 2));

    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = sheetW * 0.035;
    ctx.shadowOffsetY = sheetW * 0.012;
    roundRect(ctx, 0, 0, sheetW, sheetH, sheetW * 0.008);
    ctx.fillStyle = '#fbfaf7';
    ctx.fill();
    ctx.shadowColor = 'transparent';

    const ink = '#22262c';
    const dim = '#6b7280';
    let cursor = pad;

    ctx.textBaseline = 'top';
    ctx.fillStyle = dim;
    ctx.font = `600 ${sheetW * 0.019}px ${SANS}`;
    ctx.letterSpacing = '0.16em';
    ctx.fillText('SPARROW HOME DELIVERY', pad, cursor);
    ctx.letterSpacing = '0em';
    ctx.textAlign = 'right';
    ctx.fillText('INVOICE 2026-4417', sheetW - pad, cursor);
    ctx.textAlign = 'left';

    cursor += sheetW * 0.05;
    ctx.strokeStyle = '#d6d3cc';
    ctx.lineWidth = sheetW * 0.0025;
    ctx.beginPath();
    ctx.moveTo(pad, cursor);
    ctx.lineTo(sheetW - pad, cursor);
    ctx.stroke();

    cursor += sheetW * 0.045;
    ctx.fillStyle = ink;
    ctx.font = `700 ${sheetW * 0.058}px ${SANS}`;
    ctx.fillText('Kim Min-ji', pad, cursor);

    cursor += sheetW * 0.075;
    const rows = [
      ['Phone', '010-2841-7739'],
      ['Address', '37, Buldang-ro 12-gil'],
      ['', 'Seobuk-gu, Cheonan-si 31155'],
      ['Paid with', 'Shinhan card ···· 4417'],
      ['Total', 'KRW 128,000'],
    ];
    ctx.font = `400 ${sheetW * 0.024}px ${SANS}`;
    rows.forEach(([label, value]) => {
      ctx.fillStyle = dim;
      if (label) ctx.fillText(label, pad, cursor);
      ctx.fillStyle = ink;
      ctx.font = `600 ${sheetW * 0.026}px ${SANS}`;
      ctx.fillText(value, pad + sheetW * 0.19, cursor);
      ctx.font = `400 ${sheetW * 0.024}px ${SANS}`;
      cursor += sheetW * 0.042;
    });

    // barcode
    cursor += sheetW * 0.02;
    ctx.fillStyle = ink;
    let barX = pad;
    let seed = 7;
    while (barX < pad + sheetW * 0.34) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const barW = (seed % 4) + 1;
      const gap = ((seed >> 4) % 3) + 1;
      ctx.fillRect(barX, cursor, barW, sheetW * 0.06);
      barX += barW + gap;
    }
    ctx.font = `400 ${sheetW * 0.018}px ${SANS}`;
    ctx.fillStyle = dim;
    ctx.fillText('8 8 0 2 4 4 1 7 2 0 2 6', pad, cursor + sheetW * 0.07);

    // signature scribble
    ctx.strokeStyle = '#2f4fb0';
    ctx.lineWidth = sheetW * 0.004;
    ctx.beginPath();
    const sx = sheetW * 0.62;
    const sy = sheetH - pad * 1.6;
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(sx + 40, sy - 26, sx + 70, sy + 20, sx + 100, sy - 10);
    ctx.bezierCurveTo(sx + 120, sy - 26, sx + 140, sy + 6, sx + 170, sy - 4);
    ctx.stroke();

    ctx.restore();
  }

  function drawPen(ctx, width, height) {
    ctx.save();
    ctx.translate(width * 0.83, height * 0.28);
    ctx.rotate(0.42);
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = width * 0.012;
    ctx.shadowOffsetY = width * 0.006;
    const penW = width * 0.035;
    const penH = height * 0.52;
    roundRect(ctx, 0, 0, penW, penH, penW * 0.45);
    const body = ctx.createLinearGradient(0, 0, penW, 0);
    body.addColorStop(0, '#1b1e22');
    body.addColorStop(0.4, '#4a5058');
    body.addColorStop(0.62, '#22262b');
    body.addColorStop(1, '#0f1113');
    ctx.fillStyle = body;
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.fillStyle = '#c9a15a';
    roundRect(ctx, penW * 0.12, penH * 0.06, penW * 0.76, penH * 0.1, penW * 0.2);
    ctx.fill();
    ctx.fillStyle = '#111417';
    ctx.beginPath();
    ctx.moveTo(0, penH);
    ctx.lineTo(penW / 2, penH + penW * 0.9);
    ctx.lineTo(penW, penH);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawMug(ctx, width, height) {
    ctx.save();
    ctx.translate(width * 0.79, height * 0.72);
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = width * 0.02;
    ctx.shadowOffsetY = width * 0.01;
    const r = width * 0.085;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = '#e9e5dd';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
    ctx.fillStyle = '#4a2f22';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(120,90,60,0.35)';
    ctx.lineWidth = r * 0.06;
    ctx.stroke();
    ctx.restore();
  }

  function samplePhoto() {
    const width = 1600;
    const height = 1067;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    drawDesk(ctx, width, height);
    drawDeliverySlip(ctx, width, height);
    drawPen(ctx, width, height);
    drawMug(ctx, width, height);
    return canvas;
  }

  /* ------------------------------------------------------------------------ */
  /* Sample 2 — an app screenshot (the mockup demo)                           */
  /* ------------------------------------------------------------------------ */

  function sampleScreenshot() {
    const width = 1440;
    const height = 900;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    // sidebar
    ctx.fillStyle = '#f7f8fa';
    ctx.fillRect(0, 0, 224, height);
    ctx.strokeStyle = '#e6e8ec';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(224.5, 0);
    ctx.lineTo(224.5, height);
    ctx.stroke();

    ctx.fillStyle = '#4f46e5';
    roundRect(ctx, 24, 26, 26, 26, 8);
    ctx.fill();
    ctx.fillStyle = '#10131a';
    ctx.font = `700 15px ${SANS}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('Northwind', 60, 40);

    const nav = ['Overview', 'Catalog', 'Orders', 'Customers', 'Automations', 'Settings'];
    nav.forEach((label, index) => {
      const y = 96 + index * 38;
      if (index === 0) {
        ctx.fillStyle = '#ecebff';
        roundRect(ctx, 12, y - 15, 200, 30, 7);
        ctx.fill();
      }
      ctx.fillStyle = index === 0 ? '#4f46e5' : '#5b6472';
      ctx.font = `${index === 0 ? 600 : 500} 13px ${SANS}`;
      ctx.fillText(label, 26, y);
    });

    // header
    ctx.fillStyle = '#10131a';
    ctx.font = `700 26px ${SANS}`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('Revenue overview', 264, 78);
    ctx.fillStyle = '#6b7480';
    ctx.font = `400 13px ${SANS}`;
    ctx.fillText('Last 30 days · all channels', 264, 102);

    ctx.fillStyle = '#4f46e5';
    roundRect(ctx, width - 168, 46, 128, 34, 8);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `600 13px ${SANS}`;
    ctx.fillText('Export report', width - 146, 68);

    // stat cards
    const stats = [
      ['Revenue', '₩48,210,000', '+12.4%'],
      ['Orders', '1,284', '+4.1%'],
      ['AOV', '₩37,548', '-1.2%'],
    ];
    stats.forEach(([label, value, delta], index) => {
      const x = 264 + index * 372;
      const y = 130;
      ctx.fillStyle = '#ffffff';
      roundRect(ctx, x, y, 344, 104, 12);
      ctx.fill();
      ctx.strokeStyle = '#e6e8ec';
      ctx.stroke();
      ctx.fillStyle = '#6b7480';
      ctx.font = `500 12px ${SANS}`;
      ctx.fillText(label, x + 20, y + 30);
      ctx.fillStyle = '#10131a';
      ctx.font = `700 24px ${SANS}`;
      ctx.fillText(value, x + 20, y + 66);
      ctx.fillStyle = delta.startsWith('-') ? '#dc2626' : '#059669';
      ctx.font = `600 12px ${SANS}`;
      ctx.fillText(delta, x + 20, y + 88);
    });

    // chart card
    const cx = 264;
    const cy = 258;
    const cw = 780;
    const ch = 420;
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, cx, cy, cw, ch, 12);
    ctx.fill();
    ctx.strokeStyle = '#e6e8ec';
    ctx.stroke();
    ctx.fillStyle = '#10131a';
    ctx.font = `600 14px ${SANS}`;
    ctx.fillText('Revenue by week', cx + 22, cy + 32);

    const values = [0.42, 0.55, 0.48, 0.66, 0.61, 0.74, 0.69, 0.82, 0.78, 0.9, 0.86, 0.96];
    const barsW = cw - 80;
    const barW = barsW / values.length - 12;
    values.forEach((value, index) => {
      const h = value * (ch - 130);
      const x = cx + 44 + index * (barsW / values.length);
      const y2 = cy + ch - 46 - h;
      const grad = ctx.createLinearGradient(0, y2, 0, y2 + h);
      grad.addColorStop(0, '#6b7bff');
      grad.addColorStop(1, '#4f46e5');
      ctx.fillStyle = index === values.length - 1 ? '#4f46e5' : grad;
      roundRect(ctx, x, y2, barW, h, 5);
      ctx.fill();
    });
    ctx.strokeStyle = '#eef0f3';
    ctx.beginPath();
    ctx.moveTo(cx + 24, cy + ch - 46);
    ctx.lineTo(cx + cw - 24, cy + ch - 46);
    ctx.stroke();

    // table card
    const tx = 1068;
    const ty = 258;
    const tw = 344;
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, tx, ty, tw, 420, 12);
    ctx.fill();
    ctx.strokeStyle = '#e6e8ec';
    ctx.stroke();
    ctx.fillStyle = '#10131a';
    ctx.font = `600 14px ${SANS}`;
    ctx.fillText('Top products', tx + 22, ty + 32);
    const products = [
      ['Canvas tote', '₩12,400,000'],
      ['Ceramic mug', '₩8,910,000'],
      ['Desk mat', '₩7,220,000'],
      ['Notebook', '₩5,180,000'],
      ['Sticker pack', '₩3,640,000'],
    ];
    products.forEach(([name, amount], index) => {
      const y = ty + 72 + index * 62;
      ctx.fillStyle = '#eef0f3';
      ctx.beginPath();
      ctx.arc(tx + 38, y + 6, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#10131a';
      ctx.font = `600 13px ${SANS}`;
      ctx.fillText(name, tx + 62, y + 10);
      ctx.fillStyle = '#6b7480';
      ctx.font = `400 12px ${SANS}`;
      ctx.fillText(amount, tx + 62, y + 28);
      ctx.strokeStyle = '#f1f3f6';
      ctx.beginPath();
      ctx.moveTo(tx + 22, y + 46);
      ctx.lineTo(tx + tw - 22, y + 46);
      ctx.stroke();
    });

    return canvas;
  }

  /* ------------------------------------------------------------------------ */
  /* Sample 3 — a portrait for the ID-photo demo                              */
  /* ------------------------------------------------------------------------ */

  function samplePortrait() {
    const width = 900;
    const height = 1200;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    const bg = ctx.createRadialGradient(width * 0.5, height * 0.34, width * 0.1, width * 0.5, height * 0.45, width * 0.78);
    bg.addColorStop(0, '#e9edf3');
    bg.addColorStop(0.6, '#d3d9e3');
    bg.addColorStop(1, '#bcc3cf');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // shoulders / jacket
    ctx.fillStyle = '#2b3444';
    ctx.beginPath();
    ctx.moveTo(width * 0.06, height);
    ctx.bezierCurveTo(width * 0.1, height * 0.76, width * 0.32, height * 0.68, width * 0.5, height * 0.68);
    ctx.bezierCurveTo(width * 0.68, height * 0.68, width * 0.9, height * 0.76, width * 0.94, height);
    ctx.closePath();
    ctx.fill();

    // shirt
    ctx.fillStyle = '#f4f6f9';
    ctx.beginPath();
    ctx.moveTo(width * 0.38, height * 0.72);
    ctx.lineTo(width * 0.5, height * 0.92);
    ctx.lineTo(width * 0.62, height * 0.72);
    ctx.lineTo(width * 0.5, height * 0.66);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2b3444';
    ctx.beginPath();
    ctx.moveTo(width * 0.42, height * 0.7);
    ctx.lineTo(width * 0.5, height * 0.8);
    ctx.lineTo(width * 0.46, height * 0.86);
    ctx.lineTo(width * 0.36, height * 0.74);
    ctx.closePath();
    ctx.fill();

    // neck
    ctx.fillStyle = '#dfb998';
    roundRect(ctx, width * 0.435, height * 0.6, width * 0.13, height * 0.14, width * 0.04);
    ctx.fill();

    // head
    const headCx = width * 0.5;
    const headCy = height * 0.42;
    ctx.fillStyle = '#e8c5a4';
    ctx.beginPath();
    ctx.ellipse(headCx, headCy, width * 0.135, height * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();

    // hair
    ctx.fillStyle = '#2a2320';
    ctx.beginPath();
    ctx.ellipse(headCx, headCy - height * 0.075, width * 0.152, height * 0.108, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(headCx - width * 0.115, headCy - height * 0.01, width * 0.035, height * 0.07, 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(headCx + width * 0.115, headCy - height * 0.01, width * 0.035, height * 0.07, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // ears
    ctx.fillStyle = '#e0bb9b';
    ctx.beginPath();
    ctx.ellipse(headCx - width * 0.133, headCy + height * 0.005, width * 0.018, height * 0.028, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(headCx + width * 0.133, headCy + height * 0.005, width * 0.018, height * 0.028, 0, 0, Math.PI * 2);
    ctx.fill();

    // brows, eyes, nose, mouth — kept minimal and neutral
    ctx.strokeStyle = '#3a2f28';
    ctx.lineWidth = width * 0.007;
    ctx.lineCap = 'round';
    [[-0.052, -0.028], [0.052, -0.028]].forEach(([dx, dy]) => {
      ctx.beginPath();
      ctx.moveTo(headCx + width * (dx - 0.026), headCy + height * (dy - 0.004));
      ctx.quadraticCurveTo(
        headCx + width * dx,
        headCy + height * (dy - 0.014),
        headCx + width * (dx + 0.026),
        headCy + height * (dy - 0.002)
      );
      ctx.stroke();
    });
    ctx.fillStyle = '#2f2724';
    [[-0.052, 0], [0.052, 0]].forEach(([dx, dy]) => {
      ctx.beginPath();
      ctx.ellipse(headCx + width * dx, headCy + height * (dy + 0.008), width * 0.014, height * 0.009, 0, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.strokeStyle = 'rgba(150,105,75,0.55)';
    ctx.lineWidth = width * 0.006;
    ctx.beginPath();
    ctx.moveTo(headCx, headCy + height * 0.012);
    ctx.quadraticCurveTo(headCx - width * 0.008, headCy + height * 0.045, headCx + width * 0.008, headCy + height * 0.05);
    ctx.stroke();
    ctx.strokeStyle = '#b5675f';
    ctx.lineWidth = width * 0.008;
    ctx.beginPath();
    ctx.moveTo(headCx - width * 0.028, headCy + height * 0.082);
    ctx.quadraticCurveTo(headCx, headCy + height * 0.092, headCx + width * 0.028, headCy + height * 0.082);
    ctx.stroke();

    return canvas;
  }

  /**
   * Encode a canvas as JPEG bytes (used by the sample loader and by fixtures).
   * @returns {Promise<Uint8Array>}
   */
  function toJpegBytes(canvas, quality = 0.94) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('encode'));
            return;
          }
          blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
        },
        'image/jpeg',
        quality
      );
    });
  }

  /**
   * The sample photo as a File with genuine EXIF (fake GPS in Cheonan, where a
   * real delivery slip would have been photographed).
   * @returns {Promise<File>}
   */
  async function samplePhotoFile() {
    const bytes = await toJpegBytes(samplePhoto(), 0.92);
    const withExif = PPS.Exif.injectExif(bytes, {
      make: 'Samsung',
      model: 'Galaxy S24',
      lens: 'Main 24mm f/1.8',
      software: 'One UI 6.1',
      taken: '2026:12:10 08:41:12',
      lat: 36.8151,
      lon: 127.1139,
      altitude: 42.5,
    });
    return new File([withExif], 'sample-delivery-slip.jpg', { type: 'image/jpeg' });
  }

  async function sampleScreenshotFile() {
    const bytes = await toJpegBytes(sampleScreenshot(), 0.94);
    return new File([bytes], 'sample-dashboard.jpg', { type: 'image/jpeg' });
  }

  async function samplePortraitFile() {
    const bytes = await toJpegBytes(samplePortrait(), 0.94);
    return new File([bytes], 'sample-portrait.jpg', { type: 'image/jpeg' });
  }

  PPS.Image = Object.freeze({
    createCanvas,
    context,
    decode,
    limitCanvas,
    drawCover,
    roundRect,
    toJpegBytes,
    samples: Object.freeze({
      photo: samplePhoto,
      screenshot: sampleScreenshot,
      portrait: samplePortrait,
    }),
    sampleFiles: Object.freeze({
      photo: samplePhotoFile,
      screenshot: sampleScreenshotFile,
      portrait: samplePortraitFile,
    }),
    FONT: SANS,
  });
})(window);

/**
 * PixelShield Studio — ID photo crop
 * ---------------------------------------------------------------------------
 * Millimetres are the only unit a photo lab cares about, so specs are stored in
 * mm and converted to pixels at the chosen dpi. The crop is a cover-fit box
 * with zoom and pan; `coverBox()` is pure maths, so the same numbers place the
 * photo in the preview and in the 300 dpi print.
 *
 * @module src/idphoto
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});
  const Image = () => PPS.Image;

  const MM_PER_INCH = 25.4;

  /** Aspect guide lines, as fractions of the photo height. */
  const GUIDES = Object.freeze({
    top: 0.1, // crown of the head
    eye: 0.42, // eye line
    chin: 0.86,
  });

  function specById(id) {
    const specs = PPS.CONFIG.id.specs;
    return specs.find((spec) => spec.id === id) || specs[0];
  }

  function mmToPx(mm, dpi) {
    return Math.round((mm / MM_PER_INCH) * dpi);
  }

  function photoPixels(spec, dpi) {
    return { w: mmToPx(spec.mm[0], dpi), h: mmToPx(spec.mm[1], dpi) };
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  /**
   * Source rectangle that fills a dstW × dstH frame (cover), with zoom and pan.
   * Pan is -1..1 on each axis, where 0 is centred and ±1 reaches the edge.
   *
   * @returns {{sx:number, sy:number, sw:number, sh:number, scale:number}}
   */
  function coverBox({ srcW, srcH, dstW, dstH, zoom = 1, panX = 0, panY = 0 }) {
    const safeZoom = clamp(Number(zoom) || 1, 1, 8);
    const scale = Math.max(dstW / srcW, dstH / srcH) * safeZoom;
    const sw = Math.min(srcW, dstW / scale);
    const sh = Math.min(srcH, dstH / scale);
    const centreX = (srcW - sw) / 2;
    const centreY = (srcH - sh) / 2;
    const sx = clamp(centreX + clamp(panX, -1, 1) * centreX, 0, srcW - sw);
    const sy = clamp(centreY + clamp(panY, -1, 1) * centreY, 0, srcH - sh);
    return { sx, sy, sw, sh, scale };
  }

  /**
   * Is the source large enough to print this spec?
   * @returns {{ok:boolean, percent:number, needed:{w:number,h:number}}}
   */
  function resolution(sourceW, sourceH, spec, dpi) {
    const needed = spec ? photoPixels(spec, dpi) : { w: 1, h: 1 };
    const coverScale = Math.max(needed.w / sourceW, needed.h / sourceH);
    const percent = Math.min(100, Math.round((1 / coverScale) * 100));
    return { ok: coverScale <= 1.02, percent, needed };
  }

  /**
   * Render the cropped photo at its exact print size.
   * @param {HTMLCanvasElement} canvas  sized by the caller (photoPixels)
   * @param {HTMLCanvasElement} source
   */
  function renderPhoto(canvas, source, opts) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const box = coverBox({
      srcW: source.width,
      srcH: source.height,
      dstW: canvas.width,
      dstH: canvas.height,
      zoom: opts.zoom,
      panX: opts.panX,
      panY: opts.panY,
    });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, box.sx, box.sy, box.sw, box.sh, 0, 0, canvas.width, canvas.height);
    return box;
  }

  /** Draw the head/eye/centre guides over a live crop editor. */
  function drawGuides(ctx, rect, color = 'rgba(255,255,255,0.7)') {
    const { x, y, w, h } = rect;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, w * 0.004);
    ctx.setLineDash([w * 0.02, w * 0.016]);
    [GUIDES.top, GUIDES.eye, GUIDES.chin].forEach((fraction) => {
      ctx.beginPath();
      ctx.moveTo(x, y + h * fraction);
      ctx.lineTo(x + w, y + h * fraction);
      ctx.stroke();
    });
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w / 2, y + h);
    ctx.stroke();
    ctx.setLineDash([]);

    // head oval: a quiet hint, not a template
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h * 0.44, w * 0.3, h * 0.34, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * A ready-to-draw crop canvas at the spec size.
   * @returns {{canvas: HTMLCanvasElement, box: Object, size: {w:number,h:number}}}
   */
  function cropToSpec(source, { specId, dpi, zoom, panX, panY }) {
    const spec = specById(specId);
    const size = photoPixels(spec, dpi);
    const canvas = Image().createCanvas(size.w, size.h);
    const box = renderPhoto(canvas, source, { zoom, panX, panY });
    return { canvas, box, size, spec };
  }

  PPS.IdPhoto = Object.freeze({
    specById,
    mmToPx,
    photoPixels,
    coverBox,
    resolution,
    renderPhoto,
    drawGuides,
    cropToSpec,
    GUIDES,
    MM_PER_INCH,
  });
})(window);

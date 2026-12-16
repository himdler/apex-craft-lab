/**
 * PixelShield Studio — the redaction engine
 * ---------------------------------------------------------------------------
 * A mark is a shape (rectangle / ellipse / brush stroke) plus an effect
 * (pixelate / blur / solid). Everything is stored in normalised coordinates
 * (0..1 of the photo), so the same list renders correctly on the small preview
 * and on the full-resolution export, and stays valid when the photo is
 * replaced by one of a different size.
 *
 * Strength is expressed against a 1,000 px wide reference, so a 16 px mosaic
 * looks the same on a 1200 px phone photo and on a 4000 px camera raw, and the
 * preview is honest: it uses the very same rule as the export.
 *
 * @module src/redact
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});
  const Image = () => PPS.Image;

  /** Every strength (mosaic block, blur radius, brush width) is relative to
      this width, so the same numbers mean the same picture at any resolution. */
  const REFERENCE_WIDTH = 1000;

  let counter = 0;

  function nextId() {
    counter += 1;
    return `m${counter}`;
  }

  function clamp01(value) {
    return Math.min(1, Math.max(0, value));
  }

  /** Normalised box from two corner points. */
  function boxFrom(a, b) {
    const x = clamp01(Math.min(a.x, b.x));
    const y = clamp01(Math.min(a.y, b.y));
    const w = clamp01(Math.abs(b.x - a.x));
    const h = clamp01(Math.abs(b.y - a.y));
    return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
  }

  /**
   * @param {Object} spec
   * @param {'rect'|'ellipse'|'brush'} spec.shape
   * @param {'mosaic'|'blur'|'solid'} spec.effect
   * @param {number} [spec.strength] mosaic block or blur radius, in source px
   * @param {string} [spec.color] solid fill colour
   * @param {number} [spec.brushSize] stroke width, in source px
   * @param {{x:number,y:number,w:number,h:number}} [spec.box]
   * @param {Array<{x:number,y:number}>} [spec.points]
   */
  function makeRegion(spec) {
    const box = spec.box || { x: 0, y: 0, w: 0, h: 0 };
    return {
      id: spec.id || nextId(),
      shape: spec.shape || 'rect',
      effect: spec.effect || 'mosaic',
      strength: Number.isFinite(spec.strength) ? spec.strength : 16,
      color: spec.color || '#000000',
      brushSize: Number.isFinite(spec.brushSize) ? spec.brushSize : 36,
      x: clamp01(box.x),
      y: clamp01(box.y),
      w: clamp01(box.w),
      h: clamp01(box.h),
      points: Array.isArray(spec.points) ? spec.points.map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) })) : null,
    };
  }

  /**
   * Brush marks derive their box from the stroke — and the box has to include
   * the stroke's own thickness, or the mask canvas would clip the paint away
   * (a 30-px brush on a flat line is 30 px tall, not one pixel).
   */
  function settle(region) {
    if (region.shape !== 'brush' || !region.points || !region.points.length) return region;
    const pad = (region.brushSize || 0) / (REFERENCE_WIDTH * 2);
    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const point of region.points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    region.x = clamp01(minX - pad);
    region.y = clamp01(minY - pad);
    region.w = clamp01(maxX + pad) - region.x;
    region.h = clamp01(maxY + pad) - region.y;
    return region;
  }

  function areaOf(region) {
    if (region.shape === 'ellipse') return Math.PI * (region.w / 2) * (region.h / 2);
    return region.w * region.h;
  }

  function pathFor(ctx, region, width, height) {
    const x = region.x * width;
    const y = region.y * height;
    const w = Math.max(0.5, region.w * width);
    const h = Math.max(0.5, region.h * height);
    ctx.beginPath();
    if (region.shape === 'ellipse') {
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      return;
    }
    if (region.shape === 'brush') {
      const points = (region.points || []).map((point) => ({ x: point.x * width, y: point.y * height }));
      if (points.length === 1) {
        ctx.moveTo(points[0].x, points[0].y);
        ctx.lineTo(points[0].x + 0.01, points[0].y);
        return;
      }
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length - 1; i += 1) {
        const midX = (points[i].x + points[i + 1].x) / 2;
        const midY = (points[i].y + points[i + 1].y) / 2;
        ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last.x, last.y);
      return;
    }
    ctx.rect(x, y, w, h);
  }

  function strokeBrush(ctx, region, unit) {
    if (region.shape !== 'brush') return;
    ctx.lineWidth = Math.max(1, region.brushSize * unit);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  /**
   * Render the photo with every mark applied.
   * @param {CanvasRenderingContext2D} ctx
   * @param {HTMLCanvasElement} source
   * @param {Array} regions
   */
  function render(ctx, source, regions) {
    const outW = ctx.canvas.width;
    const outH = ctx.canvas.height;
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(source, 0, 0, outW, outH);
    if (!regions || !regions.length) return;

    const scale = outW / source.width;
    const unit = outW / REFERENCE_WIDTH;
    for (const region of regions) applyRegion(ctx, source, region, outW, outH, scale, unit);
  }

  /**
   * The mark's own footprint in destination pixels. A brush needs its stroke
   * width added on every side; nothing else does.
   */
  function pixelBounds(region, outW, outH, unit) {
    if (region.shape === 'brush' && region.points && region.points.length) {
      const half = (region.brushSize * unit) / 2;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const point of region.points) {
        const x = point.x * outW;
        const y = point.y * outH;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
      return { left: minX - half, top: minY - half, width: maxX - minX + half * 2, height: maxY - minY + half * 2 };
    }
    return { left: region.x * outW, top: region.y * outH, width: region.w * outW, height: region.h * outH };
  }

  function applyRegion(destCtx, source, region, outW, outH, scale, unit) {
    const bounds = pixelBounds(region, outW, outH, unit);
    const bw = Math.max(1, Math.round(bounds.width));
    const bh = Math.max(1, Math.round(bounds.height));
    const left = Math.round(bounds.left);
    const top = Math.round(bounds.top);

    const blurPx = region.effect === 'blur' ? Math.max(1, region.strength * unit) : 0;
    const pad = Math.ceil(blurPx * 2) + 2;

    const fx = Image().createCanvas(bw + pad * 2, bh + pad * 2);
    const fxCtx = fx.getContext('2d');
    fxCtx.imageSmoothingQuality = 'high';

    if (region.effect === 'mosaic') {
      const block = Math.max(2, region.strength * unit);
      const small = Image().createCanvas(Math.max(1, Math.ceil(bw / block)), Math.max(1, Math.ceil(bh / block)));
      const smallCtx = small.getContext('2d');
      smallCtx.imageSmoothingEnabled = true;
      smallCtx.drawImage(
        source,
        (left / scale),
        (top / scale),
        bw / scale,
        bh / scale,
        0,
        0,
        small.width,
        small.height
      );
      fxCtx.imageSmoothingEnabled = false;
      fxCtx.drawImage(small, 0, 0, small.width, small.height, pad, pad, bw, bh);
      fxCtx.imageSmoothingEnabled = true;
    } else if (region.effect === 'blur') {
      // Draw an expanded area so the blur does not pull transparency in at the
      // edges of the mark, then crop back to the exact box.
      fxCtx.filter = `blur(${blurPx.toFixed(2)}px)`;
      fxCtx.drawImage(
        source,
        (left - pad) / scale,
        (top - pad) / scale,
        (bw + pad * 2) / scale,
        (bh + pad * 2) / scale,
        0,
        0,
        bw + pad * 2,
        bh + pad * 2
      );
      fxCtx.filter = 'none';
    } else {
      fxCtx.fillStyle = region.color || '#000000';
      fxCtx.fillRect(0, 0, fx.width, fx.height);
    }

    // Crop the padded effect back onto the mark's own canvas.
    const layer = Image().createCanvas(bw, bh);
    const layerCtx = layer.getContext('2d');
    layerCtx.drawImage(fx, pad, pad, bw, bh, 0, 0, bw, bh);

    // Shape mask.
    const mask = Image().createCanvas(bw, bh);
    const maskCtx = mask.getContext('2d');
    maskCtx.save();
    maskCtx.translate(-left, -top);
    maskCtx.fillStyle = '#fff';
    maskCtx.strokeStyle = '#fff';
    pathFor(maskCtx, region, outW, outH);
    if (region.shape === 'brush') {
      strokeBrush(maskCtx, region, unit);
      maskCtx.stroke();
    } else {
      maskCtx.fill();
    }
    maskCtx.restore();

    layerCtx.globalCompositeOperation = 'destination-in';
    layerCtx.drawImage(mask, 0, 0);
    destCtx.drawImage(layer, left, top);
  }

  /** Fraction of the photo covered by marks (0..1), measured on a small raster. */
  function coverage(regions, aspect = 1.5) {
    if (!regions || !regions.length) return 0;
    const width = 200;
    const height = Math.max(20, Math.round(width / aspect));
    const scale = width / REFERENCE_WIDTH;
    const canvas = Image().createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#fff';
    for (const region of regions) {
      ctx.save();
      pathFor(ctx, region, width, height);
      if (region.shape === 'brush') {
        ctx.lineWidth = Math.max(1, region.brushSize * scale);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      } else {
        ctx.fill();
      }
      ctx.restore();
    }
    const data = ctx.getImageData(0, 0, width, height).data;
    let covered = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 8) covered += 1;
    return covered / (width * height);
  }

  /** Topmost mark under a normalised point, or null. */
  function hitTest(regions, point) {
    for (let i = regions.length - 1; i >= 0; i -= 1) {
      const region = regions[i];
      const inX = point.x >= region.x && point.x <= region.x + region.w;
      const inY = point.y >= region.y && point.y <= region.y + region.h;
      if (!inX || !inY) continue;
      if (region.shape === 'ellipse') {
        const cx = region.x + region.w / 2;
        const cy = region.y + region.h / 2;
        const nx = (point.x - cx) / (region.w / 2 || 1);
        const ny = (point.y - cy) / (region.h / 2 || 1);
        if (nx * nx + ny * ny > 1) continue;
      }
      return region;
    }
    return null;
  }

  function summary(regions) {
    const byEffect = { mosaic: 0, blur: 0, solid: 0 };
    for (const region of regions || []) byEffect[region.effect] = (byEffect[region.effect] || 0) + 1;
    return {
      count: (regions || []).length,
      byEffect,
      area: (regions || []).reduce((sum, region) => sum + areaOf(region), 0),
    };
  }

  PPS.Redact = Object.freeze({
    makeRegion,
    settle,
    boxFrom,
    render,
    coverage,
    hitTest,
    summary,
    areaOf,
    pathFor,
    clamp01,
    REFERENCE_WIDTH,
    resetIds: () => {
      counter = 0;
    },
  });
})(window);

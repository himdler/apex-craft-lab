/**
 * Local PDF Studio — signatures and stamps
 * ---------------------------------------------------------------------------
 * Two ways in: draw with a finger/pen/mouse on the pad, or drop in a PNG/JPG
 * of a stamp. Both end up as the same thing — a trimmed, transparent PNG with
 * a known aspect ratio — so the placement maths and the PDF renderer only ever
 * deal with one shape.
 *
 * A placement is stored normalised to the page (0–1, origin top-left) so it
 * survives zooming, resizing and a portrait→landscape rotation of the page.
 *
 * @module src/sign
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});
  const CFG = LPS.CONFIG;

  /* ------------------------------------------------------------------------ */
  /* picture helpers                                                          */
  /* ------------------------------------------------------------------------ */

  function trim(canvas, alphaThreshold = 4, padRatio = 0.04) {
    const context = canvas.getContext('2d');
    const { width, height } = canvas;
    const data = context.getImageData(0, 0, width, height).data;
    let left = width;
    let top = height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (data[(y * width + x) * 4 + 3] > alphaThreshold) {
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          if (y > bottom) bottom = y;
        }
      }
    }
    if (right < left || bottom < top) return null;
    const pad = Math.round(Math.max(2, Math.max(right - left, bottom - top) * padRatio));
    const x0 = Math.max(0, left - pad);
    const y0 = Math.max(0, top - pad);
    const x1 = Math.min(width, right + pad + 1);
    const y1 = Math.min(height, bottom + pad + 1);
    const out = document.createElement('canvas');
    out.width = x1 - x0;
    out.height = y1 - y0;
    out.getContext('2d').drawImage(canvas, -x0, -y0);
    return out;
  }

  function canvasToStamp(canvas, name) {
    const trimmed = trim(canvas) || canvas;
    const ratio = trimmed.width / trimmed.height;
    const target = Math.min(360, Math.max(120, trimmed.width));
    const scaled = document.createElement('canvas');
    scaled.width = target;
    scaled.height = Math.max(1, Math.round(target / ratio));
    const context = scaled.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(trimmed, 0, 0, scaled.width, scaled.height);
    return {
      id: LPS.Pages.nextUid('st'),
      kind: 'ink',
      name: name || 'Signature',
      dataUrl: scaled.toDataURL('image/png'),
      width: scaled.width,
      height: scaled.height,
      aspect: scaled.width / scaled.height,
    };
  }

  /** Turn an uploaded picture into a stamp, optionally knocking out white paper. */
  async function fromImageFile(file, options = {}) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const blob = new Blob([bytes], { type: file.type || 'image/png' });
    let image;
    try {
      image = await createImageBitmap(blob);
    } catch (error) {
      image = await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(blob);
        const element = new Image();
        element.onload = () => {
          URL.revokeObjectURL(url);
          resolve(element);
        };
        element.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error('image'));
        };
        element.src = url;
      });
    }

    const limit = 1400;
    const scale = Math.min(1, limit / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.round(image.width * scale));
    canvas.height = Math.max(2, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    if (options.removeWhite !== false) {
      const frame = context.getImageData(0, 0, canvas.width, canvas.height);
      const pixels = frame.data;
      const threshold = CFG.sign.whiteThreshold;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] >= threshold && pixels[i + 1] >= threshold && pixels[i + 2] >= threshold) {
          pixels[i + 3] = 0;
        }
      }
      context.putImageData(frame, 0, 0);
    }

    const stamp = canvasToStamp(canvas, (file.name || 'Stamp').replace(/\.[a-z0-9]+$/i, ''));
    stamp.kind = 'upload';
    return stamp;
  }

  /* ------------------------------------------------------------------------ */
  /* the drawing pad                                                          */
  /* ------------------------------------------------------------------------ */

  class Pad {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.context = canvas.getContext('2d');
      this.color = options.color || CFG.sign.penColors[0];
      this.width = options.width || CFG.sign.penWidth;
      this.strokes = [];
      this.current = null;
      this.dpr = Math.min(2.5, global.devicePixelRatio || 1);
      this._resize();
      this._bind();
    }

    _resize() {
      const rect = this.canvas.getBoundingClientRect();
      const width = Math.max(80, Math.round(rect.width || 320));
      const height = Math.max(80, Math.round(rect.height || CFG.sign.padHeight));
      this.canvas.width = Math.round(width * this.dpr);
      this.canvas.height = Math.round(height * this.dpr);
      this.context.lineCap = 'round';
      this.context.lineJoin = 'round';
      this.redraw();
    }

    resize() {
      const before = { width: this.canvas.width, height: this.canvas.height };
      const strokes = this.strokes.map((stroke) => ({
        ...stroke,
        points: stroke.points.map((point) => ({ ...point })),
      }));
      this._resize();
      if (before.width && before.height) {
        const sx = this.canvas.width / before.width;
        const sy = this.canvas.height / before.height;
        this.strokes = strokes.map((stroke) => ({
          ...stroke,
          points: stroke.points.map((point) => ({ x: point.x * sx, y: point.y * sy, p: point.p })),
        }));
      }
      this.redraw();
    }

    _point(event) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) * this.dpr,
        y: (event.clientY - rect.top) * this.dpr,
        p: typeof event.pressure === 'number' && event.pressure > 0 ? event.pressure : 0.5,
      };
    }

    _bind() {
      const down = (event) => {
        if (event.button != null && event.button > 0) return;
        event.preventDefault();
        this.canvas.setPointerCapture?.(event.pointerId);
        this.current = { points: [this._point(event)], color: this.color, width: this.width };
        this.strokes.push(this.current);
        this.redraw();
        this.onChange?.();
      };
      const move = (event) => {
        if (!this.current) return;
        event.preventDefault();
        const point = this._point(event);
        const last = this.current.points[this.current.points.length - 1];
        if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.6) return;
        this.current.points.push(point);
        this._drawStroke(this.current);
        this.onChange?.();
      };
      const up = (event) => {
        if (!this.current) return;
        this.current = null;
        this.canvas.releasePointerCapture?.(event.pointerId);
      };
      this.canvas.addEventListener('pointerdown', down);
      this.canvas.addEventListener('pointermove', move);
      this.canvas.addEventListener('pointerup', up);
      this.canvas.addEventListener('pointercancel', up);
      this.canvas.addEventListener('pointerleave', (event) => {
        if (this.current && event.buttons === 0) this.current = null;
      });
    }

    setPen(width, color) {
      if (width != null) this.width = Number(width);
      if (color) this.color = color;
    }

    _drawStroke(stroke) {
      const context = this.context;
      context.strokeStyle = stroke.color;
      context.lineWidth = stroke.width * this.dpr;
      context.beginPath();
      const points = stroke.points;
      if (points.length === 1) {
        context.arc(points[0].x, points[0].y, (stroke.width * this.dpr) / 2, 0, Math.PI * 2);
        context.fillStyle = stroke.color;
        context.fill();
        return;
      }
      context.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length - 1; i += 1) {
        const mid = { x: (points[i].x + points[i + 1].x) / 2, y: (points[i].y + points[i + 1].y) / 2 };
        context.quadraticCurveTo(points[i].x, points[i].y, mid.x, mid.y);
      }
      const last = points[points.length - 1];
      context.lineTo(last.x, last.y);
      context.stroke();
    }

    redraw() {
      this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
      for (const stroke of this.strokes) this._drawStroke(stroke);
    }

    clear() {
      this.strokes = [];
      this.current = null;
      this.redraw();
      this.onChange?.();
    }

    undo() {
      this.strokes.pop();
      this.current = null;
      this.redraw();
      this.onChange?.();
    }

    get isEmpty() {
      return this.strokes.length === 0;
    }

    toStamp() {
      if (this.isEmpty) return null;
      return canvasToStamp(this.canvas, 'Signature');
    }
  }

  /* ------------------------------------------------------------------------ */
  /* placement geometry                                                       */
  /* ------------------------------------------------------------------------ */

  /** Point rect of a placement on a page shown at `pageW × pageH`. */
  function rect(stamp, placement, pageW, pageH) {
    const aspect = Math.max(0.1, stamp?.aspect || 3);
    const width = Math.max(4, Math.min(pageW, placement.nw * pageW));
    const height = width / aspect;
    const x = Math.min(Math.max(0, placement.nx * pageW), Math.max(0, pageW - width));
    const y = Math.min(Math.max(0, pageH - placement.ny * pageH - height), Math.max(0, pageH - height));
    return { x, y, width, height };
  }

  function createPlacement(stamp, pageW, pageH, cascade = 0) {
    const aspect = Math.max(0.1, stamp?.aspect || 3);
    const width = pageW * CFG.sign.stampWidthRatio;
    const height = width / aspect;
    const offset = (cascade % 5) * 12;
    return {
      id: LPS.Pages.nextUid('pl'),
      stampId: stamp.id,
      nw: width / pageW,
      nx: (pageW - width - pageW * 0.1 - offset) / pageW,
      ny: (pageH - height - pageH * 0.12 - offset) / pageH,
    };
  }

  /** 0–1 box for the DOM overlay, in top-left origin percentages. */
  function overlayBox(stamp, placement, pageW, pageH) {
    const box = rect(stamp, placement, pageW, pageH);
    return {
      left: (box.x / pageW) * 100,
      top: ((pageH - box.y - box.height) / pageH) * 100,
      width: (box.width / pageW) * 100,
      height: (box.height / pageH) * 100,
    };
  }

  LPS.Sign = Object.freeze({
    Pad,
    fromImageFile,
    trim,
    canvasToStamp,
    rect,
    createPlacement,
    overlayBox,
  });
})(window);

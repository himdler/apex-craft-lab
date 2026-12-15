/**
 * Local Invoice Studio — signature pad
 * ---------------------------------------------------------------------------
 * A small canvas pad that produces a PNG with a transparent background, cropped
 * to the ink so the signature sits at a predictable size on the page whatever
 * the pad's aspect ratio is.
 *
 * Pressure is ignored on purpose: most touchpads and fingers do not report it
 * honestly, and a signature that changes thickness at random looks worse than a
 * clean constant stroke.
 *
 * @module src/signature
 */
(function (global) {
  'use strict';

  const IVS = (global.IVS = global.IVS || {});

  const INK = '#10131a';

  class SignaturePad {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {{onChange?: (empty: boolean) => void, color?: string}} [opts]
     */
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.color = opts.color || INK;
      this.onChange = opts.onChange || (() => {});
      this.drawing = false;
      this.strokeCount = 0;
      this.last = null;
      this.dpr = Math.min(3, Math.max(1, global.devicePixelRatio || 1));
      this._bind();
      this.resize();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      if (this.canvas.width === width * this.dpr && this.canvas.height === height * this.dpr) return;
      const snapshot = this.canvas.width && this.strokeCount ? this.snapshot() : null;
      this.canvas.width = width * this.dpr;
      this.canvas.height = height * this.dpr;
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.ctx.strokeStyle = this.color;
      this.ctx.lineWidth = 2.1;
      if (snapshot) this.ctx.putImageData(snapshot, 0, 0);
      else if (!this.strokeCount) this.ctx.clearRect(0, 0, width, height);
    }

    _bind() {
      const canvas = this.canvas;
      const pos = (event) => {
        const rect = canvas.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
      };
      const start = (event) => {
        if (event.button !== undefined && event.button !== 0) return;
        event.preventDefault();
        canvas.setPointerCapture?.(event.pointerId);
        this.drawing = true;
        this.strokeCount += 1;
        this.last = pos(event);
        this.ctx.beginPath();
        this.ctx.moveTo(this.last.x, this.last.y);
        // A dot on tap: draw a zero-length segment so a click leaves a mark.
        this.ctx.lineTo(this.last.x + 0.01, this.last.y + 0.01);
        this.ctx.stroke();
        this.onChange(false);
      };
      const move = (event) => {
        if (!this.drawing) return;
        event.preventDefault();
        const next = pos(event);
        const prev = this.last || next;
        const mid = { x: (prev.x + next.x) / 2, y: (prev.y + next.y) / 2 };
        this.ctx.quadraticCurveTo(prev.x, prev.y, mid.x, mid.y);
        this.ctx.stroke();
        this.ctx.beginPath();
        this.ctx.moveTo(mid.x, mid.y);
        this.last = next;
      };
      const end = (event) => {
        if (!this.drawing) return;
        this.drawing = false;
        this.last = null;
        if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
        this.ctx.beginPath();
      };
      canvas.addEventListener('pointerdown', start);
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);
      canvas.addEventListener('pointerleave', end);
    }

    clear() {
      const rect = this.canvas.getBoundingClientRect();
      this.ctx.clearRect(0, 0, rect.width, rect.height);
      this.strokeCount = 0;
      this.onChange(true);
    }

    isEmpty() {
      return this.strokeCount === 0;
    }

    /** @returns {ImageData|null} for resize preservation */
    snapshot() {
      try {
        return this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
      } catch {
        return null;
      }
    }

    /**
     * PNG data URL cropped to the ink.
     * @returns {string} '' when the pad is empty
     */
    toDataUrl() {
      if (this.isEmpty()) return '';
      const { width, height } = this.canvas;
      let image;
      try {
        image = this.ctx.getImageData(0, 0, width, height);
      } catch {
        return '';
      }
      const data = image.data;
      let minX = width;
      let minY = height;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (data[(y * width + x) * 4 + 3] > 8) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) return '';
      const pad = Math.round(6 * this.dpr);
      const sx = Math.max(0, minX - pad);
      const sy = Math.max(0, minY - pad);
      const sw = Math.min(width - sx, maxX - minX + pad * 2);
      const sh = Math.min(height - sy, maxY - minY + pad * 2);

      const out = document.createElement('canvas');
      out.width = sw;
      out.height = sh;
      const octx = out.getContext('2d');
      octx.drawImage(this.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      try {
        return out.toDataURL('image/png');
      } catch {
        return '';
      }
    }
  }

  IVS.SignaturePad = SignaturePad;
})(window);

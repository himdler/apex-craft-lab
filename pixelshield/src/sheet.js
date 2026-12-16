/**
 * PixelShield Studio — print sheet layout and renderer
 * ---------------------------------------------------------------------------
 * One photo, repeated N times on a 4×6 inch (10×15 cm) or A4 page at print
 * resolution, with cut guidance. The layout is pure maths (returned as
 * positions in pixels), so the preview, the test suite and the printed page all
 * agree on where every photo sits.
 *
 * @module src/sheet
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});
  const Image = () => PPS.Image;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function paperById(id) {
    const papers = PPS.CONFIG.id.papers;
    return papers.find((paper) => paper.id === id) || papers[0];
  }

  function specById(id) {
    return PPS.IdPhoto.specById(id);
  }

  const mmToPx = (mm, dpi) => PPS.IdPhoto.mmToPx(mm, dpi);

  /**
   * @param {Object} opts
   * @param {string} opts.paperId
   * @param {string} opts.specId
   * @param {number} opts.count   photos requested
   * @param {number} opts.dpi
   * @param {number} [opts.marginMm]
   * @param {number} [opts.gapMm]
   */
  function layout(opts) {
    const config = PPS.CONFIG.id;
    const paper = paperById(opts.paperId);
    const spec = specById(opts.specId);
    const dpi = opts.dpi || config.dpi;
    const marginMm = opts.marginMm != null ? opts.marginMm : config.marginMm;
    const gapMm = opts.gapMm != null ? opts.gapMm : config.gapMm;
    const count = Math.max(1, Math.round(opts.count || config.defaultCount));

    const pageW = mmToPx(paper.mm[0], dpi);
    const pageH = mmToPx(paper.mm[1], dpi);
    const cellW = mmToPx(spec.mm[0], dpi);
    const cellH = mmToPx(spec.mm[1], dpi);
    const margin = mmToPx(marginMm, dpi);
    const gap = mmToPx(gapMm, dpi);

    const usableW = pageW - margin * 2;
    const usableH = pageH - margin * 2;
    const maxCols = Math.floor((usableW + gap) / (cellW + gap));
    const maxRows = Math.floor((usableH + gap) / (cellH + gap));

    let best = null;
    for (let cols = 1; cols <= Math.max(1, maxCols); cols += 1) {
      const rows = Math.ceil(count / cols);
      if (rows > maxRows) continue;
      const cells = cols * rows;
      const waste = cells - count;
      // Fewest empty cells first; on a tie the wider grid wins, because a sheet
      // that runs across the paper is easier to cut with a guillotine.
      const score = [waste, -cols];
      if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) {
        best = { cols, rows, score };
      }
    }

    if (!best) {
      return {
        ok: false,
        reason: 'overflow',
        paper,
        spec,
        dpi,
        pageW,
        pageH,
        cellW,
        cellH,
        margin,
        gap,
        count,
        cols: 0,
        rows: 0,
        positions: [],
        maxCols: Math.max(0, maxCols),
        maxRows: Math.max(0, maxRows),
      };
    }

    const gridW = best.cols * cellW + (best.cols - 1) * gap;
    const gridH = best.rows * cellH + (best.rows - 1) * gap;
    const startX = Math.round((pageW - gridW) / 2);
    const startY = Math.round((pageH - gridH) / 2);

    const positions = [];
    for (let index = 0; index < count; index += 1) {
      const col = index % best.cols;
      const row = Math.floor(index / best.cols);
      positions.push({
        x: startX + col * (cellW + gap),
        y: startY + row * (cellH + gap),
        w: cellW,
        h: cellH,
      });
    }

    return {
      ok: true,
      reason: null,
      paper,
      spec,
      dpi,
      pageW,
      pageH,
      cellW,
      cellH,
      margin,
      gap,
      count,
      cols: best.cols,
      rows: best.rows,
      positions,
      grid: { x: startX, y: startY, w: gridW, h: gridH },
      maxCols: Math.max(0, maxCols),
      maxRows: Math.max(0, maxRows),
    };
  }

  function drawCutMarks(ctx, geo) {
    const tick = mmToPx(2.5, geo.dpi);
    const hair = Math.max(1, Math.round(geo.dpi / 300));
    const ink = 'rgba(150,158,170,0.85)';
    const guide = 'rgba(120,130,145,0.22)';

    ctx.save();

    // faint full-length guides between rows and columns
    ctx.strokeStyle = guide;
    ctx.lineWidth = hair;
    const left = geo.grid.x - geo.gap / 2;
    const top = geo.grid.y - geo.gap / 2;
    const bottom = geo.grid.y + geo.grid.h + geo.gap / 2;
    const right = geo.grid.x + geo.grid.w + geo.gap / 2;
    for (let col = 0; col <= geo.cols; col += 1) {
      const x = left + col * (geo.cellW + geo.gap);
      ctx.beginPath();
      ctx.moveTo(x, Math.max(geo.margin * 0.25, top - tick * 2));
      ctx.lineTo(x, Math.min(geo.pageH - geo.margin * 0.25, bottom + tick * 2));
      ctx.stroke();
    }
    for (let row = 0; row <= geo.rows; row += 1) {
      const y = top + row * (geo.cellH + geo.gap);
      ctx.beginPath();
      ctx.moveTo(Math.max(geo.margin * 0.25, left - tick * 2), y);
      ctx.lineTo(Math.min(geo.pageW - geo.margin * 0.25, right + tick * 2), y);
      ctx.stroke();
    }

    // corner ticks on every photo
    ctx.strokeStyle = ink;
    ctx.lineWidth = hair;
    for (const box of geo.positions) {
      const corners = [
        [box.x, box.y, 1, 1],
        [box.x + box.w, box.y, -1, 1],
        [box.x, box.y + box.h, 1, -1],
        [box.x + box.w, box.y + box.h, -1, -1],
      ];
      for (const [x, y, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(x + dx * tick, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + dy * tick);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * Render the sheet onto a canvas sized to the page.
   * @param {HTMLCanvasElement} canvas  set to pageW × pageH
   * @param {HTMLCanvasElement} photo   the crop at cellW × cellH
   * @param {Object} geo                result of layout()
   * @param {{cutMarks?: boolean}} [opts]
   */
  function render(canvas, photo, geo, opts = {}) {
    canvas.width = geo.pageW;
    canvas.height = geo.pageH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!geo.ok) return geo;

    for (const box of geo.positions) {
      ctx.drawImage(photo, 0, 0, photo.width, photo.height, box.x, box.y, box.w, box.h);
    }
    if (opts.cutMarks !== false) drawCutMarks(ctx, geo);
    return geo;
  }

  /** Count that actually fits, capped by the config list. */
  function countsFor(paperId, specId, dpi) {
    return PPS.CONFIG.id.counts.filter((count) => layout({ paperId, specId, count, dpi }).ok);
  }

  PPS.Sheet = Object.freeze({
    layout,
    render,
    drawCutMarks,
    countsFor,
    paperById,
    specById,
    clamp,
  });
})(window);

/**
 * Local PDF Studio — the page model
 * ---------------------------------------------------------------------------
 * The workspace is a flat, ordered list of pages. A page belongs to a source
 * (a PDF file or a picture) and carries its own quarter-turn rotation, so the
 * strip can show one document made of pages from many files while each page
 * keeps its own orientation.
 *
 * Everything here is pure: no DOM, no pdf.js, no pdf-lib. That keeps range
 * parsing and reordering testable without a document.
 *
 * @module src/pages
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});

  let counter = 0;

  function nextUid(prefix) {
    counter += 1;
    return `${prefix || 'p'}${counter.toString(36)}`;
  }

  /** The box a page is shown in, after its own rotation. */
  function displaySize(page) {
    const quarter = ((Number(page.rotation) || 0) % 360 + 360) % 360;
    return quarter % 180 === 0
      ? { width: Number(page.width) || 0, height: Number(page.height) || 0 }
      : { width: Number(page.height) || 0, height: Number(page.width) || 0 };
  }

  function normalizeRotation(value) {
    return ((Math.round((Number(value) || 0) / 90) * 90) % 360 + 360) % 360;
  }

  function rotate(page, delta) {
    return { ...page, rotation: normalizeRotation((Number(page.rotation) || 0) + (Number(delta) || 0)) };
  }

  /** Move the page with `uid` to `index` (clamped), returning a new list. */
  function move(list, uid, index) {
    const from = list.findIndex((page) => page.uid === uid);
    if (from < 0) return list.slice();
    const next = list.slice();
    const [item] = next.splice(from, 1);
    const to = Math.max(0, Math.min(next.length, Math.round(index)));
    next.splice(to, 0, item);
    return next;
  }

  /** Move a whole source's block of pages so it starts at `targetPageIndex`. */
  function moveSource(list, sourceId, targetPageIndex) {
    const block = list.filter((page) => page.sourceId === sourceId);
    if (!block.length) return list.slice();
    const rest = list.filter((page) => page.sourceId !== sourceId);
    let insertAt = 0;
    const stop = Math.max(0, Math.min(list.length, Math.round(targetPageIndex)));
    for (let i = 0; i < stop; i += 1) {
      if (list[i].sourceId !== sourceId) insertAt += 1;
    }
    return [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
  }

  /**
   * "1-3, 5, 8-10" → 0-based indices, de-duplicated and in the given order.
   * Open ends are allowed: "3-" (to the end), "-4" (from the start).
   * Anything unparsable is ignored rather than throwing — the field is live.
   */
  function parseRange(input, total) {
    const text = String(input || '').trim();
    const count = Math.max(0, Math.floor(Number(total) || 0));
    if (!text || !count) return [];
    const seen = new Set();
    const out = [];
    const push = (index) => {
      if (index >= 0 && index < count && !seen.has(index)) {
        seen.add(index);
        out.push(index);
      }
    };

    for (const chunk of text.split(/[,;]+/)) {
      const part = chunk.trim();
      if (!part) continue;
      const range = part.match(/^(\d*)\s*[-–~]\s*(\d*)$/);
      if (range) {
        const hasStart = range[1] !== '';
        const hasEnd = range[2] !== '';
        let start = hasStart ? Number(range[1]) : 1;
        let end = hasEnd ? Number(range[2]) : count;
        if (!hasStart && !hasEnd) continue;
        if (start > end) [start, end] = [end, start];
        for (let n = Math.max(1, start); n <= Math.min(count, end); n += 1) push(n - 1);
        continue;
      }
      const single = part.match(/^(\d+)$/);
      if (single) push(Number(single[1]) - 1);
    }
    return out.sort((a, b) => a - b);
  }

  /** "1-3, 4-8" → [[0,1,2],[3,4,5,6,7]]; blank ranges are dropped. */
  function splitRanges(input, total) {
    const count = Math.max(0, Math.floor(Number(total) || 0));
    const groups = [];
    for (const chunk of String(input || '').split(/[,;]+/)) {
      const part = chunk.trim();
      if (!part) continue;
      const indices = parseRange(part, count);
      if (indices.length) groups.push(indices);
    }
    return groups;
  }

  /** Chunks of `size` pages: [[0..n-1],[n..2n-1],…]. */
  function chunk(total, size) {
    const count = Math.max(0, Math.floor(Number(total) || 0));
    const step = Math.max(1, Math.floor(Number(size) || 1));
    const groups = [];
    for (let start = 0; start < count; start += step) {
      const group = [];
      for (let i = start; i < Math.min(count, start + step); i += 1) group.push(i);
      groups.push(group);
    }
    return groups;
  }

  /** A human label for a page: "3", or "3 · rotated 90°". */
  function label(page, position, total) {
    const rotation = normalizeRotation(page?.rotation);
    return rotation ? `${position}/${total} · ${rotation}°` : `${position}/${total}`;
  }

  LPS.Pages = Object.freeze({
    nextUid,
    displaySize,
    normalizeRotation,
    rotate,
    move,
    moveSource,
    parseRange,
    splitRanges,
    chunk,
    label,
  });
})(window);

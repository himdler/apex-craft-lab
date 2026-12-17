/**
 * Local PDF Studio — composing one page into a canvas
 * ---------------------------------------------------------------------------
 * One function draws a finished page: the document page itself, then the
 * watermark, the page numbers and the signature placements on top, at whatever
 * pixel size the caller asks for. The stage calls it to show the page, the
 * flattener the stage calls it to bake the page into an image, so a flattened
 * export cannot silently differ from the preview.
 *
 * @module src/render
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});

  /**
   * @param {Object} options
   * @param {Object} options.page       workspace page (rotation, width, height, index)
   * @param {Object} options.source     source document
   * @param {number} [options.pixelWidth]
   * @param {Array}  [options.ops]      watermark + page number ops (points, y-up)
   * @param {Array}  [options.placements]
   * @param {Map}    options.stamps     stampId → stamp
   * @param {boolean}[options.grayscale]
   * @returns {Promise<HTMLCanvasElement>}
   */
  async function compose(options) {
    const { page, source } = options;
    const canvas = await LPS.Doc.renderPage(source, page.index, {
      rotation: page.rotation,
      pixelWidth: options.pixelWidth || 900,
      maxPixels: options.maxPixels,
    });
    const display = LPS.Pages.displaySize(page);
    const scale = canvas.width / Math.max(1, display.width);
    const context = canvas.getContext('2d');

    if (options.ops && options.ops.length) {
      await LPS.Stamp.preload(options.ops);
      LPS.Stamp.draw(context, options.ops, { scale, pageHeight: display.height });
    }

    const placements = options.placements || [];
    if (placements.length && options.stamps) {
      for (const placement of placements) {
        /* eslint-disable no-await-in-loop */
        const stamp = options.stamps.get(placement.stampId);
        if (!stamp) continue;
        const image = await LPS.Stamp.loadImage(stamp.dataUrl);
        const box = LPS.Sign.rect(stamp, placement, display.width, display.height);
        context.drawImage(
          image,
          box.x * scale,
          (display.height - box.y - box.height) * scale,
          box.width * scale,
          box.height * scale
        );
      }
    }

    if (options.grayscale) return toGrayscale(canvas);
    return canvas;
  }

  function toGrayscale(canvas) {
    const context = canvas.getContext('2d');
    const data = context.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = data.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const grey = pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
      pixels[i] = grey;
      pixels[i + 1] = grey;
      pixels[i + 2] = grey;
    }
    context.putImageData(data, 0, 0);
    return canvas;
  }

  LPS.Render = Object.freeze({ compose, toGrayscale });
})(window);

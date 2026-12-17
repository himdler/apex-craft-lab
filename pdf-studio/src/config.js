/**
 * Local PDF Studio — product configuration
 * ---------------------------------------------------------------------------
 * Everything a launch would need to change lives in this one file: the store
 * listing, the Free caps, the page geometry presets and the default look of
 * the watermark, the page numbers and the signature.
 *
 * @module src/config
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});

  LPS.CONFIG = Object.freeze({
    product: Object.freeze({
      name: 'Local PDF Studio',
      studio: 'Apex Craft Lab',
      siteUrl: 'https://apexcraftlab.com/',
      productPath: 'pdf-studio',
      version: '1.0.0',
      tagline: 'Private PDF toolkit',
    }),

    /**
     * Store listing. `productId` is filled the moment the Polar product exists
     * (licence checks need only the organisation id, so a build can ship before
     * that); `buyUrl` points at the product page until the Polar checkout link
     * replaces it — one string, no code change. Nothing in the UI branches on
     * "not bought yet": the price card is always a real, working link.
     */
    store: Object.freeze({
      provider: 'polar',
      polarOrganizationId: '08e6f011-71ee-4fd9-a5e5-ae447892a78a',
      productId: '25a6d63b-5cae-412a-84e3-dc0a1562aed2',
      /**
       * The license-key benefit this product sells. Every key in the store
       * organisation validates against the same route, so the benefit id is
       * what keeps another product's key from opening this app. The five-tool
       * bundle issues this same benefit.
       */
      polarBenefitId: '2d6edc9a-2ee3-4d89-a24a-de29b3494a4b',
      /** Fallback when a store answer carries no benefit id: keys `PDFPRO-…`. */
      keyPrefix: 'PDFPRO',
      buyUrl: 'https://buy.polar.sh/polar_cl_TSXczVnxNTC6fOlfLrcg0mXyix46k53kyeI4T4eprxC',
      bundleUrl: 'https://buy.polar.sh/polar_cl_oXoT94ElLeQ46XmAK5tQyXp85IID6W0ws1qi22RaNmC',
      priceLabel: '$15',
      priceAmount: 15,
      priceNote: 'One-time payment · lifetime updates',
    }),

    license: Object.freeze({
      cacheKey: 'lps.license.cache.v1',
      secretKey: 'lps.license.install.v1',
      planName: 'Pro',
      /** Keys that unlock Pro locally, no network call. Empty in release. */
      testKeys: Object.freeze([]),
      testKeyStorage: 'lps.license.test.v1',
    }),

    /** Free / Pro limits, enforced in one place (`LicenseGate.can` / `limits`). */
    limits: Object.freeze({
      freeFiles: 2,
      freePages: 10,
      freeImages: 1,
      proFiles: 40,
      proPages: 400,
      /** A single document bigger than this is refused before it is read. */
      maxFileBytes: 160 * 1024 * 1024,
      maxSourceFiles: 40,
      /** Thumbnail rail: rendered page width in CSS pixels. */
      thumbWidth: 132,
      /** The big stage render never exceeds this many device pixels. */
      previewMaxPixels: 4200 * 4200,
      previewMaxScale: 3,
      /** Signatures kept in the stamp tray. */
      maxStamps: 10,
      maxPlacementsPerPage: 30,
      maxUndo: 40,
    }),

    /** Page boxes for image → PDF pages, in points. */
    pageSizes: Object.freeze({
      a4: Object.freeze([595.28, 841.89]),
      letter: Object.freeze([612, 792]),
    }),

    images: Object.freeze({
      /** 'a4' | 'letter' | 'match' (page = picture at 96 dpi). */
      pageMode: 'a4',
      /** Padding around a fitted picture, in points. */
      fitMargin: 0,
      /** 1 CSS px of a picture becomes 0.75 pt (96 dpi) in 'match' mode. */
      matchPxToPt: 0.75,
    }),

    watermark: Object.freeze({
      text: 'CONFIDENTIAL',
      opacity: 18,
      rotate: 45,
      /** Font size as a percentage of the page's shorter side. */
      size: 8,
      color: '#5b6472',
      position: 'mc',
      tile: false,
      /** Tiling: horizontal / vertical gaps as a multiple of the text width. */
      tileGapX: 0.6,
      tileGapY: 2.6,
      presetTexts: Object.freeze(['CONFIDENTIAL', 'DRAFT', 'DO NOT COPY', 'COPY']),
      colors: Object.freeze(['#5b6472', '#111827', '#b91c1c', '#1d4ed8', '#ffffff']),
    }),

    numbers: Object.freeze({
      enabled: false,
      format: '{n} / {total}',
      position: 'bc',
      start: 1,
      size: 10,
      margin: 26,
      color: '#3b4250',
      formats: Object.freeze([
        Object.freeze({ id: 'plain', pattern: '{n}' }),
        Object.freeze({ id: 'slash', pattern: '{n} / {total}' }),
        Object.freeze({ id: 'page', pattern: 'Page {n} of {total}' }),
        Object.freeze({ id: 'dash', pattern: '- {n} -' }),
      ]),
    }),

    sign: Object.freeze({
      penWidth: 3.4,
      penWidthMin: 1.4,
      penWidthMax: 9,
      penColors: Object.freeze(['#111827', '#1d4ed8', '#b91c1c']),
      padHeight: 190,
      /** A new stamp is placed at this width, relative to the page. */
      stampWidthRatio: 0.3,
      /** Pixels brighter than this become transparent in an uploaded stamp. */
      whiteThreshold: 238,
      handlePx: 14,
    }),

    /** Flatten / compress presets: raster dpi and JPEG quality. */
    quality: Object.freeze([
      Object.freeze({ id: 'screen', dpi: 96, jpeg: 0.52, labelKey: 'quality.screen' }),
      Object.freeze({ id: 'ebook', dpi: 144, jpeg: 0.64, labelKey: 'quality.ebook' }),
      Object.freeze({ id: 'print', dpi: 200, jpeg: 0.76, labelKey: 'quality.print' }),
      Object.freeze({ id: 'high', dpi: 300, jpeg: 0.86, labelKey: 'quality.high' }),
    ]),

    storage: Object.freeze({
      settings: 'lps.settings.v1',
    }),

    export: Object.freeze({
      /** Default file name (no extension); {date} becomes YYYY-MM-DD. */
      namePattern: 'localpdf-{date}',
      /** Raster pages are drawn with this much overscan for crisp edges. */
      rasterOverscan: 1,
    }),
  });
})(window);

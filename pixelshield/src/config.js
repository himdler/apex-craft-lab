/**
 * PixelShield Studio — product configuration
 * ---------------------------------------------------------------------------
 * Every value a launch would need to change lives here, so shipping the product
 * is a one-file edit and nothing else in the app has to be touched.
 *
 * @module src/config
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});

  PPS.CONFIG = Object.freeze({
    product: Object.freeze({
      name: 'PixelShield Studio',
      studio: 'Apex Craft Lab',
      siteUrl: 'https://apexcraftlab.com/',
      version: '1.0.0',
      /** Stamped into the corner of every Free export. */
      credit: 'Made with PixelShield Studio',
    }),

    /**
     * Store listing — the Polar product that sells this tool. The license
     * sheet reads these: an empty `buyUrl` shows the "store is not open" note
     * instead of a dead link, so a pre-launch build stays honest.
     */
    store: Object.freeze({
      provider: 'polar',
      /** Polar organization id (Settings → Organization). */
      polarOrganizationId: '08e6f011-71ee-4fd9-a5e5-ae447892a78a',
      /** Polar product id for this tool (Catalog → Products). */
      productId: '25526a38-81b5-4a68-9dc6-c2b5d2d4aaa7',
      /**
       * The license-key benefit this product sells. Every key in the store
       * organisation validates against the same route, so the benefit id is
       * what keeps another product's key from opening this app. The five-tool
       * bundle issues this same benefit.
       */
      polarBenefitId: '3931035b-17c5-4b98-ac72-57d4e806b994',
      /** Fallback when a store answer carries no benefit id: keys `PIXEL-…`. */
      keyPrefix: 'PIXEL',
      /** Polar checkout link — one product, public. */
      buyUrl: 'https://buy.polar.sh/polar_cl_uatTWsOn4V9XmAOFJfbeR57jqKjlGbyDI206k2JFMKd',
      bundleUrl: 'https://buy.polar.sh/polar_cl_oXoT94ElLeQ46XmAK5tQyXp85IID6W0ws1qi22RaNmC',
      priceLabel: '$15',
    }),

    license: Object.freeze({
      cacheKey: 'pps.license.cache.v1',
      secretKey: 'pps.license.install.v1',
      planName: 'Pro',
      /** Keys that unlock Pro locally, no network call. Empty in release. */
      testKeys: Object.freeze([]),
      testKeyStorage: 'pps.license.test.v1',
    }),

    /** Free / Pro limits, enforced in one place (`LicenseGate.can`). */
    limits: Object.freeze({
      /** Longest side of a Free export, in pixels. */
      freeExportLongSide: 1600,
      /** Free exports carry the studio credit stamp. */
      freeCredit: true,
      /** Batch EXIF/watermark is Pro only. */
      freeBatchFiles: 0,
      /** Watermark presets that can be saved on Free. */
      freePresets: 0,
      proPresets: 40,
      maxRegions: 240,
      maxBatchFiles: 60,
      /** DPI written into Pro exports. */
      proDpi: 300,
      freeDpi: 72,
      /** Guard rail for the working canvas so a 60MP photo cannot hang a phone. */
      maxWorkingLongSide: 4200,
    }),

    redact: Object.freeze({
      defaultPixel: 18,
      minPixel: 4,
      maxPixel: 72,
      defaultBlur: 18,
      minBlur: 2,
      maxBlur: 80,
      brushMin: 8,
      brushMax: 120,
      defaultBrush: 36,
      /** Solid-fill choices offered next to the black box. */
      solidColors: Object.freeze(['#000000', '#ffffff', '#1f2937', '#e11d48']),
    }),

    mockup: Object.freeze({
      paddingMin: 0,
      paddingMax: 22, // percent of the shorter side
      defaultPadding: 9,
      radiusMax: 40,
      defaultRadius: 14,
      shadowMax: 100,
      defaultShadow: 55,
      defaults: Object.freeze({
        frame: 'macos',
        background: 'aurora',
        padding: 9,
        radius: 14,
        shadow: 55,
        watermark: Object.freeze({
          text: '© 2026 Apex Craft Lab',
          style: 'corner',
          position: 'br',
          opacity: 55,
          size: 2.2,
        }),
        domain: 'apexcraftlab.com',
        windowTitle: 'Report — Q4 overview',
      }),
    }),

    id: Object.freeze({
      /** Print papers, in millimetres. 4×6 inch is the Korean photo-lab size. */
      papers: Object.freeze([
        Object.freeze({ id: '4x6', mm: Object.freeze([102, 152]), labelKey: 'sheet.paper.4x6' }),
        Object.freeze({ id: 'a4', mm: Object.freeze([210, 297]), labelKey: 'sheet.paper.a4' }),
      ]),
      /** Photo specs, in millimetres. */
      specs: Object.freeze([
        Object.freeze({ id: 'passport', mm: Object.freeze([35, 45]), labelKey: 'id.spec.passport' }),
        Object.freeze({ id: 'half', mm: Object.freeze([30, 40]), labelKey: 'id.spec.half' }),
        Object.freeze({ id: 'usvisa', mm: Object.freeze([51, 51]), labelKey: 'id.spec.usvisa' }),
      ]),
      counts: Object.freeze([2, 4, 6, 8]),
      defaultCount: 6,
      marginMm: 4,
      gapMm: 3,
      dpi: 300,
      defaultZoom: 1,
      zoomMin: 1,
      zoomMax: 3,
    }),

    export: Object.freeze({
      jpegQuality: 0.92,
      jpegQualityMax: 1,
    }),

    storage: Object.freeze({
      settings: 'pps.settings.v1',
      presets: 'pps.presets.v1',
    }),

    undoDepth: 40,
  });
})(window);

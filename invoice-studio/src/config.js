/**
 * Local Invoice Studio — product configuration
 * ---------------------------------------------------------------------------
 * Every value a launch would need to change lives here, so shipping the product
 * is a one-file edit and nothing else in the app has to be touched.
 *
 * @module src/config
 */
(function (global) {
  'use strict';

  const IVS = (global.IVS = global.IVS || {});

  IVS.CONFIG = Object.freeze({
    product: Object.freeze({
      name: 'Local Invoice Studio',
      studio: 'Apex Craft Lab',
      siteUrl: 'https://apexcraftlab.com/',
      version: '1.0.0',
      /** Shown in the document footer while the customer is on Free. */
      credit: 'Made with Local Invoice Studio · Apex Craft Lab',
    }),

    /**
     * Store listing. Left empty on purpose until the Polar product exists:
     * the license sheet then says so honestly instead of showing a dead link.
     */
    store: Object.freeze({
      provider: 'polar',
      /** Polar organization id (Settings → Organization). */
      polarOrganizationId: '08e6f011-71ee-4fd9-a5e5-ae447892a78a',
      /** Polar product id for this tool (Settings → Products). */
      productId: '1d63305d-e64d-4643-a517-ed9424f06b94',
      /**
       * The license-key benefit that product sells. Every key in the store
       * organisation validates against the same route, so the benefit id is
       * what keeps a different product's key (or a cheaper one) from opening
       * this app. The five-tool bundle issues this same benefit.
       */
      polarBenefitId: '4525580a-1a9b-4f07-bc17-1e20ca64ab8c',
      /** Fallback when a store answer carries no benefit id: keys `INVPRO-…`. */
      keyPrefix: 'INVPRO',
      /** Polar checkout / product page. */
      buyUrl: 'https://buy.polar.sh/polar_cl_ERdccM3UbfVCnYl9xdTP1rMEtHXMA9WHctCVA2tZbMA',
      bundleUrl: 'https://buy.polar.sh/polar_cl_oXoT94ElLeQ46XmAK5tQyXp85IID6W0ws1qi22RaNmC',
      priceLabel: '$19',
    }),

    license: Object.freeze({
      /** Cache keys owned by the core LicenseManager. */
      cacheKey: 'ivs.license.cache.v1',
      secretKey: 'ivs.license.install.v1',
      planName: 'Pro',
      /**
       * Keys that unlock Pro locally, with no network call. They exist so the
       * buyer (and QA) can try the paid build before the store is live; the
       * record is stamped as a local test and the UI says so.
       */
      testKeys: Object.freeze([]),
      testKeyStorage: 'ivs.license.test.v1',
    }),

    /** Free / Pro limits, enforced in one place (`LicenseGate.can`). */
    limits: Object.freeze({
      templatesFree: Object.freeze(['minimal']),
      presetsFree: 1,
      historyFree: 3,
      historyPro: 500,
      itemsMax: 120,
    }),

    storage: Object.freeze({
      draft: 'ivs.draft.v1',
      presets: 'ivs.presets.v1',
      history: 'ivs.history.v1',
      settings: 'ivs.settings.v1',
    }),

    /** Undo depth for the editor. */
    undoDepth: 60,
  });
})(window);

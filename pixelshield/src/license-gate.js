/**
 * PixelShield Studio — Free / Pro decision point
 * ---------------------------------------------------------------------------
 * `can()` is the only place the app asks whether a capability is paid, so the
 * limits cannot drift between the toolbar, the export sheet and the batch
 * queue. The licence itself is the shared studio core (`vendor/license.js`),
 * checked against the store once and cached with a signed grace window.
 *
 * @module src/license-gate
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});
  const Core = global.StudioLicense;

  function storageAdapter() {
    return {
      get: async (key) => {
        try {
          const text = window.localStorage.getItem(key);
          return text ? JSON.parse(text) : undefined;
        } catch (error) {
          return undefined;
        }
      },
      set: async (key, value) => {
        try {
          window.localStorage.setItem(key, JSON.stringify(value));
        } catch (error) {
          /* quota or private mode: the licence simply will not persist */
        }
      },
      remove: async (key) => {
        try {
          window.localStorage.removeItem(key);
        } catch (error) {
          /* ignore */
        }
      },
    };
  }

  const CAPABILITIES = Object.freeze({
    'export.full': (state) => state.pro,
    'export.dpi': (state) => state.pro,
    batch: (state) => state.pro,
    sheet: (state) => state.pro,
    presets: (state) => state.pro,
    credit: (state) => state.pro,
  });

  class Gate {
    constructor(config) {
      this.config = config || PPS.CONFIG;
      this.manager = new Core.LicenseManager({
        storage: storageAdapter(),
        config: {
          storageKey: this.config.license.cacheKey,
          secretKey: this.config.license.secretKey,
          planName: this.config.license.planName,
          polar: {
            organizationId: this.config.store.polarOrganizationId,
            productId: this.config.store.productId || Core.POLAR_CONFIG.productId,
            benefitIds: this.config.store.polarBenefitId ? [this.config.store.polarBenefitId] : [],
            keyPrefixes: this.config.store.keyPrefix ? [this.config.store.keyPrefix] : [],
          },
        },
      });
      this.state = Core.emptyState();
      this._listeners = new Set();
    }

    onChange(fn) {
      this._listeners.add(fn);
      return () => this._listeners.delete(fn);
    }

    _emit() {
      for (const fn of this._listeners) fn(this.state);
    }

    async init() {
      this.state = await this.manager.status();
      this._emit();
      return this.state;
    }

    async activate(key) {
      this.state = await this.manager.activate(key, { provider: this.config.store.provider || 'polar' });
      this._emit();
      return this.state;
    }

    async deactivate() {
      this.state = await this.manager.deactivate();
      this._emit();
      return this.state;
    }

    get isPro() {
      return Boolean(this.state && this.state.pro);
    }

    /** @param {'export.full'|'export.dpi'|'batch'|'sheet'|'presets'|'credit'} capability */
    can(capability) {
      const rule = CAPABILITIES[capability];
      if (!rule) return true;
      return rule({ pro: this.isPro });
    }

    limits() {
      const limits = this.config.limits;
      return {
        exportLongSide: this.isPro ? Number.MAX_SAFE_INTEGER : limits.freeExportLongSide,
        dpi: this.isPro ? limits.proDpi : limits.freeDpi,
        credit: this.isPro ? '' : this.config.product.credit,
        presets: this.isPro ? limits.proPresets : limits.freePresets,
        batchFiles: this.isPro ? limits.maxBatchFiles : limits.freeBatchFiles,
      };
    }
  }

  PPS.LicenseGate = Gate;
  PPS.Gate = new Gate(PPS.CONFIG);
})(window);

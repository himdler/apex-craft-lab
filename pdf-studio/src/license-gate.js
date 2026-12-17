/**
 * Local PDF Studio — Free / Pro decision point
 * ---------------------------------------------------------------------------
 * `can()` and `canAdd()` are the only places the app asks whether something is
 * paid, so the caps cannot drift between the file picker, the toolbar, the
 * mark panel and the export sheet. The licence itself is the shared studio
 * core (`vendor/license.js`): checked against the store once, then cached with
 * a signed grace window.
 *
 * @module src/license-gate
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});
  const Core = global.StudioLicense;
  const CFG = LPS.CONFIG;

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
    watermark: (state) => state.pro,
    numbers: (state) => state.pro,
    sign: (state) => state.pro,
    raster: (state) => state.pro,
    'files.more': (state) => state.pro,
    'pages.more': (state) => state.pro,
    'images.multi': (state) => state.pro,
  });

  class Gate {
    constructor(config) {
      this.config = config || CFG;
      this.manager = new Core.LicenseManager({
        storage: storageAdapter(),
        config: {
          storageKey: this.config.license.cacheKey,
          secretKey: this.config.license.secretKey,
          planName: this.config.license.planName,
          polar: {
            organizationId: this.config.store.polarOrganizationId,
            productId: this.config.store.productId || undefined,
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

    /** @param {'watermark'|'numbers'|'sign'|'raster'|'files.more'|'pages.more'|'images.multi'} capability */
    can(capability) {
      const rule = CAPABILITIES[capability];
      if (!rule) return true;
      return rule({ pro: this.isPro });
    }

    limits() {
      const limits = this.config.limits;
      return {
        files: this.isPro ? limits.proFiles : limits.freeFiles,
        pages: this.isPro ? limits.proPages : limits.freePages,
        images: this.isPro ? limits.maxSourceFiles : limits.freeImages,
        maxSourceFiles: limits.maxSourceFiles,
      };
    }

    /**
     * Would one more file still fit? Returns the reason when it would not, so
     * the caller can say exactly which cap was hit.
     *
     * @param {{files:number, pages:number, images:number, addPages?:number, addImage?:boolean}} current
     * @returns {{ok:true} | {ok:false, reason:'files'|'pages'|'images', limit:number, required?:number}}
     */
    canAdd(current) {
      const limits = this.limits();
      const files = Number(current.files) || 0;
      const pages = Number(current.pages) || 0;
      const images = Number(current.images) || 0;
      const addPages = Math.max(0, Number(current.addPages) || 0);

      if (files + 1 > limits.files) return { ok: false, reason: 'files', limit: limits.files };
      if (files + 1 > limits.maxSourceFiles) return { ok: false, reason: 'files', limit: limits.maxSourceFiles };
      if (pages + Math.max(1, addPages) > limits.pages) {
        return { ok: false, reason: 'pages', limit: limits.pages, required: pages + Math.max(1, addPages) };
      }
      if (current.addImage && images + 1 > limits.images) return { ok: false, reason: 'images', limit: limits.images };
      return { ok: true };
    }
  }

  LPS.LicenseGate = Gate;
  LPS.Gate = new Gate(CFG);
})(window);

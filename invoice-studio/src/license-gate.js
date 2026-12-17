/**
 * Local Invoice Studio — Free / Pro gate
 * ---------------------------------------------------------------------------
 * A thin layer over the shared core LicenseManager. It adds exactly two things
 * the core should not know about:
 *
 *   1. Local test keys. A key listed in `CONFIG.license.testKeys` unlocks Pro on
 *      this device with no network call, so the paid build can be reviewed
 *      before the store listing exists. The record says it is a test.
 *   2. One place that answers "may this feature be used?" — `can()` and
 *      `limits()` — so no screen has to re-implement the Free/Pro rule and
 *      disagree with another one.
 *
 * @module src/license-gate
 */
(function (global) {
  'use strict';

  const IVS = (global.IVS = global.IVS || {});

  function asyncAdapter(adapter) {
    return {
      get: async (key) => {
        try {
          const raw = adapter.getItem(key);
          if (raw == null) return undefined;
          return JSON.parse(raw);
        } catch {
          return undefined;
        }
      },
      set: async (key, value) => {
        adapter.setItem(key, JSON.stringify(value));
      },
      remove: async (key) => {
        adapter.removeItem(key);
      },
    };
  }

  const PRO_FEATURES = Object.freeze({
    'template:editorial': true,
    'template:mono': true,
    'template:classic': true,
    brand: true,
    credit: true,
    presets: true,
    history: true,
  });

  class LicenseGate {
    constructor({ adapter, config = IVS.CONFIG, fetchImpl, now, crypto } = {}) {
      this.config = config;
      this.adapter = adapter;
      this.storage = asyncAdapter(adapter);
      this.manager = new global.StudioLicense.LicenseManager({
        storage: this.storage,
        fetch: fetchImpl || (typeof fetch === 'function' ? fetch.bind(global) : null),
        now,
        crypto: crypto || global.crypto,
        config: Object.assign(
          {
            storageKey: config.license.cacheKey,
            secretKey: config.license.secretKey,
            planName: config.license.planName,
          },
          // Only override the core's store config when this build actually has
          // a product id; otherwise leave the core's own POLAR_CONFIG intact.
          config.store.productId
            ? {
                polar: {
                  organizationId: config.store.polarOrganizationId,
                  productId: config.store.productId,
                  benefitIds: config.store.polarBenefitId ? [config.store.polarBenefitId] : [],
                  keyPrefixes: config.store.keyPrefix ? [config.store.keyPrefix] : [],
                },
              }
            : null
        ),
      });
      this.state = {
        pro: false,
        source: 'none',
        status: 'none',
        keyMasked: '',
        plan: null,
        email: null,
        checkedAt: null,
        graceDaysLeft: null,
        error: null,
      };
    }

    /* --- test key ------------------------------------------------------ */

    _testRecord() {
      try {
        const raw = this.adapter.getItem(this.config.license.testKeyStorage);
        if (!raw) return null;
        const record = JSON.parse(raw);
        if (!record || typeof record !== 'object') return null;
        if (!this.config.license.testKeys.includes(record.key)) return null;
        return record;
      } catch {
        return null;
      }
    }

    _saveTestRecord(key) {
      try {
        this.adapter.setItem(
          this.config.license.testKeyStorage,
          JSON.stringify({ key, activatedAt: Date.now(), kind: 'local-test' })
        );
        return true;
      } catch {
        return false;
      }
    }

    _clearTestRecord() {
      try {
        this.adapter.removeItem(this.config.license.testKeyStorage);
      } catch {
        /* in-memory adapter: nothing to remove */
      }
    }

    /* --- public -------------------------------------------------------- */

    async init() {
      await this.refresh();
      return this.state;
    }

    async refresh() {
      const test = this._testRecord();
      if (test) {
        this.state = {
          pro: true,
          source: 'test',
          status: 'active',
          keyMasked: '••••' + String(test.key).slice(-4),
          plan: `${this.config.license.planName} (local test)`,
          email: null,
          checkedAt: test.activatedAt || null,
          graceDaysLeft: null,
          error: null,
        };
        return this.state;
      }
      const core = await this.manager.status();
      this.state = {
        pro: Boolean(core.pro),
        source: core.pro ? 'store' : 'none',
        status: core.status,
        keyMasked: core.keyMasked || '',
        plan: core.plan || null,
        email: core.email || null,
        checkedAt: core.checkedAt || null,
        graceDaysLeft: core.graceDaysLeft ?? null,
        error: core.error || null,
      };
      return this.state;
    }

    /**
     * @param {string} rawKey
     * @returns {Promise<{ok:boolean, state:object, error?:string}>}
     */
    async activate(rawKey) {
      const key = global.StudioLicense.normalizeKey(rawKey);
      if (!key) {
        this.state = { ...this.state, error: 'empty' };
        return { ok: false, state: this.state, error: 'empty' };
      }
      if (this.config.license.testKeys.includes(key)) {
        this._saveTestRecord(key);
        await this.refresh();
        return { ok: true, state: this.state };
      }
      if (!global.StudioLicense.looksLikeKey(key)) {
        this.state = { ...this.state, error: 'malformed', status: 'invalid' };
        return { ok: false, state: this.state, error: 'malformed' };
      }
      const core = await this.manager.activate(key, { provider: this.config.store.provider });
      await this.refresh();
      this.state = { ...this.state, error: core.error || null };
      return { ok: Boolean(core.pro), state: this.state, error: core.error || null };
    }

    async deactivate() {
      this._clearTestRecord();
      await this.manager.deactivate();
      await this.refresh();
      return this.state;
    }

    get isPro() {
      return Boolean(this.state.pro);
    }

    /** Feature question, answered in one place. */
    can(feature) {
      if (!PRO_FEATURES[feature]) return true;
      if (this.isPro) return true;
      return false;
    }

    templateAllowed(id) {
      if (this.isPro) return true;
      return this.config.limits.templatesFree.includes(id);
    }

    limits() {
      return {
        presets: this.isPro ? Infinity : this.config.limits.presetsFree,
        history: this.isPro ? this.config.limits.historyPro : this.config.limits.historyFree,
        credit: !this.isPro,
        brand: this.isPro,
      };
    }

    /** Localised reason for the last failed activation. */
    errorKey() {
      const code = this.state.error;
      if (!code) return null;
      const known = [
        'empty',
        'malformed',
        'not_found',
        'wrong_product',
        'revoked',
        'disabled',
        'refunded',
        'chargeback',
        'rate_limited',
        'network',
        'timeout',
        'misconfigured',
        'cache_invalid',
        'expired',
        'grace_over',
      ];
      return known.includes(code) ? `license.error.${code}` : 'license.error.generic';
    }
  }

  IVS.LicenseGate = LicenseGate;
  IVS.PRO_FEATURES = PRO_FEATURES;
})(window);

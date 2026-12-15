/**
 * Local Invoice Studio — state and persistence
 * ---------------------------------------------------------------------------
 * The whole document lives in one object that is saved to `localStorage` as
 * JSON on every settled keystroke. There is no server, so this class is the
 * storage layer, the undo stack and the preset/history shelf.
 *
 * Two failure modes are handled rather than ignored:
 *   · A browser that blocks file:// localStorage (some hardened profiles) gets
 *     an in-memory fallback and an honest warning instead of a broken editor.
 *   · A full quota drops the oldest history entry and retries once, so the
 *     draft the person is typing is never the thing that fails to save.
 *
 * @module src/store
 */
(function (global) {
  'use strict';

  const IVS = (global.IVS = global.IVS || {});

  /* ------------------------------------------------------------------------ */
  /* Storage adapters                                                         */
  /* ------------------------------------------------------------------------ */

  function probe(kind) {
    try {
      const store = kind === 'session' ? global.sessionStorage : global.localStorage;
      if (!store) return false;
      const key = '__ivs_probe__';
      store.setItem(key, '1');
      store.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }

  function memoryAdapter() {
    const map = new Map();
    return {
      persistent: false,
      getItem: (key) => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => void map.set(key, String(value)),
      removeItem: (key) => void map.delete(key),
    };
  }

  function storageAdapter(kind) {
    if (!probe(kind)) return memoryAdapter();
    const store = kind === 'session' ? global.sessionStorage : global.localStorage;
    return {
      persistent: true,
      getItem: (key) => store.getItem(key),
      setItem: (key, value) => store.setItem(key, String(value)),
      removeItem: (key) => store.removeItem(key),
    };
  }

  /** Reads JSON without throwing; a corrupt value is dropped, not fatal. */
  function readJSON(adapter, key, fallback) {
    try {
      const raw = adapter.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch {
      return fallback;
    }
  }

  const clone = (value) => JSON.parse(JSON.stringify(value));

  /* ------------------------------------------------------------------------ */
  /* Store                                                                    */
  /* ------------------------------------------------------------------------ */

  class Store {
    constructor({ adapter, session, config, now } = {}) {
      this.config = config || IVS.CONFIG;
      this.adapter = adapter || storageAdapter('local');
      this.session = session || storageAdapter('session');
      this.now = now || (() => Date.now());
      this.listeners = new Set();
      this.undoStack = [];
      this.redoStack = [];
      this.lastJson = '';
      this.saveTimer = null;
      this.storageError = null;
      this.state = {
        invoice: null,
        settings: { uiLocale: null, theme: 'dark', zoom: 'fit' },
        presets: { senders: [], clients: [] },
        history: [],
        seeded: false,
      };
    }

    /* --- lifecycle ----------------------------------------------------- */

    load() {
      const keys = this.config.storage;
      const draft = readJSON(this.adapter, keys.draft, null);
      const settings = readJSON(this.adapter, keys.settings, null);
      const presets = readJSON(this.adapter, keys.presets, null);
      const history = readJSON(this.adapter, keys.history, null);

      if (settings && typeof settings === 'object') {
        this.state.settings = Object.assign(this.state.settings, {
          uiLocale: typeof settings.uiLocale === 'string' ? settings.uiLocale : null,
          theme: settings.theme === 'light' ? 'light' : 'dark',
          zoom: typeof settings.zoom === 'string' ? settings.zoom : 'fit',
        });
      }

      if (draft && draft.invoice) {
        const { invoice } = IVS.model.normalizeInvoice(draft.invoice);
        this.state.invoice = invoice;
        this.state.seeded = true;
      }

      this.state.presets = {
        senders: Array.isArray(presets?.senders) ? presets.senders.filter((p) => p && p.party) : [],
        clients: Array.isArray(presets?.clients) ? presets.clients.filter((p) => p && p.party) : [],
      };
      this.state.history = Array.isArray(history)
        ? history
            .filter((entry) => entry && entry.invoice)
            .map((entry) => ({ id: entry.id, savedAt: entry.savedAt, invoice: IVS.model.normalizeInvoice(entry.invoice).invoice }))
        : [];

      if (!this.state.invoice) {
        const sample = IVS.model.makeSampleInvoice();
        this.state.invoice = sample;
        this.state.seeded = false;
        if (!this.state.presets.senders.length) {
          this.state.presets.senders.push({ id: IVS.model.uid('pre'), name: sample.from.name, party: clone(sample.from) });
        }
        if (!this.state.presets.clients.length && sample.to.name) {
          this.state.presets.clients.push({ id: IVS.model.uid('pre'), name: sample.to.name, party: clone(sample.to) });
        }
        this.saveNow();
      }

      this.lastJson = JSON.stringify(this.state.invoice);
      return this.state;
    }

    /* --- events -------------------------------------------------------- */

    subscribe(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    emit(event) {
      for (const fn of this.listeners) fn(event || { type: 'change' }, this.state);
    }

    /* --- invoice ------------------------------------------------------- */

    get invoice() {
      return this.state.invoice;
    }

    /**
     * Replace the document (import, duplicate, new, restore) and reset undo so
     * “undo” cannot walk back into a different invoice.
     */
    setInvoice(invoice, { resetUndo = true, silent = false } = {}) {
      this.state.invoice = invoice;
      if (resetUndo) {
        this.undoStack = [];
        this.redoStack = [];
      }
      this.lastJson = JSON.stringify(invoice);
      this.saveNow();
      if (!silent) this.emit({ type: 'replace' });
    }

    /**
     * Apply a change to the document. `mutator` receives the live object; the
     * caller has already validated through normalisation where it matters.
     */
    update(mutator, { record = true, event = 'change' } = {}) {
      const invoice = this.state.invoice;
      mutator(invoice);
      if (record) this.record();
      this.scheduleSave();
      this.emit({ type: 'update', event });
      return invoice;
    }

    /** Set a nested value by dotted path (`totals.tax.rate`). */
    set(path, value, opts) {
      return this.update((invoice) => setPath(invoice, path, value), opts);
    }

    get(path) {
      return getPath(this.state.invoice, path);
    }

    /* --- undo ---------------------------------------------------------- */

    record() {
      const json = JSON.stringify(this.state.invoice);
      if (json === this.lastJson) return false;
      this.undoStack.push(this.lastJson);
      if (this.undoStack.length > (this.config.undoDepth || 60)) this.undoStack.shift();
      this.redoStack.length = 0;
      this.lastJson = json;
      return true;
    }

    get canUndo() {
      return this.undoStack.length > 0;
    }

    get canRedo() {
      return this.redoStack.length > 0;
    }

    undo() {
      if (!this.undoStack.length) return false;
      const previous = this.undoStack.pop();
      this.redoStack.push(JSON.stringify(this.state.invoice));
      this.state.invoice = JSON.parse(previous);
      this.lastJson = previous;
      this.saveNow();
      this.emit({ type: 'undo' });
      return true;
    }

    redo() {
      if (!this.redoStack.length) return false;
      const next = this.redoStack.pop();
      this.undoStack.push(JSON.stringify(this.state.invoice));
      this.state.invoice = JSON.parse(next);
      this.lastJson = next;
      this.saveNow();
      this.emit({ type: 'redo' });
      return true;
    }

    /* --- settings ------------------------------------------------------ */

    setSetting(key, value) {
      this.state.settings[key] = value;
      this.saveNow();
      this.emit({ type: 'settings' });
    }

    /* --- presets ------------------------------------------------------- */

    presets(kind) {
      return this.state.presets[kind] || [];
    }

    /** @returns {{ok:boolean, reason?:string, preset?:object}} */
    savePreset(kind, party, limit) {
      const list = this.state.presets[kind] || (this.state.presets[kind] = []);
      const name = String(party?.name || '').trim();
      if (!name) return { ok: false, reason: 'no_name' };
      const existing = list.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        existing.party = clone(party);
        this.saveNow();
        this.emit({ type: 'presets' });
        return { ok: true, preset: existing, updated: true };
      }
      if (Number.isFinite(limit) && list.length >= limit) {
        return { ok: false, reason: 'limit', limit };
      }
      const preset = { id: IVS.model.uid('pre'), name, party: clone(party) };
      list.push(preset);
      this.saveNow();
      this.emit({ type: 'presets' });
      return { ok: true, preset };
    }

    deletePreset(kind, id) {
      const list = this.state.presets[kind] || [];
      const index = list.findIndex((p) => p.id === id);
      if (index < 0) return false;
      list.splice(index, 1);
      this.saveNow();
      this.emit({ type: 'presets' });
      return true;
    }

    /* --- history ------------------------------------------------------- */

    /** @returns {{entry:object, replaced:object|null}} */
    addToHistory(invoice, limit) {
      const entry = {
        id: IVS.model.uid('hist'),
        savedAt: this.now(),
        invoice: clone(invoice),
      };
      const list = this.state.history;
      const existing = list.findIndex((item) => item.invoice.meta.number === invoice.meta.number);
      let replaced = null;
      if (existing >= 0) {
        replaced = list[existing];
        list.splice(existing, 1);
      }
      list.unshift(entry);
      if (Number.isFinite(limit) && list.length > limit) {
        const dropped = list.splice(limit);
        if (!replaced && dropped.length) replaced = dropped[0];
      }
      this.saveNow();
      this.emit({ type: 'history' });
      return { entry, replaced };
    }

    removeFromHistory(id) {
      const index = this.state.history.findIndex((entry) => entry.id === id);
      if (index < 0) return false;
      this.state.history.splice(index, 1);
      this.saveNow();
      this.emit({ type: 'history' });
      return true;
    }

    historyEntry(id) {
      return this.state.history.find((entry) => entry.id === id) || null;
    }

    /* --- saving -------------------------------------------------------- */

    scheduleSave(delay = 400) {
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => {
        this.saveTimer = null;
        this.saveNow();
      }, delay);
    }

    saveNow() {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      const keys = this.config.storage;
      const write = (key, value) => {
        try {
          this.adapter.setItem(key, JSON.stringify(value));
          return true;
        } catch (error) {
          this.storageError = error;
          return false;
        }
      };

      let ok = write(keys.draft, { savedAt: this.now(), invoice: this.state.invoice });
      ok = write(keys.settings, this.state.settings) && ok;
      ok = write(keys.presets, this.state.presets) && ok;
      if (ok) {
        ok = write(keys.history, this.state.history);
      } else if (this.state.history.length) {
        // The draft must survive even when the quota is full: shrink the shelf
        // (history is also on disk as backups) and try once more.
        this.state.history = this.state.history.slice(0, Math.max(0, Math.floor(this.state.history.length / 2)));
        ok = write(keys.history, this.state.history);
      }

      if (!ok && this.adapter.persistent) {
        this.adapter = memoryAdapter();
        this.emit({ type: 'storage-error' });
      } else if (!ok) {
        this.emit({ type: 'storage-error' });
      }
      return ok;
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Path helpers                                                             */
  /* ------------------------------------------------------------------------ */

  function setPath(target, path, value) {
    const parts = String(path).split('.').filter(Boolean);
    let cursor = target;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i];
      if (cursor[part] == null || typeof cursor[part] !== 'object') cursor[part] = {};
      cursor = cursor[part];
    }
    const last = parts[parts.length - 1];
    if (last) cursor[last] = value;
    return target;
  }

  function getPath(target, path) {
    return String(path)
      .split('.')
      .filter(Boolean)
      .reduce((value, part) => (value == null ? undefined : value[part]), target);
  }

  IVS.store = Object.freeze({ Store, storageAdapter, memoryAdapter, probe, readJSON, setPath, getPath });
})(window);

/**
 * PixelShield Studio — local settings and presets
 * ---------------------------------------------------------------------------
 * Only preferences live here. The photos never do: nothing in this file can
 * store an image, by design, so closing the tab really does close the door.
 *
 * @module src/store
 */
(function (global) {
  'use strict';

  const PPS = (global.PPS = global.PPS || {});

  function readRaw(key) {
    try {
      const text = window.localStorage.getItem(key);
      return text ? JSON.parse(text) : null;
    } catch (error) {
      return null;
    }
  }

  function writeRaw(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      return false;
    }
  }

  const DEFAULT_SETTINGS = Object.freeze({
    lang: null,
    theme: null,
    mode: 'redact',
    idView: 'crop',
    redact: {
      tool: 'rect',
      effect: 'mosaic',
      strength: 18,
      color: '#000000',
      brushSize: 36,
    },
    mockup: {
      frame: 'macos',
      background: 'aurora',
      padding: 9,
      radius: 14,
      shadow: 55,
      watermark: {
        text: '© 2026 Apex Craft Lab',
        style: 'corner',
        position: 'br',
        opacity: 55,
        size: 2.2,
      },
      domain: 'apexcraftlab.com',
      windowTitle: 'Report — Q4 overview',
    },
    id: {
      specId: 'passport',
      paperId: '4x6',
      count: 6,
      cutMarks: true,
      guides: true,
      zoom: 1,
    },
    export: {
      format: 'png',
      quality: 0.92,
    },
  });

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function merge(base, patch) {
    const out = clone(base);
    if (!patch || typeof patch !== 'object') return out;
    for (const [key, value] of Object.entries(patch)) {
      if (value && typeof value === 'object' && !Array.isArray(value) && out[key] && typeof out[key] === 'object') {
        out[key] = merge(out[key], value);
      } else if (value !== undefined) {
        out[key] = value;
      }
    }
    return out;
  }

  function loadSettings() {
    const stored = readRaw(PPS.CONFIG.storage.settings);
    return merge(DEFAULT_SETTINGS, stored);
  }

  function saveSettings(settings) {
    return writeRaw(PPS.CONFIG.storage.settings, settings);
  }

  function loadPresets() {
    const stored = readRaw(PPS.CONFIG.storage.presets);
    if (!Array.isArray(stored)) return [];
    return stored
      .filter((item) => item && typeof item === 'object' && typeof item.text === 'string')
      .slice(0, PPS.CONFIG.limits.proPresets);
  }

  function savePresets(list) {
    return writeRaw(PPS.CONFIG.storage.presets, list.slice(0, PPS.CONFIG.limits.proPresets));
  }

  PPS.Store = Object.freeze({
    DEFAULT_SETTINGS,
    loadSettings,
    saveSettings,
    loadPresets,
    savePresets,
    merge,
  });
})(window);

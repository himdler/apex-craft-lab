/**
 * Local PDF Studio — local settings
 * ---------------------------------------------------------------------------
 * Only preferences live here: language, theme, the last watermark, the page
 * number format, image page behaviour. The documents never do — nothing in
 * this file can hold a PDF or a picture, so closing the tab really does close
 * the door.
 *
 * @module src/store
 */
(function (global) {
  'use strict';

  const LPS = (global.LPS = global.LPS || {});
  const CFG = LPS.CONFIG;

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
    mode: 'merge',
    imagePageMode: CFG.images.pageMode,
    watermark: Object.freeze({
      enabled: false,
      text: CFG.watermark.text,
      opacity: CFG.watermark.opacity,
      rotate: CFG.watermark.rotate,
      size: CFG.watermark.size,
      color: CFG.watermark.color,
      position: CFG.watermark.position,
      tile: CFG.watermark.tile,
      scope: 'all',
    }),
    numbers: Object.freeze({
      enabled: false,
      format: 'slash',
      position: CFG.numbers.position,
      start: 1,
      size: CFG.numbers.size,
      margin: CFG.numbers.margin,
      color: CFG.numbers.color,
      scope: 'all',
    }),
    sign: Object.freeze({
      penWidth: CFG.sign.penWidth,
      penColor: CFG.sign.penColors[0],
    }),
    quality: 'ebook',
    grayscale: false,
    exportMode: 'text',
  });

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function merge(base, patch) {
    const out = clone(base);
    if (!patch || typeof patch !== 'object') return out;
    for (const [key, value] of Object.entries(patch)) {
      if (
        value && typeof value === 'object' && !Array.isArray(value) &&
        out[key] && typeof out[key] === 'object' && !Array.isArray(out[key])
      ) {
        out[key] = merge(out[key], value);
      } else if (value !== undefined) {
        out[key] = value;
      }
    }
    return out;
  }

  function loadSettings() {
    return merge(DEFAULT_SETTINGS, readRaw(CFG.storage.settings));
  }

  function saveSettings(settings) {
    return writeRaw(CFG.storage.settings, settings);
  }

  LPS.Store = Object.freeze({
    DEFAULT_SETTINGS,
    loadSettings,
    saveSettings,
    merge,
  });
})(window);

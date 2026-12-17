/**
 * PixelShield Studio — application
 * ---------------------------------------------------------------------------
 * One screen, three modes, no server. The rules the file keeps:
 *
 *   · The photo lives in memory only (`state.source`). Nothing here writes
 *     image bytes to storage, so closing the tab ends the session.
 *   · The preview is built by the same renderer as the export, so what is on
 *     screen is what gets saved.
 *   · Every paid boundary is asked through `PPS.Gate`, never guessed locally.
 *
 * @module src/app
 */
(function (global) {
  'use strict';

  const PPS = global.PPS;
  const { CONFIG, Exif, Redact, Mockup, IdPhoto, Sheet, Store, Gate } = PPS;

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

  /* ------------------------------------------------------------------------ */
  /* State                                                                    */
  /* ------------------------------------------------------------------------ */

  const state = {
    settings: Store.loadSettings(),
    mode: 'redact',
    idView: 'crop',
    source: null,
    meta: null,
    regions: [],
    undo: [],
    redo: [],
    compare: false,
    zoom: 1,
    drag: null,
    pan: { x: 0, y: 0 },
    presets: Store.loadPresets(),
    batch: [],
    printReady: false,
  };

  const i18n = global.StudioI18n.createI18n({
    bundles: PPS.STRINGS,
    locale: state.settings.lang || (navigator.languages && navigator.languages[0]) || navigator.language,
  });

  const t = (key, vars) => i18n.t(key, vars);

  const el = {};
  let toastTimer = 0;

  function cache() {
    const ids = [
      'app', 'panel', 'panelTitle', 'panelDesc', 'preview', 'overlay', 'canvasStack', 'dropZone',
      'dimsChip', 'metaChip', 'zoomValue', 'stageHint', 'stageKeys', 'toast', 'proBadge',
      'proTitle', 'proText', 'proUsp', 'licensePlan', 'licenseBadge', 'licenseMeta', 'licenseError',
      'licenseKey', 'btnActivate', 'btnDeactivate', 'btnBuy', 'licenseStoreNote', 'licenseBundle',
      'exifBadge', 'exifList', 'exifNote', 'verifyResult', 'markList', 'markCount', 'marksEmpty',
      'coverRatio', 'strength', 'strengthOut', 'strengthLabel', 'brushSize', 'brushOut',
      'brushRow', 'colorRow', 'solidColors', 'specGrid', 'specMeta', 'resolutionNote',
      'sheetMeta', 'countChips', 'paperSeg', 'idZoom', 'idZoomOut', 'guidesSwitch',
      'cutMarksSwitch', 'bgSwatches', 'padding', 'paddingOut', 'radius', 'radiusOut',
      'shadow', 'shadowOut', 'windowTitle', 'domain', 'watermarkText', 'wmOpacity',
      'wmOpacityOut', 'wmSize', 'wmSizeOut', 'wmPositionSeg', 'presetSelect', 'creditNote',
      'exportSize', 'exportDpi', 'exportName', 'exportNote', 'exportResult', 'quality',
      'qualityOut', 'qualityField', 'btnSaveImage', 'btnPrint', 'batchList', 'batchEmpty',
      'batchNote', 'batchResult', 'btnBatchRun', 'batchWatermark', 'batchLimit',
      'btnMobileTools', 'btnMobileCanvas',
    ];
    ids.forEach((id) => {
      el[id] = document.getElementById(id);
    });
    el.panelScroll = $('#panelScroll');
    el.stageCanvas = $('#stageCanvas');
    el.fileOpen = $('#fileOpen');
    el.fileBatch = $('#fileBatch');
    el.verifyFile = $('#verifyFile');
    el.verifyDrop = $('#verifyDrop');
    el.licenseScrim = $('#licenseScrim');
    el.exportScrim = $('#exportScrim');
    el.batchScrim = $('#batchScrim');
  }

  function toast(message) {
    el.toast.textContent = message;
    el.toast.dataset.open = 'true';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.dataset.open = 'false';
    }, 3200);
  }

  /* ------------------------------------------------------------------------ */
  /* i18n                                                                     */
  /* ------------------------------------------------------------------------ */

  function applyI18n() {
    document.documentElement.lang = i18n.locale;
    $$('[data-i18n]').forEach((node) => {
      node.textContent = t(node.dataset.i18n);
    });
    $$('[data-i18n-title]').forEach((node) => {
      const text = t(node.dataset.i18nTitle);
      node.title = text;
      node.setAttribute('aria-label', text);
    });
    $$('[data-i18n-placeholder]').forEach((node) => {
      node.placeholder = t(node.dataset.i18nPlaceholder);
    });
    $$('[data-i18n-aria-label]').forEach((node) => {
      node.setAttribute('aria-label', t(node.dataset.i18nAriaLabel));
    });
    $('#btnLang').textContent = i18n.locale === 'ko' ? 'English' : '한국어';
  }

  /* ------------------------------------------------------------------------ */
  /* Settings                                                                 */
  /* ------------------------------------------------------------------------ */

  function persist() {
    state.settings.mode = state.mode;
    state.settings.idView = state.idView;
    Store.saveSettings(state.settings);
  }

  function redactSettings() {
    return state.settings.redact;
  }

  function mockupSettings() {
    return state.settings.mockup;
  }

  function idSettings() {
    return state.settings.id;
  }

  /* ------------------------------------------------------------------------ */
  /* Panel rendering                                                          */
  /* ------------------------------------------------------------------------ */

  /** Panel head, mode tabs and which control groups belong to this mode. */
  function renderPanels() {
    el.app.dataset.mode = state.mode;
    $$('.modebar__tab').forEach((tab) => {
      tab.setAttribute('aria-selected', String(tab.dataset.mode === state.mode));
    });
    $$('.pgroup[data-panel]').forEach((section) => {
      section.hidden = !section.dataset.panel.split(' ').includes(state.mode);
    });
    el.panelTitle.textContent = t(`mode.${state.mode}`);
    el.panelDesc.textContent = t(`mode.${state.mode}.desc`);
  }

  function setMode(mode) {
    if (!['redact', 'mockup', 'id'].includes(mode)) return;
    const previous = state.mode;
    state.mode = mode;
    persist();
    renderAll();

    // The built-in samples follow the mode (a delivery slip is no use in the
    // mockup composer). A photo the user brought in is never replaced.
    if (previous !== mode && state.source && state.source.isSample) loadSample();
  }

  function setIdView(view) {
    state.idView = view;
    $$('#idViewSeg button').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
    persist();
    renderAll();
  }

  function renderRedactPanel() {
    const settings = redactSettings();
    $$('#toolSeg button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.tool === settings.tool));
    });
    $$('#effectSeg button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.effect === settings.effect));
    });

    const isBlur = settings.effect === 'blur';
    el.strengthLabel.textContent = t(isBlur ? 'redact.blurRadius' : 'redact.pixelSize');
    el.strength.min = isBlur ? CONFIG.redact.minBlur : CONFIG.redact.minPixel;
    el.strength.max = isBlur ? CONFIG.redact.maxBlur : CONFIG.redact.maxPixel;
    const strength = isBlur
      ? clamp(settings.strength, CONFIG.redact.minBlur, CONFIG.redact.maxBlur)
      : clamp(settings.strength, CONFIG.redact.minPixel, CONFIG.redact.maxPixel);
    el.strength.value = String(strength);
    el.strengthOut.textContent = String(Math.round(strength));
    el.strength.disabled = settings.effect === 'solid';

    el.brushRow.hidden = settings.tool !== 'brush';
    el.brushSize.value = String(settings.brushSize);
    el.brushOut.textContent = String(Math.round(settings.brushSize));

    el.colorRow.hidden = settings.effect !== 'solid';
    if (!el.solidColors.childElementCount) {
      CONFIG.redact.solidColors.forEach((color) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'swatch';
        button.style.background = color;
        button.dataset.color = color;
        button.setAttribute('aria-label', color);
        el.solidColors.appendChild(button);
      });
    }
    $$('#solidColors .swatch').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.color === settings.color));
    });
  }

  function renderMockupPanel() {
    const settings = mockupSettings();
    $$('#frameSeg button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.frame === settings.frame));
    });
    $('#windowTitleRow').hidden = settings.frame !== 'macos';
    $('#domainRow').hidden = settings.frame !== 'browser';
    el.windowTitle.value = settings.windowTitle || '';
    el.domain.value = settings.domain || '';

    if (!el.bgSwatches.childElementCount) {
      Mockup.BACKGROUND_IDS.forEach((id) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'swatch';
        button.dataset.background = id;
        button.style.background = backgroundPreview(id);
        const label = document.createElement('span');
        label.className = 'swatch__label';
        label.dataset.i18n = `mockup.bg.${id}`;
        label.textContent = t(`mockup.bg.${id}`);
        button.appendChild(label);
        el.bgSwatches.appendChild(button);
      });
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'swatch swatch--transparent';
      clear.dataset.background = 'transparent';
      clear.setAttribute('aria-label', t('mockup.bg.transparent'));
      el.bgSwatches.appendChild(clear);
    }
    $$('#bgSwatches .swatch').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.background === settings.background));
    });

    el.padding.value = String(settings.padding);
    el.paddingOut.textContent = `${settings.padding}%`;
    el.radius.value = String(settings.radius);
    el.radiusOut.textContent = String(settings.radius);
    el.shadow.value = String(settings.shadow);
    el.shadowOut.textContent = String(settings.shadow);

    const watermark = settings.watermark;
    el.watermarkText.value = watermark.text || '';
    $$('#wmStyleSeg button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.style === watermark.style));
    });
    $('#wmPositionRow').hidden = watermark.style !== 'corner';
    $$('#wmPositionSeg button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.position === watermark.position));
    });
    el.wmOpacity.value = String(watermark.opacity);
    el.wmOpacityOut.textContent = `${watermark.opacity}%`;
    el.wmSize.value = String(watermark.size);
    el.wmSizeOut.textContent = `${Number(watermark.size).toFixed(1)}%`;

    const current = el.presetSelect.value;
    el.presetSelect.innerHTML = '';
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = '—';
    el.presetSelect.appendChild(empty);
    state.presets.forEach((preset, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = preset.text;
      el.presetSelect.appendChild(option);
    });
    if (current && state.presets[Number(current)]) el.presetSelect.value = current;
  }

  function backgroundPreview(id) {
    const preset = Mockup.BACKGROUNDS[id];
    const [a, b] = [preset.stops[0][1], preset.stops[preset.stops.length - 1][1]];
    return `linear-gradient(135deg, ${a}, ${b})`;
  }

  function renderIdPanel() {
    const settings = idSettings();
    const spec = IdPhoto.specById(settings.specId);

    if (!el.specGrid.childElementCount) {
      CONFIG.id.specs.forEach((item) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'spec';
        button.dataset.spec = item.id;
        const label = document.createElement('span');
        label.textContent = t(item.labelKey);
        const mm = document.createElement('span');
        mm.className = 'spec__mm';
        mm.textContent = `${item.mm[0]} × ${item.mm[1]} mm`;
        button.append(label, mm);
        el.specGrid.appendChild(button);
      });
    }
    $$('#specGrid .spec').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.spec === spec.id));
    });

    if (!el.paperSeg.childElementCount) {
      CONFIG.id.papers.forEach((paper) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.paper = paper.id;
        button.textContent = t(paper.labelKey);
        el.paperSeg.appendChild(button);
      });
    }
    $$('#paperSeg button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.paper === settings.paperId));
    });

    const countFits = (count) => Sheet.layout({ paperId: settings.paperId, specId: settings.specId, count, dpi: 150 }).ok;
    const fitting = CONFIG.id.counts.filter(countFits);
    if (!fitting.includes(settings.count) && fitting.length) {
      settings.count = fitting[fitting.length - 1];
      persist();
    }

    el.countChips.innerHTML = '';
    CONFIG.id.counts.forEach((count) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.dataset.count = String(count);
      chip.textContent = t('sheet.count', { n: count });
      chip.disabled = !countFits(count);
      chip.setAttribute('aria-pressed', String(count === settings.count));
      el.countChips.appendChild(chip);
    });

    const dpi = CONFIG.id.dpi;
    const px = IdPhoto.photoPixels(spec, dpi);
    el.specMeta.textContent = t('id.specMeta', { w: spec.mm[0], h: spec.mm[1], pw: px.w, ph: px.h, dpi });

    if (state.source) {
      const res = IdPhoto.resolution(state.source.canvas.width, state.source.canvas.height, spec, dpi);
      el.resolutionNote.textContent = res.ok ? t('id.resolution.ok') : t('id.resolution.warn', { percent: res.percent });
      el.resolutionNote.dataset.tone = res.ok ? 'ok' : 'warn';
    } else {
      el.resolutionNote.textContent = '';
    }

    el.idZoom.value = String(settings.zoom);
    el.idZoomOut.textContent = `${Number(settings.zoom).toFixed(2)}×`;
    el.guidesSwitch.setAttribute('aria-checked', String(settings.guides));
    el.cutMarksSwitch.setAttribute('aria-checked', String(settings.cutMarks));

    const geo = Sheet.layout({
      paperId: settings.paperId,
      specId: settings.specId,
      count: settings.count,
      dpi: 150,
    });
    el.sheetMeta.textContent = geo.ok
      ? t('sheet.meta', { paper: t(geo.paper.labelKey), cols: geo.cols, rows: geo.rows, count: geo.count })
      : t('sheet.overflow', { count: geo.count, paper: t(geo.paper.labelKey) });
    el.sheetMeta.dataset.tone = geo.ok ? '' : 'warn';

    $$('#idViewSeg button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.view === state.idView));
    });
    $('#idZoomRow').hidden = state.idView !== 'crop';
    $('#idPanHint').hidden = state.idView !== 'crop';
    $('#sheetGroup').hidden = state.idView !== 'sheet';
    el.btnPrint.hidden = !(state.mode === 'id' && state.idView === 'sheet' && Boolean(state.source));
  }

  function renderMarks() {
    el.markList.innerHTML = '';
    el.markCount.textContent = String(state.regions.length);
    el.marksEmpty.hidden = state.regions.length > 0;
    state.regions.forEach((region) => {
      const item = document.createElement('li');
      item.className = 'mark';

      const glyph = document.createElement('span');
      glyph.className = 'mark__glyph';
      glyph.innerHTML = shapeGlyph(region.shape);

      const name = document.createElement('span');
      name.className = 'mark__name';
      name.textContent = `${t(`redact.tool.${region.shape}`)} · ${t(`redact.effect.${region.effect}`)}` +
        (region.effect === 'solid' ? ` ${region.color}` : ` ${Math.round(region.strength)}px`);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'mark__delete';
      remove.dataset.id = region.id;
      remove.setAttribute('aria-label', t('action.delete'));
      remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6 6 18"/></svg>';

      item.append(glyph, name, remove);
      el.markList.appendChild(item);
    });

    if (state.source && state.regions.length) {
      const aspect = state.source.canvas.width / state.source.canvas.height;
      const ratio = Redact.coverage(state.regions, aspect);
      el.coverRatio.textContent = t('redact.coverRatio', { percent: Math.max(1, Math.round(ratio * 100)) });
    } else if (state.regions.length) {
      el.coverRatio.textContent = '';
    } else {
      el.coverRatio.textContent = '';
    }
  }

  function shapeGlyph(shape) {
    if (shape === 'ellipse') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="12" rx="8" ry="6"/></svg>';
    }
    if (shape === 'brush') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 19c3.5.5 5-2 5-5 0-2 1.5-8 8-9-1 6.5-5 8-7.5 8"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="6" width="16" height="12" rx="1.5"/></svg>';
  }

  function renderExif() {
    el.exifList.innerHTML = '';
    const meta = state.meta;
    if (!state.source) {
      el.exifBadge.textContent = '—';
      el.exifBadge.className = 'badge';
      const empty = document.createElement('div');
      empty.className = 'exif-empty';
      empty.textContent = t('exif.subtitle');
      el.exifList.appendChild(empty);
      return;
    }

    if (!meta || !meta.count) {
      el.exifBadge.textContent = '0';
      el.exifBadge.className = 'badge badge--success';
      const empty = document.createElement('div');
      empty.className = 'exif-empty';
      empty.textContent = t('exif.none');
      el.exifList.appendChild(empty);
      return;
    }

    el.exifBadge.textContent = meta.hasGps ? 'GPS' : String(meta.count);
    el.exifBadge.className = `badge ${meta.hasGps ? 'badge--danger' : 'badge--warn'}`;

    meta.fields.forEach((field) => {
      const row = document.createElement('div');
      row.className = `exif-row${field.sensitive ? ' exif-row--sensitive' : ''}`;
      const label = document.createElement('span');
      label.className = 'exif-row__label';
      label.textContent = t(`exif.${field.label}`);
      const value = document.createElement('span');
      value.className = 'exif-row__value';
      value.textContent = field.value;
      row.append(label, value);
      el.exifList.appendChild(row);
    });
  }

  function renderHeaderState() {
    $('#btnUndo').disabled = !state.undo.length;
    $('#btnRedo').disabled = !state.redo.length;
    document.getElementById('proBadge').hidden = !Gate.isPro;
    el.proTitle.textContent = Gate.isPro ? t('license.pro') : t('pro.title');
    el.proText.textContent = Gate.isPro
      ? t('export.proNote')
      : t('pro.text', { px: CONFIG.limits.freeExportLongSide });
    el.creditNote.hidden = Gate.isPro;
    el.proUsp.hidden = Gate.isPro;
    const compareChip = document.getElementById('compareChip');
    if (compareChip) compareChip.hidden = !state.compare;
    const hasSource = Boolean(state.source);
    el.dimsChip.hidden = !hasSource;
    el.metaChip.hidden = !hasSource;
    el.stageKeys.textContent = hasSource && state.mode === 'redact' ? t('redact.keys') : '';
    el.stageHint.textContent = hasSource
      ? t(`hint.${state.mode === 'id' ? `id.${state.idView}` : state.mode}`)
      : '';
  }

  function renderLicense() {
    const stateLic = Gate.state;
    el.licensePlan.textContent = Gate.isPro ? t('license.pro') : t('license.free');
    el.licenseBadge.textContent = Gate.isPro ? 'PRO' : 'FREE';
    el.licenseBadge.className = `badge ${Gate.isPro ? 'badge--pro' : ''}`;
    el.btnDeactivate.hidden = !stateLic.keyMasked;
    if (stateLic.status === 'active' || stateLic.status === 'grace') {
      const days = stateLic.graceDaysLeft != null ? stateLic.graceDaysLeft : 0;
      el.licenseMeta.textContent = t(stateLic.status === 'grace' ? 'license.state.grace' : 'license.state.active', { days });
    } else if (stateLic.status === 'none') {
      el.licenseMeta.textContent = t('license.state.none');
    } else {
      el.licenseMeta.textContent = t(`license.state.${stateLic.status}`);
    }
    const buy = CONFIG.store.buyUrl;
    const showBuy = Boolean(buy) && !Gate.isPro;
    el.btnBuy.hidden = !showBuy;
    if (showBuy) {
      el.btnBuy.textContent = t('license.buy', { price: CONFIG.store.priceLabel });
      el.btnBuy.onclick = () => window.open(buy, '_blank', 'noopener');
    } else {
      el.btnBuy.onclick = null;
    }
    el.licenseStoreNote.hidden = Boolean(buy);
    el.licenseStoreNote.textContent = t('license.storeSoon');
    el.licenseBundle.href = CONFIG.store.bundleUrl;
    el.licenseBundle.hidden = Gate.isPro;
  }

  function renderAll() {
    applyI18n();
    renderPanels();
    renderRedactPanel();
    renderMockupPanel();
    renderIdPanel();
    renderMarks();
    renderExif();
    renderHeaderState();
    renderLicense();
    renderStage();
  }

  /* ------------------------------------------------------------------------ */
  /* Stage                                                                    */
  /* ------------------------------------------------------------------------ */

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function stageViewport() {
    const rect = el.stageCanvas.getBoundingClientRect();
    const padding = 2 * 16;
    return {
      width: Math.max(160, rect.width - padding),
      height: Math.max(160, rect.height - padding),
    };
  }

  function setCanvasSize(canvas, width, height) {
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
  }

  function fitToStage(canvas) {
    const view = stageViewport();
    const fit = Math.min(view.width / canvas.width, view.height / canvas.height, 1);
    const scale = fit * state.zoom;
    const cssW = Math.max(40, Math.round(canvas.width * scale));
    const cssH = Math.max(40, Math.round(canvas.height * scale));
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    el.overlay.style.width = `${cssW}px`;
    el.overlay.style.height = `${cssH}px`;
    el.zoomValue.textContent = `${Math.round(scale * 100)}%`;
  }

  function buildRedactCanvas(maxLongSide) {
    const source = state.source.canvas;
    const base = maxLongSide ? PPS.Image.limitCanvas(source, maxLongSide) : source;
    const canvas = PPS.Image.createCanvas(base.width, base.height);
    const ctx = canvas.getContext('2d');
    Redact.render(ctx, base, state.regions);
    return canvas;
  }

  function buildMockupCanvas(source, withCredit) {
    const canvas = PPS.Image.createCanvas(1, 1);
    const settings = mockupSettings();
    Mockup.render(canvas, source, {
      frame: settings.frame,
      background: settings.background,
      padding: settings.padding,
      radius: settings.radius,
      shadow: settings.shadow,
      watermark: settings.watermark,
      domain: settings.domain,
      windowTitle: settings.windowTitle,
      credit: withCredit ? CONFIG.product.credit : '',
    });
    return canvas;
  }

  function idCropOptions() {
    const settings = idSettings();
    return {
      specId: settings.specId,
      dpi: CONFIG.id.dpi,
      zoom: settings.zoom,
      panX: state.pan.x,
      panY: state.pan.y,
    };
  }

  function buildIdPhotoCanvas() {
    return IdPhoto.cropToSpec(state.source.canvas, idCropOptions()).canvas;
  }

  function buildSheetCanvas(dpi) {
    const settings = idSettings();
    const geo = Sheet.layout({
      paperId: settings.paperId,
      specId: settings.specId,
      count: settings.count,
      dpi,
    });
    const photo = IdPhoto.cropToSpec(state.source.canvas, { ...idCropOptions(), dpi }).canvas;
    const canvas = PPS.Image.createCanvas(geo.pageW, geo.pageH);
    Sheet.render(canvas, photo, geo, { cutMarks: settings.cutMarks });
    return { canvas, geo };
  }

  function renderStage() {
    const hasSource = Boolean(state.source);
    el.dropZone.hidden = hasSource;
    el.canvasStack.hidden = !hasSource;
    el.dimsChip.textContent = hasSource
      ? t('status.image', { w: state.source.canvas.width, h: state.source.canvas.height })
      : '—';
    renderMetaChip();

    if (!hasSource) return;

    const preview = el.preview;
    let render = null;

    if (state.mode === 'redact') {
      render = state.compare
        ? PPS.Image.limitCanvas(state.source.canvas, 1800)
        : buildRedactCanvas(1800);
    } else if (state.mode === 'mockup') {
      const small = PPS.Image.limitCanvas(state.source.canvas, 1600);
      render = state.compare ? small : buildMockupCanvas(small, !Gate.isPro);
    } else if (state.idView === 'crop') {
      render = buildIdCropPreview();
    } else {
      const sheet = buildSheetCanvas(150);
      render = state.compare ? PPS.Image.limitCanvas(state.source.canvas, 1400) : sheet.canvas;
    }

    const compareChip = document.getElementById('compareChip');
    if (compareChip) compareChip.hidden = !state.compare;

    preview.width = render.width;
    preview.height = render.height;
    const ctx = preview.getContext('2d');
    ctx.clearRect(0, 0, preview.width, preview.height);
    ctx.drawImage(render, 0, 0);

    el.overlay.width = preview.width;
    el.overlay.height = preview.height;
    fitToStage(preview);
    renderOverlay();
  }

  function buildIdCropPreview() {
    const view = stageViewport();
    const spec = IdPhoto.specById(idSettings().specId);
    const aspect = spec.mm[0] / spec.mm[1];
    const maxHeight = Math.min(view.height, 620);
    const maxWidth = view.width;
    let height = maxHeight;
    let width = height * aspect;
    if (width > maxWidth) {
      width = maxWidth;
      height = width / aspect;
    }
    const scale = 2; // render at 2× for a crisp frame
    const canvas = PPS.Image.createCanvas(width * scale, height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    IdPhoto.renderPhoto(canvas, state.source.canvas, {
      zoom: idSettings().zoom,
      panX: state.pan.x,
      panY: state.pan.y,
    });
    if (idSettings().guides) IdPhoto.drawGuides(ctx, { x: 0, y: 0, w: canvas.width, h: canvas.height }, 'rgba(255,255,255,0.72)');
    // frame edge
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);
    return canvas;
  }

  function renderMetaChip() {
    if (!state.source) {
      el.metaChip.textContent = '—';
      el.metaChip.dataset.tone = '';
      return;
    }
    const meta = state.meta;
    if (!meta || !meta.count) {
      el.metaChip.textContent = t('chip.noMeta');
      el.metaChip.dataset.tone = 'ok';
      el.metaChip.title = t('exif.none');
      return;
    }
    el.metaChip.textContent = meta.hasGps
      ? `${t('exif.gps')} · ${meta.gps.lat.toFixed(2)}, ${meta.gps.lon.toFixed(2)}`
      : t('exif.found', { count: meta.count });
    el.metaChip.title = el.metaChip.textContent;
    el.metaChip.dataset.tone = meta.hasGps ? 'danger' : 'warn';
  }

  function renderOverlay() {
    const overlay = el.overlay;
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!state.source) return;

    if (state.mode !== 'redact' || state.compare) return;

    const width = overlay.width;
    const height = overlay.height;

    // Existing marks: a quiet outline so they can be found again.
    ctx.save();
    ctx.strokeStyle = 'rgba(107,123,255,0.85)';
    ctx.lineWidth = Math.max(1, width * 0.0022);
    ctx.setLineDash([width * 0.012, width * 0.008]);
    state.regions.forEach((region) => {
      if (region.shape === 'brush') return;
      Redact.pathFor(ctx, region, width, height);
      ctx.stroke();
    });
    ctx.restore();

    const drag = state.drag;
    if (!drag) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(107,123,255,0.95)';
    ctx.fillStyle = 'rgba(107,123,255,0.16)';
    ctx.lineWidth = Math.max(1.5, width * 0.003);
    if (drag.shape === 'brush') {
      if (drag.points.length > 1) {
        ctx.beginPath();
        drag.points.forEach((point, index) => {
          const x = point.x * width;
          const y = point.y * height;
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.lineWidth = Math.max(2, (redactSettings().brushSize / (state.source.canvas.width / width)));
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    } else if (drag.end) {
      const box = Redact.boxFrom(drag.start, drag.end);
      ctx.beginPath();
      if (drag.shape === 'ellipse') {
        ctx.ellipse((box.x + box.w / 2) * width, (box.y + box.h / 2) * height, (box.w / 2) * width, (box.h / 2) * height, 0, 0, Math.PI * 2);
      } else {
        ctx.rect(box.x * width, box.y * height, box.w * width, box.h * height);
      }
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------------------ */
  /* Pointer interaction                                                      */
  /* ------------------------------------------------------------------------ */

  function normalised(event) {
    const rect = el.overlay.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
    };
  }

  function onPointerDown(event) {
    if (!state.source) return;
    el.overlay.setPointerCapture(event.pointerId);

    if (state.mode === 'id' && state.idView === 'crop') {
      state.drag = { kind: 'pan', last: { x: event.clientX, y: event.clientY } };
      return;
    }
    if (state.mode !== 'redact' || state.compare) return;

    const point = normalised(event);
    const settings = redactSettings();
    state.drag = settings.tool === 'brush'
      ? { kind: 'mark', shape: 'brush', points: [point] }
      : { kind: 'mark', shape: settings.tool, start: point, end: point };
    renderOverlay();
  }

  function onPointerMove(event) {
    const drag = state.drag;
    if (!drag) return;
    if (drag.kind === 'pan') {
      const rect = el.overlay.getBoundingClientRect();
      const dx = (event.clientX - drag.last.x) / rect.width;
      const dy = (event.clientY - drag.last.y) / rect.height;
      drag.last = { x: event.clientX, y: event.clientY };
      state.pan.x = clamp(state.pan.x - dx * 2, -1, 1);
      state.pan.y = clamp(state.pan.y - dy * 2, -1, 1);
      renderStage();
      return;
    }
    if (drag.shape === 'brush') {
      const point = normalised(event);
      const last = drag.points[drag.points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) > 0.004) drag.points.push(point);
      renderOverlay();
      return;
    }
    drag.end = normalised(event);
    renderOverlay();
  }

  function onPointerUp(event) {
    const drag = state.drag;
    state.drag = null;
    if (!drag) return;
    if (drag.kind === 'pan') return;
    if (!state.source) return;

    const settings = redactSettings();
    let region = null;

    if (drag.shape === 'brush') {
      if (drag.points.length > 1) {
        region = Redact.makeRegion({
          shape: 'brush',
          effect: settings.effect,
          strength: settings.strength,
          color: settings.color,
          brushSize: settings.brushSize,
          points: drag.points,
        });
        Redact.settle(region);
      }
    } else if (drag.end) {
      const box = Redact.boxFrom(drag.start, drag.end);
      if (box.w > 0.004 && box.h > 0.004) {
        region = Redact.makeRegion({
          shape: drag.shape,
          effect: settings.effect,
          strength: settings.strength,
          color: settings.color,
          brushSize: settings.brushSize,
          box,
        });
      }
    }

    if (!region) {
      renderOverlay();
      return;
    }
    if (state.regions.length >= CONFIG.limits.maxRegions) {
      toast(t('error.export'));
      return;
    }
    pushHistory();
    state.regions.push(region);
    renderMarks();
    renderStage();
    persist();
    void event;
  }

  function pushHistory() {
    state.undo.push(JSON.stringify(state.regions));
    if (state.undo.length > CONFIG.undoDepth) state.undo.shift();
    state.redo.length = 0;
  }

  function undo() {
    if (!state.undo.length) return;
    state.redo.push(JSON.stringify(state.regions));
    state.regions = JSON.parse(state.undo.pop());
    renderMarks();
    renderStage();
  }

  function redo() {
    if (!state.redo.length) return;
    state.undo.push(JSON.stringify(state.regions));
    state.regions = JSON.parse(state.redo.pop());
    renderMarks();
    renderStage();
  }

  function removeLastMark() {
    if (!state.regions.length) return;
    pushHistory();
    state.regions.pop();
    renderMarks();
    renderStage();
    toast(t('redact.removed'));
  }

  function removeMark(id) {
    pushHistory();
    state.regions = state.regions.filter((region) => region.id !== id);
    renderMarks();
    renderStage();
    persist();
  }

  function clearMarks() {
    if (!state.regions.length) return;
    pushHistory();
    state.regions = [];
    renderMarks();
    renderStage();
    toast(t('redact.cleared'));
  }

  /* ------------------------------------------------------------------------ */
  /* Files                                                                    */
  /* ------------------------------------------------------------------------ */

  async function openFile(file, options = {}) {
    if (!file) return;
    if (file.type && !file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name)) {
      toast(t('error.onlyImages'));
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      state.meta = Exif.read(bytes);
      const decoded = await PPS.Image.decode(file, CONFIG.limits.maxWorkingLongSide);
      state.source = {
        canvas: decoded.canvas,
        name: file.name,
        isSample: Boolean(options.sample),
        mode: state.mode,
      };
      state.regions = [];
      state.undo = [];
      state.redo = [];
      state.pan = { x: 0, y: 0 };
      state.zoom = 1;
      state.compare = false;
      if (decoded.scaled) toast(t('toast.tooBig'));
      else toast(t('toast.imageLoaded'));
      renderAll();
      if (state.mode === 'id' && state.idView === 'sheet') renderStage();
    } catch (error) {
      toast(t('error.decode'));
    }
  }

  async function loadSample() {
    try {
      const file = state.mode === 'id'
        ? await PPS.Image.sampleFiles.portrait()
        : state.mode === 'mockup'
          ? await PPS.Image.sampleFiles.screenshot()
          : await PPS.Image.sampleFiles.photo();
      await openFile(file, { sample: true });
      toast(t('toast.sampleLoaded'));
    } catch (error) {
      toast(t('error.decode'));
    }
  }

  function download(name, blob) {
    PPS.Export.download(blob, name);
  }

  /* ------------------------------------------------------------------------ */
  /* Export                                                                   */
  /* ------------------------------------------------------------------------ */

  function exportKind() {
    if (state.mode === 'redact') return 'redact';
    if (state.mode === 'mockup') return 'mockup';
    return state.idView === 'sheet' ? 'id-sheet' : 'id-photo';
  }

  function sheetRequested() {
    return state.mode === 'id' && state.idView === 'sheet';
  }

  function currentTarget() {
    if (state.mode === 'redact') return buildRedactCanvas();
    if (state.mode === 'mockup') return buildMockupCanvas(state.source.canvas, !Gate.isPro);
    if (state.idView === 'sheet') return buildSheetCanvas(CONFIG.id.dpi).canvas;
    return buildIdPhotoCanvas();
  }

  function openExport() {
    if (!state.source) {
      toast(t('toast.noImage'));
      return;
    }
    if (sheetRequested() && !Gate.can('sheet')) {
      openModal('licenseScrim');
      toast(t('toast.proOnly'));
      return;
    }
    const settings = state.settings.export;
    $$('#formatSeg button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.format === settings.format));
    });
    el.qualityField.hidden = settings.format !== 'jpeg';
    el.quality.value = String(Math.round(settings.quality * 100));
    el.qualityOut.textContent = String(Math.round(settings.quality * 100));
    el.exportResult.hidden = true;
    updateExportFacts();
    openModal('exportScrim');
  }

  function updateExportFacts() {
    const settings = state.settings.export;
    const longSide = Gate.limits().exportLongSide;
    let width = 0;
    let height = 0;
    if (state.mode === 'redact') {
      width = state.source.canvas.width;
      height = state.source.canvas.height;
    } else if (state.mode === 'mockup') {
      const geo = Mockup.layout({
        imageW: state.source.canvas.width,
        imageH: state.source.canvas.height,
        frame: mockupSettings().frame,
        padding: mockupSettings().padding,
        radius: mockupSettings().radius,
      });
      width = geo.width;
      height = geo.height;
    } else if (state.idView === 'sheet') {
      const geo = Sheet.layout({
        paperId: idSettings().paperId,
        specId: idSettings().specId,
        count: idSettings().count,
        dpi: CONFIG.id.dpi,
      });
      width = geo.pageW;
      height = geo.pageH;
    } else {
      const spec = IdPhoto.specById(idSettings().specId);
      const px = IdPhoto.photoPixels(spec, CONFIG.id.dpi);
      width = px.w;
      height = px.h;
    }

    const cappedLong = Math.max(width, height) > longSide;
    if (cappedLong) {
      const ratio = longSide / Math.max(width, height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }
    el.exportSize.textContent = `${width} × ${height} px` + (cappedLong ? ` · ${t('export.size.free', { px: longSide })}` : '');
    el.exportDpi.textContent = t('export.dpi.value', { dpi: Gate.limits().dpi });
    const ext = settings.format === 'jpeg' ? 'jpg' : 'png';
    el.exportName.value = PPS.Export.filename(exportKind(), ext);
    el.exportNote.textContent = Gate.isPro
      ? t('export.proNote')
      : t('export.freeNote', { px: CONFIG.limits.freeExportLongSide });
    if (settings.format === 'jpeg' && mockupSettings().background === 'transparent' && state.mode === 'mockup') {
      el.exportNote.textContent += ' ' + t('export.transparentNote');
    }
  }

  async function saveImage() {
    if (!state.source) return;
    const settings = state.settings.export;
    const button = el.btnSaveImage;
    button.disabled = true;
    const label = button.textContent;
    button.textContent = t('export.working');
    try {
      let canvas = currentTarget();
      const longSide = Gate.limits().exportLongSide;
      const capped = PPS.Export.clampForFree(canvas, longSide);
      canvas = capped.canvas;
      if (!Gate.isPro && state.mode !== 'mockup') PPS.Export.stampCredit(canvas, CONFIG.product.credit);

      const result = await PPS.Export.encode(canvas, {
        format: settings.format,
        quality: settings.quality,
        dpi: Gate.limits().dpi,
      });
      const name = el.exportName.value.trim() || PPS.Export.filename(exportKind(), settings.format === 'jpeg' ? 'jpg' : 'png');
      download(name, result.blob);
      el.exportResult.hidden = false;
      el.exportResult.textContent = `${t('export.done', { name })} · ${(result.blob.size / 1024).toFixed(0)} KB · ${t('export.metaVerified')}`;
      toast(result.clean ? t('toast.metaClean') : t('toast.metaDirty'));
      if (capped.scaled) toast(t('toast.freeCap', { px: longSide }));
    } catch (error) {
      toast(t('export.failed'));
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }

  function printSheet() {
    if (!state.source) return;
    if (!Gate.can('sheet')) {
      openModal('licenseScrim');
      toast(t('toast.proOnly'));
      return;
    }
    const { canvas, geo } = buildSheetCanvas(CONFIG.id.dpi);
    if (!PPS.Export.printCanvas(canvas, geo.paper.mm)) return;
    toast(t('toast.printHint'));
  }

  /* ------------------------------------------------------------------------ */
  /* Batch                                                                    */
  /* ------------------------------------------------------------------------ */

  function openBatch() {
    if (!Gate.can('batch')) {
      openModal('licenseScrim');
      toast(t('batch.proOnly'));
      return;
    }
    el.batchLimit.textContent = t('batch.limit', { n: Gate.limits().batchFiles });
    renderBatch();
    openModal('batchScrim');
  }

  function renderBatch() {
    el.batchList.innerHTML = '';
    el.batchEmpty.hidden = state.batch.length > 0;
    state.batch.forEach((file, index) => {
      const item = document.createElement('li');
      item.className = 'batch-item';
      const name = document.createElement('span');
      name.className = 'batch-item__name';
      name.textContent = file.name;
      const size = document.createElement('span');
      size.className = 'batch-item__size';
      size.textContent = `${Math.max(1, Math.round(file.size / 1024))} KB`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'mark__delete';
      remove.dataset.index = String(index);
      remove.setAttribute('aria-label', t('action.remove'));
      remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6 6 18"/></svg>';
      item.append(name, size, remove);
      el.batchList.appendChild(item);
    });
    el.btnBatchRun.disabled = state.batch.length === 0;
    el.btnBatchRun.textContent = t('batch.run', { n: state.batch.length });
  }

  async function runBatch() {
    if (!state.batch.length || !Gate.can('batch')) return;
    const button = el.btnBatchRun;
    button.disabled = true;
    const watermark = el.batchWatermark.value.trim();
    const total = state.batch.length;
    let done = 0;
    try {
      for (const file of state.batch) {
        button.textContent = t('batch.working', { done: done + 1, total });
        const result = await PPS.Export.processBatchFile(file, {
          watermark,
          dpi: CONFIG.limits.proDpi,
          maxLongSide: CONFIG.limits.maxWorkingLongSide,
          quality: state.settings.export.quality,
        });
        download(result.name, result.blob);
        done += 1;
        await PPS.Export.delay(220);
      }
      el.batchResult.hidden = false;
      el.batchResult.textContent = t('batch.done', { n: done });
      state.batch = [];
      renderBatch();
    } catch (error) {
      toast(t('error.export'));
    } finally {
      button.disabled = state.batch.length === 0;
      button.textContent = t('batch.run', { n: state.batch.length });
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Modals                                                                   */
  /* ------------------------------------------------------------------------ */

  function openModal(id) {
    const scrim = document.getElementById(id);
    if (!scrim) return;
    scrim.hidden = false;
    const focusable = scrim.querySelector('input, button, a');
    if (focusable) setTimeout(() => focusable.focus({ preventScroll: true }), 30);
  }

  function closeModal(id) {
    const scrim = document.getElementById(id);
    if (scrim) scrim.hidden = true;
  }

  function closeAllModals() {
    ['licenseScrim', 'exportScrim', 'batchScrim'].forEach(closeModal);
  }

  async function activateLicense() {
    const key = el.licenseKey.value.trim();
    if (!key) {
      el.licenseError.textContent = t('license.error.empty');
      return;
    }
    el.btnActivate.disabled = true;
    el.btnActivate.textContent = t('license.activating');
    el.licenseError.textContent = '';
    try {
      const result = await Gate.activate(key);
      if (result.pro) {
        toast(t('pro.added'));
        el.licenseKey.value = '';
        closeModal('licenseScrim');
      } else {
        el.licenseError.textContent = t(`license.error.${result.error || 'invalid'}`);
      }
    } catch (error) {
      el.licenseError.textContent = t('license.error.network');
    } finally {
      el.btnActivate.disabled = false;
      el.btnActivate.textContent = t('license.activate');
      renderAll();
    }
  }

  async function deactivateLicense() {
    await Gate.deactivate();
    toast(t('pro.removed'));
    renderAll();
  }

  /* ------------------------------------------------------------------------ */
  /* Verification of an exported file                                         */
  /* ------------------------------------------------------------------------ */

  async function verifyFile(file) {
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = Exif.verifyClean(bytes);
      el.verifyResult.textContent = result.clean ? t('exif.verify.ok') : t('exif.verify.fail');
      el.verifyResult.dataset.tone = result.clean ? 'ok' : 'danger';
    } catch (error) {
      el.verifyResult.textContent = t('error.file');
      el.verifyResult.dataset.tone = 'danger';
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Wiring                                                                   */
  /* ------------------------------------------------------------------------ */

  function bindSegments() {
    $$('#toolSeg button').forEach((button) => {
      button.addEventListener('click', () => {
        redactSettings().tool = button.dataset.tool;
        persist();
        renderRedactPanel();
        renderOverlay();
      });
    });
    $$('#effectSeg button').forEach((button) => {
      button.addEventListener('click', () => {
        redactSettings().effect = button.dataset.effect;
        persist();
        renderRedactPanel();
      });
    });
    $$('#frameSeg button').forEach((button) => {
      button.addEventListener('click', () => {
        mockupSettings().frame = button.dataset.frame;
        persist();
        renderMockupPanel();
        renderStage();
      });
    });
    $$('#wmStyleSeg button').forEach((button) => {
      button.addEventListener('click', () => {
        mockupSettings().watermark.style = button.dataset.style;
        persist();
        renderMockupPanel();
        renderStage();
      });
    });
    $$('#wmPositionSeg button').forEach((button) => {
      button.addEventListener('click', () => {
        mockupSettings().watermark.position = button.dataset.position;
        persist();
        renderMockupPanel();
        renderStage();
      });
    });
    $$('#formatSeg button').forEach((button) => {
      button.addEventListener('click', () => {
        state.settings.export.format = button.dataset.format;
        $$('#formatSeg button').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
        el.qualityField.hidden = button.dataset.format !== 'jpeg';
        persist();
        updateExportFacts();
      });
    });
    $$('#idViewSeg button').forEach((button) => {
      button.addEventListener('click', () => setIdView(button.dataset.view));
    });
  }

  function bindInputs() {
    el.strength.addEventListener('input', () => {
      const value = Number(el.strength.value);
      redactSettings().strength = value;
      el.strengthOut.textContent = String(Math.round(value));
      persist();
    });

    el.brushSize.addEventListener('input', () => {
      const value = Number(el.brushSize.value);
      redactSettings().brushSize = value;
      el.brushOut.textContent = String(Math.round(value));
      persist();
    });

    el.padding.addEventListener('input', () => {
      mockupSettings().padding = Number(el.padding.value);
      el.paddingOut.textContent = `${el.padding.value}%`;
      renderStage();
      persist();
    });
    el.radius.addEventListener('input', () => {
      mockupSettings().radius = Number(el.radius.value);
      el.radiusOut.textContent = el.radius.value;
      renderStage();
      persist();
    });
    el.shadow.addEventListener('input', () => {
      mockupSettings().shadow = Number(el.shadow.value);
      el.shadowOut.textContent = el.shadow.value;
      renderStage();
      persist();
    });
    el.wmOpacity.addEventListener('input', () => {
      mockupSettings().watermark.opacity = Number(el.wmOpacity.value);
      el.wmOpacityOut.textContent = `${el.wmOpacity.value}%`;
      renderStage();
      persist();
    });
    el.wmSize.addEventListener('input', () => {
      mockupSettings().watermark.size = Number(el.wmSize.value);
      el.wmSizeOut.textContent = `${Number(el.wmSize.value).toFixed(1)}%`;
      renderStage();
      persist();
    });
    el.watermarkText.addEventListener('input', () => {
      mockupSettings().watermark.text = el.watermarkText.value;
      renderStage();
      persist();
    });
    el.windowTitle.addEventListener('input', () => {
      mockupSettings().windowTitle = el.windowTitle.value;
      renderStage();
      persist();
    });
    el.domain.addEventListener('input', () => {
      mockupSettings().domain = el.domain.value;
      renderStage();
      persist();
    });

    el.idZoom.addEventListener('input', () => {
      idSettings().zoom = Number(el.idZoom.value);
      el.idZoomOut.textContent = `${Number(el.idZoom.value).toFixed(2)}×`;
      renderStage();
      persist();
    });
    el.guidesSwitch.addEventListener('click', () => {
      idSettings().guides = !idSettings().guides;
      renderIdPanel();
      renderStage();
      persist();
    });
    el.cutMarksSwitch.addEventListener('click', () => {
      idSettings().cutMarks = !idSettings().cutMarks;
      renderIdPanel();
      renderStage();
      persist();
    });

    el.quality.addEventListener('input', () => {
      const value = Number(el.quality.value);
      state.settings.export.quality = value / 100;
      el.qualityOut.textContent = String(value);
      persist();
    });
  }

  function bindClicks() {
    $$('.modebar__tab').forEach((tab) => {
      tab.addEventListener('click', () => setMode(tab.dataset.mode));
    });
    $('#btnUndo').addEventListener('click', undo);
    $('#btnRedo').addEventListener('click', redo);
    $('#btnCompare').addEventListener('pointerdown', (event) => {
      event.preventDefault();
      state.compare = true;
      renderStage();
    });
    const endCompare = () => {
      if (!state.compare) return;
      state.compare = false;
      renderStage();
    };
    window.addEventListener('pointerup', endCompare);
    $('#btnCompare').addEventListener('pointerleave', endCompare);

    $('#btnTheme').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      state.settings.theme = next;
      persist();
    });
    $('#btnLang').addEventListener('click', () => {
      i18n.setLocale(i18n.locale === 'ko' ? 'en' : 'ko');
      state.settings.lang = i18n.locale;
      persist();
      renderAll();
    });
    $('#btnLicense').addEventListener('click', () => openModal('licenseScrim'));
    $('#btnUpgrade').addEventListener('click', () => openModal('licenseScrim'));
    $('#btnExport').addEventListener('click', openExport);
    $('#btnSaveImage').addEventListener('click', saveImage);
    $('#btnPrint').addEventListener('click', printSheet);
    $('#btnBatch').addEventListener('click', openBatch);
    $('#btnBatchFromExport').addEventListener('click', () => {
      closeModal('exportScrim');
      openBatch();
    });
    $('#btnActivate').addEventListener('click', activateLicense);
    el.licenseKey.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') activateLicense();
    });
    el.btnDeactivate.addEventListener('click', deactivateLicense);

    $$('[data-close]').forEach((button) => {
      button.addEventListener('click', () => closeModal(button.dataset.close));
    });
    $$('.scrim').forEach((scrim) => {
      scrim.addEventListener('pointerdown', (event) => {
        if (event.target === scrim) scrim.hidden = true;
      });
    });

    $('#btnZoomIn').addEventListener('click', () => {
      state.zoom = clamp(state.zoom * 1.25, 0.25, 6);
      renderStage();
    });
    $('#btnZoomOut').addEventListener('click', () => {
      state.zoom = clamp(state.zoom / 1.25, 0.25, 6);
      renderStage();
    });
    $('#btnFit').addEventListener('click', () => {
      state.zoom = 1;
      renderStage();
    });

    $('#btnOpen').addEventListener('click', () => el.fileOpen.click());
    $('#btnPick').addEventListener('click', () => el.fileOpen.click());
    $('#btnSample').addEventListener('click', loadSample);
    el.fileOpen.addEventListener('change', () => {
      const file = el.fileOpen.files && el.fileOpen.files[0];
      el.fileOpen.value = '';
      openFile(file);
    });

    $('#btnClearMarks').addEventListener('click', clearMarks);
    el.markList.addEventListener('click', (event) => {
      const button = event.target.closest('.mark__delete');
      if (button) removeMark(button.dataset.id);
    });

    $('#btnSavePreset').addEventListener('click', savePreset);
    el.presetSelect.addEventListener('change', applyPreset);
    $('#btnDeletePreset').addEventListener('click', deletePreset);

    el.specGrid.addEventListener('click', (event) => {
      const button = event.target.closest('.spec');
      if (!button) return;
      idSettings().specId = button.dataset.spec;
      state.pan = { x: 0, y: 0 };
      idSettings().zoom = 1;
      persist();
      renderIdPanel();
      renderStage();
    });
    el.paperSeg.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      idSettings().paperId = button.dataset.paper;
      persist();
      renderIdPanel();
      renderStage();
    });
    el.countChips.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      idSettings().count = Number(chip.dataset.count);
      persist();
      renderIdPanel();
      renderStage();
    });
    el.bgSwatches.addEventListener('click', (event) => {
      const button = event.target.closest('.swatch');
      if (!button) return;
      mockupSettings().background = button.dataset.background;
      persist();
      renderMockupPanel();
      renderStage();
    });
    el.solidColors.addEventListener('click', (event) => {
      const button = event.target.closest('.swatch');
      if (!button) return;
      redactSettings().color = button.dataset.color;
      persist();
      renderRedactPanel();
    });

    $('#btnBatchPick').addEventListener('click', () => el.fileBatch.click());
    el.fileBatch.addEventListener('change', () => {
      const files = Array.from(el.fileBatch.files || []);
      el.fileBatch.value = '';
      const limit = Gate.limits().batchFiles;
      state.batch = state.batch.concat(files).slice(0, limit || CONFIG.limits.maxBatchFiles);
      renderBatch();
    });
    el.batchList.addEventListener('click', (event) => {
      const button = event.target.closest('.mark__delete');
      if (!button) return;
      state.batch.splice(Number(button.dataset.index), 1);
      renderBatch();
    });
    el.btnBatchRun.addEventListener('click', runBatch);

    el.verifyDrop.addEventListener('click', () => el.verifyFile.click());
    el.verifyFile.addEventListener('change', () => {
      const file = el.verifyFile.files && el.verifyFile.files[0];
      el.verifyFile.value = '';
      verifyFile(file);
    });

    $('#btnMobileTools').addEventListener('click', () => setMobileView('tools'));
    $('#btnMobileCanvas').addEventListener('click', () => setMobileView('canvas'));

    el.overlay.addEventListener('pointerdown', onPointerDown);
    el.overlay.addEventListener('pointermove', onPointerMove);
    el.overlay.addEventListener('pointerup', onPointerUp);
    el.overlay.addEventListener('pointercancel', onPointerUp);

    // Drag and drop anywhere on the stage.
    ['dragenter', 'dragover'].forEach((type) => {
      el.stageCanvas.addEventListener(type, (event) => {
        event.preventDefault();
        el.dropZone.dataset.over = 'true';
      });
    });
    ['dragleave', 'drop'].forEach((type) => {
      el.stageCanvas.addEventListener(type, (event) => {
        event.preventDefault();
        el.dropZone.dataset.over = 'false';
      });
    });
    el.stageCanvas.addEventListener('drop', (event) => {
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) openFile(file);
    });

    el.verifyDrop.addEventListener('dragover', (event) => {
      event.preventDefault();
      el.verifyDrop.dataset.over = 'true';
    });
    el.verifyDrop.addEventListener('dragleave', () => {
      el.verifyDrop.dataset.over = 'false';
    });
    el.verifyDrop.addEventListener('drop', (event) => {
      event.preventDefault();
      el.verifyDrop.dataset.over = 'false';
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      verifyFile(file);
    });
  }

  function setMobileView(view) {
    el.app.dataset.mobile = view;
    $('#btnMobileTools').setAttribute('aria-pressed', String(view === 'tools'));
    $('#btnMobileCanvas').setAttribute('aria-pressed', String(view === 'canvas'));
    if (view === 'canvas') renderStage();
  }

  function bindKeyboard() {
    window.addEventListener('keydown', (event) => {
      const tag = (event.target && event.target.tagName) || '';
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);
      if (event.key === 'Escape') {
        closeAllModals();
        if (state.drag) {
          state.drag = null;
          renderOverlay();
        }
        return;
      }
      if (event.key === 'c' && !typing && !event.metaKey && !event.ctrlKey) {
        if (!state.compare) {
          state.compare = true;
          renderStage();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !typing) {
        if (!state.regions.length) return;
        event.preventDefault();
        removeLastMark();
      }
    });
    window.addEventListener('keyup', (event) => {
      if (event.key === 'c' && state.compare) {
        state.compare = false;
        renderStage();
      }
    });
  }

  function savePreset() {
    if (!Gate.can('presets')) {
      toast(t('mockup.preset.proOnly'));
      openModal('licenseScrim');
      return;
    }
    const settings = mockupSettings();
    const preset = {
      text: settings.watermark.text,
      style: settings.watermark.style,
      position: settings.watermark.position,
      opacity: settings.watermark.opacity,
      size: settings.watermark.size,
    };
    if (!preset.text) return;
    const existing = state.presets.findIndex((item) => item.text === preset.text);
    if (existing >= 0) state.presets[existing] = preset;
    else if (state.presets.length >= CONFIG.limits.proPresets) {
      toast(t('mockup.preset.full'));
      return;
    } else state.presets.push(preset);
    Store.savePresets(state.presets);
    renderMockupPanel();
    toast(t('mockup.preset.saved'));
  }

  function applyPreset() {
    const index = Number(el.presetSelect.value);
    const preset = state.presets[index];
    if (!preset) return;
    mockupSettings().watermark = { ...mockupSettings().watermark, ...preset };
    persist();
    renderMockupPanel();
    renderStage();
  }

  function deletePreset() {
    const index = Number(el.presetSelect.value);
    if (!state.presets[index]) return;
    state.presets.splice(index, 1);
    Store.savePresets(state.presets);
    el.presetSelect.value = '';
    renderMockupPanel();
  }

  function bindResize() {
    let frame = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (state.source) renderStage();
      });
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Boot                                                                     */
  /* ------------------------------------------------------------------------ */

  async function boot() {
    cache();
    bindSegments();
    bindInputs();
    bindClicks();
    bindKeyboard();
    bindResize();

    if (state.settings.theme) document.documentElement.dataset.theme = state.settings.theme;
    state.mode = state.settings.mode || 'redact';
    state.idView = state.settings.idView || 'crop';
    el.app.dataset.mode = state.mode;
    $$('.modebar__tab').forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.mode === state.mode)));
    $$('.pgroup[data-panel]').forEach((section) => {
      section.hidden = !section.dataset.panel.split(' ').includes(state.mode);
    });

    await Gate.init();
    Gate.onChange(() => renderAll());

    renderAll();

    // A studio product should look alive on first open: load the sample that
    // belongs to the current mode, without touching the network.
    try {
      await loadSample();
    } catch (error) {
      /* no sample: the drop zone stays */
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // Exposed for the QA flows and for anyone who wants to script the tool.
  global.PPSApp = {
    state,
    i18n,
    renderAll,
    renderStage,
    renderMarks,
    renderMockupPanel,
    setMode,
    setIdView,
    openFile,
    loadSample,
    openExport,
    openBatch,
    saveImage,
    exportKind,
    currentTarget,
    gate: Gate,
    toast,
    buildRedactCanvas,
    buildSheetCanvas,
    buildMockupCanvas,
    buildIdPhotoCanvas,
    sheetRequested,
  };
})(window);

/**
 * Local PDF Studio — the screen
 * ---------------------------------------------------------------------------
 * One small state object, one render loop per region:
 *
 *   state.pages  →  the rail (thumbnails)  +  the stage (the open page)
 *   state.stamps →  the stamp tray         +  the overlay on the stage
 *
 * Every export path goes through `LPS.Export.build` with the same page list,
 * the same ops (`buildOps`) and the same placements the stage is drawing, so
 * the file cannot disagree with the preview.
 *
 * @module src/app
 */
(function (global) {
  'use strict';

  const LPS = global.LPS;
  const CFG = LPS.CONFIG;
  const MB = 1024 * 1024;

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.prototype.slice.call((root || document).querySelectorAll(selector));
  const byId = (id) => document.getElementById(id);

  /* ------------------------------------------------------------------------ */
  /* i18n                                                                     */
  /* ------------------------------------------------------------------------ */

  const i18n = new global.StudioI18n.I18n({
    bundles: LPS.STRINGS,
    locale: global.StudioI18n.resolveLocale(
      (() => {
        try {
          const stored = JSON.parse(localStorage.getItem(CFG.storage.settings) || 'null');
          if (stored && stored.lang) return [stored.lang];
        } catch (error) { /* first run */ }
        return navigator.languages || [navigator.language || 'en'];
      })()
    ),
    fallback: 'en',
    dev: true,
  });

  const t = (key, vars) => i18n.t(key, vars);

  /** "1 page" instead of "1 pages" — the plural form lives in the bundles. */
  const tn = (key, count, vars) => i18n.tn(key, count, { n: count, ...(vars || {}) });

  /* ------------------------------------------------------------------------ */
  /* state                                                                    */
  /* ------------------------------------------------------------------------ */

  const settings = LPS.Store.loadSettings();

  const state = {
    mode: settings.mode || 'merge',
    sources: new Map(),
    pages: [],
    selection: new Set(),
    activeUid: null,
    zoom: null,
    placements: {},
    stamps: new Map(),
    activeStampId: null,
    selectedPlacementId: null,
    settings,
    history: [],
    future: [],
    exportScope: 'all',
    lastBuild: null,
    busy: false,
    renderToken: 0,
    thumbToken: 0,
    desc: {},
  };

  const thumbCache = new Map();

  /* ------------------------------------------------------------------------ */
  /* small helpers                                                            */
  /* ------------------------------------------------------------------------ */

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < MB) return `${(value / 1024).toFixed(value < 10240 ? 1 : 0)} KB`;
    return `${(value / MB).toFixed(value < 10 * MB ? 2 : 1)} MB`;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function debounce(fn, wait) {
    let timer = null;
    return function debounced(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  let toastTimer = null;
  function toast(message, tone) {
    const node = byId('toast');
    if (!node || !message) return;
    node.textContent = message;
    node.dataset.open = 'true';
    if (tone) node.dataset.tone = tone;
    else delete node.dataset.tone;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.dataset.open = 'false';
    }, 3200);
  }

  function showProgress(text, ratio) {
    const node = byId('stageProgress');
    byId('progressText').textContent = text || t('stage.rendering');
    byId('progressBar').style.width = `${Math.round(clamp(ratio, 0, 1) * 100)}%`;
    node.hidden = false;
  }

  function hideProgress() {
    byId('stageProgress').hidden = true;
  }

  function totalSize() {
    let total = 0;
    for (const source of state.sources.values()) total += source.size;
    return total;
  }

  function sourceOf(page) {
    return state.sources.get(page.sourceId);
  }

  function activePage() {
    return state.pages.find((page) => page.uid === state.activeUid) || state.pages[0] || null;
  }

  function selectedPages() {
    return state.pages.filter((page) => state.selection.has(page.uid));
  }

  /** Which pages an export would write, in order. */
  function exportPages(scope) {
    const value = scope || state.exportScope;
    if (value === 'selected' && state.selection.size) {
      return state.pages.filter((page) => state.selection.has(page.uid));
    }
    return state.pages.slice();
  }

  function isMarked(page, settingsPart) {
    return !settingsPart || settingsPart.scope !== 'selected' || state.selection.has(page.uid);
  }

  /* ------------------------------------------------------------------------ */
  /* static text                                                              */
  /* ------------------------------------------------------------------------ */

  function applyStaticStrings() {
    document.documentElement.lang = i18n.locale;
    byId('btnLang').textContent = t('action.lang');
    for (const node of $$('[data-i18n]')) node.textContent = t(node.dataset.i18n);
    for (const node of $$('[data-i18n-placeholder]')) node.setAttribute('placeholder', t(node.dataset.i18nPlaceholder));
    for (const node of $$('[data-i18n-title]')) node.setAttribute('title', t(node.dataset.i18nTitle));
    for (const node of $$('[data-i18n-aria-label]')) node.setAttribute('aria-label', t(node.dataset.i18nAriaLabel));
    byId('dropFormats').textContent = t('empty.formats', { mb: Math.round(CFG.limits.maxFileBytes / MB) });
    byId('licenseLocalNote').textContent = t('license.localNote');
    renderStageHint();
    renderModeCopy();
    renderProStrip();
    renderLicense();
    renderRailCount();
    renderFilesPanel();
    renderSummary();
    renderMarkPanel();
    renderSignPanel();
    renderQualityLists();
    renderStageChips();
  }

  /* ------------------------------------------------------------------------ */
  /* modes                                                                    */
  /* ------------------------------------------------------------------------ */

  const MODES = ['merge', 'organize', 'mark', 'sign', 'optimize'];

  function renderModeCopy() {
    byId('panelTitle').textContent = t(`mode.${state.mode}`);
    byId('panelDesc').textContent = t(`mode.${state.mode}.desc`);
    renderStageHint();
  }

  function renderStageHint() {
    byId('stageHint').textContent = t(`hint.${state.mode}`);
  }

  function setMode(mode) {
    if (!MODES.includes(mode)) return;
    state.mode = mode;
    document.getElementById('app').dataset.mode = mode;
    for (const tab of $$('.modebar__tab')) {
      tab.setAttribute('aria-selected', String(tab.dataset.mode === mode));
    }
    for (const panel of $$('[data-panel]')) {
      panel.hidden = panel.dataset.panel !== mode;
    }
    settings.mode = mode;
    persistSettings();
    renderModeCopy();
    if (mode === 'sign') pad.resize();
    renderAll();
  }

  /* ------------------------------------------------------------------------ */
  /* files                                                                    */
  /* ------------------------------------------------------------------------ */

  function gateBlocked(reason, limit) {
    const key = {
      files: 'pro.locked.files',
      pages: 'pro.locked.pages',
      images: 'pro.locked.images',
    }[reason];
    toast(key ? t(key, { n: limit }) : t('toast.proOnly'), 'warn');
    openLicense();
  }

  async function handleFiles(fileList) {
    const files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    const before = snapshot();
    let added = 0;
    for (const file of files) {
      /* eslint-disable no-await-in-loop */
      const kind = LPS.Doc.sniff(new Uint8Array(await file.slice(0, 8).arrayBuffer()), file.name);
      if (!kind) {
        toast(t('toast.unsupported', { name: file.name }), 'warn');
        continue;
      }
      if (file.size > CFG.limits.maxFileBytes) {
        toast(t('toast.tooBig', { name: file.name, mb: Math.round(CFG.limits.maxFileBytes / MB) }), 'warn');
        continue;
      }
      const current = {
        files: state.sources.size,
        pages: state.pages.length,
        images: [...state.sources.values()].filter((source) => source.kind === 'image').length,
        addImage: kind === 'image',
      };
      const allowed = LPS.Gate.canAdd(current);
      if (!allowed.ok) {
        gateBlocked(allowed.reason, allowed.limit);
        break;
      }
      try {
        const source = await LPS.Doc.open(file, file.name, { kind });
        if (source.kind === 'image') LPS.Doc.applyImageMode(source, settings.imagePageMode);
        /* The page cap can only be checked once the file is open and its page
           count is known; a long document is refused whole, not trimmed. */
        const limits = LPS.Gate.limits();
        if (state.pages.length + source.pageCount > limits.pages) {
          LPS.Doc.destroy(source);
          toast(t('pro.locked.pages', { n: limits.pages }), 'warn');
          openLicense();
          break;
        }
        const images = [...state.sources.values()].filter((item) => item.kind === 'image').length;
        if (source.kind === 'image' && images + 1 > limits.images) {
          LPS.Doc.destroy(source);
          toast(t('pro.locked.images'), 'warn');
          openLicense();
          break;
        }
        addSource(source);
        added += 1;
      } catch (error) {
        const reason = error && error.reason;
        if (reason === 'encrypted') toast(t('toast.encrypted', { name: file.name }), 'warn');
        else if (reason === 'unsupported') toast(t('toast.unsupported', { name: file.name }), 'warn');
        else if (reason === 'image') toast(t('error.image'), 'warn');
        else toast(t('toast.corrupt', { name: file.name }), 'warn');
      }
    }
    if (added) {
      state.history.push(before);
      if (state.history.length > CFG.limits.maxUndo) state.history.shift();
      state.future.length = 0;
      toast(t('toast.filesAdded', { n: added }));
      renderAll();
    }
  }

  function addSource(source) {
    state.sources.set(source.id, source);
    const pages = [];
    for (let index = 0; index < source.pageCount; index += 1) {
      const meta = source.pages[index];
      pages.push({
        uid: LPS.Pages.nextUid('p'),
        sourceId: source.id,
        index,
        rotation: LPS.Pages.normalizeRotation(meta.rotate || 0),
        width: meta.width,
        height: meta.height,
      });
    }
    state.pages = state.pages.concat(pages);
    if (!state.activeUid && pages.length) state.activeUid = pages[0].uid;
    state.exportScope = state.exportScope === 'selected' && !state.selection.size ? 'all' : state.exportScope;
  }

  function removeSource(sourceId, quiet) {
    const source = state.sources.get(sourceId);
    if (!source) return;
    const removed = state.pages.filter((page) => page.sourceId === sourceId);
    state.pages = state.pages.filter((page) => page.sourceId !== sourceId);
    for (const page of removed) {
      state.selection.delete(page.uid);
      delete state.placements[page.uid];
    }
    if (removed.some((page) => page.uid === state.activeUid)) {
      state.activeUid = state.pages.length ? state.pages[0].uid : null;
    }
    state.sources.delete(sourceId);
    LPS.Doc.destroy(source);
    LPS.Export.forgetSource(source);
    for (const key of [...thumbCache.keys()]) {
      if (removed.some((page) => key.startsWith(`${page.uid}:`))) thumbCache.delete(key);
    }
    if (!quiet) renderAll();
  }

  function moveSourceBy(sourceId, direction) {
    const firstIndex = state.pages.findIndex((page) => page.sourceId === sourceId);
    if (firstIndex < 0) return;
    const block = state.pages.filter((page) => page.sourceId === sourceId);
    if (direction < 0) {
      if (firstIndex === 0) return;
      pushHistory();
      state.pages = LPS.Pages.moveSource(state.pages, sourceId, firstIndex - 1);
    } else {
      const lastIndex = firstIndex + block.length;
      if (lastIndex >= state.pages.length) return;
      pushHistory();
      state.pages = LPS.Pages.moveSource(state.pages, sourceId, lastIndex + 1);
    }
    renderAll();
  }

  function renderFilesPanel() {
    const list = byId('fileList');
    if (!list) return;
    list.innerHTML = '';
    const seen = [];
    for (const page of state.pages) {
      if (!seen.includes(page.sourceId)) seen.push(page.sourceId);
    }
    byId('fileCount').textContent = String(seen.length);
    for (const sourceId of seen) {
      const source = state.sources.get(sourceId);
      if (!source) continue;
      const item = document.createElement('li');
      item.className = 'file';
      item.dataset.source = source.id;
      const kindLabel = source.kind === 'pdf' ? t('merge.kind.pdf') : t('merge.kind.image');
      item.innerHTML = `
        <span class="file__glyph">${source.kind === 'pdf'
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h7l5 5v13H6z"/><path d="M13 3v5h5"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="m6.5 16 4-4.5 3 3.2 2-2.3 2 3.6"/><circle cx="9" cy="9" r="1.2"/></svg>'}</span>
        <span class="file__body">
          <span class="file__name"></span>
          <span class="file__meta"></span>
        </span>
        <span class="file__actions">
          <button class="icon-btn icon-btn--sm" data-act="up" title="${t('merge.moveUp')}" aria-label="${t('merge.moveUp')}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 6-6 6 6"/></svg>
          </button>
          <button class="icon-btn icon-btn--sm" data-act="down" title="${t('merge.moveDown')}" aria-label="${t('merge.moveDown')}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 10 6 6 6-6"/></svg>
          </button>
          <button class="icon-btn icon-btn--sm" data-act="remove" title="${t('action.remove')}" aria-label="${t('action.remove')}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6 6 18"/></svg>
          </button>
        </span>`;
      $('.file__name', item).textContent = source.name;
      $('.file__meta', item).textContent = t('merge.fileMeta', {
        kind: kindLabel,
        pages: tn('stage.pageCount', source.pageCount),
        size: formatBytes(source.size),
      });
      item.addEventListener('click', (event) => {
        const button = event.target.closest('[data-act]');
        if (!button) {
          const first = state.pages.find((page) => page.sourceId === source.id);
          if (first) setActivePage(first.uid);
          return;
        }
        if (button.dataset.act === 'remove') {
          pushHistory();
          removeSource(source.id);
        } else {
          moveSourceBy(source.id, button.dataset.act === 'up' ? -1 : 1);
        }
      });
      list.appendChild(item);
    }
    byId('filesEmpty').hidden = seen.length > 0;
    renderSummary();
  }

  function renderSummary() {
    const node = byId('mergeSummary');
    if (!node) return;
    if (!state.pages.length) {
      node.textContent = '';
      return;
    }
    node.textContent = t('merge.summary', {
      files: tn('stage.files', state.sources.size),
      pages: tn('stage.pages', state.pages.length),
      size: formatBytes(totalSize()),
    });
  }

  /* ------------------------------------------------------------------------ */
  /* rail                                                                     */
  /* ------------------------------------------------------------------------ */

  function renderRailCount() {
    const node = byId('railCount');
    if (!node) return;
    if (!state.pages.length) {
      node.textContent = '';
      return;
    }
    node.textContent = `${t('stage.pageOf', { n: Math.max(1, state.pages.findIndex((p) => p.uid === state.activeUid) + 1), total: state.pages.length })} · ${tn('stage.files', state.sources.size)}`;
  }

  function renderRail() {
    const strip = byId('railStrip');
    if (!strip) return;
    const empty = state.pages.length === 0;
    byId('rail').hidden = empty;
    for (const id of ['btnRailAll', 'btnRailNone', 'btnRailRotateLeft', 'btnRailRotateRight', 'btnRailDelete']) {
      byId(id).disabled = empty;
    }
    strip.innerHTML = '';
    state.thumbToken += 1;
    const token = state.thumbToken;
    state.pages.forEach((page, index) => {
      const node = document.createElement('div');
      node.className = 'thumb';
      node.setAttribute('role', 'button');
      node.tabIndex = 0;
      node.dataset.uid = page.uid;
      node.setAttribute('aria-current', String(page.uid === state.activeUid));
      node.dataset.selected = String(state.selection.has(page.uid));
      const rotation = LPS.Pages.normalizeRotation(page.rotation);
      node.innerHTML = `
        <span class="thumb__frame">
          <canvas></canvas>
          <span class="thumb__num">${index + 1}</span>
          <span class="thumb__rot"${rotation ? '' : ' hidden'}>${rotation}°</span>
          <span class="thumb__check" role="checkbox" aria-checked="${state.selection.has(page.uid)}" aria-label="Select page ${index + 1}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4.5 4.5L19 7"/></svg>
          </span>
        </span>
        <span class="thumb__caption"></span>`;
      $('.thumb__caption', node).textContent = `${index + 1}. ${sourceOf(page)?.name || ''}`;
      strip.appendChild(node);
      drawThumb(page, $('canvas', node), index, token);
    });
    renderRailCount();
  }

  /** Fit a thumbnail canvas inside its frame, keeping the page's aspect ratio. */
  function fitThumbCanvas(canvas) {
    const ratio = Number(canvas.dataset.aspect) || 0.707;
    const frame = canvas.closest('.thumb__frame');
    const boxW = (frame && frame.clientWidth) || CFG.limits.thumbWidth;
    const boxH = (frame && frame.clientHeight) || CFG.limits.thumbWidth;
    if (!boxW || !boxH) return;
    const width = Math.max(1, Math.min(boxW, boxH * ratio));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${Math.max(1, Math.round(width / ratio))}px`;
  }

  async function drawThumb(page, canvas, index, token) {
    const key = `${page.uid}:${page.rotation}`;
    try {
      let cached = thumbCache.get(key);
      if (!cached) {
        const source = sourceOf(page);
        if (!source) return;
        cached = await LPS.Doc.renderPage(source, page.index, {
          rotation: page.rotation,
          pixelWidth: CFG.limits.thumbWidth * 2,
          maxPixels: 900 * 900,
        });
        thumbCache.set(key, cached);
      }
      if (token !== state.thumbToken && canvas.isConnected) {
        /* a newer render is already on its way for this strip */
      }
      canvas.width = cached.width;
      canvas.height = cached.height;
      const display = LPS.Pages.displaySize(page);
      canvas.dataset.aspect = String(display.width / Math.max(1, display.height));
      fitThumbCanvas(canvas);
      const context = canvas.getContext('2d');
      context.drawImage(cached, 0, 0);
    } catch (error) {
      canvas.width = 2;
      canvas.height = 2;
    }
  }

  function setActivePage(uid) {
    if (!uid || uid === state.activeUid) return;
    state.activeUid = uid;
    state.selectedPlacementId = null;
    renderRail();
    renderStage();
  }

  function toggleSelection(uid) {
    if (state.selection.has(uid)) state.selection.delete(uid);
    else state.selection.add(uid);
    renderSelection();
  }

  function renderSelection() {
    for (const node of $$('#railStrip .thumb')) {
      const selected = state.selection.has(node.dataset.uid);
      node.dataset.selected = String(selected);
      const check = $('.thumb__check', node);
      if (check) check.setAttribute('aria-checked', String(selected));
    }
    const count = state.selection.size;
    const total = state.pages.length;
    byId('selCount').textContent = String(count);
    byId('selChip').hidden = count === 0;
    byId('selChip').textContent = t('stage.selected', { n: count });
    const info = byId('rotateScopeHint');
    if (info) info.textContent = count ? t('organize.selectionInfo', { n: count, total }) : t('organize.rotateAll');
    renderStageChips();
    if (state.exportScope === 'selected') renderStage();
  }

  function renderStageChips() {
    const docChip = byId('docChip');
    const sizeChip = byId('sizeChip');
    if (!docChip) return;
    if (!state.pages.length) {
      docChip.textContent = t('stage.nothing');
      sizeChip.hidden = true;
      return;
    }
    docChip.textContent = `${tn('stage.files', state.sources.size)} · ${tn('stage.pages', state.pages.length)}`;
    sizeChip.hidden = false;
    sizeChip.textContent = formatBytes(totalSize());
  }

  /* ------------------------------------------------------------------------ */
  /* stage                                                                    */
  /* ------------------------------------------------------------------------ */

  const pageScroll = () => byId('pageScroll');

  function fitScale(page) {
    const host = pageScroll();
    const display = LPS.Pages.displaySize(page);
    const availW = Math.max(120, host.clientWidth - 64);
    const availH = Math.max(120, host.clientHeight - 64);
    return Math.min(availW / display.width, availH / display.height);
  }

  function currentScale(page) {
    const display = LPS.Pages.displaySize(page);
    if (state.zoom) return clamp(state.zoom, 0.1, 6);
    return clamp(fitScale(page), 0.05, CFG.limits.previewMaxScale * 2);
  }

  async function buildOps(page, index, list) {
    const ops = [];
    const display = LPS.Pages.displaySize(page);
    const numbers = state.settings.numbers;
    const watermark = state.settings.watermark;
    if (watermark.enabled && isMarked(page, watermark)) {
      ops.push(...await LPS.Stamp.planWatermark(watermark, display.width, display.height));
    }
    if (numbers.enabled && isMarked(page, numbers)) {
      const total = (list || exportPages()).length;
      ops.push(...LPS.Stamp.planNumbers(numbers, display.width, display.height, numbers.start + index, total));
    }
    return ops;
  }

  async function opsForPageFactory(list) {
    return async (page, index) => buildOps(page, index, list);
  }

  async function renderStage() {
    const page = activePage();
    const token = ++state.renderToken;
    if (!page) {
      byId('pageWrap').hidden = true;
      byId('dropZone').hidden = false;
      byId('zoomValue').textContent = '—';
      for (const id of ['btnZoomIn', 'btnZoomOut', 'btnFit']) byId(id).disabled = true;
      renderPlacements(null);
      return;
    }
    for (const id of ['btnZoomIn', 'btnZoomOut', 'btnFit']) byId(id).disabled = false;
    byId('dropZone').hidden = true;
    byId('pageWrap').hidden = false;
    const source = sourceOf(page);
    if (!source) return;
    const display = LPS.Pages.displaySize(page);
    const scale = currentScale(page);
    const dpr = Math.min(2, global.devicePixelRatio || 1);
    const list = exportPages();
    const indexInList = Math.max(0, list.findIndex((item) => item.uid === page.uid));
    const ops = await buildOps(page, indexInList, list);
    if (token !== state.renderToken) return;
    byId('zoomValue').textContent = `${Math.round(scale * 100)}%`;

    const canvas = await LPS.Render.compose({
      page,
      source,
      pixelWidth: Math.round(display.width * scale * dpr),
      ops,
      placements: state.placements[page.uid] || [],
      stamps: state.stamps,
    });
    if (token !== state.renderToken) return;

    const target = byId('pageCanvas');
    target.width = canvas.width;
    target.height = canvas.height;
    target.style.width = `${display.width * scale}px`;
    target.style.height = `${display.height * scale}px`;
    const context = target.getContext('2d');
    context.clearRect(0, 0, target.width, target.height);
    context.drawImage(canvas, 0, 0);
    renderPlacements(page);
    renderRailCount();
  }

  function setZoom(next) {
    const page = activePage();
    if (!page) return;
    state.zoom = clamp(next, 0.1, 4);
    renderStage();
  }

  /* ------------------------------------------------------------------------ */
  /* signature placements                                                     */
  /* ------------------------------------------------------------------------ */

  function placementsOf(pageUid) {
    if (!state.placements[pageUid]) state.placements[pageUid] = [];
    return state.placements[pageUid];
  }

  function renderPlacements(page) {
    const layer = byId('stampLayer');
    if (!layer) return;
    layer.innerHTML = '';
    if (!page) return;
    const display = LPS.Pages.displaySize(page);
    for (const placement of state.placements[page.uid] || []) {
      const stamp = state.stamps.get(placement.stampId);
      if (!stamp) continue;
      const box = LPS.Sign.overlayBox(stamp, placement, display.width, display.height);
      const node = document.createElement('div');
      node.className = 'stamp';
      node.dataset.placement = placement.id;
      node.dataset.selected = String(state.selectedPlacementId === placement.id);
      node.style.left = `${box.left}%`;
      node.style.top = `${box.top}%`;
      node.style.width = `${box.width}%`;
      node.style.height = `${box.height}%`;
      node.innerHTML = `
        <img alt="" src="${stamp.dataUrl}">
        <span class="stamp__handle" aria-hidden="true"></span>
        <button class="stamp__remove" aria-label="${t('sign.deleteStamp')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6 6 18"/></svg>
        </button>`;
      attachPlacementDrag(node, page, placement);
      layer.appendChild(node);
    }
    renderPlacementInfo(page);
  }

  function renderPlacementInfo(page) {
    const node = byId('placementInfo');
    if (!node) return;
    const list = page ? (state.placements[page.uid] || []) : [];
    if (!list.length) {
      node.textContent = '';
      return;
    }
    const index = Math.max(1, state.pages.findIndex((item) => item.uid === page.uid) + 1);
    node.textContent = t('sign.placed', { n: index });
  }

  function attachPlacementDrag(node, page, placement) {
    const display = LPS.Pages.displaySize(page);
    let mode = null;
    let start = null;

    node.addEventListener('pointerdown', (event) => {
      const isRemove = event.target.closest('.stamp__remove');
      if (isRemove) {
        event.stopPropagation();
        pushHistory();
        state.placements[page.uid] = (state.placements[page.uid] || []).filter((item) => item.id !== placement.id);
        state.selectedPlacementId = null;
        renderPlacements(page);
        toast(t('toast.stampDeleted'));
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      mode = event.target.closest('.stamp__handle') ? 'resize' : 'move';
      state.selectedPlacementId = placement.id;
      for (const other of $$('.stamp')) other.dataset.selected = String(other.dataset.placement === placement.id);
      const rect = byId('pageCanvas').getBoundingClientRect();
      start = {
        pointerX: event.clientX,
        pointerY: event.clientY,
        rect,
        nx: placement.nx,
        ny: placement.ny,
        nw: placement.nw,
      };
      node.setPointerCapture?.(event.pointerId);
      node.dataset.dragging = 'true';
    });

    node.addEventListener('pointermove', (event) => {
      if (!mode || !start) return;
      event.preventDefault();
      const dx = (event.clientX - start.pointerX) / Math.max(1, start.rect.width);
      const dy = (event.clientY - start.pointerY) / Math.max(1, start.rect.height);
      if (mode === 'move') {
        placement.nx = clamp(start.nx + dx, -0.2, 1);
        placement.ny = clamp(start.ny + dy, -0.2, 1);
      } else {
        placement.nw = clamp(start.nw + dx, 0.04, 1);
      }
      const stamp = state.stamps.get(placement.stampId);
      if (!stamp) return;
      const box = LPS.Sign.overlayBox(stamp, placement, display.width, display.height);
      node.style.left = `${box.left}%`;
      node.style.top = `${box.top}%`;
      node.style.width = `${box.width}%`;
      node.style.height = `${box.height}%`;
    });

    const finish = (event) => {
      if (!mode) return;
      node.releasePointerCapture?.(event.pointerId);
      node.dataset.dragging = 'false';
      mode = null;
      start = null;
      renderPlacementInfo(page);
    };
    node.addEventListener('pointerup', finish);
    node.addEventListener('pointercancel', finish);
  }

  /* ------------------------------------------------------------------------ */
  /* page operations                                                          */
  /* ------------------------------------------------------------------------ */

  function rotatePages(delta) {
    const targets = state.selection.size ? selectedPages() : (activePage() ? [activePage()] : []);
    if (!targets.length) {
      toast(t('toast.nothingSelected'), 'warn');
      return;
    }
    pushHistory();
    const ids = new Set(targets.map((page) => page.uid));
    state.pages = state.pages.map((page) => (ids.has(page.uid) ? LPS.Pages.rotate(page, delta) : page));
    renderAll();
    toast(t('toast.rotated'));
  }

  function deleteSelected() {
    if (!state.selection.size) {
      toast(t('toast.nothingSelected'), 'warn');
      return;
    }
    pushHistory();
    const count = state.selection.size;
    const removed = new Set(state.selection);
    state.pages = state.pages.filter((page) => !removed.has(page.uid));
    for (const uid of removed) {
      state.selection.delete(uid);
      delete state.placements[uid];
    }
    if (!state.pages.some((page) => page.uid === state.activeUid)) {
      state.activeUid = state.pages.length ? state.pages[0].uid : null;
    }
    renderAll();
    toast(t('toast.pagesDeleted', { n: count }));
  }

  function applyRange() {
    const indices = LPS.Pages.parseRange(byId('rangeInput').value, state.pages.length);
    if (!indices.length) {
      toast(t('toast.rangeEmpty'), 'warn');
      return;
    }
    state.selection = new Set(indices.map((index) => state.pages[index].uid));
    renderSelection();
    renderRail();
    toast(t('toast.rangeApplied', { n: indices.length }));
  }

  /* ------------------------------------------------------------------------ */
  /* exports                                                                  */
  /* ------------------------------------------------------------------------ */

  function defaultName(suffix) {
    const date = new Date().toISOString().slice(0, 10);
    const base = CFG.export.namePattern.replace('{date}', date);
    return suffix ? `${base}-${suffix}` : base;
  }

  function inputSizeFor(pages) {
    const ids = new Set(pages.map((page) => page.sourceId));
    let total = 0;
    for (const id of ids) total += state.sources.get(id)?.size || 0;
    return total;
  }

  async function buildPdf(pages, options = {}) {
    const opsForPage = await opsForPageFactory(pages);
    return LPS.Export.build({
      pages,
      sources: state.sources,
      stamps: state.stamps,
      placements: state.placements,
      raster: Boolean(options.raster),
      quality: options.quality || settings.quality,
      grayscale: Boolean(options.grayscale),
      title: options.title || undefined,
      opsForPage,
      onProgress: options.onProgress,
    });
  }

  async function savePages(pages, filename, options = {}) {
    if (!pages.length) {
      toast(t('error.noPages'), 'warn');
      return null;
    }
    const result = await buildPdf(pages, options);
    const saved = LPS.Export.download(result.bytes, filename);
    return { ...result, ...saved, inputSize: inputSizeFor(pages) };
  }

  async function exportSelected() {
    const pages = selectedPages();
    if (!pages.length) {
      toast(t('toast.nothingSelected'), 'warn');
      return;
    }
    showProgress(t('export.working'), 0.2);
    try {
      const result = await savePages(pages, byId('exportName').value, {
        raster: state.exportRaster,
        quality: settings.quality,
        grayscale: settings.grayscale,
        onProgress: (done, total) => showProgress(t('export.working'), done / total),
      });
      if (result) toast(t('toast.pagesExtracted', { n: pages.length }));
    } catch (error) {
      toast(t('error.export'), 'danger');
    } finally {
      hideProgress();
    }
  }

  /**
   * Split → one zip. Browsers only allow one automatic download per gesture,
   * so six parts delivered as six downloads would silently lose five.
   */
  async function splitAndSave(groups) {
    if (!groups.length) {
      toast(t('toast.rangeEmpty'), 'warn');
      return;
    }
    showProgress(t('export.working'), 0);
    const entries = [];
    try {
      for (let index = 0; index < groups.length; index += 1) {
        /* eslint-disable no-await-in-loop */
        const pages = groups[index].map((i) => state.pages[i]).filter(Boolean);
        if (!pages.length) continue;
        const result = await buildPdf(pages, {});
        entries.push({ name: `${defaultName('part')}-${index + 1}.pdf`, bytes: result.bytes });
        showProgress(t('export.working'), (index + 1) / groups.length);
      }
      if (!entries.length) {
        toast(t('toast.rangeEmpty'), 'warn');
        return;
      }
      const zip = LPS.Zip.create(entries);
      const saved = LPS.Export.download(zip, `${defaultName('split')}.zip`, 'application/zip');
      toast(t('toast.splitDone', { n: entries.length }));
      return saved;
    } catch (error) {
      toast(t('error.export'), 'danger');
      return null;
    } finally {
      hideProgress();
    }
  }

  /* ---- export sheet ------------------------------------------------------ */

  function openExport() {
    if (!state.pages.length) {
      toast(t('error.noPages'), 'warn');
      return;
    }
    byId('exportName').value = defaultName();
    byId('exportScopeAll').textContent = t('export.pagesAll', { n: state.pages.length });
    byId('exportScopeSelected').textContent = t('export.pagesSelected', { n: state.selection.size });
    byId('exportScopeSelected').disabled = state.selection.size === 0;
    if (state.selection.size === 0) state.exportScope = 'all';
    setExportScope(state.exportScope);
    setExportMode(state.exportRaster ? 'flatten' : 'text');
    byId('exportResult').hidden = true;
    openScrim('exportScrim');
    measureExport();
  }

  function setExportScope(scope) {
    state.exportScope = scope;
    for (const button of $$('#exportScopeSeg button')) {
      button.setAttribute('aria-pressed', String(button.dataset.scope === scope));
    }
    renderStage();
    measureExport();
  }

  function setExportMode(mode) {
    const flatten = mode === 'flatten';
    state.exportRaster = flatten;
    for (const button of $$('#exportModeSeg button')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    byId('exportQualityRow').hidden = !flatten;
    byId('exportNote').textContent = flatten ? t('export.mode.flattenNote') : t('export.mode.textNote');
    measureExport();
  }

  const measureExport = debounce(async () => {
    if (byId('exportScrim').hidden) return;
    const pages = exportPages();
    const input = inputSizeFor(pages);
    byId('exportInSize').textContent = formatBytes(input);
    if (!pages.length) {
      byId('exportOutSize').textContent = '—';
      return;
    }
    if (state.exportRaster) {
      const estimate = LPS.Export.estimate(pages, settings.quality, settings.grayscale);
      byId('exportOutSize').textContent = t('export.estimate', { size: formatBytes(estimate) });
      return;
    }
    byId('exportOutSize').textContent = t('export.measuring');
    try {
      const result = await buildPdf(pages, {});
      state.lastBuild = { pages: pages.map((p) => p.uid).join(','), bytes: result.bytes.length, raster: false };
      if (byId('exportScrim').hidden) return;
      byId('exportOutSize').textContent = formatBytes(result.bytes.length);
    } catch (error) {
      if (!byId('exportScrim').hidden) byId('exportOutSize').textContent = '—';
    }
  }, 260);

  async function runExport() {
    const pages = exportPages();
    if (!pages.length) {
      toast(t('export.noSelection'), 'warn');
      return;
    }
    const button = byId('btnExportRun');
    button.disabled = true;
    byId('exportResult').hidden = true;
    showProgress(t('export.working'), 0.05);
    try {
      const result = await savePages(pages, byId('exportName').value, {
        raster: Boolean(state.exportRaster),
        quality: settings.quality,
        grayscale: settings.grayscale,
        onProgress: (done, total) => showProgress(t('export.working'), done / total),
      });
      if (result) {
        const from = result.inputSize;
        const to = result.size;
        const pct = from > 0 ? Math.round((1 - to / from) * 100) : 0;
        const text = to <= from
          ? t('export.done', { from: formatBytes(from), to: formatBytes(to), pct })
          : t('export.grew', { from: formatBytes(from), to: formatBytes(to) });
        const node = byId('exportResult');
        node.textContent = `${t('toast.saved', { name: result.name })} · ${text}`;
        node.hidden = false;
        byId('exportOutSize').textContent = formatBytes(to);
        toast(t('toast.saved', { name: result.name }));
      }
    } catch (error) {
      toast(t('error.export'), 'danger');
    } finally {
      button.disabled = false;
      hideProgress();
    }
  }

  /* ---- compress tab ------------------------------------------------------ */

  async function analyzeCompression() {
    if (!state.pages.length) {
      toast(t('error.noPages'), 'warn');
      return;
    }
    const pages = exportPages();
    const input = inputSizeFor(pages);
    showProgress(t('optimize.analyzing', { n: pages.length }), 0.02);
    try {
      const result = await buildPdf(pages, {
        raster: true,
        quality: settings.quality,
        grayscale: settings.grayscale,
        onProgress: (done, total) => showProgress(t('optimize.analyzing', { n: pages.length }), done / total),
      });
      state.desc = { bytes: result.bytes, input, size: result.bytes.length, pages: pages.map((p) => p.uid).join(',') };
      const after = result.bytes.length;
      const ratio = input > 0 ? after / input : 1;
      byId('optFacts').hidden = false;
      byId('optBefore').textContent = formatBytes(input);
      byId('optAfter').textContent = formatBytes(after);
      /* A negative saving is not a saving: say nothing and explain below. */
      byId('optSaving').textContent = input > 0 && after <= input
        ? i18n.percent((1 - ratio) * 100, { decimals: 0 })
        : '—';
      const bar = byId('optBar');
      bar.dataset.tone = ratio <= 0.8 ? 'ok' : ratio <= 1 ? 'warn' : 'danger';
      bar.firstElementChild.style.width = `${Math.round(clamp(ratio, 0.02, 1) * 100)}%`;
      const note = byId('optNote');
      note.textContent = after > input ? t('optimize.larger') : t('optimize.quality.note', {
        dpi: LPS.Export.qualityPreset(settings.quality).dpi,
        q: Math.round(LPS.Export.qualityPreset(settings.quality).jpeg * 100),
      });
    } catch (error) {
      toast(t('error.export'), 'danger');
    } finally {
      hideProgress();
    }
  }

  function saveCompressed() {
    if (!state.desc.bytes) {
      toast(t('optimize.analyzeFirst'), 'warn');
      return;
    }
    const saved = LPS.Export.download(state.desc.bytes, defaultName('compressed'));
    toast(t('toast.saved', { name: saved.name }));
  }

  /* ------------------------------------------------------------------------ */
  /* mark panel                                                               */
  /* ------------------------------------------------------------------------ */

  function swatchButton(color, active, label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'swatch';
    button.style.background = color;
    button.dataset.color = color;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', label || color);
    if (/^#f/i.test(color)) button.dataset.light = 'true';
    return button;
  }

  function renderSwatches() {
    const wm = byId('wmColors');
    wm.innerHTML = '';
    const colors = CFG.watermark.colors.slice();
    if (!colors.includes(settings.watermark.color)) colors.push(settings.watermark.color);
    for (const color of colors) {
      wm.appendChild(swatchButton(color, color === settings.watermark.color, color));
    }
    const custom = document.createElement('input');
    custom.type = 'color';
    custom.className = 'swatch';
    custom.value = settings.watermark.color;
    custom.setAttribute('aria-label', t('mark.watermark.color'));
    custom.style.padding = '0';
    custom.dataset.custom = 'wm';
    wm.appendChild(custom);

    const num = byId('numColors');
    num.innerHTML = '';
    const numColors = ['#3b4250', '#111827', '#6b7280', '#b91c1c'];
    if (!numColors.includes(settings.numbers.color)) numColors.push(settings.numbers.color);
    for (const color of numColors) {
      num.appendChild(swatchButton(color, color === settings.numbers.color, color));
    }

    const pen = byId('penColors');
    pen.innerHTML = '';
    for (const color of CFG.sign.penColors) {
      pen.appendChild(swatchButton(color, color === settings.sign.penColor, color));
    }
  }

  function renderMarkPanel() {
    if (!byId('wmText')) return;
    const wm = settings.watermark;
    const nums = settings.numbers;
    byId('wmSwitch').setAttribute('aria-checked', String(Boolean(wm.enabled)));
    byId('numSwitch').setAttribute('aria-checked', String(Boolean(nums.enabled)));
    byId('wmText').value = wm.text;
    byId('wmOpacity').value = String(wm.opacity);
    byId('wmOpacityOut').textContent = `${wm.opacity}%`;
    byId('wmRotate').value = String(wm.rotate);
    byId('wmRotateOut').textContent = `${wm.rotate}°`;
    byId('wmSize').value = String(wm.size);
    byId('wmSizeOut').textContent = `${wm.size}%`;
    byId('wmTile').setAttribute('aria-checked', String(Boolean(wm.tile)));
    byId('wmBody').hidden = !wm.enabled;
    byId('numBody').hidden = !nums.enabled;

    for (const button of $$('#wmPosSeg button')) {
      button.setAttribute('aria-pressed', String(button.dataset.position === wm.position));
      const glyph = {
        tl: '◤', tc: '▲', tr: '◥', ml: '◀', mc: '●', mr: '▶', bl: '◣', bc: '▼', br: '◢',
      }[button.dataset.position];
      button.textContent = glyph;
    }
    for (const button of $$('#wmScopeSeg button')) {
      button.setAttribute('aria-pressed', String(button.dataset.scope === wm.scope));
    }
    for (const button of $$('#numScopeSeg button')) {
      button.setAttribute('aria-pressed', String(button.dataset.scope === nums.scope));
    }
    for (const button of $$('#numFormatSeg button')) {
      button.setAttribute('aria-pressed', String(button.dataset.format === nums.format));
    }
    for (const button of $$('#numPosSeg button')) {
      button.setAttribute('aria-pressed', String(button.dataset.position === nums.position));
    }
    byId('numStart').value = String(nums.start);
    byId('numSize').value = String(nums.size);
    byId('numMargin').value = String(nums.margin);

    const presets = byId('wmPresets');
    if (!presets.childElementCount) {
      for (const text of CFG.watermark.presetTexts) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip-add';
        chip.dataset.preset = text;
        chip.textContent = text;
        presets.appendChild(chip);
      }
    }
    renderSwatches();
    renderProPills();
  }

  function renderProPills() {
    for (const pill of $$('[data-pro-pill]')) {
      const capability = pill.dataset.proPill;
      pill.dataset.unlocked = String(LPS.Gate.can(capability));
    }
  }

  function renderQualityLists() {
    const note = LPS.Export.qualityPreset(settings.quality);
    for (const id of ['qualityList', 'exportQualityList']) {
      const host = byId(id);
      if (!host) continue;
      host.innerHTML = '';
      for (const preset of CFG.quality) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quality';
        button.dataset.quality = preset.id;
        button.setAttribute('aria-pressed', String(preset.id === settings.quality));
        button.innerHTML = `<span class="quality__name">${t(preset.labelKey)}</span>
          <span class="quality__meta">${preset.dpi} dpi · ${Math.round(preset.jpeg * 100)}%</span>`;
        host.appendChild(button);
      }
    }
    const hint = byId('qualityNote');
    if (hint) hint.textContent = t('optimize.quality.note', { dpi: note.dpi, q: Math.round(note.jpeg * 100) });
    const gray = byId('graySwitch');
    if (gray) gray.setAttribute('aria-checked', String(Boolean(settings.grayscale)));
    const exportGray = byId('exportGray');
    if (exportGray) exportGray.setAttribute('aria-checked', String(Boolean(settings.grayscale)));
  }

  const persistSettings = debounce(() => LPS.Store.saveSettings(settings), 180);

  const refreshStageSoon = debounce(() => renderStage(), 140);

  /* ------------------------------------------------------------------------ */
  /* sign panel                                                               */
  /* ------------------------------------------------------------------------ */

  let pad = null;

  function renderSignPanel() {
    if (!byId('stampTray')) return;
    byId('penWidth').value = String(settings.sign.penWidth);
    byId('penWidthOut').textContent = Number(settings.sign.penWidth).toFixed(1);
    byId('stampCount').textContent = String(state.stamps.size);
    const tray = byId('stampTray');
    tray.innerHTML = '';
    for (const stamp of state.stamps.values()) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'stamp-tile';
      tile.dataset.stamp = stamp.id;
      tile.setAttribute('aria-pressed', String(state.activeStampId === stamp.id));
      tile.innerHTML = `<span class="stamp-tile__badge">${stamp.kind === 'upload' ? 'IMG' : 'INK'}</span>
        <img alt="" src="${stamp.dataUrl}">
        <span class="stamp-tile__del" role="button" aria-label="${t('sign.deleteStamp')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6 6 18"/></svg>
        </span>`;
      tile.addEventListener('click', (event) => {
        if (event.target.closest('.stamp-tile__del')) {
          removeStamp(stamp.id);
          return;
        }
        placeStamp(stamp.id);
      });
      tray.appendChild(tile);
    }
    byId('stampEmpty').hidden = state.stamps.size > 0;
    byId('whiteSwitch').setAttribute('aria-checked', String(state.white !== false));
    renderProPills();
  }

  function addStamp(stamp) {
    state.stamps.set(stamp.id, stamp);
    state.activeStampId = stamp.id;
    if (state.stamps.size > CFG.limits.maxStamps) {
      const oldest = state.stamps.keys().next().value;
      state.stamps.delete(oldest);
    }
    renderSignPanel();
    return stamp;
  }

  function removeStamp(stampId) {
    pushHistory();
    state.stamps.delete(stampId);
    for (const [uid, list] of Object.entries(state.placements)) {
      state.placements[uid] = list.filter((placement) => placement.stampId !== stampId);
    }
    if (state.activeStampId === stampId) state.activeStampId = state.stamps.keys().next().value || null;
    renderSignPanel();
    renderStage();
  }

  function placeStamp(stampId) {
    const stamp = state.stamps.get(stampId);
    if (!stamp) return;
    const page = activePage();
    if (!page) {
      toast(t('sign.noPage'), 'warn');
      return;
    }
    const list = placementsOf(page.uid);
    if (list.length >= CFG.limits.maxPlacementsPerPage) {
      toast(t('sign.limit', { n: CFG.limits.maxPlacementsPerPage }), 'warn');
      return;
    }
    pushHistory();
    const display = LPS.Pages.displaySize(page);
    const placement = LPS.Sign.createPlacement(stamp, display.width, display.height, list.length);
    list.push(placement);
    state.activeStampId = stamp.id;
    state.selectedPlacementId = placement.id;
    renderSignPanel();
    renderPlacements(page);
    toast(t('toast.stampAdded'));
  }

  function applyStampToAll() {
    const page = activePage();
    if (!page) return;
    const list = state.placements[page.uid] || [];
    if (!list.length) {
      toast(t('sign.none'), 'warn');
      return;
    }
    pushHistory();
    for (const other of state.pages) {
      if (other.uid === page.uid) continue;
      const clones = list.map((placement) => ({ ...placement, id: LPS.Pages.nextUid('pl') }));
      state.placements[other.uid] = (state.placements[other.uid] || []).concat(clones);
    }
    renderStage();
    toast(t('toast.appliedAll'));
  }

  function deleteSelectedPlacement() {
    const page = activePage();
    if (!page || !state.selectedPlacementId) return;
    pushHistory();
    state.placements[page.uid] = (state.placements[page.uid] || [])
      .filter((placement) => placement.id !== state.selectedPlacementId);
    state.selectedPlacementId = null;
    renderPlacements(page);
  }

  /* ------------------------------------------------------------------------ */
  /* license                                                                  */
  /* ------------------------------------------------------------------------ */

  function licenseStatusText(stateValue) {
    return t(`license.status.${stateValue.status || 'none'}`);
  }

  function renderLicense() {
    if (!byId('licensePlan')) return;
    const gate = LPS.Gate;
    const license = gate.state || {};
    byId('licensePlan').textContent = gate.isPro ? t('license.pro') : t('license.free');
    byId('licenseBadge').textContent = gate.isPro ? t('license.badge.pro') : t('license.badge.free');
    byId('licenseBadge').classList.toggle('badge--pro', gate.isPro);
    const meta = [];
    meta.push(licenseStatusText(license));
    if (license.keyMasked) meta.push(license.keyMasked);
    if (license.status === 'grace' && license.graceDaysLeft) meta.push(t('license.grace', { days: license.graceDaysLeft }));
    if (license.checkedAt) meta.push(t('license.checked', { when: i18n.relative(license.checkedAt) }));
    byId('licenseMeta').textContent = meta.filter(Boolean).join(' · ');
    byId('btnDeactivate').hidden = !license.keyMasked;
    byId('proBadge').hidden = !gate.isPro;

    const buy = byId('btnBuy');
    buy.href = CFG.store.buyUrl;
    buy.textContent = t('license.buy', { price: CFG.store.priceLabel });
    buy.hidden = gate.isPro;
    buy.title = t('license.buyNote', { note: CFG.store.priceNote });

    const bundle = byId('licenseBundle');
    bundle.href = CFG.store.bundleUrl;
    bundle.hidden = gate.isPro;

    const features = byId('licenseFeatures');
    const limits = gate.limits();
    features.innerHTML = '';
    for (const [key, vars] of [
      ['license.feature.files', { files: CFG.limits.freeFiles }],
      ['license.feature.pages', { pages: CFG.limits.freePages }],
      ['license.feature.mark', {}],
      ['license.feature.sign', {}],
      ['license.feature.flatten', {}],
      ['license.feature.images', {}],
    ]) {
      const item = document.createElement('li');
      item.innerHTML = '<span class="feature-list__dot"></span><span></span>';
      item.lastElementChild.textContent = t(key, vars);
      features.appendChild(item);
    }
    renderProStrip();
    renderProPills();
  }

  function renderProStrip() {
    const gate = LPS.Gate;
    const limits = gate.limits();
    byId('proTitle').textContent = gate.isPro ? t('pro.title.pro') : t('pro.title');
    byId('proText').textContent = gate.isPro
      ? t('pro.text.pro')
      : t('pro.text', { files: limits.files, pages: limits.pages });
    byId('proUsp').hidden = gate.isPro;
    byId('btnUpgrade').textContent = t('pro.cta');
  }

  function openLicense() {
    byId('licenseError').textContent = '';
    renderLicense();
    openScrim('licenseScrim');
  }

  async function activateLicense() {
    const key = byId('licenseKey').value;
    const button = byId('btnActivate');
    const errorNode = byId('licenseError');
    errorNode.textContent = '';
    button.disabled = true;
    button.textContent = t('license.activating');
    try {
      const license = await LPS.Gate.activate(key);
      if (license.pro) {
        byId('licenseKey').value = '';
        toast(t('license.pro.thanks'));
        renderAll();
      } else {
        const code = license.error || 'invalid';
        errorNode.textContent = t(`license.error.${code}`, {}) || t('license.status.invalid');
        if (errorNode.textContent === `license.error.${code}`) errorNode.textContent = t('license.status.invalid');
        renderLicense();
      }
    } catch (error) {
      errorNode.textContent = t('license.error.network');
    } finally {
      button.disabled = false;
      button.textContent = t('license.activate');
    }
  }

  async function deactivateLicense() {
    await LPS.Gate.deactivate();
    renderAll();
    toast(t('license.status.none'));
  }

  /* ------------------------------------------------------------------------ */
  /* scrims                                                                   */
  /* ------------------------------------------------------------------------ */

  function openScrim(id) {
    const node = byId(id);
    if (!node) return;
    node.hidden = false;
    const focusable = node.querySelector('input, button, a');
    if (focusable) setTimeout(() => focusable.focus({ preventScroll: true }), 30);
  }

  function closeScrim(id) {
    const node = byId(id);
    if (node) node.hidden = true;
  }

  /* ------------------------------------------------------------------------ */
  /* undo                                                                     */
  /* ------------------------------------------------------------------------ */

  function snapshot() {
    return {
      pages: state.pages.map((page) => ({ ...page })),
      selection: [...state.selection],
      placements: JSON.parse(JSON.stringify(state.placements)),
      activeUid: state.activeUid,
      stamps: [...state.stamps.keys()],
    };
  }

  function pushHistory() {
    state.history.push(snapshot());
    if (state.history.length > CFG.limits.maxUndo) state.history.shift();
    state.future.length = 0;
    state.desc = {};
    renderHistoryButtons();
  }

  function restore(entry) {
    if (!entry) return;
    state.pages = entry.pages.map((page) => ({ ...page }));
    state.selection = new Set(entry.selection);
    state.placements = JSON.parse(JSON.stringify(entry.placements));
    state.activeUid = entry.activeUid;
    for (const key of [...thumbCache.keys()]) {
      const uid = key.split(':')[0];
      if (!state.pages.some((page) => page.uid === uid)) thumbCache.delete(key);
    }
    if (!state.pages.some((page) => page.uid === state.activeUid)) {
      state.activeUid = state.pages.length ? state.pages[0].uid : null;
    }
    for (const source of [...state.sources.keys()]) {
      if (!state.pages.some((page) => page.sourceId === source)) removeSource(source, true);
    }
    renderAll();
  }

  function undo() {
    if (!state.history.length) return;
    state.future.push(snapshot());
    restore(state.history.pop());
    renderHistoryButtons();
    toast(t('toast.undo'));
  }

  function redo() {
    if (!state.future.length) return;
    state.history.push(snapshot());
    restore(state.future.pop());
    renderHistoryButtons();
    toast(t('toast.redo'));
  }

  function renderHistoryButtons() {
    byId('btnUndo').disabled = state.history.length === 0;
    byId('btnRedo').disabled = state.future.length === 0;
  }

  /* ------------------------------------------------------------------------ */
  /* render everything                                                        */
  /* ------------------------------------------------------------------------ */

  function renderAll() {
    byId('exportScopeSelected').textContent = t('export.pagesSelected', { n: state.selection.size });
    renderFilesPanel();
    renderRail();
    renderSelection();
    renderStageChips();
    renderMarkPanel();
    renderSignPanel();
    renderQualityLists();
    renderLicense();
    renderHistoryButtons();
    if (byId('exportScrim').hidden === false) measureExport();
    renderStage();
  }

  /* ------------------------------------------------------------------------ */
  /* events                                                                   */
  /* ------------------------------------------------------------------------ */

  function bindModebar() {
    for (const tab of $$('.modebar__tab')) {
      tab.addEventListener('click', () => setMode(tab.dataset.mode));
      tab.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setMode(tab.dataset.mode);
        }
      });
    }
  }

  function bindFiles() {
    const pick = () => byId('filePicker').click();
    byId('btnPickFiles').addEventListener('click', pick);
    byId('btnAddFiles').addEventListener('click', pick);
    byId('btnDropPick').addEventListener('click', pick);
    byId('btnSample').addEventListener('click', () => loadSamples());
    byId('filePicker').addEventListener('change', async (event) => {
      const files = Array.prototype.slice.call(event.target.files || []);
      event.target.value = '';
      await handleFiles(files);
    });

    const dropZone = byId('dropZone');
    const addCard = byId('mergeAddCard');
    let depth = 0;
    for (const type of ['dragenter', 'dragover']) {
      global.addEventListener(type, (event) => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        depth += type === 'dragenter' ? 1 : 0;
        dropZone.dataset.over = 'true';
        addCard.dataset.over = 'true';
      });
    }
    global.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) {
        dropZone.dataset.over = 'false';
        addCard.dataset.over = 'false';
      }
    });
    global.addEventListener('drop', async (event) => {
      event.preventDefault();
      depth = 0;
      dropZone.dataset.over = 'false';
      addCard.dataset.over = 'false';
      if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length) {
        await handleFiles(event.dataTransfer.files);
      }
    });
  }

  function bindRail() {
    const strip = byId('railStrip');
    let drag = null;

    strip.addEventListener('pointerdown', (event) => {
      const thumb = event.target.closest('.thumb');
      if (!thumb) return;
      drag = { uid: thumb.dataset.uid, startX: event.clientX, startY: event.clientY, moved: false, node: thumb, target: null };
    });

    strip.addEventListener('pointermove', (event) => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
      drag.moved = true;
      drag.node.dataset.dragging = 'true';
      for (const node of $$('.thumb', strip)) node.classList.remove('thumb--drop-before', 'thumb--drop-after');
      const hovered = document.elementFromPoint(event.clientX, event.clientY)?.closest('.thumb');
      if (hovered && hovered !== drag.node) {
        const rect = hovered.getBoundingClientRect();
        const after = event.clientX > rect.left + rect.width / 2;
        hovered.classList.add(after ? 'thumb--drop-after' : 'thumb--drop-before');
        drag.target = { uid: hovered.dataset.uid, after };
      } else {
        drag.target = null;
      }
    });

    strip.addEventListener('pointerup', (event) => {
      if (!drag) return;
      const current = drag;
      drag = null;
      current.node.dataset.dragging = 'false';
      for (const node of $$('.thumb', strip)) node.classList.remove('thumb--drop-before', 'thumb--drop-after');
      if (current.moved) {
        if (current.target) {
          const from = state.pages.findIndex((page) => page.uid === current.uid);
          let targetIndex = state.pages.findIndex((page) => page.uid === current.target.uid);
          if (from >= 0 && targetIndex >= 0) {
            if (current.target.after) targetIndex += 1;
            if (targetIndex > from) targetIndex -= 1;
            if (targetIndex !== from) {
              pushHistory();
              state.pages = LPS.Pages.move(state.pages, current.uid, targetIndex);
              renderAll();
            }
          }
        }
        return;
      }
      const thumb = event.target.closest('.thumb') || current.node;
      if (!thumb) return;
      if (event.target.closest('.thumb__check')) toggleSelection(thumb.dataset.uid);
      else setActivePage(thumb.dataset.uid);
    });

    strip.addEventListener('pointercancel', () => {
      if (!drag) return;
      drag.node.dataset.dragging = 'false';
      drag = null;
    });

    strip.addEventListener('keydown', (event) => {
      const thumb = event.target.closest('.thumb');
      if (!thumb) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setActivePage(thumb.dataset.uid);
      }
      if (event.key === 'x' || event.key === 'X') {
        event.preventDefault();
        toggleSelection(thumb.dataset.uid);
      }
    });
  }

  function bindOrganize() {
    byId('btnSelAll').addEventListener('click', () => {
      state.selection = new Set(state.pages.map((page) => page.uid));
      renderSelection();
      renderRail();
    });
    byId('btnRailAll').addEventListener('click', () => {
      state.selection = new Set(state.pages.map((page) => page.uid));
      renderSelection();
      renderRail();
    });
    byId('btnSelNone').addEventListener('click', () => {
      state.selection.clear();
      renderSelection();
      renderRail();
    });
    byId('btnRailNone').addEventListener('click', () => {
      state.selection.clear();
      renderSelection();
      renderRail();
    });
    byId('btnSelInvert').addEventListener('click', () => {
      const next = new Set();
      for (const page of state.pages) if (!state.selection.has(page.uid)) next.add(page.uid);
      state.selection = next;
      renderSelection();
      renderRail();
    });
    byId('btnRangeApply').addEventListener('click', applyRange);
    byId('rangeInput').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        applyRange();
      }
    });
    for (const button of $$('#rotateSeg button')) {
      button.addEventListener('click', () => rotatePages(Number(button.dataset.rotate)));
    }
    byId('btnRailRotateLeft').addEventListener('click', () => rotatePages(-90));
    byId('btnRailRotateRight').addEventListener('click', () => rotatePages(90));
    byId('btnDeletePages').addEventListener('click', deleteSelected);
    byId('btnRailDelete').addEventListener('click', deleteSelected);
    byId('btnExtractPages').addEventListener('click', exportSelected);
    byId('btnSplit').addEventListener('click', () => {
      const groups = LPS.Pages.splitRanges(byId('splitInput').value, state.pages.length);
      splitAndSave(groups);
    });
    byId('btnSplitEvery').addEventListener('click', () => {
      const size = Number(byId('splitEvery').value) || 1;
      splitAndSave(LPS.Pages.chunk(state.pages.length, size));
    });
  }

  function bindMark() {
    const toggles = [
      ['wmSwitch', 'watermark', 'pro.locked.watermark'],
      ['numSwitch', 'numbers', 'pro.locked.numbers'],
    ];
    for (const [id, key, lockKey] of toggles) {
      byId(id).addEventListener('click', () => {
        const next = !settings[key].enabled;
        if (next && !LPS.Gate.can(key === 'watermark' ? 'watermark' : 'numbers')) {
          toast(t(lockKey), 'warn');
          openLicense();
          return;
        }
        settings[key].enabled = next;
        persistSettings();
        renderMarkPanel();
        renderStage();
      });
    }

    byId('wmText').addEventListener('input', (event) => {
      settings.watermark.text = event.target.value;
      persistSettings();
      refreshStageSoon();
    });
    byId('wmPresets').addEventListener('click', (event) => {
      const chip = event.target.closest('[data-preset]');
      if (!chip) return;
      settings.watermark.text = chip.dataset.preset;
      byId('wmText').value = settings.watermark.text;
      persistSettings();
      renderStage();
    });
    byId('wmOpacity').addEventListener('input', (event) => {
      settings.watermark.opacity = Number(event.target.value);
      byId('wmOpacityOut').textContent = `${settings.watermark.opacity}%`;
      persistSettings();
      refreshStageSoon();
    });
    byId('wmRotate').addEventListener('input', (event) => {
      settings.watermark.rotate = Number(event.target.value);
      byId('wmRotateOut').textContent = `${settings.watermark.rotate}°`;
      persistSettings();
      refreshStageSoon();
    });
    byId('wmSize').addEventListener('input', (event) => {
      settings.watermark.size = Number(event.target.value);
      byId('wmSizeOut').textContent = `${settings.watermark.size}%`;
      persistSettings();
      refreshStageSoon();
    });
    byId('wmTile').addEventListener('click', () => {
      settings.watermark.tile = !settings.watermark.tile;
      byId('wmTile').setAttribute('aria-checked', String(settings.watermark.tile));
      persistSettings();
      renderStage();
    });
    byId('wmColors').addEventListener('input', handleColorInput);
    byId('wmColors').addEventListener('click', handleColorInput);
    byId('numColors').addEventListener('input', handleColorInput);
    byId('numColors').addEventListener('click', handleColorInput);
    byId('penColors').addEventListener('click', handleColorInput);
    byId('wmPosSeg').addEventListener('click', (event) => {
      const button = event.target.closest('[data-position]');
      if (!button) return;
      settings.watermark.position = button.dataset.position;
      renderMarkPanel();
      renderStage();
    });
    byId('wmScopeSeg').addEventListener('click', (event) => {
      const button = event.target.closest('[data-scope]');
      if (!button) return;
      settings.watermark.scope = button.dataset.scope;
      persistSettings();
      renderMarkPanel();
      renderStage();
    });
    byId('numScopeSeg').addEventListener('click', (event) => {
      const button = event.target.closest('[data-scope]');
      if (!button) return;
      settings.numbers.scope = button.dataset.scope;
      persistSettings();
      renderMarkPanel();
      renderStage();
    });
    byId('numFormatSeg').addEventListener('click', (event) => {
      const button = event.target.closest('[data-format]');
      if (!button) return;
      settings.numbers.format = button.dataset.format;
      persistSettings();
      renderMarkPanel();
      renderStage();
    });
    byId('numPosSeg').addEventListener('click', (event) => {
      const button = event.target.closest('[data-position]');
      if (!button) return;
      settings.numbers.position = button.dataset.position;
      persistSettings();
      renderMarkPanel();
      renderStage();
    });
    for (const [id, key, min, max] of [
      ['numStart', 'start', 0, 9999],
      ['numSize', 'size', 5, 48],
      ['numMargin', 'margin', 4, 160],
    ]) {
      byId(id).addEventListener('input', (event) => {
        const value = Number(event.target.value);
        if (!Number.isFinite(value)) return;
        settings.numbers[key] = clamp(Math.round(value), min, max);
        persistSettings();
        refreshStageSoon();
      });
    }
  }

  function handleColorInput(event) {
    const target = event.target.closest('[data-color], [data-custom]');
    if (!target) return;
    const isWatermark = Boolean(target.closest('#wmColors'));
    if (target.dataset.custom) {
      const value = target.value;
      if (isWatermark) settings.watermark.color = value;
      else settings.watermark.color = value;
    } else if (target.dataset.color) {
      if (isWatermark) settings.watermark.color = target.dataset.color;
      else if (target.closest('#numColors')) settings.numbers.color = target.dataset.color;
      else if (target.closest('#penColors')) {
        settings.sign.penColor = target.dataset.color;
        if (pad) pad.setPen(undefined, settings.sign.penColor);
      }
    }
    persistSettings();
    renderSwatches();
    if (pad) pad.setPen(undefined, settings.sign.penColor);
    renderStage();
  }

  function bindSign() {
    pad = new LPS.Sign.Pad(byId('signPad'), {
      width: settings.sign.penWidth,
      color: settings.sign.penColor,
    });
    byId('penWidth').addEventListener('input', (event) => {
      settings.sign.penWidth = Number(event.target.value);
      byId('penWidthOut').textContent = Number(settings.sign.penWidth).toFixed(1);
      pad.setPen(settings.sign.penWidth, settings.sign.penColor);
      persistSettings();
    });
    byId('btnPadUndo').addEventListener('click', () => pad.undo());
    byId('btnPadClear').addEventListener('click', () => pad.clear());
    byId('btnUseSignature').addEventListener('click', () => {
      if (!LPS.Gate.can('sign')) {
        toast(t('pro.locked.sign'), 'warn');
        openLicense();
        return;
      }
      const stamp = pad.toStamp();
      if (!stamp) {
        toast(t('sign.none'), 'warn');
        return;
      }
      addStamp(stamp);
      placeStamp(stamp.id);
    });
    byId('btnUploadStamp').addEventListener('click', () => {
      if (!LPS.Gate.can('sign')) {
        toast(t('pro.locked.sign'), 'warn');
        openLicense();
        return;
      }
      byId('stampPicker').click();
    });
    byId('stampPicker').addEventListener('change', async (event) => {
      const file = event.target.files && event.target.files[0];
      event.target.value = '';
      if (!file) return;
      try {
        const stamp = await LPS.Sign.fromImageFile(file, { removeWhite: state.white !== false });
        addStamp(stamp);
        placeStamp(stamp.id);
      } catch (error) {
        toast(t('error.image'), 'warn');
      }
    });
    byId('whiteSwitch').addEventListener('click', () => {
      state.white = state.white === false;
      byId('whiteSwitch').setAttribute('aria-checked', String(state.white !== false));
    });
    byId('btnApplyAllStamps').addEventListener('click', applyStampToAll);
    byId('btnDeletePlacement').addEventListener('click', deleteSelectedPlacement);
  }

  function bindOptimize() {
    byId('qualityList').addEventListener('click', (event) => {
      const button = event.target.closest('[data-quality]');
      if (!button) return;
      settings.quality = button.dataset.quality;
      state.desc = {};
      persistSettings();
      renderQualityLists();
      byId('optFacts').hidden = true;
    });
    byId('exportQualityList').addEventListener('click', (event) => {
      const button = event.target.closest('[data-quality]');
      if (!button) return;
      settings.quality = button.dataset.quality;
      persistSettings();
      renderQualityLists();
      measureExport();
    });
    byId('graySwitch').addEventListener('click', () => {
      settings.grayscale = !settings.grayscale;
      state.desc = {};
      persistSettings();
      renderQualityLists();
      byId('optFacts').hidden = true;
    });
    byId('exportGray').addEventListener('click', () => {
      settings.grayscale = !settings.grayscale;
      persistSettings();
      renderQualityLists();
      measureExport();
    });
    byId('btnAnalyze').addEventListener('click', () => {
      if (!LPS.Gate.can('raster')) {
        toast(t('pro.locked.flatten'), 'warn');
        openLicense();
        return;
      }
      analyzeCompression();
    });
    byId('btnSaveCompressed').addEventListener('click', () => {
      if (!LPS.Gate.can('raster')) {
        toast(t('pro.locked.flatten'), 'warn');
        openLicense();
        return;
      }
      saveCompressed();
    });
  }

  function bindExport() {
    byId('btnExport').addEventListener('click', openExport);
    byId('btnSaveMerged').addEventListener('click', openExport);
    byId('exportScopeSeg').addEventListener('click', (event) => {
      const button = event.target.closest('[data-scope]');
      if (!button || button.disabled) return;
      setExportScope(button.dataset.scope);
    });
    byId('exportModeSeg').addEventListener('click', (event) => {
      const button = event.target.closest('[data-mode]');
      if (!button) return;
      if (button.dataset.mode === 'flatten' && !LPS.Gate.can('raster')) {
        toast(t('pro.locked.flatten'), 'warn');
        openLicense();
        return;
      }
      setExportMode(button.dataset.mode);
    });
    byId('btnExportRun').addEventListener('click', runExport);
    byId('exportName').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        runExport();
      }
    });
  }

  function bindLicense() {
    byId('btnLicense').addEventListener('click', openLicense);
    byId('btnUpgrade').addEventListener('click', openLicense);
    byId('btnActivate').addEventListener('click', activateLicense);
    byId('licenseKey').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        activateLicense();
      }
    });
    byId('btnDeactivate').addEventListener('click', deactivateLicense);
  }

  function bindChrome() {
    for (const button of $$('[data-close]')) {
      button.addEventListener('click', () => closeScrim(button.dataset.close));
    }
    for (const scrim of $$('.scrim')) {
      scrim.addEventListener('pointerdown', (event) => {
        if (event.target === scrim) closeScrim(scrim.id);
      });
    }
    document.addEventListener('keydown', (event) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable;
      if (event.key === 'Escape') {
        const open = $$('.scrim').find((node) => !node.hidden);
        if (open) closeScrim(open.id);
        else if (state.selectedPlacementId) deleteSelectedPlacement();
        return;
      }
      if (typing) return;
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
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (state.selectedPlacementId) {
          event.preventDefault();
          deleteSelectedPlacement();
        }
      }
    });

    byId('btnUndo').addEventListener('click', undo);
    byId('btnRedo').addEventListener('click', redo);

    byId('btnLang').addEventListener('click', () => {
      i18n.setLocale(i18n.locale === 'ko' ? 'en' : 'ko');
      settings.lang = i18n.locale;
      persistSettings();
      applyStaticStrings();
      renderAll();
    });
    byId('btnTheme').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      settings.theme = next;
      persistSettings();
      renderStage();
    });

    byId('btnZoomIn').addEventListener('click', () => {
      const page = activePage();
      if (page) setZoom(currentScale(page) * 1.25);
    });
    byId('btnZoomOut').addEventListener('click', () => {
      const page = activePage();
      if (page) setZoom(currentScale(page) / 1.25);
    });
    byId('btnFit').addEventListener('click', () => {
      state.zoom = null;
      renderStage();
    });

    byId('btnMobileTools').addEventListener('click', () => setMobile('tools'));
    byId('btnMobileDocument').addEventListener('click', () => setMobile('document'));

    byId('imageModeSeg').addEventListener('click', (event) => {
      const button = event.target.closest('[data-imagemode]');
      if (!button) return;
      settings.imagePageMode = button.dataset.imagemode;
      persistSettings();
      for (const other of $$('#imageModeSeg button')) {
        other.setAttribute('aria-pressed', String(other.dataset.imagemode === settings.imagePageMode));
      }
      for (const source of state.sources.values()) {
        if (source.kind !== 'image') continue;
        const box = LPS.Doc.applyImageMode(source, settings.imagePageMode);
        for (const page of state.pages) {
          if (page.sourceId === source.id) {
            page.width = box.width;
            page.height = box.height;
          }
        }
      }
      thumbCache.clear();
      renderAll();
    });

    let resizeTimer = null;
    global.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.mode === 'sign' && pad) pad.resize();
        for (const canvas of $$('#railStrip canvas')) fitThumbCanvas(canvas);
        renderStage();
      }, 160);
    });
  }

  function setMobile(view) {
    document.getElementById('app').dataset.mobile = view;
    byId('btnMobileTools').setAttribute('aria-pressed', String(view === 'tools'));
    byId('btnMobileDocument').setAttribute('aria-pressed', String(view === 'document'));
    if (view === 'document') setTimeout(() => renderStage(), 30);
    if (view === 'tools' && pad) setTimeout(() => pad.resize(), 30);
  }

  /* ------------------------------------------------------------------------ */
  /* sample documents                                                         */
  /* ------------------------------------------------------------------------ */

  async function loadSamples() {
    const { PDFDocument, StandardFonts, rgb } = global.PDFLib;
    showProgress(t('toast.loading'), 0.2);
    try {
      const makeDoc = async (title, lines, pages) => {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const bold = await doc.embedFont(StandardFonts.HelveticaBold);
        for (let index = 0; index < pages; index += 1) {
          const page = doc.addPage([595.28, 841.89]);
          page.drawText(title, { x: 56, y: 760, size: 22, font: bold, color: rgb(0.09, 0.1, 0.13) });
          page.drawText(`Page ${index + 1} of ${pages}`, { x: 56, y: 736, size: 10, font, color: rgb(0.45, 0.47, 0.51) });
          page.drawLine({ start: { x: 56, y: 724 }, end: { x: 539, y: 724 }, thickness: 1, color: rgb(0.85, 0.86, 0.89) });
          let y = 690;
          for (const line of lines) {
            page.drawText(line, { x: 56, y, size: 11, font, color: rgb(0.16, 0.18, 0.22) });
            y -= 20;
          }
          page.drawRectangle({ x: 56, y: 120, width: 483, height: 90, color: rgb(0.96, 0.97, 0.99) });
          page.drawText('Signature', { x: 72, y: 190, size: 9, font, color: rgb(0.55, 0.57, 0.62) });
          page.drawLine({ start: { x: 72, y: 140 }, end: { x: 300, y: 140 }, thickness: 1, color: rgb(0.75, 0.77, 0.8) });
        }
        return doc.save();
      };

      const contract = await makeDoc('Service Agreement', [
        'This agreement is made between Apex Craft Lab and the client named below.',
        'Scope: design, build and hand over the deliverables listed in Appendix A.',
        'Payment: 50% on signature, 50% on delivery. Invoices are due within 14 days.',
        'Confidentiality: both parties keep the material shared here private.',
        'Termination: either party may end this agreement with 30 days written notice.',
      ], 3);
      const invoice = await makeDoc('Invoice 2026-014', [
        'Billed to: Hanseo Trading Co., 18 Buldang-ro, Cheonan.',
        'Item 1 — Brand identity package ................. 1,200,000 KRW',
        'Item 2 — Landing page build .................... 2,400,000 KRW',
        'Item 3 — Support retainer, 3 months ............. 900,000 KRW',
        'Total due: 4,500,000 KRW · payable within 14 days.',
      ], 2);

      const scan = document.createElement('canvas');
      scan.width = 1000;
      scan.height = 1400;
      const context = scan.getContext('2d');
      context.fillStyle = '#f7f5ef';
      context.fillRect(0, 0, scan.width, scan.height);
      context.fillStyle = '#22262e';
      context.font = 'bold 44px Arial';
      context.fillText('RECEIPT', 70, 110);
      context.font = '28px Arial';
      context.fillStyle = '#4a505c';
      ['Apex Craft Lab', '2026-12-16 14:02', 'Order 88213', '', 'Paper ream       12,000', 'Toner            89,000',
        'Shipping          3,500', '', 'Total           104,500'].forEach((line, index) => {
        context.fillText(line, 70, 200 + index * 46);
      });
      context.strokeStyle = '#b9b2a4';
      context.strokeRect(40, 40, scan.width - 80, scan.height - 80);
      const scanBlob = await new Promise((resolve) => scan.toBlob(resolve, 'image/png'));

      const files = [
        new File([contract], 'sample-contract.pdf', { type: 'application/pdf' }),
        new File([invoice], 'sample-invoice.pdf', { type: 'application/pdf' }),
        new File([scanBlob], 'sample-receipt.png', { type: 'image/png' }),
      ];
      await handleFiles(files);
    } catch (error) {
      toast(t('error.read'), 'warn');
    } finally {
      hideProgress();
    }
  }

  /* ------------------------------------------------------------------------ */
  /* boot                                                                     */
  /* ------------------------------------------------------------------------ */

  function boot() {
    /* Dark first: the studio's screens are built for a dark editing room. The
       toggle is one click away and the choice is remembered. */
    document.documentElement.dataset.theme = settings.theme || 'dark';
    applyStaticStrings();
    bindModebar();
    bindFiles();
    bindRail();
    bindOrganize();
    bindMark();
    bindSign();
    bindOptimize();
    bindExport();
    bindLicense();
    bindChrome();
    for (const button of $$('#imageModeSeg button')) {
      button.setAttribute('aria-pressed', String(button.dataset.imagemode === settings.imagePageMode));
    }
    setMode(state.mode);
    renderHistoryButtons();
    renderLicense();

    LPS.Gate.onChange(() => {
      renderLicense();
      renderMarkPanel();
      renderSignPanel();
    });
    LPS.Gate.init().then(() => renderLicense()).catch(() => renderLicense());

    if (global.PDFJS_WORKER_SOURCE) {
      try {
        LPS.Doc.configureWorker();
      } catch (error) {
        /* the first PDF load will report it */
      }
    }

    state.white = true;
    byId('whiteSwitch').setAttribute('aria-checked', 'true');
  }

  /* The screen keeps a small handle on itself: the console, the QA harness and
     the screenshots all drive the real thing through these functions. */
  global.LPSApp = {
    state,
    setMode,
    renderAll,
    renderStage,
    renderMarkPanel,
    renderSignPanel,
    renderRail,
    savePages,
    openExport,
    openLicense,
    loadSamples,
    handleFiles,
    activateLicense,
    buildPdf,
    settings,
    i18n,
    gate: LPS.Gate,
    pad: () => pad,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);

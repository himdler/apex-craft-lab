/**
 * Local Invoice Studio — application
 * ---------------------------------------------------------------------------
 * One page, one document, two panes. The editor is plain HTML with
 * `data-field` bindings; the paper is re-rendered from the model on every
 * settled change. Typing never re-renders the field it is typing into: the
 * focused element is skipped by `syncFields` and the item list is only rebuilt
 * when the *structure* changes, so the caret never jumps.
 *
 * Everything the app owns lives in `store.state`; everything it shows is a
 * function of that state. That is what makes undo, backup and restore cheap.
 *
 * @module src/app
 */
(function (global) {
  'use strict';

  const IVS = global.IVS;
  const CONFIG = IVS.CONFIG;
  const E = IVS.engine;
  const M = IVS.money;
  const MODEL = IVS.model;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = IVS.templates.esc;

  /* ------------------------------------------------------------------------ */
  /* Boot                                                                     */
  /* ------------------------------------------------------------------------ */

  const store = new IVS.store.Store({ config: CONFIG });
  const persisted = store.load();

  const localeCandidates = [
    persisted.settings.uiLocale,
    navigator.languages ? navigator.languages[0] : navigator.language,
    'en',
  ];
  const i18n = new global.StudioI18n.I18n({
    bundles: IVS.STRINGS.ui,
    locale: global.StudioI18n.resolveLocale(localeCandidates, Object.keys(IVS.STRINGS.ui), 'en'),
    fallback: 'en',
  });
  const t = (key, vars) => i18n.t(key, vars);

  const gate = new IVS.LicenseGate({ adapter: store.adapter, config: CONFIG });

  const ui = {
    sheet: null,
    scale: 1,
    zoom: persisted.settings.zoom || 'fit',
    tab: 'document',
    itemsSignature: '',
    itemsTaxMode: null,
    itemsCurrency: null,
    lastCalc: null,
    issues: [],
    signPad: null,
    renderFrame: 0,
    recordTimer: 0,
  };

  const el = {
    app: $('#app'),
    stage: $('#stage'),
    paperWrap: $('#paperWrap'),
    paperMount: $('#paperMount'),
    editorScroll: $('#editorScroll'),
    itemsList: $('#itemsList'),
    templateGrid: $('#templateGrid'),
    accentRow: $('#accentRow'),
    currencyGrid: $('#currencyGrid'),
    fromPresets: $('#fromPresets'),
    toPresets: $('#toPresets'),
    toast: $('#toast'),
    reviewPop: $('#reviewPop'),
    reviewList: $('#reviewList'),
    licenseScrim: $('#licenseScrim'),
    historyScrim: $('#historyScrim'),
    signScrim: $('#signScrim'),
    histBody: $('#historyBody'),
    licenseKey: $('#licenseKey'),
    licenseError: $('#licenseError'),
    printPage: $('#print-page'),
    fileImport: $('#fileImport'),
    fileLogo: $('#fileLogo'),
    fileSign: $('#fileSign'),
  };

  /* ------------------------------------------------------------------------ */
  /* Small utilities                                                          */
  /* ------------------------------------------------------------------------ */

  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  function showToast(message, tone = 'info') {
    el.toast.textContent = message;
    el.toast.dataset.open = 'true';
    el.toast.style.borderColor = tone === 'error' ? 'var(--danger)' : tone === 'success' ? 'var(--success)' : '';
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => {
      el.toast.dataset.open = 'false';
    }, 2600);
  }

  function download(filename, text, type = 'application/json') {
    const blob = new Blob([text], { type: `${type};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function readFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('read_failed'));
      reader.readAsText(file);
    });
  }

  /**
   * Read an image file, downscale it and return a data URL that is small enough
   * to keep in localStorage (a 4 MB photo would blow the 5 MB budget alone).
   */
  function imageToDataUrl(file, { maxWidth = 480, maxHeight = 480, svgMax = 220_000 } = {}) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('no_file'));
      if (!/^image\//.test(file.type)) return reject(new Error('type'));
      if (file.type === 'image/svg+xml') {
        if (file.size > svgMax) return reject(new Error('big'));
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read'));
        reader.readAsDataURL(file);
        return;
      }
      if (file.size > 8_000_000) return reject(new Error('big'));
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const ratio = Math.min(1, maxWidth / img.width, maxHeight / img.height);
          const w = Math.max(1, Math.round(img.width * ratio));
          const h = Math.max(1, Math.round(img.height * ratio));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          try {
            resolve(canvas.toDataURL('image/png'));
          } catch (error) {
            reject(error);
          }
        };
        img.onerror = () => reject(new Error('decode'));
        img.src = String(reader.result || '');
      };
      reader.onerror = () => reject(new Error('read'));
      reader.readAsDataURL(file);
    });
  }

  /* ------------------------------------------------------------------------ */
  /* i18n application                                                         */
  /* ------------------------------------------------------------------------ */

  function applyI18n() {
    document.documentElement.lang = i18n.locale;
    document.title = `${t('app.name')} — ${CONFIG.product.studio}`;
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
    const langBtn = $('#btnLang');
    if (langBtn) langBtn.textContent = t('action.lang');
  }

  /* ------------------------------------------------------------------------ */
  /* Render                                                                   */
  /* ------------------------------------------------------------------------ */

  function scheduleRender() {
    if (ui.renderFrame) return;
    ui.renderFrame = requestAnimationFrame(() => {
      ui.renderFrame = 0;
      render();
    });
  }

  function render() {
    const invoice = store.invoice;
    const calc = E.computeTotals(invoice);
    ui.lastCalc = calc;
    renderPaper(invoice, calc);
    renderChrome(invoice, calc);
    syncFields(invoice);
    renderStructure(invoice, calc);
    applyScale();
  }

  function labelsFor(invoice) {
    return IVS.STRINGS.labels(invoice.meta.locale, invoice.meta.kind);
  }

  function termText(invoice) {
    const days = Number(invoice.meta.termsDays) || 0;
    return invoice.meta.locale === 'ko' ? `${days}일` : `${days} ${days === 1 ? 'day' : 'days'}`;
  }

  function renderPaper(invoice, calc) {
    const L = labelsFor(invoice);
    const ctx = {
      invoice,
      calc,
      L,
      labels: L,
      isPro: gate.isPro,
      creditText: CONFIG.product.credit,
      termText: termText(invoice),
    };
    el.paperMount.innerHTML = IVS.templates.render(ctx);
    ui.sheet = el.paperMount.querySelector('.sheet');
    if (ui.sheet) ui.sheet.dataset.paper = invoice.meta.paper;
    applyPrintPage(invoice.meta.paper);
  }

  function applyPrintPage(paper) {
    const size = paper === 'letter' ? 'Letter portrait' : 'A4 portrait';
    el.printPage.textContent = `@page { size: ${size}; margin: 0; }`;
  }

  function renderChrome(invoice, calc) {
    $('#docNumberChip').textContent = invoice.meta.number || '—';
    $('#docClientChip').textContent = invoice.to.name || '';
    $('#footTotal').textContent = M.format(calc.total, calc.currency, { trimZero: false });
    const balance = $('#footBalance');
    if (calc.paidMinor > 0) {
      balance.innerHTML = `${esc(t('sum.balance'))} <strong>${esc(M.format(calc.balance, calc.currency))}</strong>`;
    } else {
      balance.textContent = calc.isZero ? '' : t('app.tagline');
    }
    $('#btnUndo').disabled = !store.canUndo;
    $('#btnRedo').disabled = !store.canRedo;
    renderChecks(invoice, calc);
    renderProStrip();
    renderPageBadge();
  }

  function renderChecks(invoice, calc) {
    const issues = MODEL.review(invoice, calc);
    ui.issues = issues;
    const button = $('#btnChecks');
    const label = $('#checksLabel');
    const errors = issues.filter((issue) => issue.level === 'error').length;
    if (!issues.length) {
      button.dataset.state = 'ok';
      label.textContent = t('preview.ok');
      button.title = t('preview.noIssues');
    } else {
      button.dataset.state = errors ? 'error' : 'warn';
      label.textContent = t('preview.issues', { count: issues.length });
      button.title = issues.map((issue) => t(`review.${issue.code}`)).join('\n');
    }
    el.reviewList.innerHTML = issues.length
      ? issues
          .map(
            (issue) =>
              `<div class="review-pop__item" data-level="${issue.level}"><span class="review-pop__dot"></span><span>${esc(
                t(`review.${issue.code}`)
              )}</span></div>`
          )
          .join('')
      : `<div class="review-pop__ok">${esc(t('preview.noIssues'))}</div>`;
  }

  function renderProStrip() {
    const badge = $('#proBadge');
    if (badge) badge.hidden = !gate.isPro;
    const title = $('#proStripTitle');
    const text = $('#proStripText');
    const button = $('#btnUpgrade');
    if (!title) return;
    if (gate.isPro) {
      title.textContent = gate.state.plan || 'Pro';
      text.textContent =
        (gate.state.source === 'test' ? t('license.localTest') + ' · ' : '') + t('license.status.' + gate.state.status);
      button.hidden = true;
    } else {
      title.textContent = t('app.free');
      text.textContent = t('license.strip.free');
      button.hidden = false;
    }

    const hint = $('#historyHint');
    if (hint) {
      const limits = gate.limits();
      hint.textContent = gate.isPro
        ? t('history.count', { count: store.state.history.length })
        : t('history.freeLimit', { limit: limits.history });
    }
  }

  function renderPageBadge() {
    if (!ui.sheet) return;
    const paper = store.invoice.meta.paper;
    const pageHeightPx = ((paper === 'letter' ? 279.4 : 297) * 96) / 25.4;
    const rect = ui.sheet.getBoundingClientRect();
    const height = rect.height / (ui.scale || 1);
    const total = Math.max(1, Math.ceil((height - 2) / pageHeightPx));
    $('#pageBadge').textContent = t('preview.page', { n: 1, total });
    // Draw the page boundaries when the document runs to a second page.
    $$('.paper-wrap__page', el.paperWrap).forEach((node) => node.remove());
    if (total > 1) {
      for (let i = 1; i < total; i += 1) {
        const marker = document.createElement('div');
        marker.className = 'paper-wrap__page';
        marker.style.top = `${pageHeightPx * i * ui.scale}px`;
        marker.innerHTML = `<span>${i + 1}</span>`;
        el.paperWrap.appendChild(marker);
      }
    }
  }

  function syncFields(invoice) {
    const active = document.activeElement;
    $$('[data-field]').forEach((node) => {
      if (node === active) return;
      const value = IVS.store.getPath(invoice, node.dataset.field);
      if (node.type === 'checkbox') {
        node.checked = Boolean(value);
      } else if (node.type === 'number') {
        node.value = value === 0 || value ? String(value) : '';
      } else {
        node.value = value == null ? '' : String(value);
      }
    });
    setSeg($('#statusSeg'), invoice.meta.status);
    setSeg($('#discountSeg'), invoice.totals.discount.mode);
    setSeg($('#taxSeg'), invoice.totals.tax.mode);
    setSeg($('#densitySeg'), invoice.meta.density);
    $('#discountUnit').textContent = invoice.totals.discount.mode === 'percent' ? '%' : M.symbolOf(invoice.meta.currency);
    $('#shippingSwitch').setAttribute('aria-checked', String(invoice.totals.shipping.enabled));
    $('#shippingFields').hidden = !invoice.totals.shipping.enabled;
    $('#inclusiveSwitch').setAttribute('aria-checked', String(invoice.totals.tax.inclusive));
    $('#taxFields').hidden = invoice.totals.tax.mode === 'none';
    $('#discountValueField').style.opacity = invoice.totals.discount.mode === 'none' ? '0.45' : '1';
    $$('#currencyGrid [data-code]').forEach((node) => {
      node.setAttribute('aria-pressed', String(node.dataset.code === invoice.meta.currency));
    });
    $$('#templateGrid [data-template]').forEach((node) => {
      node.setAttribute('aria-pressed', String(node.dataset.template === invoice.meta.template));
    });
    $$('#accentRow [data-accent]').forEach((node) => {
      node.setAttribute('aria-pressed', String(node.dataset.accent === invoice.meta.accent));
    });
    renderLogoPreview(invoice);
    renderSignPreview(invoice);
  }

  function setSeg(root, value) {
    if (!root) return;
    $$('button', root).forEach((node) => node.setAttribute('aria-pressed', String(node.dataset.value === value)));
  }

  /** Parts that are built once or rebuilt only when their shape changes. */
  function renderStructure(invoice, calc) {
    renderItems(invoice);
    renderTemplateGrid(invoice);
    renderAccents(invoice);
    renderCurrencies(invoice);
    renderPresets(invoice);
  }

  /* ------------------------------------------------------------------------ */
  /* Items                                                                    */
  /* ------------------------------------------------------------------------ */

  function itemsSignature(invoice) {
    return invoice.items.map((item) => item.id).join('|') + `#${invoice.totals.tax.mode}` + `#${invoice.meta.currency}`;
  }

  const ICONS = {
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 10 6 6 6-6"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/></svg>',
  };

  function renderItems(invoice) {
    const signature = itemsSignature(invoice);
    if (signature === ui.itemsSignature) {
      updateItemAmounts(invoice);
      return;
    }
    ui.itemsSignature = signature;
    const perLine = invoice.totals.tax.mode === 'per-line';
    const currency = invoice.meta.currency;
    el.itemsList.innerHTML = invoice.items
      .map(
        (item, index) => `
      <div class="item" data-item="${esc(item.id)}">
        <div class="item__top">
          <span class="item__index num">${index + 1}</span>
          <textarea class="item__desc" data-item-field="description" rows="1" placeholder="${esc(
            t('items.description')
          )}" autocomplete="off">${esc(item.description)}</textarea>
          <div class="item__actions">
            <button class="icon-btn" data-item-action="up" title="${esc(t('action.up'))}" aria-label="${esc(
              t('action.up')
            )}" ${index === 0 ? 'disabled' : ''}>${ICONS.up}</button>
            <button class="icon-btn" data-item-action="down" title="${esc(t('action.down'))}" aria-label="${esc(
              t('action.down')
            )}" ${index === invoice.items.length - 1 ? 'disabled' : ''}>${ICONS.down}</button>
            <button class="icon-btn" data-item-action="duplicate" title="${esc(t('action.duplicateItem'))}" aria-label="${esc(
              t('action.duplicateItem')
            )}">${ICONS.copy}</button>
            <button class="icon-btn icon-btn--danger" data-item-action="delete" title="${esc(
              t('action.deleteItem')
            )}" aria-label="${esc(t('action.deleteItem'))}">${ICONS.trash}</button>
          </div>
        </div>
        <input class="item__detail" data-item-field="detail" value="${esc(item.detail)}" placeholder="${esc(
          t('items.detail')
        )}" autocomplete="off">
        <div class="item__numbers">
          <div class="item__num"><label>${esc(t('items.qty'))}</label><input data-item-field="qty" inputmode="decimal" value="${esc(
            M.formatQty(item.qty)
          )}"></div>
          <div class="item__num"><label>${esc(t('items.unit'))}</label><input data-item-field="unit" name="unit" value="${esc(
            item.unit
          )}" placeholder="—"></div>
          <div class="item__num"><label>${esc(t('items.price'))}</label><input data-item-field="unitPrice" inputmode="decimal" value="${esc(
            String(item.unitPrice)
          )}"></div>
          ${
            perLine
              ? `<div class="item__num item__tax"><label>%</label><input data-item-field="taxRate" inputmode="decimal" value="${
                  item.taxRate == null ? '' : esc(String(item.taxRate))
                }" placeholder="—"></div>`
              : ''
          }
          <span class="item__amount num" data-item-amount>${esc(M.format(item.qty * item.unitPrice, currency))}</span>
        </div>
      </div>`
      )
      .join('');
    $('#itemsCount').textContent = `${t('tab.items')} · ${t('items.count', { count: invoice.items.length })}`;
    const hint = document.querySelector('#panel-items .group__hint');
    if (hint) hint.hidden = !perLine;
    growDescriptions();
  }

  /** Let a long description wrap instead of scrolling out of sight. */
  function growDescriptions(root = el.itemsList) {
    $$('.item__desc', root).forEach((node) => {
      node.style.height = 'auto';
      node.style.height = `${Math.max(26, node.scrollHeight)}px`;
    });
  }

  function updateItemAmounts(invoice) {
    const currency = invoice.meta.currency;
    $$('.item', el.itemsList).forEach((row) => {
      const item = invoice.items.find((entry) => entry.id === row.dataset.item);
      if (!item) return;
      const amount = row.querySelector('[data-item-amount]');
      if (amount) amount.textContent = M.format(Number(item.qty) * Number(item.unitPrice), currency);
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Design                                                                   */
  /* ------------------------------------------------------------------------ */

  const THUMBS = {
    minimal: `<svg viewBox="0 0 120 76" preserveAspectRatio="none"><rect width="120" height="76" fill="#fff"/><rect x="10" y="8" width="26" height="4" rx="1" fill="#2b2f36"/><rect x="10" y="15" width="16" height="2" rx="1" fill="#c9ced6"/><rect x="82" y="7" width="28" height="7" rx="1" fill="#e9ebef"/><rect x="10" y="24" width="100" height="1.4" fill="#6b7bff"/><rect x="10" y="30" width="22" height="2" rx="1" fill="#c9ced6"/><rect x="10" y="34" width="30" height="2" rx="1" fill="#c9ced6"/><rect x="64" y="30" width="20" height="2" rx="1" fill="#c9ced6"/><rect x="10" y="44" width="100" height="1" fill="#e3e6ea"/><rect x="10" y="48" width="44" height="2" rx="1" fill="#9aa1ab"/><rect x="10" y="54" width="36" height="2" rx="1" fill="#c9ced6"/><rect x="10" y="60" width="40" height="2" rx="1" fill="#c9ced6"/><rect x="78" y="52" width="32" height="1" fill="#9aa1ab"/><rect x="86" y="57" width="24" height="4" rx="1" fill="#2b2f36"/></svg>`,
    editorial: `<svg viewBox="0 0 120 76" preserveAspectRatio="none"><rect width="120" height="76" fill="#fff"/><rect x="10" y="9" width="14" height="2" rx="1" fill="#c9ced6"/><rect x="10" y="14" width="42" height="9" rx="1" fill="#1b1d22"/><circle cx="54" cy="18.5" r="2.4" fill="#6b7bff"/><rect x="84" y="10" width="26" height="2" rx="1" fill="#9aa1ab"/><rect x="84" y="15" width="20" height="2" rx="1" fill="#c9ced6"/><rect x="10" y="30" width="100" height="1" fill="#1b1d22"/><rect x="10" y="36" width="18" height="2" rx="1" fill="#c9ced6"/><rect x="34" y="36" width="18" height="2" rx="1" fill="#c9ced6"/><rect x="58" y="36" width="18" height="2" rx="1" fill="#c9ced6"/><rect x="10" y="46" width="100" height="1" fill="#e3e6ea"/><rect x="10" y="51" width="40" height="2.5" rx="1" fill="#2b2f36"/><rect x="10" y="58" width="34" height="2" rx="1" fill="#c9ced6"/><rect x="82" y="52" width="28" height="1" fill="#e3e6ea"/><rect x="88" y="57" width="22" height="5" rx="1" fill="#2b2f36"/></svg>`,
    mono: `<svg viewBox="0 0 120 76" preserveAspectRatio="none"><rect width="120" height="76" fill="#fff"/><rect x="10" y="8" width="18" height="5" rx="1" fill="#2b2f36"/><rect x="32" y="9" width="26" height="3" rx="0.5" fill="#9aa1ab"/><rect x="92" y="9" width="18" height="2" rx="0.5" fill="#c9ced6"/><rect x="10" y="20" width="100" height="9" rx="1" fill="#eef0f5" stroke="#2b2f36" stroke-width="0.8"/><rect x="14" y="23" width="22" height="3" rx="0.5" fill="#2b2f36"/><rect x="10" y="29" width="100" height="16" fill="none" stroke="#2b2f36" stroke-width="0.8"/><path d="M10 37h100M10 45h100M60 29v16" stroke="#d3d8df" stroke-width="0.7"/><rect x="14" y="32" width="30" height="2.5" rx="0.5" fill="#9aa1ab"/><rect x="14" y="40" width="24" height="2.5" rx="0.5" fill="#c9ced6"/><rect x="66" y="32" width="14" height="2.5" rx="0.5" fill="#9aa1ab"/><rect x="86" y="40" width="18" height="2.5" rx="0.5" fill="#9aa1ab"/><rect x="70" y="54" width="40" height="14" rx="1" fill="none" stroke="#2b2f36" stroke-width="0.8"/><rect x="74" y="58" width="18" height="2.5" rx="0.5" fill="#c9ced6"/><rect x="86" y="63" width="20" height="3" rx="0.5" fill="#2b2f36"/></svg>`,
    classic: `<svg viewBox="0 0 120 76" preserveAspectRatio="none"><rect width="120" height="76" fill="#fff"/><rect x="42" y="7" width="36" height="3.5" rx="0.5" fill="#2b2f36"/><rect x="36" y="13" width="48" height="2" rx="0.5" fill="#c9ced6"/><rect x="10" y="19" width="100" height="1.4" fill="#2b2f36"/><rect x="10" y="21.6" width="100" height="0.6" fill="#2b2f36"/><rect x="42" y="26" width="36" height="4" rx="0.5" fill="#9aa1ab"/><rect x="10" y="34" width="52" height="12" rx="0.5" fill="none" stroke="#b9bfc8" stroke-width="0.8"/><rect x="14" y="37" width="22" height="2" rx="0.5" fill="#9aa1ab"/><rect x="14" y="41" width="30" height="1.6" rx="0.5" fill="#c9ced6"/><rect x="66" y="34" width="44" height="12" rx="0.5" fill="none" stroke="#b9bfc8" stroke-width="0.8"/><rect x="10" y="50" width="100" height="10" fill="none" stroke="#2b2f36" stroke-width="0.9"/><rect x="10" y="50" width="100" height="4" fill="#f1f3f6"/><path d="M10 54h100" stroke="#2b2f36" stroke-width="0.8"/><rect x="70" y="63" width="40" height="8" fill="none" stroke="#b9bfc8" stroke-width="0.8"/><rect x="74" y="66" width="18" height="2" rx="0.5" fill="#c9ced6"/></svg>`,
  };

  function renderTemplateGrid(invoice) {
    const allowed = new Set(CONFIG.limits.templatesFree);
    el.templateGrid.innerHTML = E.TEMPLATES.map((template) => {
      const locked = !gate.isPro && !allowed.has(template.id);
      return `<button class="tpl-card" data-template="${template.id}" aria-pressed="false" data-locked="${locked}">
        <span class="tpl-card__thumb">${THUMBS[template.id] || ''}</span>
        <span class="tpl-card__name">${esc(t(`design.${template.id}`))}${
        locked
          ? `<span class="lock-chip"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>Pro</span>`
          : ''
      }</span>
        <span class="tpl-card__desc">${esc(t(`design.${template.id}.desc`))}</span>
      </button>`;
    }).join('');
  }

  function renderAccents(invoice) {
    el.accentRow.innerHTML =
      E.ACCENTS.map(
        (color) =>
          `<button class="swatch" data-accent="${color}" aria-pressed="false" style="background:${color}" title="${color}" aria-label="${color}"></button>`
      ).join('') +
      `<label class="swatch" style="background:conic-gradient(from 0deg,#f87171,#fbbf24,#34d399,#60a5fa,#a78bfa,#f87171)" title="${esc(
        t('design.accentCustom')
      )}"><input type="color" id="accentCustom" value="${esc(invoice.meta.accent)}" aria-label="${esc(
        t('design.accentCustom')
      )}"></label>`;
  }

  function renderCurrencies(invoice) {
    el.currencyGrid.innerHTML = E.CURRENCY_CODES.map((code) => {
      const cur = M.currencyOf(code);
      return `<button class="currency-btn" data-code="${code}" aria-pressed="false" title="${esc(
        cur.name[i18n.locale] || cur.name.en
      )}"><strong>${esc(code)}</strong><span>${esc(cur.symbol)}</span></button>`;
    }).join('');
  }

  function renderPresets(invoice) {
    const fill = (select, kind, placeholderKey) => {
      const list = store.presets(kind);
      const current = select.value;
      select.innerHTML =
        `<option value="">${esc(t(placeholderKey))}</option>` +
        list.map((preset) => `<option value="${esc(preset.id)}">${esc(preset.name)}</option>`).join('');
      if (current && list.some((preset) => preset.id === current)) select.value = current;
    };
    fill(el.fromPresets, 'senders', 'party.loadPreset');
    fill(el.toPresets, 'clients', 'party.loadPreset');
    const limits = gate.limits();
    const limitHint = Number.isFinite(limits.presets) ? t('party.presetLimit', { limit: limits.presets }) : '';
    el.fromPresets.title = limitHint;
    el.toPresets.title = limitHint;
  }

  function renderLogoPreview(invoice) {
    const box = $('#logoPreview');
    const remove = $('#btnLogoRemove');
    if (!box) return;
    if (invoice.from.logo) {
      box.innerHTML = `<img src="${esc(invoice.from.logo)}" alt="">`;
      remove.hidden = false;
    } else {
      box.innerHTML = `<span>${esc(t('design.logoNone'))}</span>`;
      remove.hidden = true;
    }
  }

  function renderSignPreview(invoice) {
    const box = $('#signPreview');
    const label = $('#signModeLabel');
    if (!box || !label) return;
    const sig = invoice.signature;
    if (sig.mode === 'none') {
      box.innerHTML = '';
      label.textContent = t('design.signatureNone');
    } else if (sig.dataUrl) {
      box.innerHTML = `<img src="${esc(sig.dataUrl)}" alt="" style="max-width:100%;max-height:100%;object-fit:contain">`;
      label.textContent = sig.mode === 'image' ? t('design.signatureImage') : t('design.signatureDraw');
    } else {
      box.innerHTML = `<span class="sign-typed-preview">${esc(sig.name)}</span>`;
      label.textContent = t('design.signatureTyped');
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Scale / zoom                                                             */
  /* ------------------------------------------------------------------------ */

  function sheetWidthPx(invoice) {
    const mm = invoice.meta.paper === 'letter' ? 215.9 : 210;
    return (mm * 96) / 25.4;
  }

  function fitScale() {
    const width = el.stage.clientWidth - (global.innerWidth <= 860 ? 24 : 56);
    // Fit never magnifies: a page at “fit” is at most actual size, so the
    // person is always looking at real paper dimensions.
    return clamp(Math.min(1, width / sheetWidthPx(store.invoice)), 0.2, 1);
  }

  function applyScale() {
    if (!ui.sheet) return;
    ui.scale = ui.zoom === 'fit' ? fitScale() : clamp(Number(ui.zoom) || 1, 0.2, 2);
    ui.sheet.style.zoom = String(ui.scale);
    $('#zoomValue').textContent = `${Math.round(ui.scale * 100)}%`;
    $('#btnZoomFit').setAttribute('aria-pressed', String(ui.zoom === 'fit'));
    renderPageBadge();
  }

  function setZoom(next) {
    ui.zoom = next;
    store.setSetting('zoom', next);
    applyScale();
  }

  /* ------------------------------------------------------------------------ */
  /* Editing                                                                  */
  /* ------------------------------------------------------------------------ */

  /**
   * A focused field keeps whatever the person typed, because `syncFields`
   * deliberately skips it. When the model is replaced from somewhere else
   * (preset, restore, duplicate, undo) that would leave the field showing a
   * value the document no longer has, so the field is released first.
   */
  function blurEditorField() {
    const active = document.activeElement;
    if (active && active.matches && active.matches('[data-field]')) active.blur();
  }

  function beginEdit(callback) {
    store.update(callback, { record: false });
    scheduleRecord();
  }

  function scheduleRecord() {
    clearTimeout(ui.recordTimer);
    ui.recordTimer = setTimeout(() => store.record(), 550);
  }

  function commit(callback) {
    store.update(callback, { record: true });
    clearTimeout(ui.recordTimer);
  }

  function onChangeNumberLimits(path, value) {
    if (path === 'totals.tax.rate') return clamp(value, 0, 100);
    if (path === 'totals.discount.value') return clamp(value, 0, 1000000);
    if (path.startsWith('totals.') || path.endsWith('qty') || path.endsWith('unitPrice')) return clamp(value, -1e9, 1e9);
    return value;
  }

  function onFieldInput(node, { commitNow = false } = {}) {
    const path = node.dataset.field;
    let value;
    if (node.type === 'checkbox') value = node.checked;
    else if (node.type === 'number') value = node.value === '' ? 0 : Number(node.value);
    else value = node.value;

    if (node.type === 'number' && Number.isNaN(value)) value = 0;
    if (node.type === 'number') value = onChangeNumberLimits(path, value);

    const apply = (invoice) => IVS.store.setPath(invoice, path, value);
    if (commitNow) commit(apply);
    else beginEdit(apply);

    if (path === 'meta.number') $('#docNumberChip').textContent = value || '—';
    if (path === 'to.name') $('#docClientChip').textContent = value || '';
  }

  function onItemInput(node) {
    const row = node.closest('[data-item]');
    if (!row) return;
    const id = row.dataset.item;
    const field = node.dataset.itemField;
    let value = node.value;
    if (field === 'qty' || field === 'unitPrice') value = M.parseNumber(value);
    if (field === 'taxRate') value = node.value.trim() === '' ? null : clamp(M.parseNumber(node.value), 0, 100);
    beginEdit((invoice) => {
      const item = invoice.items.find((entry) => entry.id === id);
      if (item) item[field] = value;
    });
    const item = store.invoice.items.find((entry) => entry.id === id);
    if (item && row.querySelector('[data-item-amount]')) {
      row.querySelector('[data-item-amount]').textContent = M.format(item.qty * item.unitPrice, store.invoice.meta.currency);
    }
    if (field === 'description' && node.scrollHeight) {
      node.style.height = 'auto';
      node.style.height = `${Math.max(26, node.scrollHeight)}px`;
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Item actions                                                             */
  /* ------------------------------------------------------------------------ */

  function addItem(afterId) {
    const id = MODEL.uid('item');
    commit((invoice) => {
      const index = afterId ? invoice.items.findIndex((item) => item.id === afterId) + 1 : invoice.items.length;
      invoice.items.splice(index, 0, { id, description: '', detail: '', qty: 1, unit: '', unitPrice: 0, taxRate: null });
    });
    requestAnimationFrame(() => {
      const row = el.itemsList.querySelector(`[data-item="${id}"] [data-item-field="description"]`);
      if (row) row.focus();
    });
  }

  function removeItem(id) {
    const invoice = store.invoice;
    if (invoice.items.length <= 1) {
      commit((doc) => {
        doc.items[0] = { ...doc.items[0], description: '', detail: '', qty: 1, unit: '', unitPrice: 0, taxRate: null };
      });
      return;
    }
    commit((doc) => {
      const index = doc.items.findIndex((item) => item.id === id);
      if (index >= 0) doc.items.splice(index, 1);
    });
  }

  function moveItem(id, direction) {
    commit((doc) => {
      const index = doc.items.findIndex((item) => item.id === id);
      const next = index + direction;
      if (index < 0 || next < 0 || next >= doc.items.length) return;
      const [item] = doc.items.splice(index, 1);
      doc.items.splice(next, 0, item);
    });
  }

  function duplicateItem(id) {
    const newId = MODEL.uid('item');
    commit((doc) => {
      const index = doc.items.findIndex((item) => item.id === id);
      if (index < 0) return;
      doc.items.splice(index + 1, 0, { ...doc.items[index], id: newId });
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Numbering, presets, history                                              */
  /* ------------------------------------------------------------------------ */

  function highestNumber() {
    const year = M.todayISO().slice(0, 4);
    const numbers = [store.invoice.meta.number, ...store.state.history.map((entry) => entry.invoice.meta.number)];
    const parsed = numbers.map(E.parseNumber).filter((value) => value && value.year === year);
    const winner = parsed.sort((a, b) => b.seq - a.seq)[0];
    return winner ? `${winner.prefix}-${winner.year}-${String(winner.seq).padStart(winner.pad, '0')}` : '';
  }

  function autoNumber() {
    const suggestion = E.nextNumber({
      last: highestNumber(),
      prefix: E.parseNumber(store.invoice.meta.number)?.prefix || 'INV',
      pad: E.parseNumber(store.invoice.meta.number)?.pad || 3,
      year: M.todayISO().slice(0, 4),
    });
    commit((invoice) => {
      invoice.meta.number = suggestion;
    });
    showToast(suggestion);
  }

  function applyPreset(kind, id) {
    const preset = store.presets(kind).find((entry) => entry.id === id);
    if (!preset) return;
    blurEditorField();
    const target = kind === 'senders' ? 'from' : 'to';
    commit((invoice) => {
      invoice[target] = { ...preset.party, logo: preset.party.logo || '' };
    });
    const select = kind === 'senders' ? el.fromPresets : el.toPresets;
    select.value = '';
  }

  function savePreset(kind) {
    const party = kind === 'senders' ? store.invoice.from : store.invoice.to;
    if (!String(party.name || '').trim()) {
      showToast(t('review.no_client'), 'error');
      return;
    }
    const result = store.savePreset(kind, party, gate.limits().presets);
    if (!result.ok) {
      showToast(t('toast.presetLimit', { limit: gate.limits().presets }), 'error');
      return;
    }
    showToast(t('toast.presetSaved'), 'success');
    renderPresets(store.invoice);
    // Leave the picker on its placeholder: the list now shows the new preset,
    // and re-selecting it later still fires a change.
    const select = kind === 'senders' ? el.fromPresets : el.toPresets;
    select.value = '';
  }

  function deletePreset(kind) {
    const select = kind === 'senders' ? el.fromPresets : el.toPresets;
    const id = select.value;
    if (!id) return;
    store.deletePreset(kind, id);
    showToast(t('toast.presetDeleted'));
    renderPresets(store.invoice);
  }

  function saveToHistory(limit = gate.limits().history) {
    const result = store.addToHistory(store.invoice, limit);
    const limited = !gate.isPro && store.state.history.length >= limit;
    showToast(limited ? t('history.limitReached', { limit }) : t('toast.saved'), 'success');
    renderProStrip();
    return result;
  }

  function newInvoice() {
    blurEditorField();
    const invoice = store.invoice;
    const hasWork = invoice.items.some((item) => String(item.description || '').trim() || Number(item.unitPrice));
    if (hasWork) saveToHistory();
    const blank = MODEL.blankInvoice(invoice);
    store.setInvoice(blank);
    showToast(`${t('toast.newInvoice', { number: blank.meta.number })}${hasWork ? ' · ' + t('toast.archived') : ''}`);
    ui.itemsSignature = '';
    render();
    setTab('document');
  }

  function duplicateInvoice() {
    blurEditorField();
    const copy = MODEL.duplicateInvoice(store.invoice);
    store.setInvoice(copy);
    showToast(t('toast.duplicated', { number: copy.meta.number }), 'success');
    ui.itemsSignature = '';
    render();
  }

  /* ------------------------------------------------------------------------ */
  /* Import / export                                                          */
  /* ------------------------------------------------------------------------ */

  function exportJSON() {
    const payload = MODEL.toJSON(store.invoice);
    download(MODEL.backupFileName(store.invoice), JSON.stringify(payload, null, 2));
    showToast(t('toast.exported'), 'success');
  }

  async function importJSON(file) {
    try {
      const text = await readFile(file);
      const { invoice, warnings } = MODEL.fromJSON(text);
      blurEditorField();
      store.setInvoice(invoice);
      ui.itemsSignature = '';
      render();
      if (warnings.length) showToast(t('toast.importWarnings', { count: warnings.length }));
      else showToast(t('toast.imported', { count: invoice.items.length }), 'success');
      if (!gate.templateAllowed(invoice.meta.template)) {
        commit((doc) => {
          doc.meta.template = 'minimal';
        });
        showProToast();
      }
    } catch (error) {
      const key = error && error.code ? `error.${error.code}` : null;
      const reason = key && i18n.has(key) ? t(key) : String(error.message || error);
      showToast(t('toast.importFailed', { reason }), 'error');
    }
  }

  function showProToast() {
    showToast(t('preview.creditNote'));
  }

  /* ------------------------------------------------------------------------ */
  /* License UI                                                               */
  /* ------------------------------------------------------------------------ */

  function openScrim(node) {
    node.hidden = false;
    const focusable = node.querySelector('input, button');
    if (focusable) setTimeout(() => focusable.focus(), 30);
  }

  function closeScrim(node) {
    node.hidden = true;
  }

  function renderLicense() {
    const state = gate.state;
    const box = $('#licenseState');
    box.dataset.tone = gate.isPro ? 'pro' : state.error ? 'error' : 'default';
    $('#licensePlanValue').textContent = gate.isPro ? state.plan || 'Pro' : t('app.free');
    const metaParts = [];
    if (state.keyMasked) metaParts.push(state.keyMasked);
    if (state.email) metaParts.push(state.email);
    if (state.source === 'test') metaParts.push(t('license.status.active'));
    if (state.graceDaysLeft != null && gate.isPro) {
      metaParts.push(t('license.graceNote', { days: state.checkedAt ? Math.max(1, Math.round((Date.now() - state.checkedAt) / 86400000)) : 0, left: state.graceDaysLeft }));
    }
    $('#licenseMeta').textContent = metaParts.join(' · ');
    const badge = $('#licenseBadge');
    badge.textContent = gate.isPro ? 'PRO' : 'FREE';
    badge.className = gate.isPro ? 'badge badge--pro' : 'badge';

    const features = [
      'license.features.templates',
      'license.features.brand',
      'license.features.credit',
      'license.features.presets',
      'license.features.history',
    ];
    const featuresTitle = $('#licenseFeaturesTitle');
    if (featuresTitle) featuresTitle.textContent = t(gate.isPro ? 'license.features.included' : 'license.features.title');
    $('#licenseFeatures').innerHTML = features
      .map(
        (key) =>
          `<li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12.5 5 5L20 6"/></svg><span>${esc(
            t(key)
          )}</span></li>`
      )
      .join('');

    // The test key is the only way into Pro before the store opens, so it is
    // shown plainly on the Free sheet; once Pro is active the box is noise.
    const testHint = $('#licenseTestHint');
    if (gate.isPro || !CONFIG.license.testKeys.length) {
      testHint.hidden = true;
    } else {
      testHint.hidden = false;
      testHint.textContent = t('license.testKey', { key: CONFIG.license.testKeys[0] });
    }

    const buyNote = $('#licenseBuyNote');
    buyNote.textContent = !gate.isPro && !CONFIG.store.buyUrl ? t('license.buySoon') : '';

    $('#licenseError').textContent = state.error && !gate.isPro ? t(gate.errorKey() || 'license.error.generic') : '';
    $('#btnDeactivate').hidden = !gate.isPro;

    const buy = $('#btnBuy');
    if (CONFIG.store.buyUrl && !gate.isPro) {
      buy.hidden = false;
      buy.textContent = t('license.buy', { price: CONFIG.store.priceLabel });
      buy.onclick = () => global.open(CONFIG.store.buyUrl, '_blank', 'noopener');
    } else {
      buy.hidden = true;
    }

    const bundle = $('#licenseBundle');
    bundle.href = CONFIG.store.bundleUrl;
    bundle.hidden = gate.isPro;
    $('#licenseKey').value = '';
  }

  async function activateLicense() {
    const key = el.licenseKey.value;
    const button = $('#btnActivate');
    button.disabled = true;
    el.licenseError.textContent = '';
    const result = await gate.activate(key);
    button.disabled = false;
    await applyLicenseChange(result.ok);
    renderLicense();
  }

  async function deactivateLicense() {
    await gate.deactivate();
    await applyLicenseChange(false);
    renderLicense();
  }

  async function applyLicenseChange(ok) {
    renderProStrip();
    if (!gate.templateAllowed(store.invoice.meta.template)) {
      commit((doc) => {
        doc.meta.template = 'minimal';
      });
    }
    if (!gate.isPro && store.state.history.length > gate.limits().history) {
      store.state.history = store.state.history.slice(0, gate.limits().history);
      store.saveNow();
    }
    ui.itemsSignature = '';
    render();
    if (ok) showToast(t('toast.licenseOk'), 'success');
    else if (gate.state.error) showToast(t('toast.licenseFail', { reason: t(gate.errorKey() || 'license.error.generic') }), 'error');
  }

  /* ------------------------------------------------------------------------ */
  /* History UI                                                               */
  /* ------------------------------------------------------------------------ */

  function renderHistory() {
    const entries = store.state.history;
    $('#historySub').textContent = t('history.count', { count: entries.length }) +
      (gate.isPro ? '' : ` · ${t('history.freeLimit', { limit: gate.limits().history })}`);
    if (!entries.length) {
      el.histBody.innerHTML = `<div class="empty">${esc(t('history.empty'))}</div>`;
      return;
    }
    el.histBody.innerHTML = `<div class="history-list">${entries
      .map((entry) => {
        const calc = E.computeTotals(entry.invoice);
        const when = new Date(entry.savedAt);
        return `<div class="history-row" data-history="${esc(entry.id)}">
          <div class="history-row__main">
            <span class="history-row__number">${esc(entry.invoice.meta.number)}</span>
            <span class="history-row__meta">${esc(entry.invoice.to.name || '—')} · ${esc(
          M.formatDate(M.todayISO(when), i18n.locale)
        )}</span>
          </div>
          <span class="history-row__amount">${esc(M.format(calc.total, calc.currency))}</span>
          <button class="btn btn--sm" data-history-action="restore">${esc(t('action.restore'))}</button>
          <button class="icon-btn" data-history-action="delete" title="${esc(t('action.delete'))}" aria-label="${esc(
          t('action.delete')
        )}">${ICONS.trash}</button>
        </div>`;
      })
      .join('')}</div>`;
  }

  function restoreHistory(id) {
    const entry = store.historyEntry(id);
    if (!entry) return;
    blurEditorField();
    const invoice = MODEL.normalizeInvoice(JSON.parse(JSON.stringify(entry.invoice))).invoice;
    store.setInvoice(invoice);
    ui.itemsSignature = '';
    render();
    closeScrim(el.historyScrim);
    showToast(t('toast.historyRestored', { number: invoice.meta.number }), 'success');
  }

  /* ------------------------------------------------------------------------ */
  /* Signature                                                                */
  /* ------------------------------------------------------------------------ */

  function openSignature() {
    openScrim(el.signScrim);
    requestAnimationFrame(() => {
      if (!ui.signPad) {
        ui.signPad = new IVS.SignaturePad($('#signPad'), {
          onChange: (empty) => {
            $('#signPadHint').hidden = !empty;
          },
        });
      } else {
        ui.signPad.resize();
      }
    });
  }

  function saveSignature() {
    if (!ui.signPad || ui.signPad.isEmpty()) {
      showToast(t('toast.noSign'), 'error');
      return;
    }
    const dataUrl = ui.signPad.toDataUrl();
    if (!dataUrl) {
      showToast(t('toast.noSign'), 'error');
      return;
    }
    commit((invoice) => {
      invoice.signature.mode = 'draw';
      invoice.signature.dataUrl = dataUrl;
    });
    closeScrim(el.signScrim);
    ui.signPad.clear();
  }

  /* ------------------------------------------------------------------------ */
  /* Tabs, panels                                                             */
  /* ------------------------------------------------------------------------ */

  function setTab(tab) {
    ui.tab = tab;
    $$('#tabs .tab').forEach((node) => node.setAttribute('aria-selected', String(node.dataset.tab === tab)));
    $$('.panel').forEach((panel) => {
      panel.hidden = panel.id !== `panel-${tab}`;
    });
    el.editorScroll.scrollTop = 0;
    // Textareas that were laid out while hidden need one more measure.
    if (tab === 'items') requestAnimationFrame(() => growDescriptions());
  }

  /* ------------------------------------------------------------------------ */
  /* Events                                                                   */
  /* ------------------------------------------------------------------------ */

  function bind() {
    /* fields */
    document.addEventListener('input', (event) => {
      const target = event.target;
      if (target.matches('[data-item-field]')) {
        onItemInput(target);
        return;
      }
      if (target.matches('[data-field]')) onFieldInput(target);
    });

    document.addEventListener('change', (event) => {
      const target = event.target;
      if (target.matches('[data-item-field]')) {
        onItemInput(target);
        store.record();
        return;
      }
      if (!target.matches('[data-field]')) return;
      const path = target.dataset.field;
      // Terms and the issue date own the due date: one edit, one undo step.
      if (path === 'meta.termsDays' || path === 'meta.issueDate') {
        const value = target.type === 'number' ? (target.value === '' ? 0 : Number(target.value)) : target.value;
        commit((doc) => {
          IVS.store.setPath(doc, path, value);
          doc.meta.dueDate = M.addDays(doc.meta.issueDate, Number(doc.meta.termsDays) || 0);
        });
        return;
      }
      onFieldInput(target, { commitNow: true });
    });

    /* tabs */
    $('#tabs').addEventListener('click', (event) => {
      const button = event.target.closest('.tab');
      if (button) setTab(button.dataset.tab);
    });

    /* mobile switch */
    $('#btnMobileEdit').addEventListener('click', () => {
      el.app.dataset.mobile = 'edit';
      $('#btnMobileEdit').setAttribute('aria-pressed', 'true');
      $('#btnMobileView').setAttribute('aria-pressed', 'false');
    });
    $('#btnMobileView').addEventListener('click', () => {
      el.app.dataset.mobile = 'view';
      $('#btnMobileEdit').setAttribute('aria-pressed', 'false');
      $('#btnMobileView').setAttribute('aria-pressed', 'true');
      requestAnimationFrame(applyScale);
    });

    /* segments and toggles */
    $('#statusSeg').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-value]');
      if (!button) return;
      commit((invoice) => {
        invoice.meta.status = button.dataset.value;
      });
    });

    $('#discountSeg').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-value]');
      if (!button) return;
      commit((invoice) => {
        invoice.totals.discount.mode = button.dataset.value;
        if (button.dataset.value === 'none') invoice.totals.discount.value = 0;
      });
    });

    $('#taxSeg').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-value]');
      if (!button) return;
      commit((invoice) => {
        invoice.totals.tax.mode = button.dataset.value;
        if (button.dataset.value === 'none') invoice.totals.tax.rate = 0;
        if (button.dataset.value === 'percent' && !invoice.totals.tax.rate) invoice.totals.tax.rate = 10;
      });
      ui.itemsSignature = '';
    });

    $('#densitySeg').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-value]');
      if (!button) return;
      commit((invoice) => {
        invoice.meta.density = button.dataset.value;
      });
    });

    $('#shippingSwitch').addEventListener('click', () => {
      commit((invoice) => {
        invoice.totals.shipping.enabled = !invoice.totals.shipping.enabled;
      });
    });

    $('#inclusiveSwitch').addEventListener('click', () => {
      commit((invoice) => {
        invoice.totals.tax.inclusive = !invoice.totals.tax.inclusive;
      });
    });

    $('#btnVat10').addEventListener('click', () => {
      commit((invoice) => {
        invoice.totals.tax.mode = invoice.meta.kind === 'statement' ? 'per-line' : 'percent';
        invoice.totals.tax.rate = 10;
        invoice.totals.tax.inclusive = invoice.meta.kind === 'statement';
      });
      ui.itemsSignature = '';
    });

    $('#btnSalesTax').addEventListener('click', () => {
      commit((invoice) => {
        invoice.totals.tax.mode = 'percent';
        invoice.totals.tax.rate = 8.25;
        invoice.totals.tax.inclusive = false;
      });
    });

    /* currency + template + accent */
    el.currencyGrid.addEventListener('click', (event) => {
      const button = event.target.closest('[data-code]');
      if (!button) return;
      commit((invoice) => {
        invoice.meta.currency = button.dataset.code;
      });
      ui.itemsSignature = '';
    });

    el.templateGrid.addEventListener('click', (event) => {
      const button = event.target.closest('[data-template]');
      if (!button) return;
      const template = button.dataset.template;
      if (!gate.templateAllowed(template)) {
        openScrim(el.licenseScrim);
        renderLicense();
        return;
      }
      commit((invoice) => {
        invoice.meta.template = template;
      });
    });

    el.accentRow.addEventListener('click', (event) => {
      const swatch = event.target.closest('[data-accent]');
      if (!swatch) return;
      if (!gate.can('brand')) {
        openScrim(el.licenseScrim);
        renderLicense();
        return;
      }
      commit((invoice) => {
        invoice.meta.accent = swatch.dataset.accent;
      });
    });

    el.accentRow.addEventListener('input', (event) => {
      if (event.target.id !== 'accentCustom') return;
      if (!gate.can('brand')) return;
      const value = event.target.value;
      beginEdit((invoice) => {
        invoice.meta.accent = value;
      });
    });

    /* items */
    $('#btnAddItem').addEventListener('click', () => addItem());
    el.itemsList.addEventListener('click', (event) => {
      const button = event.target.closest('[data-item-action]');
      if (!button) return;
      const row = button.closest('[data-item]');
      const id = row.dataset.item;
      const action = button.dataset.itemAction;
      if (action === 'up') moveItem(id, -1);
      if (action === 'down') moveItem(id, 1);
      if (action === 'duplicate') duplicateItem(id);
      if (action === 'delete') removeItem(id);
    });
    el.itemsList.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const input = event.target;
      if (!input.matches('[data-item-field]')) return;
      if (input.dataset.itemField !== 'description' && input.dataset.itemField !== 'detail') return;
      event.preventDefault();
      const row = input.closest('[data-item]');
      const isLast = row === el.itemsList.lastElementChild;
      if (isLast) addItem(row.dataset.item);
      else {
        const next = row.nextElementSibling;
        next?.querySelector('[data-item-field="description"]')?.focus();
      }
    });

    /* presets */
    el.fromPresets.addEventListener('change', () => applyPreset('senders', el.fromPresets.value));
    el.toPresets.addEventListener('change', () => applyPreset('clients', el.toPresets.value));
    $('#btnSaveFromPreset').addEventListener('click', () => savePreset('senders'));
    $('#btnSaveToPreset').addEventListener('click', () => savePreset('clients'));
    $('#btnDeleteFromPreset').addEventListener('click', () => deletePreset('senders'));
    $('#btnDeleteToPreset').addEventListener('click', () => deletePreset('clients'));

    /* document actions */
    $('#btnAutoNumber').addEventListener('click', autoNumber);
    $('#btnNew').addEventListener('click', newInvoice);
    $('#btnDuplicate').addEventListener('click', duplicateInvoice);
    $('#btnSaveHistory').addEventListener('click', () => saveToHistory());
    $('#btnExport2').addEventListener('click', exportJSON);
    $('#btnExport').addEventListener('click', exportJSON);
    $('#btnImport').addEventListener('click', () => el.fileImport.click());
    $('#btnImport2').addEventListener('click', () => el.fileImport.click());
    el.fileImport.addEventListener('change', () => {
      const file = el.fileImport.files && el.fileImport.files[0];
      if (file) importJSON(file);
      el.fileImport.value = '';
    });

    /* logo */
    $('#btnLogo').addEventListener('click', () => {
      if (!gate.can('brand')) {
        openScrim(el.licenseScrim);
        renderLicense();
        return;
      }
      el.fileLogo.click();
    });
    el.fileLogo.addEventListener('change', async () => {
      const file = el.fileLogo.files && el.fileLogo.files[0];
      el.fileLogo.value = '';
      if (!file) return;
      try {
        const dataUrl = await imageToDataUrl(file, { maxWidth: 520, maxHeight: 260 });
        if (dataUrl.length > MODEL.LIMITS.dataUrl) {
          showToast(t('toast.logoBig'), 'error');
          return;
        }
        commit((invoice) => {
          invoice.from.logo = dataUrl;
        });
      } catch (error) {
        showToast(error.message === 'type' ? t('toast.logoType') : t('toast.logoBig'), 'error');
      }
    });
    $('#btnLogoRemove').addEventListener('click', () => {
      commit((invoice) => {
        invoice.from.logo = '';
      });
    });

    /* signature */
    $('#btnSignDraw').addEventListener('click', () => {
      if (!gate.can('brand')) {
        openScrim(el.licenseScrim);
        renderLicense();
        return;
      }
      openSignature();
    });
    $('#btnSignPadClear').addEventListener('click', () => {
      ui.signPad?.clear();
      $('#signPadHint').hidden = false;
    });
    $('#btnSignPadSave').addEventListener('click', saveSignature);
    $('#btnSignUpload').addEventListener('click', () => {
      if (!gate.can('brand')) {
        openScrim(el.licenseScrim);
        renderLicense();
        return;
      }
      el.fileSign.click();
    });
    el.fileSign.addEventListener('change', async () => {
      const file = el.fileSign.files && el.fileSign.files[0];
      el.fileSign.value = '';
      if (!file) return;
      try {
        const dataUrl = await imageToDataUrl(file, { maxWidth: 640, maxHeight: 300 });
        commit((invoice) => {
          invoice.signature.mode = 'image';
          invoice.signature.dataUrl = dataUrl;
        });
      } catch {
        showToast(t('toast.logoType'), 'error');
      }
    });
    $('#btnSignClear').addEventListener('click', () => {
      commit((invoice) => {
        invoice.signature.mode = 'none';
        invoice.signature.dataUrl = '';
      });
    });

    /* zoom */
    $('#btnZoomIn').addEventListener('click', () => setZoom(clamp((ui.scale || 1) + 0.1, 0.2, 2)));
    $('#btnZoomOut').addEventListener('click', () => setZoom(clamp((ui.scale || 1) - 0.1, 0.2, 2)));
    $('#btnZoomFit').addEventListener('click', () => setZoom('fit'));

    /* checks popover */
    $('#btnChecks').addEventListener('click', () => {
      el.reviewPop.hidden = !el.reviewPop.hidden;
    });
    document.addEventListener('click', (event) => {
      if (el.reviewPop.hidden) return;
      if (el.reviewPop.contains(event.target) || event.target.closest('#btnChecks')) return;
      el.reviewPop.hidden = true;
    });

    /* print */
    $('#btnPrint').addEventListener('click', print);
    $('#btnPrint2').addEventListener('click', print);
    global.addEventListener('beforeprint', () => applyPrintPage(store.invoice.meta.paper));

    /* theme + language */
    $('#btnTheme').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      store.setSetting('theme', next);
    });
    $('#btnLang').addEventListener('click', () => {
      const next = i18n.locale === 'ko' ? 'en' : 'ko';
      i18n.setLocale(next);
      store.setSetting('uiLocale', next);
      applyI18n();
      ui.itemsSignature = '';
      render();
      if (!el.licenseScrim.hidden) renderLicense();
      if (!el.historyScrim.hidden) renderHistory();
    });

    /* license */
    $('#btnLicense').addEventListener('click', () => {
      openScrim(el.licenseScrim);
      renderLicense();
    });
    $('#btnUpgrade').addEventListener('click', () => {
      openScrim(el.licenseScrim);
      renderLicense();
    });
    $('#btnActivate').addEventListener('click', activateLicense);
    el.licenseKey.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') activateLicense();
    });
    $('#btnDeactivate').addEventListener('click', deactivateLicense);

    /* history */
    $('#btnHistory').addEventListener('click', () => {
      renderHistory();
      openScrim(el.historyScrim);
    });
    el.histBody.addEventListener('click', (event) => {
      const row = event.target.closest('[data-history]');
      if (!row) return;
      const action = event.target.closest('[data-history-action]');
      if (!action) return;
      if (action.dataset.historyAction === 'restore') restoreHistory(row.dataset.history);
      if (action.dataset.historyAction === 'delete') {
        store.removeFromHistory(row.dataset.history);
        renderHistory();
        renderProStrip();
      }
    });

    /* modal close */
    document.addEventListener('click', (event) => {
      const closer = event.target.closest('[data-close]');
      if (closer) closeScrim($('#' + closer.dataset.close));
      if (event.target.classList.contains('scrim')) closeScrim(event.target);
    });

    /* keyboard */
    document.addEventListener('keydown', (event) => {
      const mod = event.metaKey || event.ctrlKey;
      if (event.key === 'Escape') {
        el.reviewPop.hidden = true;
        [el.licenseScrim, el.historyScrim, el.signScrim].forEach((node) => {
          if (!node.hidden) closeScrim(node);
        });
        return;
      }
      if (!mod) return;
      if (event.key.toLowerCase() === 'z') {
        event.preventDefault();
        const moved = event.shiftKey ? store.redo() : store.undo();
        if (moved) {
          blurEditorField();
          ui.itemsSignature = '';
          render();
          showToast(event.shiftKey ? t('toast.redo') : t('toast.undo'));
        }
      }
      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        exportJSON();
      }
      if (event.key.toLowerCase() === 'p') {
        event.preventDefault();
        print();
      }
    });

    /* resize */
    let resizeTimer = 0;
    global.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        applyScale();
        if (!el.signScrim.hidden) ui.signPad?.resize();
      }, 120);
    });

    /* storage state + one render pipeline for every model change */
    store.subscribe((event) => {
      if (event.type === 'storage-error') {
        showToast(t('toast.storageBlocked'), 'error');
        return;
      }
      scheduleRender();
      if (event.type === 'presets') renderPresets(store.invoice);
      if (event.type === 'history') renderProStrip();
    });
  }

  function print() {
    if (ui.scale !== 1) {
      const previous = ui.zoom;
      ui.sheet.style.zoom = '1';
      global.print();
      ui.sheet.style.zoom = String(ui.scale);
      ui.zoom = previous;
    } else {
      global.print();
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Start                                                                    */
  /* ------------------------------------------------------------------------ */

  async function start() {
    document.documentElement.dataset.theme = persisted.settings.theme === 'light' ? 'light' : 'dark';
    applyI18n();

    await gate.init();
    if (!gate.templateAllowed(store.invoice.meta.template)) {
      store.invoice.meta.template = 'minimal';
      store.saveNow();
    }

    bind();
    setTab('document');
    ui.itemsSignature = '';
    render();
    renderLicense();

    if (!store.adapter.persistent) showToast(t('toast.storageBlocked'), 'error');

    // Fonts and layout settle a frame later; re-measure so the fit is exact.
    requestAnimationFrame(applyScale);
    setTimeout(applyScale, 260);
  }

  start();

  /* Exposed for the test harness only — the app never reads it back. */
  global.__IVS_APP__ = {
    store,
    gate,
    i18n,
    render,
    setTab,
    exportJSON,
    importJSON,
    saveToHistory,
    newInvoice,
    duplicateInvoice,
    applyPreset,
    savePreset,
    addItem,
    removeItem,
    moveItem,
    duplicateItem,
    print,
    uiState: ui,
  };
})(window);

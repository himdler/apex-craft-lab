/**
 * Local Invoice Studio — document templates
 * ---------------------------------------------------------------------------
 * Four layouts, one data shape. Each renderer returns the full `<article>` for
 * the printed page — markup only, no event handlers — so the preview and the
 * print output are the same HTML and cannot drift.
 *
 * Everything that comes from the user is escaped through `esc`; the only
 * attribute that carries a user value is the accent colour, which
 * `normalizeInvoice` has already reduced to `#rrggbb`.
 *
 * @module src/templates
 */
(function (global) {
  'use strict';

  const IVS = (global.IVS = global.IVS || {});

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ESCAPES[c]);

  /** Multi-line user text → escaped lines joined with <br>. */
  const lines = (value) =>
    String(value == null ? '' : value)
      .split(/\r?\n/)
      .map((line) => esc(line))
      .filter((line, i, all) => !(line === '' && (i === 0 || i === all.length - 1)))
      .join('<br>');

  const money = IVS.money;

  function makeFormatters(calc, invoice) {
    const cur = calc.currency;
    const plain = invoice.meta.kind === 'statement';
    return {
      cur,
      /** Money as printed in the line-item table (no symbol). */
      cell: (value) => money.format(value, cur, { plain: true }),
      /** Money in the totals block. */
      total: (value) => money.format(value, cur, { plain }),
      /** Money inline in prose (always with its symbol). */
      text: (value) => money.format(value, cur),
      plain,
    };
  }

  function partyFields(party, L, opts = {}) {
    const out = [];
    if (party.contact) out.push({ k: 'contact', v: party.contact });
    if (party.address) out.push({ k: 'address', v: party.address, br: true });
    if (party.email) out.push({ k: 'email', v: party.email });
    if (party.phone) out.push({ k: 'phone', v: party.phone });
    if (party.website) out.push({ k: 'website', v: party.website });
    if (party.taxId && !opts.hideTax) out.push({ k: 'taxId', v: party.taxId });
    return out;
  }

  function logoTag(invoice, cls) {
    const logo = invoice.from.logo;
    if (!logo) return '';
    return `<img class="${cls}" src="${esc(logo)}" alt="">`;
  }

  /* ------------------------------------------------------------------------ */
  /* Totals                                                                   */
  /* ------------------------------------------------------------------------ */

  /**
   * The rows shared by every template. Order matches the engine:
   * subtotal → discount → shipping → tax → total → paid → balance.
   */
  function totalRows(ctx, fmt) {
    const { invoice, calc, L } = ctx;
    const rows = [];
    const push = (label, value, kind, note) => rows.push({ label, value, kind, note });

    // A Korean statement (and any tax-inclusive invoice) prints Net → Tax →
    // Total: the discount and shipping are already folded into the net figure,
    // so printing them again would double count on paper.
    const netMode = invoice.meta.kind === 'statement' || calc.taxInclusive;
    const showSubtotal = netMode
      ? calc.taxMinor > 0 || calc.paidMinor > 0
      : calc.discountMinor > 0 || calc.shippingMinor > 0 || calc.taxMinor > 0 || calc.paidMinor > 0;
    if (showSubtotal) {
      if (netMode) push(L['supplyLabel'], fmt.total(calc.supply), 'sub');
      else push(L['subtotal'], fmt.total(calc.subtotal), 'sub');
    }

    if (!netMode && calc.discountMinor > 0) {
      push(
        calc.discountLabel ? `${L['discount']} ${calc.discountLabel}` : L['discount'],
        '-' + fmt.total(calc.discount),
        'discount'
      );
    }
    if (!netMode && calc.shippingMinor > 0) push(L['shipping'], fmt.total(calc.shipping), 'ship');

    if (calc.taxMinor > 0) {
      const buckets = calc.taxBuckets.length && calc.taxMode === 'per-line'
        ? calc.taxBuckets
        : [{ rate: calc.taxRate, amount: calc.tax, shipping: false }];
      for (const bucket of buckets) {
        const rate = money.formatRate(bucket.rate);
        const label = bucket.shipping
          ? `${L['shipping']} ${L['tax']} ${rate}`
          : `${L['tax']} ${rate}`;
        push(label, fmt.total(bucket.amount), 'tax');
      }
    }

    const settled = calc.paidMinor > 0;
    push(L['total'], fmt.total(calc.total), settled ? 'total' : 'grand');

    if (calc.taxInclusive && calc.taxMinor > 0) {
      rows[rows.length - 1].note = L['taxIncluded'].replace('{rate}', money.formatRate(calc.taxRate));
    }

    if (settled) {
      push(L['paid'], '-' + fmt.total(calc.paid), 'paid');
      push(L['balance'], fmt.total(calc.balance), 'grand');
      rows[rows.length - 1].balance = true;
    }
    return rows;
  }

  function rowsHtml(rows, cls = {}) {
    return rows
      .map(
        (row) =>
          `<tr class="${cls[row.kind] || ''}${row.balance ? ' is-balance' : ''}" data-kind="${row.kind}">` +
          `<th scope="row">${esc(row.label)}${row.note ? ` <span class="tnote">(${esc(row.note)})</span>` : ''}</th>` +
          `<td class="num">${esc(row.value)}</td>` +
          `</tr>`
      )
      .join('');
  }

  /** Items table cells shared by the three sales-document templates. */
  function itemCells(line, fmt, ctx) {
    const { invoice } = ctx;
    const showTax = invoice.meta.kind === 'statement' || invoice.totals.tax.mode === 'per-line';
    const qty = money.formatQty(line.qty) + (line.unit ? ` <span class="unit">${esc(line.unit)}</span>` : '');
    const desc =
      `${esc(line.description) || '<span class="blank">—</span>'}` +
      (line.detail ? `<span class="detail">${esc(line.detail)}</span>` : '');
    const cells = [
      `<td class="c-desc">${desc}</td>`,
      `<td class="c-qty num">${qty}</td>`,
      `<td class="c-price num">${esc(fmt.cell(line.unitPrice))}</td>`,
    ];
    if (showTax) {
      cells.push(`<td class="c-supply num">${esc(fmt.cell(line.supply))}</td>`);
      cells.push(`<td class="c-tax num">${esc(fmt.cell(line.taxAmount || 0))}</td>`);
    } else {
      cells.push(`<td class="c-amount num">${esc(fmt.cell(line.amount))}</td>`);
    }
    return cells.join('');
  }

  function itemHead(fmt, ctx) {
    const { invoice, L } = ctx;
    const showTax = invoice.meta.kind === 'statement' || invoice.totals.tax.mode === 'per-line';
    const heads = [
      `<th class="c-desc">${esc(L['col.description'])}</th>`,
      `<th class="c-qty num">${esc(L['col.qty'])}</th>`,
      `<th class="c-price num">${esc(L['col.price'])}</th>`,
    ];
    if (showTax) {
      heads.push(`<th class="c-supply num">${esc(L['col.supply'])}</th>`);
      heads.push(`<th class="c-tax num">${esc(L['col.tax'])}</th>`);
    } else {
      heads.push(`<th class="c-amount num">${esc(L['col.amount'])}</th>`);
    }
    return heads.join('');
  }

  const itemCols = (ctx) =>
    ctx.invoice.meta.kind === 'statement' || ctx.invoice.totals.tax.mode === 'per-line' ? 5 : 4;

  function statusPill(invoice, L, cls = '') {
    if (invoice.showStatus === false) return '';
    const status = invoice.meta.status;
    const tone = status === 'draft' ? 'draft' : status === 'sent' ? 'sent' : 'paid';
    const text =
      status === 'draft' ? L['status.draft'] : status === 'sent' ? L['status.sent'] : L['status.paidStamp'] || L['status.paid'];
    return `<span class="pill ${cls ? cls + ' ' : ''}pill--${tone}">${esc(text)}</span>`;
  }

  function signatureBlock(ctx, cls = 'sign') {
    const sig = ctx.invoice.signature;
    if (!sig || sig.mode === 'none') return '';
    const visual =
      sig.mode === 'typed' || !sig.dataUrl
        ? `<div class="${cls}-typed">${esc(sig.name || '')}</div>`
        : `<img class="${cls}-image" src="${esc(sig.dataUrl)}" alt="">`;
    const meta = [sig.name, sig.role].filter(Boolean).map(esc).join(' · ');
    return (
      `<div class="${cls}">` +
      `<div class="${cls}-visual">${visual}</div>` +
      `<div class="${cls}-rule"></div>` +
      `<div class="${cls}-meta">${meta || esc(ctx.L['signature'])}</div>` +
      `</div>`
    );
  }

  function creditLine(ctx, cls = 'credit') {
    if (ctx.isPro) return '';
    return `<div class="${cls}">${esc(ctx.creditText)}</div>`;
  }

  function unitNote(ctx, fmt, cls = 'unitnote') {
    const currency = fmt.cur;
    return `<div class="${cls}">${esc(ctx.L['unitNote'].replace('{currency}', currency))}</div>`;
  }

  /* ------------------------------------------------------------------------ */
  /* 1. Minimal (free)                                                        */
  /* ------------------------------------------------------------------------ */

  function renderMinimal(ctx) {
    const { invoice, calc, L } = ctx;
    const fmt = makeFormatters(calc, invoice);
    const rows = totalRows(ctx, fmt);
    const from = invoice.from;
    const to = invoice.to;

    return `
<article class="sheet sheet--minimal" data-template="minimal" lang="${esc(invoice.meta.locale)}" data-density="${esc(invoice.meta.density)}" style="--doc-accent:${esc(invoice.meta.accent)}">
  <header class="mi-head">
    <div class="mi-brand">
      ${logoTag(invoice, 'mi-logo')}
      <div class="mi-brand-text">
        <div class="mi-brand-name">${esc(from.name)}</div>
        ${from.contact ? `<div class="mi-brand-sub">${esc(from.contact)}</div>` : ''}
      </div>
    </div>
    <div class="mi-doc">
      <div class="mi-doc-title">${esc(L['title.' + invoice.meta.kind])}</div>
      <div class="mi-doc-number">${esc(invoice.meta.number)}</div>
      ${statusPill(invoice, L, 'mi-pill')}
    </div>
  </header>

  <div class="mi-rule"></div>

  <section class="mi-meta">
    <div class="mi-meta-item"><span>${esc(L['doc.issue'])}</span><strong>${esc(money.formatDate(invoice.meta.issueDate, invoice.meta.locale))}</strong></div>
    <div class="mi-meta-item"><span>${esc(L['doc.due'])}</span><strong>${esc(money.formatDate(invoice.meta.dueDate, invoice.meta.locale))}</strong></div>
    <div class="mi-meta-item"><span>${esc(L['doc.terms'])}</span><strong>${esc(ctx.termText)}</strong></div>
    ${invoice.meta.poNumber ? `<div class="mi-meta-item"><span>${esc(L['doc.po'])}</span><strong>${esc(invoice.meta.poNumber)}</strong></div>` : ''}
  </section>

  <section class="mi-parties">
    <div class="mi-party">
      <div class="mi-label">${esc(L['from'])}</div>
      <div class="mi-party-name">${esc(from.name)}</div>
      ${from.address ? `<div class="mi-party-addr">${lines(from.address)}</div>` : ''}
      <div class="mi-party-links">${[from.email, from.phone, from.website].filter(Boolean).map(esc).join(' · ')}</div>
      ${from.taxId ? `<div class="mi-party-tax">${esc(L['taxId'])} ${esc(from.taxId)}</div>` : ''}
    </div>
    <div class="mi-party">
      <div class="mi-label">${esc(L['billTo'])}</div>
      <div class="mi-party-name">${esc(to.name)}</div>
      ${partyFields(to, L)
        .map((field) =>
          field.br
            ? `<div class="mi-party-addr">${lines(field.v)}</div>`
            : `<div class="mi-party-links">${esc(field.v)}</div>`
        )
        .join('')}
    </div>
  </section>

  <table class="mi-items">
    <thead><tr>${itemHead(fmt, ctx)}</tr></thead>
    <tbody>
      ${calc.lines.map((line) => `<tr>${itemCells(line, fmt, ctx)}</tr>`).join('')}
    </tbody>
  </table>
  ${unitNote(ctx, fmt, 'mi-unitnote')}

  <section class="mi-foot">
    <div class="mi-notes">
      ${invoice.notes.memo ? `<div class="mi-note-block"><div class="mi-label">${esc(L['memo'])}</div><p>${lines(invoice.notes.memo)}</p></div>` : ''}
      ${invoice.notes.terms ? `<div class="mi-note-block"><div class="mi-label">${esc(L['terms'])}</div><p>${lines(invoice.notes.terms)}</p></div>` : ''}
      ${signatureBlock(ctx, 'mi-sign')}
    </div>
    <table class="mi-totals totals">${rowsHtml(rows, { grand: 'is-grand', total: 'is-total', sub: 'is-sub', tax: 'is-tax', paid: 'is-paid', discount: 'is-discount', ship: 'is-ship' })}</table>
  </section>

  ${creditLine(ctx, 'mi-credit')}
</article>`;
  }

  /* ------------------------------------------------------------------------ */
  /* 2. Editorial                                                             */
  /* ------------------------------------------------------------------------ */

  function renderEditorial(ctx) {
    const { invoice, calc, L } = ctx;
    const fmt = makeFormatters(calc, invoice);
    const rows = totalRows(ctx, fmt);
    const from = invoice.from;
    const to = invoice.to;
    const title = L['title.' + invoice.meta.kind];

    return `
<article class="sheet sheet--editorial" data-template="editorial" lang="${esc(invoice.meta.locale)}" data-density="${esc(invoice.meta.density)}" style="--doc-accent:${esc(invoice.meta.accent)}">
  <header class="ed-head">
    <div class="ed-head-left">
      ${logoTag(invoice, 'ed-logo')}
      <div class="ed-kicker">${esc(from.name)}</div>
      <h1 class="ed-title">${esc(title)}<span class="ed-dot">.</span></h1>
      <div class="ed-number">${esc(invoice.meta.number)} ${statusPill(invoice, L, 'ed-pill')}</div>
    </div>
    <div class="ed-head-right">
      <div class="ed-from">
        <div class="ed-label">${esc(L['from'])}</div>
        <div class="ed-from-name">${esc(from.name)}</div>
        ${from.address ? `<div class="ed-from-addr">${lines(from.address)}</div>` : ''}
        <div class="ed-from-links">${[from.email, from.phone, from.website].filter(Boolean).map(esc).join('<br>')}</div>
        ${from.taxId ? `<div class="ed-from-tax">${esc(L['taxId'])} ${esc(from.taxId)}</div>` : ''}
      </div>
    </div>
  </header>

  <section class="ed-meta">
    <div><span>${esc(L['doc.issue'])}</span><strong>${esc(money.formatDate(invoice.meta.issueDate, invoice.meta.locale))}</strong></div>
    <div><span>${esc(L['doc.due'])}</span><strong>${esc(money.formatDate(invoice.meta.dueDate, invoice.meta.locale))}</strong></div>
    <div><span>${esc(L['doc.terms'])}</span><strong>${esc(ctx.termText)}</strong></div>
    ${invoice.meta.poNumber ? `<div><span>${esc(L['doc.po'])}</span><strong>${esc(invoice.meta.poNumber)}</strong></div>` : ''}
  </section>

  <section class="ed-parties">
    <div class="ed-party">
      <div class="ed-label">${esc(L['billTo'])}</div>
      <div class="ed-party-name">${esc(to.name)}</div>
      ${partyFields(to, L)
        .map((f) => (f.br ? `<div class="ed-party-addr">${lines(f.v)}</div>` : `<div class="ed-party-line">${esc(f.v)}</div>`))
        .join('')}
    </div>
  </section>

  <table class="ed-items">
    <thead><tr>${itemHead(fmt, ctx)}</tr></thead>
    <tbody>${calc.lines.map((line) => `<tr>${itemCells(line, fmt, ctx)}</tr>`).join('')}</tbody>
  </table>
  ${unitNote(ctx, fmt, 'ed-unitnote')}

  <section class="ed-close">
    <div class="ed-notes">
      ${invoice.notes.memo ? `<p class="ed-memo">${lines(invoice.notes.memo)}</p>` : ''}
      ${invoice.notes.terms ? `<div class="ed-terms"><div class="ed-label">${esc(L['terms'])}</div><p>${lines(invoice.notes.terms)}</p></div>` : ''}
      ${signatureBlock(ctx, 'ed-sign')}
    </div>
    <div class="ed-totals-wrap">
      <table class="ed-totals totals">${rowsHtml(rows, { grand: 'is-grand', total: 'is-total', sub: 'is-sub', tax: 'is-tax', paid: 'is-paid', discount: 'is-discount', ship: 'is-ship' })}</table>
    </div>
  </section>

  ${L['thanks'] || !ctx.isPro ? `<footer class="ed-footer">
    <span>${esc(L['thanks'])}</span>
    ${creditLine(ctx, 'ed-credit')}
  </footer>` : ''}
</article>`;
  }

  /* ------------------------------------------------------------------------ */
  /* 3. Mono Studio                                                           */
  /* ------------------------------------------------------------------------ */

  function renderMono(ctx) {
    const { invoice, calc, L } = ctx;
    const fmt = makeFormatters(calc, invoice);
    const rows = totalRows(ctx, fmt);
    const from = invoice.from;
    const to = invoice.to;
    const kv = (key, value) =>
      value ? `<div class="mo-kv"><span class="mo-k">${esc(key)}</span><span class="mo-dots"></span><span class="mo-v">${esc(value)}</span></div>` : '';

    return `
<article class="sheet sheet--mono" data-template="mono" lang="${esc(invoice.meta.locale)}" data-density="${esc(invoice.meta.density)}" style="--doc-accent:${esc(invoice.meta.accent)}">
  <header class="mo-head">
    <div class="mo-head-left">
      ${logoTag(invoice, 'mo-logo')}
      <div>
        <div class="mo-name">${esc(from.name).toUpperCase()}</div>
        <div class="mo-sub">${esc([from.website, from.email].filter(Boolean).join(' / '))}</div>
      </div>
    </div>
    <div class="mo-head-right">${esc(invoice.meta.number)}</div>
  </header>

  <div class="mo-title-row">
    <div class="mo-title">${esc(L['title.' + invoice.meta.kind]).toUpperCase()}</div>
    <div class="mo-title-meta">
      <span>${esc(money.formatDate(invoice.meta.issueDate, invoice.meta.locale))}</span>
      <span class="mo-sep">/</span>
      <span>${esc(L['doc.due'])} ${esc(money.formatDate(invoice.meta.dueDate, invoice.meta.locale))}</span>
      ${statusPill(invoice, L, 'mo-pill')}
    </div>
  </div>

  <div class="mo-parties">
    <div class="mo-party">
      <div class="mo-party-head">${esc(L['from'])}</div>
      ${kv('NAME', from.name)}
      ${kv('ADDR', from.address.replace(/\r?\n/g, ', '))}
      ${kv('TEL', from.phone)}
      ${kv('MAIL', from.email)}
      ${from.taxId ? kv(esc(L['taxIdShort']), from.taxId) : ''}
    </div>
    <div class="mo-party">
      <div class="mo-party-head">${esc(L['billTo'])}</div>
      ${kv('NAME', to.name)}
      ${kv('ATTN', to.contact)}
      ${kv('ADDR', to.address.replace(/\r?\n/g, ', '))}
      ${kv('MAIL', to.email)}
      ${to.taxId ? kv(esc(L['taxIdShort']), to.taxId) : ''}
    </div>
  </div>

  <table class="mo-table">
    <thead><tr>${itemHead(fmt, ctx)}</tr></thead>
    <tbody>${calc.lines.map((line) => `<tr>${itemCells(line, fmt, ctx)}</tr>`).join('')}</tbody>
  </table>
  ${unitNote(ctx, fmt, 'mo-unitnote')}

  <section class="mo-close">
    <div class="mo-notes">
      ${invoice.notes.memo ? `<div class="mo-note"><div class="mo-party-head">${esc(L['memo'])}</div><p>${lines(invoice.notes.memo)}</p></div>` : ''}
      ${invoice.notes.terms ? `<div class="mo-note"><div class="mo-party-head">${esc(L['terms'])}</div><p>${lines(invoice.notes.terms)}</p></div>` : ''}
      ${signatureBlock(ctx, 'mo-sign')}
    </div>
    <div class="mo-total-box">
      <table class="mo-totals totals">${rowsHtml(rows, { grand: 'is-grand', total: 'is-total', sub: 'is-sub', tax: 'is-tax', paid: 'is-paid', discount: 'is-discount', ship: 'is-ship' })}</table>
    </div>
  </section>

  ${creditLine(ctx, 'mo-credit')}
</article>`;
  }

  /* ------------------------------------------------------------------------ */
  /* 4. Classic Formal                                                        */
  /* ------------------------------------------------------------------------ */

  function renderClassic(ctx) {
    const { invoice, calc, L } = ctx;
    const fmt = makeFormatters(calc, invoice);
    const rows = totalRows(ctx, fmt);
    const from = invoice.from;
    const to = invoice.to;
    const isStatement = invoice.meta.kind === 'statement';

    const metaRows = [
      [L['doc.number'], invoice.meta.number],
      [L['doc.issue'], money.formatDate(invoice.meta.issueDate, invoice.meta.locale)],
      [L['doc.due'], money.formatDate(invoice.meta.dueDate, invoice.meta.locale)],
      [L['doc.terms'], ctx.termText],
      invoice.meta.poNumber ? [L['doc.po'], invoice.meta.poNumber] : null,
    ]
      .filter(Boolean)
      .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
      .join('');

    const taxLine = (party) =>
      party.taxId ? `<div class="cl-box-tax">${esc(L['taxId'])} : ${esc(party.taxId)}</div>` : '';

    return `
<article class="sheet sheet--classic" data-template="classic" lang="${esc(invoice.meta.locale)}" data-density="${esc(invoice.meta.density)}" style="--doc-accent:${esc(invoice.meta.accent)}">
  <header class="cl-letterhead">
    ${logoTag(invoice, 'cl-logo')}
    <div class="cl-name">${esc(from.name)}</div>
    ${from.address ? `<div class="cl-addr">${lines(from.address)}</div>` : ''}
    <div class="cl-contact">${[from.phone, from.email, from.website].filter(Boolean).map(esc).join('  ·  ')}</div>
    ${isStatement && from.taxId ? `<div class="cl-contact">${esc(L['taxId'])} ${esc(from.taxId)}</div>` : ''}
  </header>

  <div class="cl-rule"></div>

  <div class="cl-title-row">
    <h1 class="cl-title">${esc(L['title.' + invoice.meta.kind])}</h1>
    ${statusPill(invoice, L, 'cl-pill')}
  </div>

  <section class="cl-boxes">
    <div class="cl-box">
      <div class="cl-box-label">${esc(L['billTo'])}</div>
      <div class="cl-box-name">${esc(to.name)}</div>
      <div class="cl-box-body">${partyFields(to, L, { hideTax: true }).map((f) => (f.br ? lines(f.v) : esc(f.v))).join('<br>')}</div>
      ${taxLine(to)}
    </div>
    <table class="cl-meta"><tbody>${metaRows}</tbody></table>
  </section>

  <table class="cl-table">
    <thead><tr>${itemHead(fmt, ctx)}</tr></thead>
    <tbody>${calc.lines.map((line) => `<tr>${itemCells(line, fmt, ctx)}</tr>`).join('')}</tbody>
  </table>
  ${unitNote(ctx, fmt, 'cl-unitnote')}

  <section class="cl-close">
    <div class="cl-notes">
      ${invoice.notes.memo ? `<div class="cl-note"><div class="cl-box-label">${esc(L['memo'])}</div><p>${lines(invoice.notes.memo)}</p></div>` : ''}
      ${invoice.notes.terms ? `<div class="cl-note"><div class="cl-box-label">${esc(L['terms'])}</div><p>${lines(invoice.notes.terms)}</p></div>` : ''}
      ${invoice.signature.mode !== 'none' ? signatureBlock(ctx, 'cl-sign') : ''}
    </div>
    <table class="cl-totals totals">${rowsHtml(rows, { grand: 'is-grand', total: 'is-total', sub: 'is-sub', tax: 'is-tax', paid: 'is-paid', discount: 'is-discount', ship: 'is-ship' })}</table>
  </section>

  ${L['thanks'] || !ctx.isPro ? `<footer class="cl-footer">
    <span class="cl-thanks">${esc(L['thanks'])}</span>
    ${creditLine(ctx, 'cl-credit')}
  </footer>` : ''}
</article>`;
  }

  const RENDERERS = {
    minimal: renderMinimal,
    editorial: renderEditorial,
    mono: renderMono,
    classic: renderClassic,
  };

  /**
   * @param {object} ctx {invoice, calc, L, labels, isPro, creditText, termText}
   * @returns {string} the printable <article>
   */
  function render(ctx) {
    const fn = RENDERERS[ctx.invoice.meta.template] || renderMinimal;
    return fn(ctx);
  }

  IVS.templates = Object.freeze({ render, RENDERERS, esc, lines, totalRows });
})(window);

/**
 * Local Invoice Studio — calculation engine
 * ---------------------------------------------------------------------------
 * Pure functions, no DOM, no storage. Everything the printed page shows comes
 * out of `computeTotals`, so the numbers on paper, in the totals panel and in
 * the exported JSON can never disagree.
 *
 * Order of operations (also the order the totals block prints):
 *   1. line amount      = round(qty × unit price)          → subtotal
 *   2. discount         = % of subtotal, or a flat amount  → net
 *   3. shipping         = added after the discount, taxed only if asked
 *   4. tax              = on (net + taxable shipping), added or extracted
 *   5. total            = net + shipping + tax
 *   6. balance due      = total − amount paid
 *
 * `inclusive` tax (EU VAT, Korean 부가세 포함) treats the entered prices as
 * tax-included and extracts the tax instead of adding it, so the total stays
 * the number the customer agreed to.
 *
 * @module src/engine
 */
(function (global) {
  'use strict';

  const IVS = (global.IVS = global.IVS || {});
  const M = () => IVS.money;

  const TEMPLATES = Object.freeze([
    Object.freeze({ id: 'minimal', pro: false }),
    Object.freeze({ id: 'editorial', pro: true }),
    Object.freeze({ id: 'mono', pro: true }),
    Object.freeze({ id: 'classic', pro: true }),
  ]);

  const TEMPLATE_IDS = Object.freeze(TEMPLATES.map((t) => t.id));
  const CURRENCY_CODES = Object.freeze(['USD', 'KRW', 'EUR', 'JPY', 'GBP']);
  const DOC_LOCALES = Object.freeze(['en', 'ko']);
  const DOC_KINDS = Object.freeze(['invoice', 'statement']);
  const STATUSES = Object.freeze(['draft', 'sent', 'paid']);
  const PAPERS = Object.freeze(['a4', 'letter']);
  const DENSITIES = Object.freeze(['compact', 'normal', 'roomy']);
  const TAX_MODES = Object.freeze(['none', 'percent', 'per-line']);
  const DISCOUNT_MODES = Object.freeze(['none', 'percent', 'amount']);

  /** Accent presets — the first one is the studio default. */
  const ACCENTS = Object.freeze([
    '#6b7bff', // indigo (studio)
    '#0f766e', // deep teal
    '#b45309', // amber ink
    '#be123c', // crimson
    '#1d4ed8', // cobalt
    '#3f3f46', // graphite
  ]);

  const num = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  };

  /**
   * Split an integer total across integer weights so the parts add up exactly
   * to the total (largest-remainder), never 1 cent short of the sum.
   */
  function allocate(totalMinor, weights) {
    const total = Math.round(num(totalMinor));
    const ws = weights.map((w) => Math.max(0, Math.round(num(w))));
    const sum = ws.reduce((a, b) => a + b, 0);
    if (!ws.length) return [];
    if (sum === 0) {
      const out = ws.map(() => 0);
      out[0] = total;
      return out;
    }
    const parts = ws.map((w) => Math.floor((total * w) / sum));
    let rest = total - parts.reduce((a, b) => a + b, 0);
    const order = ws
      .map((w, i) => ({ i, frac: (total * w) / sum - Math.floor((total * w) / sum) }))
      .sort((a, b) => b.frac - a.frac || a.i - b.i);
    let k = 0;
    while (rest !== 0 && order.length) {
      const step = rest > 0 ? 1 : -1;
      const target = order[k % order.length].i;
      parts[target] += step;
      rest -= step;
      k += 1;
      if (k > order.length * Math.abs(rest) + order.length * 2 + 1000) break;
    }
    return parts;
  }

  function effectiveTaxRate(item, tax) {
    if (tax.mode !== 'per-line') return num(tax.rate);
    const own = item && item.taxRate;
    if (own === null || own === undefined || own === '') return num(tax.rate);
    return Math.max(0, num(own));
  }

  /**
   * @param {object} invoice normalised invoice (see `normalizeInvoice`)
   * @returns {object} line amounts, every stage of the totals and the tax
   *          breakdown, in both display units and integer minor units.
   */
  function computeTotals(invoice) {
    const money = M();
    const currency = invoice.meta.currency;
    const decimals = money.decimalsOf(currency);
    const f = Math.pow(10, decimals);
    const toMinor = (v) => money.toMinor(v, currency);

    const tax = invoice.totals.tax;
    const discountCfg = invoice.totals.discount;
    const shipCfg = invoice.totals.shipping;

    /* 1 — lines ---------------------------------------------------------- */
    const lines = (invoice.items || []).map((item, index) => {
      const qty = num(item.qty);
      const unitPrice = num(item.unitPrice);
      const amountMinor = Math.round(money.roundHalfUp(qty * unitPrice, decimals) * f);
      return {
        index,
        id: item.id,
        description: item.description,
        detail: item.detail,
        qty,
        unit: item.unit || '',
        unitPrice,
        amountMinor,
        amount: money.fromMinor(amountMinor, currency),
        taxRate: effectiveTaxRate(item, tax),
        taxMinor: 0,
        taxAmount: 0,
      };
    });

    const subtotalMinor = lines.reduce((sum, line) => sum + line.amountMinor, 0);

    /* 2 — discount ------------------------------------------------------- */
    const discountValue = Math.max(0, num(discountCfg.value));
    let discountMinor = 0;
    if (discountCfg.mode === 'percent') {
      const pct = Math.min(100, discountValue);
      discountMinor = Math.round((subtotalMinor * pct) / 100);
    } else if (discountCfg.mode === 'amount') {
      discountMinor = Math.min(subtotalMinor, toMinor(discountValue));
    }
    discountMinor = Math.max(0, Math.min(subtotalMinor, discountMinor));
    const discountShares = allocate(discountMinor, lines.map((line) => line.amountMinor));
    lines.forEach((line, i) => {
      line.discountMinor = discountShares[i] || 0;
      line.discount = money.fromMinor(line.discountMinor, currency);
      line.netMinor = line.amountMinor - (discountShares[i] || 0);
      line.net = money.fromMinor(line.netMinor, currency);
    });

    const netMinor = subtotalMinor - discountMinor;

    /* 3 — shipping ------------------------------------------------------- */
    const shippingMinor = shipCfg.enabled ? Math.max(0, toMinor(shipCfg.amount)) : 0;
    const shippingTaxable = Boolean(shipCfg.enabled && shipCfg.taxable);

    /* 4 — tax ------------------------------------------------------------ */
    const rate = Math.max(0, num(tax.rate));
    let taxMinor = 0;
    /** @type {Array<{rate:number, baseMinor:number, amountMinor:number}>} */
    let buckets = [];

    if (tax.mode === 'percent' && rate > 0) {
      const baseMinor = netMinor + (shippingTaxable ? shippingMinor : 0);
      const amountMinor = tax.inclusive
        ? Math.round((baseMinor * rate) / (100 + rate))
        : Math.round((baseMinor * rate) / 100);
      taxMinor = Math.max(0, amountMinor);
      buckets = [{ rate, baseMinor, amountMinor: taxMinor }];
    } else if (tax.mode === 'per-line') {
      // Per rate: the tax is worked out on the group's whole base and then
      // split across its lines (largest remainder), so the printed 세액 column
      // adds up to the printed total instead of drifting a won per line.
      const groups = new Map();
      for (const line of lines) {
        if (!(line.taxRate > 0) || line.netMinor === 0) continue;
        line.taxRateUsed = line.taxRate;
        if (!groups.has(line.taxRate)) groups.set(line.taxRate, { rate: line.taxRate, lines: [], baseMinor: 0 });
        const group = groups.get(line.taxRate);
        group.lines.push(line);
        group.baseMinor += line.netMinor;
      }
      for (const group of groups.values()) {
        const groupTax = tax.inclusive
          ? Math.round((group.baseMinor * group.rate) / (100 + group.rate))
          : Math.round((group.baseMinor * group.rate) / 100);
        const shares = allocate(groupTax, group.lines.map((line) => line.netMinor));
        group.lines.forEach((line, i) => {
          line.taxMinor = shares[i] || 0;
          line.taxAmount = money.fromMinor(line.taxMinor, currency);
        });
        buckets.push({ rate: group.rate, baseMinor: group.baseMinor, amountMinor: Math.max(0, groupTax) });
      }
      if (shippingTaxable && rate > 0) {
        const amountMinor = tax.inclusive
          ? Math.round((shippingMinor * rate) / (100 + rate))
          : Math.round((shippingMinor * rate) / 100);
        buckets.push({ rate, baseMinor: shippingMinor, amountMinor, shipping: true });
      }
      taxMinor = buckets.reduce((sum, b) => sum + b.amountMinor, 0);
      buckets = buckets.sort((a, b) => b.rate - a.rate);
    }

    const taxableBaseMinor = netMinor + (shippingTaxable ? shippingMinor : 0);

    // Per-line supply: what the line contributes before tax. When the prices
    // include tax this is the net of the extracted tax, which is what a
    // 거래명세표 prints in 공급가액.
    lines.forEach((line) => {
      line.supplyMinor = tax.inclusive ? line.netMinor - (line.taxMinor || 0) : line.netMinor;
      line.supply = money.fromMinor(line.supplyMinor, currency);
    });

    /* 5 — total ---------------------------------------------------------- */
    // When tax is inclusive the entered prices already contain it, so the
    // total is the net of the discount plus shipping — the tax was extracted.
    const totalMinor = tax.inclusive ? netMinor + shippingMinor : netMinor + shippingMinor + taxMinor;

    /* 6 — payments ------------------------------------------------------- */
    const paidMinor = Math.max(0, toMinor(invoice.totals.amountPaid));
    const balanceMinor = totalMinor - paidMinor;

    const money2 = (minor) => money.fromMinor(minor, currency);

    return {
      currency,
      decimals,
      lines,
      subtotalMinor,
      subtotal: money2(subtotalMinor),
      discountMinor,
      discount: money2(discountMinor),
      discountLabel:
        discountCfg.mode === 'percent' && discountMinor > 0
          ? money.formatRate(Math.min(100, discountValue))
          : null,
      netMinor,
      net: money2(netMinor),
      shippingMinor,
      shipping: money2(shippingMinor),
      shippingTaxable,
      taxableBaseMinor,
      taxableBase: money2(taxableBaseMinor),
      taxMinor,
      tax: money2(taxMinor),
      taxMode: tax.mode,
      taxRate: rate,
      taxInclusive: Boolean(tax.inclusive),
      taxBuckets: buckets.map((b) => ({
        rate: b.rate,
        baseMinor: b.baseMinor,
        base: money2(b.baseMinor),
        amountMinor: b.amountMinor,
        amount: money2(b.amountMinor),
        shipping: Boolean(b.shipping),
      })),
      totalMinor,
      total: money2(totalMinor),
      paidMinor,
      paid: money2(paidMinor),
      balanceMinor,
      balance: money2(balanceMinor),
      isZero: totalMinor === 0 && subtotalMinor === 0,
      isPaid: totalMinor !== 0 && balanceMinor <= 0,
      isPartlyPaid: paidMinor > 0 && balanceMinor > 0,
      minorUnit: 1 / f,
      /** Net amount before tax — what a 거래명세표 calls 공급가액. */
      supplyMinor: totalMinor - taxMinor,
      supply: money2(totalMinor - taxMinor),
    };
  }

  /* ------------------------------------------------------------------------ */
  /* Invoice numbering                                                        */
  /* ------------------------------------------------------------------------ */

  /**
   * Next number in a series: `INV-2026-007` → `INV-2026-008`, and a new year
   * restarts the counter at 1 instead of continuing last year's series.
   *
   * @param {{last?: string, prefix?: string, year?: number|string, pad?: number}} opts
   */
  function nextNumber(opts = {}) {
    const money = M();
    const prefix = String(opts.prefix || 'INV').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'INV';
    const year = String(opts.year || money.todayISO().slice(0, 4));
    const pad = Math.max(1, Math.min(8, Math.round(num(opts.pad) || 3)));
    const last = String(opts.last || '').trim();
    const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d{4})-(\\d+)$`, 'i');
    const m = pattern.exec(last);
    if (!m) return `${prefix}-${year}-${String(1).padStart(pad, '0')}`;
    const lastYear = m[1];
    const lastSeq = Number(m[2]);
    const nextSeq = lastYear === year ? lastSeq + 1 : 1;
    return `${prefix}-${year}-${String(nextSeq).padStart(pad, '0')}`;
  }

  /** `INV-2026-014` → `{prefix:'INV', year:'2026', seq:14}` or null. */
  function parseNumber(value) {
    const m = /^([A-Za-z0-9]+)-(\d{4})-(\d{1,8})$/.exec(String(value || '').trim());
    if (!m) return null;
    return { prefix: m[1].toUpperCase(), year: m[2], seq: Number(m[3]), pad: m[3].length };
  }

  /** Suggested due date from the payment terms of the current invoice. */
  function dueDateFor(issueDate, termsDays) {
    const days = Number.isFinite(Number(termsDays)) ? Number(termsDays) : 14;
    return M().addDays(issueDate || M().todayISO(), days);
  }

  IVS.engine = Object.freeze({
    TEMPLATES,
    TEMPLATE_IDS,
    CURRENCY_CODES,
    DOC_LOCALES,
    DOC_KINDS,
    STATUSES,
    PAPERS,
    DENSITIES,
    TAX_MODES,
    DISCOUNT_MODES,
    ACCENTS,
    allocate,
    computeTotals,
    nextNumber,
    parseNumber,
    dueDateFor,
  });
})(window);

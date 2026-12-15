/**
 * Local Invoice Studio — invoice model
 * ---------------------------------------------------------------------------
 * One shape, three entry points: a new document, a document restored from the
 * browser, and a document read from a backup file. All three go through
 * `normalizeInvoice`, which fills defaults, clamps lengths, drops unknown
 * template/currency/colour values and refuses anything that is not an image
 * where an image is expected. A crafted backup file can therefore not inject
 * markup, a remote URL or a 200 MB string into the editor.
 *
 * @module src/model
 */
(function (global) {
  'use strict';

  const IVS = (global.IVS = global.IVS || {});
  const E = () => IVS.engine;
  const M = () => IVS.money;

  const LIMITS = Object.freeze({
    name: 120,
    line: 160,
    address: 400,
    text: 3000,
    description: 200,
    detail: 600,
    url: 300,
    taxId: 40,
    number: 40,
    items: 120,
    dataUrl: 1_600_000,
  });

  const SAMPLE_LOGO_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#14161a"/><path d="M20 44 L32 20 L44 44" fill="none" stroke="#6b7bff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="39" r="3" fill="#6b7bff"/></svg>'
  )}`;

  let seq = 0;
  function uid(prefix = 'id') {
    seq += 1;
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now().toString(36)}${seq.toString(36)}${rand}`;
  }

  const str = (value, max) => {
    const s = value == null ? '' : String(value);
    return max ? s.slice(0, max) : s;
  };

  const num = (value, fallback = 0) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };

  function normalizeDate(value, fallback) {
    const iso = str(value, 10).trim();
    return M().parseISO(iso) ? iso : fallback;
  }

  function normalizeDataUrl(value, warnings, label) {
    const raw = str(value, LIMITS.dataUrl + 200);
    if (!raw) return '';
    if (!/^data:image\/(png|jpe?g|webp|svg\+xml);/i.test(raw)) {
      warnings.push({ code: 'dropped_image', label });
      return '';
    }
    if (raw.length > LIMITS.dataUrl) {
      warnings.push({ code: 'image_too_large', label });
      return '';
    }
    // An SVG is only ours if it is inert: no scripts, no external references.
    if (/^data:image\/svg\+xml/i.test(raw)) {
      if (/<script|on[a-z]+\s*=|href\s*=\s*["']?(https?:|\/\/)/i.test(decodeURIComponentSafe(raw))) {
        warnings.push({ code: 'dropped_image', label });
        return '';
      }
    }
    return raw;
  }

  function decodeURIComponentSafe(value) {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  function normalizeColor(value, fallback) {
    const raw = str(value, 24).trim();
    if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(raw)) {
      return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase();
    }
    return fallback;
  }

  function pick(value, allowed, fallback) {
    const v = str(value, 24).trim().toLowerCase();
    return allowed.includes(v) ? v : fallback;
  }

  function normalizeParty(raw, fallbackName) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      name: str(s.name, LIMITS.name).trim() || fallbackName,
      contact: str(s.contact, LIMITS.name).trim(),
      address: str(s.address, LIMITS.address).trim(),
      email: str(s.email, LIMITS.line).trim(),
      phone: str(s.phone, LIMITS.line).trim(),
      website: str(s.website, LIMITS.url).trim(),
      taxId: str(s.taxId, LIMITS.taxId).trim(),
    };
  }

  const EMPTY_PARTY = Object.freeze({
    name: '',
    contact: '',
    address: '',
    email: '',
    phone: '',
    website: '',
    taxId: '',
  });

  function normalizeItem(raw, index, warnings) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const qtyGiven = s.qty !== undefined && s.qty !== null && s.qty !== '';
    const qty = qtyGiven ? num(s.qty, 0) : 1;
    const unitPrice = num(s.unitPrice, 0);
    let taxRate = s.taxRate;
    if (taxRate === '' || taxRate === null || taxRate === undefined) taxRate = null;
    else {
      taxRate = num(taxRate, null);
      if (taxRate !== null) taxRate = Math.max(0, Math.min(100, taxRate));
    }
    const item = {
      id: str(s.id, 40) || uid('item'),
      description: str(s.description, LIMITS.description).slice(0, LIMITS.description),
      detail: str(s.detail, LIMITS.detail),
      qty: Math.max(-1_000_000, Math.min(1_000_000, qty)),
      unit: str(s.unit, 16),
      unitPrice: Math.max(-1_000_000_000, Math.min(1_000_000_000, unitPrice)),
      taxRate,
    };
    if (!item.description && !item.unitPrice && index > 0) {
      // Keep the row: the customer may be about to type into it.
    }
    if (raw && s.taxRate !== undefined && taxRate === null) {
      warnings.push({ code: 'item_tax_reset', label: item.description || `#${index + 1}` });
    }
    return item;
  }

  function normalizeInvoice(raw, opts = {}) {
    const warnings = [];
    const src = raw && typeof raw === 'object' ? raw : {};
    const today = M().todayISO();
    const meta = src.meta && typeof src.meta === 'object' ? src.meta : {};
    const totals = src.totals && typeof src.totals === 'object' ? src.totals : {};
    const notes = src.notes && typeof src.notes === 'object' ? src.notes : {};
    const signature = src.signature && typeof src.signature === 'object' ? src.signature : {};
    const from = src.from && typeof src.from === 'object' ? src.from : {};

    const currency = pick(meta.currency, E().CURRENCY_CODES, 'USD').toUpperCase();
    const docLocale = pick(meta.locale, E().DOC_LOCALES, 'en');
    const kind = pick(meta.kind, E().DOC_KINDS, 'invoice');
    const status = pick(meta.status, E().STATUSES, 'draft');
    const template = pick(meta.template, E().TEMPLATE_IDS, 'minimal');
    const paper = pick(meta.paper, E().PAPERS, 'a4');
    const density = pick(meta.density, E().DENSITIES, 'normal');

    const issueDate = normalizeDate(meta.issueDate, today);
    const dueDate = normalizeDate(meta.dueDate, M().addDays(issueDate, 14));

    const itemsRaw = Array.isArray(src.items) ? src.items.slice(0, LIMITS.items) : [];
    if (Array.isArray(src.items) && src.items.length > LIMITS.items) {
      warnings.push({ code: 'items_truncated', limit: LIMITS.items });
    }
    const items = itemsRaw.map((item, i) => normalizeItem(item, i, warnings));
    if (!items.length) items.push(normalizeItem({ description: '', qty: 1, unitPrice: 0 }, 0, warnings));

    const discount = totals.discount && typeof totals.discount === 'object' ? totals.discount : {};
    const shipping = totals.shipping && typeof totals.shipping === 'object' ? totals.shipping : {};
    const tax = totals.tax && typeof totals.tax === 'object' ? totals.tax : {};

    const invoice = {
      schema: 1,
      id: str(src.id, 60) || uid('inv'),
      meta: {
        number: str(meta.number, LIMITS.number).trim() || E().nextNumber({ last: '', year: issueDate.slice(0, 4) }),
        issueDate,
        dueDate,
        termsDays: Math.max(0, Math.min(365, num(meta.termsDays, M().daysBetween(issueDate, dueDate) ?? 14))),
        status,
        currency,
        locale: docLocale,
        kind,
        template,
        accent: normalizeColor(meta.accent, E().ACCENTS[0]),
        density,
        paper,
        poNumber: str(meta.poNumber, LIMITS.number).trim(),
      },
      from: Object.assign(normalizeParty(from, 'Apex Craft Lab'), {
        logo: normalizeDataUrl(from.logo, warnings, 'logo'),
      }),
      to: normalizeParty(src.to, ''),
      items,
      totals: {
        discount: {
          mode: pick(discount.mode, E().DISCOUNT_MODES, 'none'),
          value: Math.max(0, num(discount.value, 0)),
        },
        shipping: {
          enabled: Boolean(shipping.enabled),
          amount: Math.max(0, num(shipping.amount, 0)),
          taxable: Boolean(shipping.taxable),
        },
        tax: {
          mode: pick(tax.mode, E().TAX_MODES, 'none'),
          rate: Math.max(0, Math.min(100, num(tax.rate, 0))),
          inclusive: Boolean(tax.inclusive),
        },
        amountPaid: Math.max(0, num(totals.amountPaid, 0)),
      },
      notes: {
        memo: str(notes.memo, LIMITS.text),
        terms: str(notes.terms, LIMITS.text),
      },
      signature: {
        mode: pick(signature.mode, ['none', 'draw', 'image', 'typed'], 'none'),
        dataUrl: normalizeDataUrl(signature.dataUrl, warnings, 'signature'),
        name: str(signature.name, LIMITS.name).trim(),
        role: str(signature.role, LIMITS.name).trim(),
      },
      showStatus: src.showStatus !== false,
    };
    if (invoice.signature.mode !== 'none' && !invoice.signature.dataUrl && invoice.signature.mode !== 'typed') {
      invoice.signature.mode = invoice.signature.name ? 'typed' : 'none';
    }
    return { invoice, warnings };
  }

  /* ------------------------------------------------------------------------ */
  /* Sample document                                                          */
  /* ------------------------------------------------------------------------ */

  /**
   * A realistic first document, not lorem ipsum: a studio invoice with hourly
   * and fixed-fee lines, a sales tax that is not a round number, and a partial
   * payment so the Balance Due line is visibly doing work.
   */
  function makeSampleInvoice() {
    const today = M().todayISO();
    const issue = today;
    const due = M().addDays(today, 14);
    const raw = {
      schema: 1,
      id: uid('inv'),
      meta: {
        number: `INV-${issue.slice(0, 4)}-001`,
        issueDate: issue,
        dueDate: due,
        termsDays: 14,
        status: 'sent',
        currency: 'USD',
        locale: 'en',
        kind: 'invoice',
        template: 'minimal',
        accent: E().ACCENTS[0],
        density: 'normal',
        paper: 'a4',
        poNumber: 'HF-2291',
      },
      from: {
        name: 'Apex Craft Lab',
        contact: 'Yunjin Park',
        address: '42 Seolleung-ro 8-gil\nGangnam-gu, Seoul 06193\nRepublic of Korea',
        email: 'hello@apexcraftlab.com',
        phone: '+82 2 555 0142',
        website: 'apexcraftlab.com',
        taxId: '123-45-67890',
        logo: SAMPLE_LOGO_SVG,
      },
      to: {
        name: 'Harbor & Finch Consulting',
        contact: 'Mira Sundqvist · Accounts',
        address: '1201 Western Ave, Suite 400\nSeattle, WA 98101\nUnited States',
        email: 'billing@harborfinch.com',
        phone: '+1 206 555 0134',
        website: '',
        taxId: '',
      },
      items: [
        {
          id: uid('item'),
          description: 'Catalog health audit — 250-product X-ray report',
          detail: 'Store crawl, app stack detection, price distribution, prioritised fix list',
          qty: 1,
          unit: '',
          unitPrice: 480,
          taxRate: null,
        },
        {
          id: uid('item'),
          description: 'Checkout copywriting — product page and cart',
          detail: 'Two revision rounds included',
          qty: 3,
          unit: 'hrs',
          unitPrice: 120,
          taxRate: null,
        },
        {
          id: uid('item'),
          description: 'Catalog cleanup script (handover + docs)',
          detail: '',
          qty: 1,
          unit: '',
          unitPrice: 260,
          taxRate: null,
        },
      ],
      totals: {
        discount: { mode: 'none', value: 0 },
        shipping: { enabled: false, amount: 0, taxable: false },
        tax: { mode: 'percent', rate: 8.25, inclusive: false },
        amountPaid: 500,
      },
      notes: {
        memo: 'Thanks for the quick turnaround on the audit brief. The second batch of catalog fixes is already queued for next week.',
        terms: 'Net 14. Bank transfer or card link, both listed on the portal. Late payments accrue 1.5% per month.',
      },
      signature: {
        mode: 'typed',
        dataUrl: '',
        name: 'Yunjin Park',
        role: 'Founder, Apex Craft Lab',
      },
    };
    return normalizeInvoice(raw).invoice;
  }

  function blankInvoice(previous) {
    const today = M().todayISO();
    const currency = previous?.meta?.currency || 'USD';
    const template = previous?.meta?.template || 'minimal';
    const accent = previous?.meta?.accent || E().ACCENTS[0];
    const docLocale = previous?.meta?.locale || 'en';
    const kind = previous?.meta?.kind || 'invoice';
    const raw = {
      meta: {
        number: E().nextNumber({
          last: previous?.meta?.number,
          prefix: E().parseNumber(previous?.meta?.number)?.prefix || 'INV',
          pad: E().parseNumber(previous?.meta?.number)?.pad || 3,
          year: today.slice(0, 4),
        }),
        issueDate: today,
        dueDate: M().addDays(today, 14),
        termsDays: 14,
        status: 'draft',
        currency,
        locale: docLocale,
        kind,
        template,
        accent,
        paper: previous?.meta?.paper || 'a4',
        density: previous?.meta?.density || 'normal',
      },
      from: previous?.from ? { ...previous.from } : { name: 'Apex Craft Lab' },
      to: { name: '' },
      items: [{ description: '', qty: 1, unitPrice: 0 }],
      totals: { tax: previous?.totals?.tax || { mode: 'none', rate: 0, inclusive: false } },
    };
    return normalizeInvoice(raw).invoice;
  }

  /** A copy that keeps the work but starts a new invoice in the series. */
  function duplicateInvoice(source) {
    const copy = JSON.parse(JSON.stringify(source));
    const today = M().todayISO();
    const parsed = E().parseNumber(source?.meta?.number);
    copy.id = uid('inv');
    copy.meta.number = E().nextNumber({
      last: source?.meta?.number,
      prefix: parsed?.prefix || 'INV',
      pad: parsed?.pad || 3,
      year: today.slice(0, 4),
    });
    copy.meta.issueDate = today;
    copy.meta.dueDate = M().addDays(today, Number(source?.meta?.termsDays) || 14);
    copy.meta.status = 'draft';
    copy.totals = { ...copy.totals, amountPaid: 0 };
    copy.items = (copy.items || []).map((item) => ({ ...item, id: uid('item') }));
    return normalizeInvoice(copy).invoice;
  }

  /* ------------------------------------------------------------------------ */
  /* Backup file                                                              */
  /* ------------------------------------------------------------------------ */

  const FILE_FORMAT = 'apex-craft-lab/local-invoice-studio';
  const FILE_VERSION = 1;

  function toJSON(invoice) {
    return {
      format: FILE_FORMAT,
      version: FILE_VERSION,
      exportedAt: new Date().toISOString(),
      app: IVS.CONFIG.product.version,
      invoice,
    };
  }

  /**
   * Read a backup. Accepts the wrapper this app writes, a bare invoice object,
   * or the JSON string of either.
   * @returns {{invoice: object, warnings: Array, exportedAt?: string}}
   */
  function fromJSON(input) {
    let data = input;
    if (typeof input === 'string') {
      if (!input.trim()) throw fail('empty', 'File is empty');
      try {
        data = JSON.parse(input);
      } catch {
        throw fail('parse', 'File is not valid JSON');
      }
    }
    if (!data || typeof data !== 'object') throw fail('shape', 'File does not contain an invoice');
    const candidate = data.invoice && typeof data.invoice === 'object' ? data.invoice : data;
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      throw fail('shape', 'File does not contain an invoice');
    }
    if (data.format && data.format !== FILE_FORMAT) {
      throw fail('format', `Unrecognised file format: ${String(data.format).slice(0, 60)}`);
    }
    if (data.version && Number(data.version) > FILE_VERSION) {
      throw fail('version', `File was written by a newer version (${data.version})`);
    }
    if (!candidate.meta && !candidate.items && !candidate.from && !candidate.to) {
      throw fail('shape', 'File does not contain an invoice');
    }
    const { invoice, warnings } = normalizeInvoice(candidate);
    return { invoice, warnings, exportedAt: data.exportedAt || null };
  }

  function fail(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  /** File name for a backup: `INV-2026-001_harbor-finch.json`. */
  function backupFileName(invoice) {
    const slug = (value) =>
      String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9가-힣]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
    const parts = [slug(invoice?.meta?.number) || 'invoice', slug(invoice?.to?.name)].filter(Boolean);
    return `${parts.join('_') || 'invoice'}.json`;
  }

  /* ------------------------------------------------------------------------ */
  /* Review checks — what the owner should look at before sending             */
  /* ------------------------------------------------------------------------ */

  function review(invoice, calc) {
    const issues = [];
    const meta = invoice.meta;
    const add = (level, code, message) => issues.push({ level, code, message });
    if (!String(invoice.to.name || '').trim()) {
      add('error', 'no_client', 'Client name is empty');
    }
    const meaningful = invoice.items.filter((item) => String(item.description || '').trim() || Number(item.unitPrice));
    if (!meaningful.length) add('error', 'no_items', 'Add at least one line item');
    if (invoice.items.some((item) => !String(item.description || '').trim() && (Number(item.qty) || Number(item.unitPrice)))) {
      add('warn', 'blank_line', 'A line has an amount but no description');
    }
    if (invoice.items.some((item) => Number(item.unitPrice) < 0)) {
      add('warn', 'negative_line', 'A line has a negative price');
    }
    if (M().daysBetween(meta.issueDate, meta.dueDate) < 0) {
      add('error', 'due_before_issue', 'Due date is before the issue date');
    }
    if (invoice.totals.discount.mode === 'amount' && calc.discount > 0 && calc.subtotal > 0 && calc.discount >= calc.subtotal) {
      add('warn', 'full_discount', 'The discount covers the whole subtotal');
    }
    if (calc.total <= 0 && meaningful.length) {
      add('warn', 'zero_total', 'Total is zero — check quantity and price');
    }
    if (calc.balance < 0) {
      add('warn', 'overpaid', 'Amount paid is more than the total — this reads as a credit');
    }
    if (meta.status === 'paid' && Math.abs(calc.balance) > 0.004) {
      add('warn', 'paid_not_settled', 'Marked paid, but Balance Due is not zero');
    }
    if (!String(invoice.from.name || '').trim()) add('error', 'no_sender', 'Your business name is empty');
    return issues;
  }

  IVS.model = Object.freeze({
    LIMITS,
    FILE_FORMAT,
    FILE_VERSION,
    uid,
    normalizeInvoice,
    makeSampleInvoice,
    blankInvoice,
    duplicateInvoice,
    toJSON,
    fromJSON,
    backupFileName,
    review,
    EMPTY_PARTY,
  });
})(window);

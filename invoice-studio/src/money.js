/**
 * Local Invoice Studio — money, numbers, dates
 * ---------------------------------------------------------------------------
 * Document output must be byte-for-byte predictable: the same invoice printed
 * in Seoul and in Seattle has to show `$1,234.50`, never `$1.234,50`. So this
 * module formats with its own rules instead of `Intl`, which follows the host
 * locale and would make the printed document change with the browser.
 *
 * Rounding is commercial (half away from zero), and every derived amount is
 * computed in integer minor units so a 30-line invoice cannot drift by a cent.
 *
 * @module src/money
 */
(function (global) {
  'use strict';

  const IVS = (global.IVS = global.IVS || {});

  /** The five currencies the studio sells in, with their exact minor unit. */
  const CURRENCIES = Object.freeze([
    Object.freeze({ code: 'USD', symbol: '$', decimals: 2, name: { en: 'US Dollar', ko: '미국 달러' } }),
    Object.freeze({ code: 'KRW', symbol: '₩', decimals: 0, name: { en: 'Korean Won', ko: '대한민국 원' } }),
    Object.freeze({ code: 'EUR', symbol: '€', decimals: 2, name: { en: 'Euro', ko: '유로' } }),
    Object.freeze({ code: 'JPY', symbol: '¥', decimals: 0, name: { en: 'Japanese Yen', ko: '일본 엔' } }),
    Object.freeze({ code: 'GBP', symbol: '£', decimals: 2, name: { en: 'Pound Sterling', ko: '영국 파운드' } }),
  ]);

  const BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]));

  const MONTHS = Object.freeze({
    en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    ko: ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'],
  });

  const DAYS = Object.freeze({
    en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    ko: ['일', '월', '화', '수', '목', '금', '토'],
  });

  function currencyOf(code) {
    return BY_CODE.get(String(code || '').toUpperCase()) || BY_CODE.get('USD');
  }

  function decimalsOf(code) {
    return currencyOf(code).decimals;
  }

  function symbolOf(code) {
    return currencyOf(code).symbol;
  }

  /** Round half away from zero — 2.675 → 2.68, -2.675 → -2.68. */
  function roundHalfUp(value, decimals = 2) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    const f = Math.pow(10, decimals);
    const scaled = Math.abs(n) * f;
    // The epsilon nudge only compensates binary representation (1.005 * 100 =
    // 100.49999999999999); it is far smaller than half a minor unit.
    const rounded = Math.floor(scaled + 0.5 + Math.abs(scaled) * Number.EPSILON * 4);
    return (n < 0 ? -rounded : rounded) / f;
  }

  /** Integer minor units for a currency (cents, or whole won). */
  function toMinor(value, code) {
    const d = decimalsOf(code);
    return Math.round(roundHalfUp(value, d) * Math.pow(10, d));
  }

  function fromMinor(minor, code) {
    const d = decimalsOf(code);
    return Number(minor) / Math.pow(10, d);
  }

  function groupDigits(digits) {
    return String(digits).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /**
   * @param {number} amount
   * @param {string} code                 ISO currency code
   * @param {{plain?: boolean, trimZero?: boolean}} [opts]
   *        plain    — no currency symbol (statement tables put the unit in the header)
   *        trimZero — drop `.00` on whole amounts (used in compact totals)
   */
  function format(amount, code, opts = {}) {
    const cur = currencyOf(code);
    const d = cur.decimals;
    const minor = Math.round(roundHalfUp(amount, d) * Math.pow(10, d));
    const negative = minor < 0;
    const abs = Math.abs(minor);
    const whole = Math.floor(abs / Math.pow(10, d));
    const frac = abs - whole * Math.pow(10, d);
    let text = groupDigits(whole);
    if (d > 0) {
      const cents = String(Math.round(frac)).padStart(d, '0');
      if (!opts.trimZero || cents !== '0'.repeat(d)) text += '.' + cents;
    }
    return (negative ? '-' : '') + (opts.plain ? '' : cur.symbol) + text;
  }

  /** `8.25%`, `10%`, `0.5%` — never `8.2500%`. */
  function formatRate(rate) {
    const n = Number(rate);
    if (!Number.isFinite(n) || n === 0) return '0%';
    const rounded = roundHalfUp(n, 3);
    const text = Number.isInteger(rounded)
      ? String(rounded)
      : String(rounded).replace(/0+$/, '').replace(/\.$/, '');
    return text + '%';
  }

  /** `2.5`, `1`, `12.125` — quantities without noise. */
  function formatQty(qty) {
    const n = Number(qty);
    if (!Number.isFinite(n)) return '0';
    const text = String(roundHalfUp(n, 3));
    return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
  }

  /** Parse what a person types into a field: `1,200.50`, `₩12000`, `1 200`. */
  function parseNumber(input) {
    if (typeof input === 'number') return Number.isFinite(input) ? input : 0;
    const raw = String(input == null ? '' : input)
      .replace(/[₩$€£¥\s]/g, '')
      .replace(/,/g, '')
      .replace(/[^\d.\-+]/g, '');
    if (!raw || raw === '-' || raw === '+' || raw === '.') return 0;
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  }

  /* --- dates ------------------------------------------------------------ */

  /** Local calendar date as `YYYY-MM-DD` (never the UTC day). */
  function todayISO(now = new Date()) {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseISO(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (Number.isNaN(d.getTime())) return null;
    if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) {
      return null;
    }
    return d;
  }

  function addDays(iso, days) {
    const base = parseISO(iso) || new Date();
    base.setDate(base.getDate() + Number(days || 0));
    return todayISO(base);
  }

  /** Whole days from `a` to `b` (b - a); NaN-safe. */
  function daysBetween(a, b) {
    const from = parseISO(a);
    const to = parseISO(b);
    if (!from || !to) return null;
    return Math.round((to.getTime() - from.getTime()) / 86400000);
  }

  /**
   * Printed date. `en` → `Dec 15, 2026`, `ko` → `2026. 12. 15.`
   * Deterministic on purpose: the document must look identical everywhere.
   */
  function formatDate(iso, locale = 'en', opts = {}) {
    const d = parseISO(iso);
    if (!d) return opts.empty != null ? opts.empty : '—';
    const lang = String(locale).toLowerCase().startsWith('ko') ? 'ko' : 'en';
    const y = d.getFullYear();
    const m = d.getMonth();
    const day = d.getDate();
    if (lang === 'ko') {
      const weekday = opts.weekday ? ` (${DAYS.ko[d.getDay()]})` : '';
      return `${y}. ${String(m + 1).padStart(2, '0')}. ${String(day).padStart(2, '0')}.${weekday}`;
    }
    const weekday = opts.weekday ? `, ${DAYS.en[d.getDay()]}` : '';
    return `${MONTHS.en[m]} ${day}, ${y}${weekday}`;
  }

  IVS.money = Object.freeze({
    CURRENCIES,
    currencyOf,
    decimalsOf,
    symbolOf,
    roundHalfUp,
    toMinor,
    fromMinor,
    format,
    formatRate,
    formatQty,
    parseNumber,
    todayISO,
    parseISO,
    addDays,
    daysBetween,
    formatDate,
  });
})(window);

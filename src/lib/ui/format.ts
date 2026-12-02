import Decimal from 'decimal.js';

const inrFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const fxFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function wholeRupees(d: Decimal | number | undefined | null): number | undefined {
  if (d === undefined || d === null) return undefined;
  return (typeof d === 'number' ? new Decimal(d) : d).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

export function inr(d: Decimal | number | undefined | null): string {
  const n = wholeRupees(d);
  return n === undefined ? '—' : `₹${inrFmt.format(n)}`;
}

export function money(d: Decimal | undefined | null, ccy = 'USD'): string {
  if (d === undefined || d === null) return '—';
  const sym = ccy === 'USD' ? '$' : ccy === 'EUR' ? '€' : ccy === 'GBP' ? '£' : `${ccy} `;
  const n = d.toNumber();
  return `${n < 0 ? '−' : ''}${sym}${fxFmt.format(Math.abs(n))}`;
}

export function num(d: Decimal | undefined | null): string {
  if (d === undefined || d === null) return '—';
  return d.toDecimalPlaces(4).toString();
}

export function date(d: string | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.split('-');
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1];
  return `${Number(day)} ${mon} ${y}`;
}

export function store<T>(key: string, fallback: T): T {
  try {
    // Clone the defaults so a stored settings object never mutates the module-level constant.
    const base = typeof structuredClone === 'function' ? structuredClone(fallback) : (JSON.parse(JSON.stringify(fallback)) as T);
    const raw = localStorage.getItem(`ibkr-tax:${key}`);
    return raw ? { ...base, ...JSON.parse(raw) } : base;
  } catch {
    return fallback;
  }
}

export function persist(key: string, value: unknown) {
  try {
    localStorage.setItem(`ibkr-tax:${key}`, JSON.stringify(value));
  } catch {
    /* storage unavailable (private mode) — settings just won't persist */
  }
}

export function removeStored(key: string) {
  try {
    localStorage.removeItem(`ibkr-tax:${key}`);
  } catch {
    /* storage unavailable */
  }
}

export function clearStored(prefix: string) {
  try {
    const full = `ibkr-tax:${prefix}`;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(full)) localStorage.removeItem(key);
    }
  } catch {
    /* storage unavailable */
  }
}

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const BASE = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;

/** Whole-rupee value as the portal wants it typed (no symbol or separators). */
export function raw(d: Decimal | number | undefined | null): string | undefined {
  const n = wholeRupees(d);
  return n === undefined ? undefined : String(n);
}

/** DD/MM/YYYY, the portal's date entry format. */
export function portalDate(d: string | undefined): string {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
}

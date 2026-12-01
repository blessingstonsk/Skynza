// All arithmetic happens in integer paise so sums never drift (0.1 + 0.2 problem).

export const toP = (rupees: number | string | null | undefined): number => {
  const n = typeof rupees === 'string' ? parseFloat(rupees.replace(/[₹,\s]/g, '')) : Number(rupees);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
export const fromP = (paise: number): number => paise / 100;

/** Sum rupee amounts exactly. */
export const sumR = (values: number[]): number => fromP(values.reduce((a, v) => a + toP(v), 0));

/** Round a rupee amount to 2 decimals safely. */
export const round2 = (n: number): number => fromP(toP(n));

const fmt0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const fmt2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** ₹1,00,000 style (Indian grouping). Shows paise only when present. */
export function inr(rupees: number, opts: { sign?: boolean; decimals?: boolean } = {}): string {
  const r = round2(rupees || 0);
  const hasPaise = toP(r) % 100 !== 0;
  const s = (opts.decimals || hasPaise ? fmt2 : fmt0).format(Math.abs(r));
  if (r < 0) return '−' + s;
  if (opts.sign && r > 0) return '+' + s;
  return s;
}

/** Compact for chart axes: ₹12.5K, ₹1.2L */
export function inrShort(rupees: number): string {
  const a = Math.abs(rupees);
  const sign = rupees < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(1).replace(/\.0$/, '')}Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(1).replace(/\.0$/, '')}L`;
  if (a >= 1e3) return `${sign}₹${(a / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return `${sign}₹${num0.format(a)}`;
}

export const pct = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);
export const pctStr = (n: number, digits = 0): string => `${Number.isFinite(n) ? n.toFixed(digits) : '0'}%`;

/** Parse a user-entered amount. Supports "1,200", "₹500", "110+120+150" (like the old Excel cells). */
export function parseAmount(input: string): number | null {
  const s = String(input ?? '').replace(/[₹,\s]/g, '');
  if (!s) return null;
  // Only digits/decimals joined by + or -, e.g. "500", "12.50", "110+120+150", "500-20"
  if (!/^\d*\.?\d+([+-]\d*\.?\d+)*$/.test(s)) return null;
  const parts = s.match(/[+-]?\d*\.?\d+/g) ?? [];
  const total = parts.reduce((a, p) => a + toP(parseFloat(p)), 0);
  return fromP(total);
}

// Dates are stored as plain 'YYYY-MM-DD' strings (local calendar dates, no timezone shifts).

export const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => ymd(new Date());
export const parseYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};
export const ym = (s: string) => s.slice(0, 7);
export const currentYm = () => ym(today());

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));

export function addDays(s: string, n: number) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}
/** Adds months, clamping the day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(s: string, n: number) {
  const d = parseYmd(s);
  const day = d.getDate();
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  t.setDate(Math.min(day, last));
  return ymd(t);
}
export const shiftYm = (m: string, n: number) => addMonths(`${m}-01`, n).slice(0, 7);
export const daysInMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo, 0).getDate();
};
export const monthStart = (m: string) => `${m}-01`;
export const monthEnd = (m: string) => `${m}-${pad(daysInMonth(m))}`;
export const monthLabel = (m: string, short = false) => {
  const [y, mo] = m.split('-').map(Number);
  return `${(short ? MONTHS_SHORT : MONTHS)[mo - 1]} ${y}`;
};
export const daysBetween = (a: string, b: string) => Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 86400000);

export function prettyDate(s: string, withYear = false) {
  if (!s) return '';
  const d = parseYmd(s);
  const t = today();
  if (s === t) return 'Today';
  if (s === addDays(t, -1)) return 'Yesterday';
  if (s === addDays(t, 1)) return 'Tomorrow';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(withYear || d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}), weekday: withYear ? undefined : 'short' });
}

/** Monday-start week containing s. */
export function weekStart(s: string) {
  const d = parseYmd(s);
  const dow = (d.getDay() + 6) % 7;
  return addDays(s, -dow);
}

/** Next occurrence after `from` for a frequency. */
export function nextOccurrence(from: string, f: string) {
  switch (f) {
    case 'daily': return addDays(from, 1);
    case 'weekly': return addDays(from, 7);
    case 'quarterly': return addMonths(from, 3);
    case 'yearly': return addMonths(from, 12);
    default: return addMonths(from, 1);
  }
}

/** Date for a given day-of-month in month m (clamped to month length). */
export const dayInMonth = (m: string, day: number) => `${m}-${pad(Math.min(Math.max(1, day), daysInMonth(m)))}`;

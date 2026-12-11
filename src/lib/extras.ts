/**
 * Newer features: Lend & Borrow, the spending calendar, no-spend streaks and the subscription finder.
 * Like calc.ts, sums are done in integer paise and returned in rupees.
 */
import type { DB, IOU, Transaction } from './types';
import { fromP, toP } from './money';
import { addDays, daysBetween, daysInMonth, monthEnd, monthStart, nextOccurrence, today as todayStr, ym } from './dates';
import { indexDB, topCat } from './calc';

// ---------------------------------------------------------------- Lend & Borrow

export const iouLeft = (o: IOU) => fromP(Math.max(0, toP(o.amount) - toP(o.repaid)));

export interface IouSummary {
  owedToMe: number; // others owe you
  iOwe: number; // you owe others
  open: IOU[]; // not settled, oldest first
  overdue: IOU[]; // open with a due date before today
  people: { person: string; net: number }[]; // + they owe you, − you owe them
}

export function iouSummary(db: DB, now = todayStr()): IouSummary {
  const open = db.ious.filter((o) => !o.settled && iouLeft(o) > 0).sort((a, b) => a.date.localeCompare(b.date));
  let lent = 0, borrowed = 0;
  const net = new Map<string, { name: string; p: number }>();
  for (const o of open) {
    const p = toP(iouLeft(o));
    if (o.direction === 'lent') lent += p; else borrowed += p;
    const key = o.person.trim().toLowerCase();
    const e = net.get(key) ?? { name: o.person.trim(), p: 0 };
    e.p += o.direction === 'lent' ? p : -p;
    net.set(key, e);
  }
  return {
    owedToMe: fromP(lent),
    iOwe: fromP(borrowed),
    open,
    overdue: open.filter((o) => o.dueDate && o.dueDate < now),
    people: [...net.values()].filter((e) => e.p !== 0).map((e) => ({ person: e.name, net: fromP(e.p) })).sort((a, b) => Math.abs(b.net) - Math.abs(a.net)),
  };
}

// ---------------------------------------------------------------- spending calendar

/** Money that really left you on a day: expenses, not transfers and not money moved to savings. */
function spendsOn(db: DB, t: Transaction, idx = indexDB(db)) {
  return t.type === 'expense' && topCat(idx, t)?.group !== 'savings';
}

export interface CalDay { date: string; amount: number; count: number; future: boolean }

/** Every day of month m with its total spending. */
export function calendarMonth(db: DB, m: string, now = todayStr()): { days: CalDay[]; max: number; total: number; spendDays: number } {
  const idx = indexDB(db);
  const by = new Map<string, { p: number; n: number }>();
  const from = monthStart(m), to = monthEnd(m);
  for (const t of db.transactions) {
    if (t.date < from || t.date > to || !spendsOn(db, t, idx)) continue;
    const e = by.get(t.date) ?? { p: 0, n: 0 };
    e.p += toP(t.amount); e.n++;
    by.set(t.date, e);
  }
  const days: CalDay[] = [];
  let max = 0, total = 0, spendDays = 0;
  for (let d = 1; d <= daysInMonth(m); d++) {
    const date = `${m}-${String(d).padStart(2, '0')}`;
    const e = by.get(date);
    const amount = e ? fromP(e.p) : 0;
    if (amount > max) max = amount;
    total += e?.p ?? 0;
    if (amount > 0) spendDays++;
    days.push({ date, amount, count: e?.n ?? 0, future: date > now });
  }
  return { days, max, total: fromP(total), spendDays };
}

// ---------------------------------------------------------------- no-spend streaks

export interface NoSpend {
  current: number; // no-spend days in a row up to today
  best: number; // longest run since you started tracking
  thisMonth: number; // no-spend days so far this month
  daysSoFar: number; // days of this month so far
  spentToday: boolean;
}

/**
 * A "no-spend day" is a day with no optional spending: nothing in a variable category (food, shopping,
 * transport…). Fixed bills, EMIs, rent and recurring payments don't break a streak.
 */
export function noSpend(db: DB, now = todayStr()): NoSpend {
  const idx = indexDB(db);
  const spent = new Set<string>();
  let first = '';
  // Streaks start from the first everyday expense you logged, so months with only bills don't count.
  for (const t of db.transactions) {
    if (t.type !== 'expense' || t.recurring || t.recurringId) continue;
    const c = topCat(idx, t);
    if (c?.nature === 'fixed' || c?.group === 'savings') continue;
    spent.add(t.date);
    if (!first || t.date < first) first = t.date;
  }
  const m = ym(now);
  const daysSoFar = Number(now.slice(8, 10));
  if (!first || first > now) return { current: 0, best: 0, thisMonth: 0, daysSoFar, spentToday: false };
  const spentToday = spent.has(now);
  // Today is still going: if nothing spent yet, it counts; otherwise the streak is 0.
  let current = 0;
  for (let d = now; d >= first && !spent.has(d); d = addDays(d, -1)) current++;
  let best = 0, run = 0;
  const span = Math.min(daysBetween(first, now), 3 * 366);
  for (let i = span; i >= 0; i--) {
    const d = addDays(now, -i);
    if (spent.has(d)) run = 0; else best = Math.max(best, ++run);
  }
  let thisMonth = 0;
  const start = first > monthStart(m) ? first : monthStart(m);
  for (let d = start; d <= now; d = addDays(d, 1)) if (!spent.has(d)) thisMonth++;
  return { current, best, thisMonth, daysSoFar, spentToday };
}

// ---------------------------------------------------------------- subscription finder

export interface FoundSub {
  key: string;
  name: string;
  amount: number; // latest amount
  times: number; // how many months it appeared in
  lastDate: string;
  nextDue: string;
  categoryId: string;
  subcategoryId: string;
  accountId: string;
  paymentMethod: Transaction['paymentMethod'];
}

const subKey = (s: string) => s.toLowerCase().replace(/[0-9]+/g, ' ').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Finds payments that look like a monthly bill or subscription but aren't set up under Recurring:
 * the same description, a similar amount (within 15%), about a month apart, in 3+ different months.
 */
export function findSubscriptions(db: DB, now = todayStr()): FoundSub[] {
  const since = addDays(now, -200);
  const tracked = new Set(db.recurring.map((r) => subKey(r.name)));
  const groups = new Map<string, Transaction[]>();
  for (const t of db.transactions) {
    if (t.type !== 'expense' || t.recurringId || t.date < since || t.date > now) continue;
    const k = subKey(t.description);
    if (k.length < 3) continue;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(t);
  }
  const out: FoundSub[] = [];
  for (const [k, list] of groups) {
    if (tracked.has(k)) continue;
    list.sort((a, b) => a.date.localeCompare(b.date));
    // One payment per month: keep the last in each month.
    const perMonth = new Map<string, Transaction>();
    for (const t of list) perMonth.set(ym(t.date), t);
    const pays = [...perMonth.values()];
    if (pays.length < 3 || list.length > pays.length * 2) continue; // too frequent = not a monthly bill
    const amts = pays.map((t) => t.amount).sort((a, b) => a - b);
    const med = amts[Math.floor(amts.length / 2)];
    if (!pays.every((t) => Math.abs(t.amount - med) <= med * 0.15)) continue;
    const gaps = pays.slice(1).map((t, i) => daysBetween(pays[i].date, t.date));
    if (!gaps.every((g) => g >= 20 && g <= 45)) continue;
    const last = pays[pays.length - 1];
    if (daysBetween(last.date, now) > 45) continue; // stopped
    let next = nextOccurrence(last.date, 'monthly');
    while (next < now) next = nextOccurrence(next, 'monthly');
    out.push({
      key: k, name: last.description.trim(), amount: last.amount, times: pays.length, lastDate: last.date, nextDue: next,
      categoryId: last.categoryId, subcategoryId: last.subcategoryId, accountId: last.accountId, paymentMethod: last.paymentMethod,
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

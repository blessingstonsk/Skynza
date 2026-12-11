/**
 * Newer features: Lend & Borrow, the spending calendar, no-spend streaks and the subscription finder.
 * Like calc.ts, sums are done in integer paise and returned in rupees.
 */
import type { Category, DB, IOU, Transaction, Transaction as Txn } from './types';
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

// ---------------------------------------------------------------- budget planner (Skynza plans it for you)

export interface PlanItem { categoryId: string; name: string; icon: string; amount: number; avg: number; fixed: boolean }
export interface BudgetPlan {
  items: PlanItem[];
  total: number;
  income: number; // typical monthly income (0 if unknown)
  savings: number; // what the plan leaves you each month (income − total), 0 if income unknown
  basis: string; // e.g. "Sep–Nov 2026"
  trimmed: number; // how much less than your average flexible spending
}

const roundTo = (v: number, step: number) => Math.ceil(v / step) * step;
const monthlyOf = (amount: number, f: string) =>
  f === 'daily' ? amount * 30 : f === 'weekly' ? (amount * 52) / 12 : f === 'quarterly' ? amount / 3 : f === 'yearly' ? amount / 12 : amount;

/**
 * Plans a monthly budget from your own history: the last 3 months with data (or this month so far, scaled up).
 * Bills and other fixed costs get what they really cost; flexible spending gets a 10% trim, and more if
 * that's what it takes to keep your savings target (or 20% of income) — never below 60% of what you spend.
 */
export function planBudget(db: DB, now = todayStr()): BudgetPlan | null {
  const idx = indexDB(db);
  const m = ym(now);
  const months: string[] = [];
  for (let i = 1; i <= 6 && months.length < 3; i++) {
    const p = addDaysYm(m, -i);
    if (db.transactions.some((t) => t.type === 'expense' && t.date.startsWith(p))) months.push(p);
  }
  let scale = 1;
  let use = months;
  const day = Number(now.slice(8, 10));
  if (!months.length) {
    if (day < 7 || !db.transactions.some((t) => t.type === 'expense' && t.date.startsWith(m))) return null;
    use = [m];
    scale = daysInMonth(m) / day;
  }
  const spend = new Map<string, number>();
  let incP = 0;
  for (const t of db.transactions) {
    if (!use.includes(ym(t.date)) || t.type === 'transfer') continue;
    if (t.type === 'income') { incP += toP(t.amount); continue; }
    const c = topCat(idx, t);
    if (!c || c.group === 'savings') continue;
    spend.set(c.id, (spend.get(c.id) ?? 0) + toP(t.amount));
  }
  const n = use.length;
  const rec = new Map<string, number>();
  let recIncome = 0;
  for (const r of db.recurring) {
    if (!r.active) continue;
    const v = monthlyOf(r.amount, r.frequency);
    if (r.type === 'income') { recIncome += v; continue; }
    const c = topCat(idx, r);
    if (c && c.group !== 'savings') rec.set(c.id, (rec.get(c.id) ?? 0) + v);
  }
  const income = Math.max(fromP(incP) * scale / n, recIncome);
  const items: PlanItem[] = [];
  for (const id of new Set([...spend.keys(), ...rec.keys()])) {
    const c = idx.cat.get(id);
    if (!c || c.archived) continue;
    const avg = (fromP(spend.get(id) ?? 0) * scale) / n;
    const base = Math.max(avg, rec.get(id) ?? 0);
    if (base < 50) continue;
    const fixed = c.nature === 'fixed' || (rec.get(id) ?? 0) >= avg * 0.8;
    items.push({ categoryId: id, name: c.name, icon: c.icon, avg: Math.round(avg), fixed, amount: fixed ? roundTo(base, 100) : roundTo(avg * 0.9, 50) });
  }
  if (!items.length) return null;
  // Make room for savings if the plan eats into them.
  const goal = db.settings.monthlySavingsTarget > 0 ? db.settings.monthlySavingsTarget : income * 0.2;
  const sum = () => items.reduce((a, i) => a + i.amount, 0);
  if (income > 0 && sum() > income - goal) {
    let over = sum() - (income - goal);
    for (const it of [...items].filter((i) => !i.fixed).sort((a, b) => b.amount - a.amount)) {
      const floor = roundTo(it.avg * 0.6, 50);
      const cut = Math.min(over, it.amount - floor);
      if (cut <= 0) continue;
      it.amount = Math.max(floor, roundTo(it.amount - cut, 50));
      over = sum() - (income - goal);
      if (over <= 0) break;
    }
  }
  items.sort((a, b) => b.amount - a.amount);
  const total = sum();
  const flexAvg = items.filter((i) => !i.fixed).reduce((a, i) => a + i.avg, 0);
  const flexPlan = items.filter((i) => !i.fixed).reduce((a, i) => a + i.amount, 0);
  const label = (x: string) => `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(x.slice(5)) - 1]} ${x.slice(0, 4)}`;
  const sorted = [...use].sort();
  return {
    items, total, income: Math.round(income), savings: income > 0 ? Math.round(income - total) : 0,
    basis: scale !== 1 ? `${label(m)} so far` : sorted.length === 1 ? label(sorted[0]) : `${label(sorted[0])} – ${label(sorted[sorted.length - 1])}`,
    trimmed: Math.max(0, Math.round(flexAvg - flexPlan)),
  };
}

function addDaysYm(m: string, n: number) {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- Lend & Borrow ↔ account balances


/** Categories used when lend/borrow money moves through an account (created on first use). */
export const LOAN_CATS: Record<'out' | 'in', Category> = {
  out: { id: 'loans', name: 'Lent / Paid back to others', type: 'expense', parentId: '', nature: 'fixed', group: 'debt', icon: '🤝', color: '#6250d6', archived: false, sort: 900 },
  in: { id: 'loansin', name: 'Borrowed / Got paid back', type: 'income', parentId: '', nature: 'variable', group: 'other', icon: '🤝', color: '#6250d6', archived: false, sort: 901 },
};

/**
 * The transaction that moves real money for a Lend & Borrow event.
 * start = the day you lent/borrowed; repay = a repayment. Money out → expense, money in → income.
 */
export function iouTransaction(iou: IOU, stage: 'start' | 'repay', amount: number, accountId: string, paymentMethod: Txn['paymentMethod'], date = todayStr()):
  Pick<Txn, 'type' | 'amount' | 'categoryId' | 'accountId' | 'paymentMethod' | 'description' | 'date' | 'notes'> {
  const lent = iou.direction === 'lent';
  const out = stage === 'start' ? lent : !lent;
  const who = iou.person.trim();
  const description = stage === 'start' ? (lent ? `Lent to ${who}` : `Borrowed from ${who}`) : (lent ? `${who} paid me back` : `Paid back ${who}`);
  return { type: out ? 'expense' : 'income', amount, categoryId: LOAN_CATS[out ? 'out' : 'in'].id, accountId, paymentMethod, description, date, notes: iou.note ? `Lend & Borrow: ${iou.note}` : 'Lend & Borrow' };
}

/** Does this event take money out of your account? */
export const iouMoneyOut = (iou: IOU, stage: 'start' | 'repay') => (stage === 'start' ? iou.direction === 'lent' : iou.direction === 'borrowed');

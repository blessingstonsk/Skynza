/**
 * All financial numbers in the app come from here, computed from the transaction table.
 * Internally everything is integer paise; functions return rupees.
 *
 * Accounting rules:
 *  - income adds to an account, expense subtracts from an account.
 *  - transfer moves money between two accounts: never income, never expense.
 *  - a credit card is an account with a negative balance (outstanding). Spending on it is the expense;
 *    paying the bill is a transfer bank → card, so the purchase is counted exactly once.
 *  - month opening = all account opening balances + net of every transaction before the month.
 *    closing = opening + income − expense, and closing(M) === opening(M+1) by construction.
 */
import type { Account, Budget, Category, DB, Debt, Goal, Recurring, Transaction } from './types';
import { fromP, toP } from './money';
import { addDays, daysBetween, daysInMonth, dayInMonth, monthEnd, monthStart, parseYmd, shiftYm, today as todayStr, ym } from './dates';

export interface Index {
  cat: Map<string, Category>;
  acc: Map<string, Account>;
}
export const indexDB = (db: DB): Index => ({
  cat: new Map(db.categories.map((c) => [c.id, c])),
  acc: new Map(db.accounts.map((a) => [a.id, a])),
});

/** Top-level category for a transaction (parent if a child id was stored as categoryId). */
export function topCat(idx: Index, t: Pick<Transaction, 'categoryId'>): Category | undefined {
  const c = idx.cat.get(t.categoryId);
  if (c && c.parentId) return idx.cat.get(c.parentId) ?? c;
  return c;
}
export const catName = (idx: Index, id: string) => idx.cat.get(id)?.name ?? (id ? 'Unknown' : 'Uncategorised');

export const inMonth = (t: Transaction, m: string) => t.date.slice(0, 7) === m;
export const inRange = (t: Transaction, from: string, to: string) => t.date >= from && t.date <= to;

/** Effect of a transaction on total net worth, in paise. Transfers are 0. */
export const netP = (t: Transaction) => (t.type === 'income' ? toP(t.amount) : t.type === 'expense' ? -toP(t.amount) : 0);

// ---------------------------------------------------------------- balances

export function accountBalancesP(db: DB, upTo?: string): Map<string, number> {
  const bal = new Map<string, number>();
  for (const a of db.accounts) bal.set(a.id, toP(a.openingBalance));
  const add = (id: string, p: number) => id && bal.set(id, (bal.get(id) ?? 0) + p);
  for (const t of db.transactions) {
    if (upTo && t.date > upTo) continue;
    const p = toP(t.amount);
    if (t.type === 'income') add(t.accountId, p);
    else if (t.type === 'expense') add(t.accountId, -p);
    else { add(t.accountId, -p); add(t.toAccountId, p); }
  }
  return bal;
}

export interface BalanceSummary {
  accounts: { account: Account; balance: number }[];
  liquid: number; // bank + cash + wallets (excludes credit cards)
  cardOutstanding: number; // positive number owed
  net: number; // liquid − card outstanding
}
export function balanceSummary(db: DB, upTo?: string): BalanceSummary {
  const bal = accountBalancesP(db, upTo);
  let liquid = 0, card = 0;
  const accounts = db.accounts
    .filter((a) => !a.archived || (bal.get(a.id) ?? 0) !== 0)
    .sort((a, b) => a.sort - b.sort)
    .map((a) => {
      const p = bal.get(a.id) ?? 0;
      if (a.type === 'credit_card') card += -p; else liquid += p;
      return { account: a, balance: fromP(p) };
    });
  return { accounts, liquid: fromP(liquid), cardOutstanding: fromP(card), net: fromP(liquid - card) };
}

export function openingBalanceP(db: DB, m: string): number {
  const start = monthStart(m);
  let p = db.accounts.reduce((a, x) => a + toP(x.openingBalance), 0);
  for (const t of db.transactions) if (t.date < start) p += netP(t);
  return p;
}

// ---------------------------------------------------------------- monthly summary

export interface CatAmount { id: string; name: string; icon: string; color: string; amount: number; count: number }
export interface PeriodSummary {
  opening: number;
  income: number;
  expense: number;
  closing: number;
  savings: number; // income − (expense − amounts moved to Savings category)
  savingsRate: number; // %
  setAside: number; // expenses booked under the Savings category
  fixed: number;
  variable: number;
  recurring: number;
  family: number;
  personal: number;
  food: number;
  transport: number;
  debt: number;
  transfers: number;
  byCategory: CatAmount[]; // expense, desc
  incomeByCategory: CatAmount[];
  count: number;
  txns: Transaction[];
}

export function summarize(db: DB, txns: Transaction[], openingP = 0, idx = indexDB(db)): PeriodSummary {
  let inc = 0, exp = 0, fixed = 0, variable = 0, rec = 0, fam = 0, food = 0, trans = 0, debt = 0, aside = 0, xfer = 0;
  const byCat = new Map<string, { p: number; n: number }>();
  const byInc = new Map<string, { p: number; n: number }>();
  for (const t of txns) {
    const p = toP(t.amount);
    if (t.type === 'transfer') { xfer += p; continue; }
    const c = topCat(idx, t);
    const key = c?.id ?? '';
    if (t.type === 'income') {
      inc += p;
      const e = byInc.get(key) ?? { p: 0, n: 0 }; e.p += p; e.n++; byInc.set(key, e);
      continue;
    }
    exp += p;
    const e = byCat.get(key) ?? { p: 0, n: 0 }; e.p += p; e.n++; byCat.set(key, e);
    if (c?.nature === 'fixed') fixed += p; else variable += p;
    if (t.recurring || t.recurringId) rec += p;
    switch (c?.group) {
      case 'family': fam += p; break;
      case 'food': food += p; break;
      case 'transport': trans += p; break;
      case 'debt': debt += p; break;
      case 'savings': aside += p; break;
    }
  }
  const toList = (m: Map<string, { p: number; n: number }>): CatAmount[] =>
    [...m.entries()]
      .map(([id, v]) => {
        const c = idx.cat.get(id);
        return { id, name: c?.name ?? 'Uncategorised', icon: c?.icon ?? '', color: c?.color ?? '#888', amount: fromP(v.p), count: v.n };
      })
      .sort((a, b) => b.amount - a.amount);
  const savings = inc - exp + aside;
  return {
    opening: fromP(openingP),
    income: fromP(inc),
    expense: fromP(exp),
    closing: fromP(openingP + inc - exp),
    savings: fromP(savings),
    savingsRate: inc > 0 ? (savings / inc) * 100 : 0,
    setAside: fromP(aside),
    fixed: fromP(fixed),
    variable: fromP(variable),
    recurring: fromP(rec),
    family: fromP(fam),
    personal: fromP(exp - fam - aside),
    food: fromP(food),
    transport: fromP(trans),
    debt: fromP(debt),
    transfers: fromP(xfer),
    byCategory: toList(byCat),
    incomeByCategory: toList(byInc),
    count: txns.length,
    txns,
  };
}

export function monthSummary(db: DB, m: string, idx = indexDB(db)): PeriodSummary {
  return summarize(db, db.transactions.filter((t) => inMonth(t, m)), openingBalanceP(db, m), idx);
}

export function monthlyTrend(db: DB, endM: string, n: number, idx = indexDB(db)) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const m = shiftYm(endM, -i);
    const s = monthSummary(db, m, idx);
    out.push({ m, income: s.income, expense: s.expense, savings: s.savings, closing: s.closing });
  }
  return out;
}

/** Sub-category split for one group (food, transport). */
export function groupBreakdown(db: DB, txns: Transaction[], group: string, idx = indexDB(db)): CatAmount[] {
  const map = new Map<string, number>();
  for (const t of txns) {
    if (t.type !== 'expense') continue;
    const c = topCat(idx, t);
    if (c?.group !== group) continue;
    const sub = t.subcategoryId && idx.cat.get(t.subcategoryId) ? t.subcategoryId : `${c.id}::other`;
    map.set(sub, (map.get(sub) ?? 0) + toP(t.amount));
  }
  return [...map.entries()]
    .map(([id, p]) => {
      const c = idx.cat.get(id);
      return { id, name: c?.name ?? 'Unspecified', icon: c?.icon ?? '', color: c?.color ?? '#888', amount: fromP(p), count: 0 };
    })
    .sort((a, b) => b.amount - a.amount);
}

export function dailySeries(txns: Transaction[], from: string, to: string) {
  const map = new Map<string, number>();
  for (const t of txns) if (t.type === 'expense' && t.date >= from && t.date <= to) map.set(t.date, (map.get(t.date) ?? 0) + toP(t.amount));
  const out: { date: string; amount: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, amount: fromP(map.get(d) ?? 0) });
  return out;
}

export const topExpenses = (txns: Transaction[], n = 10) =>
  txns.filter((t) => t.type === 'expense').sort((a, b) => b.amount - a.amount).slice(0, n);

// ---------------------------------------------------------------- budgets

export type BudgetLevel = 'normal' | 'warning' | 'critical' | 'over';
export const budgetLevel = (pctUsed: number): BudgetLevel =>
  pctUsed > 100 ? 'over' : pctUsed > 90 ? 'critical' : pctUsed >= 70 ? 'warning' : 'normal';
export const LEVEL_LABEL: Record<BudgetLevel, string> = { normal: 'On track', warning: 'Warning', critical: 'Critical', over: 'Overspent' };

/** Effective budget per top-level category for month m (month override beats default). */
export function effectiveBudgets(budgets: Budget[], m: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of budgets) if (b.month === 'default') out.set(b.categoryId, b.amount);
  for (const b of budgets) if (b.month === m) out.set(b.categoryId, b.amount);
  for (const [k, v] of out) if (!(v > 0)) out.delete(k);
  return out;
}

export interface BudgetRow { category: Category; budget: number; spent: number; remaining: number; pct: number; level: BudgetLevel; isOverride: boolean }
export interface BudgetStatus {
  rows: BudgetRow[];
  total: number; // overall limit, or sum of category budgets
  /** Spending measured against `total`: all spending with an overall limit, otherwise only budgeted categories. */
  spent: number;
  spentInBudgeted: number;
  totalSpent: number;
  /** null = every category counts (overall limit set); otherwise the budgeted top-level category ids. */
  scope: Set<string> | null;
}
export function budgetStatus(db: DB, m: string, summary = monthSummary(db, m)): BudgetStatus {
  const idx = indexDB(db);
  const eff = effectiveBudgets(db.budgets, m);
  const spentBy = new Map(summary.byCategory.map((c) => [c.id, c.amount]));
  const rows: BudgetRow[] = [];
  let totalP = 0, spentP = 0;
  for (const [cid, amt] of eff) {
    const category = idx.cat.get(cid);
    if (!category) continue;
    const spent = spentBy.get(cid) ?? 0;
    const pctUsed = amt > 0 ? (spent / amt) * 100 : 0;
    totalP += toP(amt); spentP += toP(spent);
    rows.push({ category, budget: amt, spent, remaining: fromP(toP(amt) - toP(spent)), pct: pctUsed, level: budgetLevel(pctUsed), isOverride: db.budgets.some((b) => b.month === m && b.categoryId === cid) });
  }
  rows.sort((a, b) => b.pct - a.pct);
  const overall = db.settings.monthlyBudget > 0;
  const total = overall ? db.settings.monthlyBudget : fromP(totalP);
  return {
    rows, total, spentInBudgeted: fromP(spentP), totalSpent: summary.expense,
    spent: overall ? summary.expense : fromP(spentP),
    scope: overall ? null : new Set(rows.map((r) => r.category.id)),
  };
}

// ---------------------------------------------------------------- recurring / upcoming

export interface Upcoming { key: string; kind: 'recurring' | 'debt' | 'card'; name: string; amount: number; date: string; daysLeft: number; type: 'income' | 'expense'; refId: string; isBill: boolean }

/** All occurrences of a recurring template between from..to (inclusive), starting at its nextDue. */
export function occurrences(r: Recurring, from: string, to: string): string[] {
  const out: string[] = [];
  let d = r.nextDue;
  let guard = 0;
  while (d && d <= to && guard++ < 400) {
    if (d >= from) out.push(d);
    d = nextDate(d, r.frequency);
  }
  return out;
}
const nextDate = (d: string, f: string) => {
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(y, m - 1, day);
  if (f === 'daily') dt.setDate(dt.getDate() + 1);
  else if (f === 'weekly') dt.setDate(dt.getDate() + 7);
  else {
    const add = f === 'quarterly' ? 3 : f === 'yearly' ? 12 : 1;
    const t = new Date(y, m - 1 + add, 1);
    const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    t.setDate(Math.min(day, last));
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  }
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};

export function upcoming(db: DB, days: number, now = todayStr()): Upcoming[] {
  const idx = indexDB(db);
  const until = addDays(now, days);
  const out: Upcoming[] = [];
  for (const r of db.recurring) {
    if (!r.active || !r.nextDue) continue;
    // overdue ones show once at their due date; future ones within the window
    const dates = r.nextDue < now ? [r.nextDue] : occurrences(r, now, until);
    const c = idx.cat.get(r.categoryId);
    const isBill = ['bills', 'housing', 'debt'].includes(c?.group ?? '');
    dates.forEach((d) => out.push({ key: `r-${r.id}-${d}`, kind: 'recurring', name: r.name, amount: r.amount, date: d, daysLeft: daysBetween(now, d), type: r.type, refId: r.id, isBill }));
  }
  const m = ym(now);
  for (const d of db.debts) {
    if (!d.active || d.outstanding <= 0 || !d.dueDay) continue;
    if (db.recurring.some((r) => r.active && r.name.toLowerCase() === d.name.toLowerCase())) continue; // avoid showing twice
    let due = dayInMonth(m, d.dueDay);
    if (paidDebtThisMonth(db, d, m)) due = dayInMonth(shiftYm(m, 1), d.dueDay);
    if (due <= until) out.push({ key: `d-${d.id}-${due}`, kind: 'debt', name: `${d.name} EMI`, amount: d.emi, date: due, daysLeft: daysBetween(now, due), type: 'expense', refId: d.id, isBill: true });
  }
  const bal = accountBalancesP(db);
  for (const a of db.accounts) {
    if (a.type !== 'credit_card' || a.archived || !a.dueDay) continue;
    const owed = -(bal.get(a.id) ?? 0);
    if (owed <= 0) continue;
    let due = dayInMonth(m, a.dueDay);
    if (due < now) due = dayInMonth(shiftYm(m, 1), a.dueDay);
    if (due <= until) out.push({ key: `c-${a.id}-${due}`, kind: 'card', name: `${a.name} bill`, amount: fromP(owed), date: due, daysLeft: daysBetween(now, due), type: 'expense', refId: a.id, isBill: true });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export const paidDebtThisMonth = (db: DB, d: Debt, m: string) =>
  db.transactions.some((t) => t.type === 'expense' && t.recurringId === `debt:${d.id}` && inMonth(t, m));

// ---------------------------------------------------------------- forecast & allowance

export interface Forecast {
  isCurrent: boolean;
  daysElapsed: number;
  daysLeft: number; // including today
  avgDaily: number;
  expectedExpense: number;
  expectedIncome: number;
  expectedClosing: number;
  pendingRecurring: number; // expense recurring still due this month
  everydayDaily: number; // projected everyday spending per remaining day
  basedOnDays: number; // days of this month the projection is based on
  hasHistory: boolean; // previous months were blended in
  dailyAllowance: number | null; // null when no budget/income basis
  budgetRemaining: number | null;
  projectedOverBudget: number; // > 0 when projected to overspend
  // ---- Money-left view: the money you actually have this month (what you started with + everything received).
  fundsSource: 'money' | 'none';
  funds: number; // opening balance + all money received this month
  salary: number; // salary/stipend received this month (shown for reference)
  fundsLeft: number; // funds − spent so far = what is really left (month closing balance)
  safeDaily: number; // spend per day so the money lasts the month (after upcoming bills)
  projectedNeed: number; // money still needed this month at the current pace (everyday + bills)
  leftAtMonthEnd: number; // fundsLeft − projectedNeed, when it lasts (≥ 0)
  runsOutOn: string; // date the money runs out at the current pace ('' if it lasts)
  shortBy: number; // how much more you'd need at the current pace (0 if it lasts)
}

/** Money available in month m: what you started the month with + everything received (salary and other). */
function monthFunds(s: PeriodSummary, idx: Index): { source: Forecast['fundsSource']; p: number; salaryP: number } {
  let salaryP = 0;
  for (const t of s.txns) {
    if (t.type !== 'income') continue;
    const c = topCat(idx, t);
    if (c && (c.id === 'salary' || /salary|stipend/i.test(c.name))) salaryP += toP(t.amount);
  }
  const p = toP(s.opening) + toP(s.income);
  return { source: p > 0 || s.count > 0 ? 'money' : 'none', p, salaryP };
}

export function forecast(db: DB, m: string, s = monthSummary(db, m), now = todayStr()): Forecast {
  const dim = daysInMonth(m);
  const cur = ym(now);
  const idx = indexDB(db);
  const bs = budgetStatus(db, m, s);
  const budget = bs.total > 0 ? bs.total : null;
  // Budget comparisons only include budgeted categories unless an overall limit is set.
  const inScope = (catId: string) => !bs.scope || bs.scope.has(idx.cat.get(catId)?.parentId || catId);
  const spentScopeP = toP(bs.spent);
  const funds = monthFunds(s, idx);
  const fundsLeftP = funds.p - toP(s.expense);
  if (m !== cur) {
    const past = m < cur;
    return {
      fundsSource: funds.source, funds: fromP(funds.p), salary: fromP(funds.salaryP), fundsLeft: fromP(fundsLeftP), safeDaily: 0, projectedNeed: 0,
      leftAtMonthEnd: fromP(Math.max(0, fundsLeftP)), runsOutOn: '', shortBy: fromP(Math.max(0, -fundsLeftP)),
      isCurrent: false, daysElapsed: past ? dim : 0, daysLeft: past ? 0 : dim,
      avgDaily: past ? s.expense / dim : 0, expectedExpense: s.expense, expectedIncome: s.income, expectedClosing: s.closing,
      pendingRecurring: 0, everydayDaily: 0, basedOnDays: past ? dim : 0, hasHistory: false, dailyAllowance: null, budgetRemaining: budget ? fromP(toP(budget) - spentScopeP) : null, projectedOverBudget: budget ? Math.max(0, fromP(spentScopeP - toP(budget))) : 0,
    };
  }
  const day = parseYmd(now).getDate();
  const daysLeft = dim - day + 1;
  // Recurring items still due this month (paid ones have already moved their nextDue forward).
  let pendExpP = 0, pendIncP = 0, pendScopeP = 0;
  for (const r of db.recurring) {
    if (!r.active) continue;
    const p = occurrences(r, monthStart(m), monthEnd(m)).length * toP(r.amount);
    if (r.type === 'expense') { pendExpP += p; if (inScope(r.categoryId)) pendScopeP += p; } else pendIncP += p;
  }
  const emiCat = db.categories.find((c) => c.id === 'emi' || c.group === 'debt')?.id ?? '';
  for (const d of db.debts) {
    if (d.active && d.outstanding > 0 && d.dueDay && !paidDebtThisMonth(db, d, m) && !db.recurring.some((r) => r.active && r.name.toLowerCase() === d.name.toLowerCase())) {
      pendExpP += toP(d.emi);
      if (inScope(emiCat)) pendScopeP += toP(d.emi);
    }
  }
  // Run-rate: only EVERYDAY spending is projected forward (today counted only if it has spending).
  // Not projected — they count once, already inside s.expense:
  //  • recurring items and fixed categories (family support, rent, bills, EMI, savings): monthly, not daily
  //  • large one-off purchases (≥ ₹750, or 5× your typical purchase if that is higher), e.g. Amazon orders
  const typicalP = (() => {
    const from = addDays(now, -90);
    // typical everyday purchase: ignore monthly/fixed payments (family support, rent, bills…)
    const a = db.transactions
      .filter((t) => t.type === 'expense' && t.date >= from && t.date <= now && topCat(idx, t)?.nature !== 'fixed')
      .map((t) => toP(t.amount))
      .sort((x, y) => x - y);
    return a.length ? a[a.length >> 1] : 0;
  })();
  const oneOffP = Math.max(75000, typicalP * 5);
  const isVar = (t: Transaction) =>
    t.type === 'expense' && !t.recurring && !t.recurringId && topCat(idx, t)?.nature !== 'fixed' && toP(t.amount) < oneOffP;
  const variableSoFarP = s.txns.filter(isVar).reduce((a, t) => a + toP(t.amount), 0);
  const variableScopeP = s.txns.filter((t) => isVar(t) && inScope(t.categoryId)).reduce((a, t) => a + toP(t.amount), 0);
  const elapsed = Math.max(1, day - 1 + (s.txns.some((t) => t.date === now && t.type === 'expense') ? 1 : 0));
  let rateP = variableSoFarP / elapsed;
  let rateScopeP = variableScopeP / elapsed;
  let hasHistory = false;
  // Early in the month one big purchase would dominate the run-rate, so for the first week blend in
  // the previous 3 months' average daily variable spending.
  if (elapsed < 7) {
    const histFrom = monthStart(shiftYm(m, -3)), histTo = monthEnd(shiftYm(m, -1));
    const hist = db.transactions.filter((t) => isVar(t) && t.date >= histFrom && t.date <= histTo);
    const activeMonths = new Set(db.transactions.filter((t) => t.date >= histFrom && t.date <= histTo).map((t) => t.date.slice(0, 7))).size;
    if (activeMonths > 0) {
      hasHistory = true;
      const days = activeMonths * 30.4;
      const hAll = hist.reduce((a, t) => a + toP(t.amount), 0) / days;
      const hScope = hist.filter((t) => inScope(t.categoryId)).reduce((a, t) => a + toP(t.amount), 0) / days;
      rateP = (variableSoFarP + hAll * (7 - elapsed)) / 7;
      rateScopeP = (variableScopeP + hScope * (7 - elapsed)) / 7;
    }
  }
  const remainingVariableDays = dim - elapsed;
  const expExpP = toP(s.expense) + Math.round(rateP * remainingVariableDays) + pendExpP;
  const expScopeP = spentScopeP + Math.round(rateScopeP * remainingVariableDays) + pendScopeP;
  const expIncP = toP(s.income) + pendIncP;
  const openingP = toP(s.opening);
  // Salary-based: what's left of this month's salary, after bills still due, spread over the days left.
  const safeDailyP = Math.max(0, (fundsLeftP - pendExpP - toP(db.settings.monthlySavingsTarget)) / daysLeft);
  const needP = Math.round(rateP * remainingVariableDays) + pendExpP;
  let runsOutOn = '';
  if (funds.source !== 'none' && needP > fundsLeftP) {
    if (fundsLeftP <= 0) runsOutOn = now;
    else if (rateP <= 0) runsOutOn = monthEnd(m);
    else {
      const days = Math.floor(fundsLeftP / rateP); // full days covered, starting tomorrow
      const d = addDays(now, days + 1);
      runsOutOn = d > monthEnd(m) ? monthEnd(m) : d;
    }
  }
  let allowance: number | null = null;
  if (budget) allowance = (toP(budget) - spentScopeP - pendScopeP) / daysLeft;
  else if (funds.source !== 'none') allowance = Math.floor(safeDailyP / 100) * 100; // whole rupees, rounded down
  return {
    fundsSource: funds.source,
    funds: fromP(funds.p),
    salary: fromP(funds.salaryP),
    fundsLeft: fromP(fundsLeftP),
    safeDaily: fromP(Math.floor(safeDailyP / 100) * 100),
    projectedNeed: fromP(needP),
    leftAtMonthEnd: fromP(Math.max(0, fundsLeftP - needP)),
    runsOutOn,
    shortBy: fromP(Math.max(0, needP - fundsLeftP)),
    isCurrent: true,
    daysElapsed: day,
    daysLeft,
    avgDaily: fromP(Math.round(toP(s.expense) / day)),
    expectedExpense: fromP(expExpP),
    expectedIncome: fromP(expIncP),
    expectedClosing: fromP(openingP + expIncP - expExpP),
    pendingRecurring: fromP(pendExpP),
    everydayDaily: fromP(Math.round(rateP)),
    basedOnDays: elapsed,
    hasHistory,
    dailyAllowance: allowance === null ? null : fromP(Math.round(allowance)),
    budgetRemaining: budget ? fromP(toP(budget) - spentScopeP) : null,
    projectedOverBudget: budget ? Math.max(0, fromP(expScopeP - toP(budget))) : 0,
  };
}

// ---------------------------------------------------------------- goals & debts

export function goalProgress(g: Goal, now = todayStr()) {
  const pct = g.target > 0 ? Math.min(100, (g.current / g.target) * 100) : 0;
  const remaining = Math.max(0, g.target - g.current);
  let monthsLeft = 0;
  if (g.targetDate) {
    const a = parseYmd(now), b = parseYmd(g.targetDate);
    monthsLeft = Math.max(0, (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + (b.getDate() >= a.getDate() ? 0 : -1));
  }
  const requiredMonthly = remaining <= 0 ? 0 : monthsLeft > 0 ? remaining / monthsLeft : remaining;
  const monthsAtCurrentRate = g.monthlyContribution > 0 ? Math.ceil(remaining / g.monthlyContribution) : Infinity;
  const onTrack = remaining <= 0 || (g.targetDate ? g.monthlyContribution >= requiredMonthly - 0.5 : g.monthlyContribution > 0);
  return { pct, remaining, monthsLeft, requiredMonthly, monthsAtCurrentRate, onTrack, done: remaining <= 0 };
}

export function debtSummary(debts: Debt[]) {
  const active = debts.filter((d) => d.active);
  const total = active.reduce((a, d) => a + toP(d.totalAmount), 0);
  const out = active.reduce((a, d) => a + toP(d.outstanding), 0);
  return {
    outstanding: fromP(out),
    total: fromP(total),
    monthlyEmi: fromP(active.filter((d) => d.outstanding > 0).reduce((a, d) => a + toP(d.emi), 0)),
    remainingEmis: active.reduce((a, d) => a + (d.outstanding > 0 ? d.remainingPayments : 0), 0),
    progress: total > 0 ? ((total - out) / total) * 100 : 0,
  };
}

/** Interest part of next EMI (reducing balance) and principal part. */
export function emiSplit(d: Debt) {
  const interest = Math.round((d.outstanding * (d.interestRate / 100 / 12)) * 100) / 100;
  const principal = Math.max(0, Math.min(d.outstanding, d.emi - interest));
  return { interest, principal };
}

export function cardStats(a: Account, balance: number) {
  const outstanding = Math.max(0, -balance);
  const available = a.creditLimit > 0 ? a.creditLimit - outstanding : 0;
  const util = a.creditLimit > 0 ? (outstanding / a.creditLimit) * 100 : 0;
  const minDue = Math.ceil((outstanding * (a.minPaymentPct || 5)) / 100);
  return { outstanding, available, util, minDue, fullDue: outstanding };
}

// ---------------------------------------------------------------- can this account pay?

export interface SpendCheck {
  ok: boolean;
  available: number; // what the account can still pay (balance, or card limit left)
  message: string;
  alternatives: { account: Account; available: number }[]; // other accounts that can pay it
}

/**
 * Blocks spending money an account doesn't have (e.g. ₹0 cash). Credit cards may go negative
 * up to their limit (no limit set = not checked). `excludeTxnId` is the transaction being edited.
 */
export function spendCheck(db: DB, accountId: string, amount: number, excludeTxnId?: string): SpendCheck {
  const others = excludeTxnId ? { ...db, transactions: db.transactions.filter((t) => t.id !== excludeTxnId) } : db;
  const bal = accountBalancesP(others);
  const canPay = (a: Account): number => {
    const p = bal.get(a.id) ?? 0;
    if (a.type === 'credit_card') return a.creditLimit > 0 ? fromP(toP(a.creditLimit) + p) : Infinity;
    return fromP(p);
  };
  const acc = db.accounts.find((a) => a.id === accountId);
  if (!acc || !(amount > 0)) return { ok: true, available: 0, message: '', alternatives: [] };
  const available = canPay(acc);
  const alternatives = db.accounts
    .filter((a) => a.id !== acc.id && !a.archived && canPay(a) >= amount)
    .map((a) => ({ account: a, available: canPay(a) }))
    .sort((x, y) => y.available - x.available);
  if (toP(amount) <= toP(available)) return { ok: true, available, message: '', alternatives };
  const fmt = (n: number) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Math.max(0, n))}`;
  const have = available <= 0 ? `${acc.name} has no money (${fmt(available)})` : `${acc.name} has only ${fmt(available)}`;
  const message = alternatives.length
    ? `${have} — you can't spend ${fmt(amount)} from it. Pick an account that has the money.`
    : `${have}, and no other account has ${fmt(amount)} either. Record the money you received (income) or a transfer first.`;
  return { ok: false, available, message, alternatives };
}

/** Current balance per account id (rupees), for showing next to account names. */
export function balancesById(db: DB): Map<string, number> {
  const m = new Map<string, number>();
  for (const [k, p] of accountBalancesP(db)) m.set(k, fromP(p));
  return m;
}

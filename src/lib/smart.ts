import type { DB, Transaction, TxnType } from './types';
import { KEYWORD_RULES } from './defaults';
import { fromP, inr, pctStr, toP } from './money';
import { addDays, monthLabel, prettyDate, shiftYm, today as todayStr, ym } from './dates';
import {
  balanceSummary, budgetStatus, cardStats, forecast, goalProgress, indexDB, LEVEL_LABEL, monthSummary, topCat, upcoming,
  type PeriodSummary,
} from './calc';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export interface Suggestion { type: TxnType; categoryId: string; subcategoryId: string; source: 'history' | 'rule' }

/**
 * Suggest a category from a description. History wins (what the user picked before for the
 * same words), then keyword rules.
 */
export function suggestCategory(db: DB, description: string): Suggestion | null {
  const d = norm(description);
  if (!d) return null;
  // 1. exact / prefix match in history (most recent 2000)
  const counts = new Map<string, { n: number; s: Suggestion }>();
  const recent = db.transactions.slice(-2000);
  for (const t of recent) {
    if (t.type === 'transfer' || !t.categoryId) continue;
    const td = norm(t.description);
    if (!td) continue;
    if (td === d || (d.length >= 4 && td.startsWith(d)) || (td.length >= 4 && d.startsWith(td))) {
      const key = `${t.type}|${t.categoryId}|${t.subcategoryId}`;
      const e = counts.get(key) ?? { n: 0, s: { type: t.type, categoryId: t.categoryId, subcategoryId: t.subcategoryId, source: 'history' } };
      e.n += td === d ? 3 : 1;
      counts.set(key, e);
    }
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
  if (best) return best.s;
  // 2. keyword rules (only for categories that still exist)
  const ids = new Set(db.categories.filter((c) => !c.archived).map((c) => c.id));
  for (const [re, cat, sub] of KEYWORD_RULES) {
    if (re.test(description) && ids.has(cat)) {
      const c = db.categories.find((x) => x.id === cat)!;
      return { type: c.type, categoryId: cat, subcategoryId: sub && ids.has(sub) ? sub : '', source: 'rule' };
    }
  }
  // 3. category name typed directly
  const byName = db.categories.find((c) => !c.archived && norm(c.name) && d.includes(norm(c.name)));
  if (byName) {
    const parent = byName.parentId ? byName.parentId : byName.id;
    return { type: byName.type, categoryId: parent, subcategoryId: byName.parentId ? byName.id : '', source: 'rule' };
  }
  return null;
}

/** "Petrol 500", "500 swiggy", "lunch 110+120" → { description, amount } */
export function parseQuick(input: string): { description: string; amount: number | null } {
  const s = input.trim();
  const m = s.match(/(?:₹\s*)?(\d[\d,]*(?:\.\d+)?(?:\s*\+\s*\d[\d,]*(?:\.\d+)?)*)/);
  if (!m) return { description: s, amount: null };
  const amount = m[1].split('+').reduce((a, p) => a + toP(p.replace(/[,\s]/g, '')), 0);
  const description = (s.slice(0, m.index) + ' ' + s.slice((m.index ?? 0) + m[0].length)).replace(/₹/g, '').replace(/\s+/g, ' ').trim();
  return { description, amount: amount > 0 ? fromP(amount) : null };
}

/** Possible duplicates: same type & amount within ±1 day and similar description. */
export function findDuplicates(db: DB, t: Pick<Transaction, 'id' | 'type' | 'amount' | 'date' | 'description' | 'accountId'>): Transaction[] {
  const lo = addDays(t.date, -1), hi = addDays(t.date, 1);
  const d = norm(t.description);
  return db.transactions.filter((x) => {
    if (x.id === t.id || x.type !== t.type || toP(x.amount) !== toP(t.amount)) return false;
    if (x.date < lo || x.date > hi) return false;
    const xd = norm(x.description);
    return !d || !xd || xd === d || xd.includes(d) || d.includes(xd);
  });
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** Expenses unusually large versus the same category's last 120 days. */
export function anomalies(db: DB, txns: Transaction[]): { txn: Transaction; typical: number; times: number }[] {
  const idx = indexDB(db);
  const out: { txn: Transaction; typical: number; times: number }[] = [];
  for (const t of txns) {
    if (t.type !== 'expense' || t.amount < 300) continue;
    const c = topCat(idx, t);
    if (!c || c.nature === 'fixed') continue; // rent/EMI/family are expected to be large
    const from = addDays(t.date, -120);
    const hist = db.transactions
      .filter((x) => x.id !== t.id && x.type === 'expense' && x.date >= from && x.date <= t.date && topCat(idx, x)?.id === c.id)
      .map((x) => x.amount);
    if (hist.length < 5) continue;
    const med = median(hist);
    if (med > 0 && t.amount >= med * 4 && t.amount - med >= 300) out.push({ txn: t, typical: med, times: t.amount / med });
  }
  return out.sort((a, b) => b.times - a.times);
}

// ---------------------------------------------------------------- insights

export interface Insight { id: string; tone: 'good' | 'info' | 'warn' | 'bad'; text: string; icon: string }

export function insights(db: DB, m: string, s: PeriodSummary = monthSummary(db, m), now = todayStr()): Insight[] {
  const out: Insight[] = [];
  const idx = indexDB(db);
  const prevM = shiftYm(m, -1);
  const prev = monthSummary(db, prevM, idx);
  const isCurrent = m === ym(now);
  const f = forecast(db, m, s, now);
  if (s.count === 0) return out;

  // Savings
  if (s.income > 0) {
    const tone = s.savingsRate >= 20 ? 'good' : s.savingsRate >= 0 ? 'info' : 'bad';
    out.push({ id: 'save', tone, icon: '🐖', text: s.savings >= 0 ? `You saved ${pctStr(s.savingsRate)} of your income ${isCurrent ? 'so far this month' : `in ${monthLabel(m)}`} (${inr(s.savings)}).` : `You spent ${inr(-s.savings)} more than you earned ${isCurrent ? 'so far this month' : `in ${monthLabel(m)}`}.` });
  }
  // Largest expense category
  const top = s.byCategory[0];
  if (top) out.push({ id: 'topcat', tone: 'info', icon: top.icon || '📊', text: `Your largest expense ${isCurrent ? 'this month' : `in ${monthLabel(m, true)}`} is ${top.name} — ${inr(top.amount)} (${pctStr((top.amount / Math.max(1, s.expense)) * 100)} of spending).` });
  // Average daily
  if (f.daysElapsed > 0 && s.expense > 0) out.push({ id: 'avg', tone: 'info', icon: '📅', text: `Your average daily spending is ${inr(Math.round(s.expense / f.daysElapsed))}.` });
  // Budget usage
  const bs = budgetStatus(db, m, s);
  bs.rows.filter((r) => r.pct >= 70).slice(0, 3).forEach((r) =>
    out.push({ id: `bud-${r.category.id}`, tone: r.level === 'over' ? 'bad' : 'warn', icon: r.category.icon || '⚠️', text: r.level === 'over' ? `${r.category.name} is over budget by ${inr(r.spent - r.budget)} (${pctStr(r.pct)} used).` : `You have already used ${pctStr(r.pct)} of your monthly ${r.category.name} budget.` }),
  );
  // Forecast vs budget
  if (f.isCurrent && f.runsOutOn && f.fundsSource === 'money')
    out.push({ id: 'runout', tone: 'bad', icon: '⏳', text: f.fundsLeft <= 0
      ? `You've already spent all your money this month (${inr(-f.fundsLeft)} over).`
      : `At this pace your money (${inr(f.fundsLeft)} left) runs out around ${prettyDate(f.runsOutOn)}. Keep everyday spending under ${inr(f.safeDaily)}/day to last the month.` });
  else if (f.isCurrent && f.fundsSource === 'money' && f.basedOnDays >= 3)
    out.push({ id: 'lasts', tone: 'good', icon: '✅', text: `Your money should last the month, with about ${inr(f.leftAtMonthEnd)} left over.` });
  if (f.isCurrent && f.projectedOverBudget > 0) out.push({ id: 'fc', tone: 'bad', icon: '📈', text: `At your current spending rate, you may exceed your monthly budget by ${inr(f.projectedOverBudget)}.` });
  // Month over month per category (only meaningful amounts)
  if (prev.count > 0) {
    const prevBy = new Map(prev.byCategory.map((c) => [c.id, c.amount]));
    const scale = isCurrent ? f.daysElapsed / (f.daysElapsed + f.daysLeft - 1) : 1; // compare like-for-like for partial months
    const changes = s.byCategory
      .map((c) => {
        const p = (prevBy.get(c.id) ?? 0) * scale;
        return { c, p, change: p > 0 ? ((c.amount - p) / p) * 100 : 0 };
      })
      .filter((x) => x.p >= 300 && Math.abs(x.change) >= 15 && Math.abs(x.c.amount - x.p) >= 300)
      .sort((a, b) => Math.abs(b.c.amount - b.p) - Math.abs(a.c.amount - a.p))
      .slice(0, 2);
    for (const x of changes)
      out.push({ id: `mom-${x.c.id}`, tone: x.change > 0 ? 'warn' : 'good', icon: x.change > 0 ? '🔺' : '🔻', text: `Your ${x.c.name.toLowerCase()} expenses ${x.change > 0 ? 'increased' : 'decreased'} by ${pctStr(Math.abs(x.change))} compared with ${isCurrent ? 'the same point last month' : monthLabel(prevM)}.` });
    if (!isCurrent && prev.expense > 0) {
      const ch = ((s.expense - prev.expense) / prev.expense) * 100;
      if (Math.abs(ch) >= 5) out.push({ id: 'mom-total', tone: ch > 0 ? 'warn' : 'good', icon: '↕️', text: `Total spending was ${pctStr(Math.abs(ch))} ${ch > 0 ? 'higher' : 'lower'} than ${monthLabel(prevM)}.` });
    }
  }
  // Recurring share of income
  const recurringMonthly = db.recurring.filter((r) => r.active && r.type === 'expense').reduce((a, r) => a + monthlyEquivalent(r.amount, r.frequency), 0);
  const recBase = Math.max(s.recurring, recurringMonthly);
  if (s.income > 0 && recBase > 0) out.push({ id: 'rec', tone: recBase / s.income > 0.5 ? 'warn' : 'info', icon: '🔁', text: `Your recurring expenses account for ${pctStr((recBase / s.income) * 100)} of your monthly income.` });
  // Where to cut: variable categories above their 3-month average
  const hist = [1, 2, 3].map((i) => monthSummary(db, shiftYm(m, -i), idx)).filter((x) => x.count > 0);
  if (hist.length >= 2) {
    const scale = isCurrent ? f.daysElapsed / (f.daysElapsed + f.daysLeft - 1) : 1;
    const cuts = s.byCategory
      .filter((c) => idx.cat.get(c.id)?.nature === 'variable')
      .map((c) => {
        const avg = hist.reduce((a, h) => a + (h.byCategory.find((x) => x.id === c.id)?.amount ?? 0), 0) / hist.length;
        return { c, over: c.amount - avg * scale, avg };
      })
      .filter((x) => x.over >= 500 && x.avg > 0)
      .sort((a, b) => b.over - a.over);
    if (cuts[0]) out.push({ id: 'cut', tone: 'warn', icon: '✂️', text: `${cuts[0].c.name} is ${inr(Math.round(cuts[0].over))} above your ${hist.length}-month average — the easiest place to cut back.` });
  }
  // Small frequent spends (snacks/tea) — classic leak
  const small = s.txns.filter((t) => t.type === 'expense' && t.amount <= 150);
  if (small.length >= 15) {
    const sum = small.reduce((a, t) => a + toP(t.amount), 0);
    out.push({ id: 'small', tone: 'info', icon: '☕', text: `${small.length} small purchases (₹150 or less) added up to ${inr(fromP(sum))}.` });
  }
  // Anomalies
  const an = anomalies(db, s.txns)[0];
  if (an) out.push({ id: 'anom', tone: 'warn', icon: '❗', text: `Unusual: "${an.txn.description || 'expense'}" ${inr(an.txn.amount)} is ${an.times.toFixed(1)}× your typical ${topCat(idx, an.txn)?.name ?? ''} spend (${inr(Math.round(an.typical))}).` });
  // Goals
  const goals = db.goals.filter((g) => !g.archived).map((g) => ({ g, p: goalProgress(g, now) }));
  const behind = goals.filter((x) => !x.p.onTrack && !x.p.done);
  if (goals.length) out.push(behind.length ? { id: 'goals', tone: 'warn', icon: '🎯', text: `${behind[0].g.name} needs ${inr(Math.ceil(behind[0].p.requiredMonthly))}/month to reach its target date.` } : { id: 'goals', tone: 'good', icon: '🎯', text: `All ${goals.length} savings goal${goals.length > 1 ? 's are' : ' is'} on track.` });
  return out;
}

export const monthlyEquivalent = (amount: number, f: string) =>
  f === 'daily' ? amount * 30 : f === 'weekly' ? (amount * 52) / 12 : f === 'quarterly' ? amount / 3 : f === 'yearly' ? amount / 12 : amount;

// ---------------------------------------------------------------- alerts

export interface Alert { id: string; level: 'info' | 'warn' | 'bad'; title: string; detail: string; page?: string }

export function alerts(db: DB, now = todayStr()): Alert[] {
  const st = db.settings;
  const out: Alert[] = [];
  const m = ym(now);
  const s = monthSummary(db, m);
  const up = upcoming(db, st.upcomingDays || 7, now);
  for (const u of up) {
    if (u.kind === 'card') continue;
    const wanted = u.isBill ? st.alertBills : st.alertRecurring;
    if (!wanted || u.type !== 'expense') continue;
    out.push({ id: `up-${u.key}`, level: u.daysLeft < 0 ? 'bad' : u.daysLeft <= 2 ? 'warn' : 'info', title: u.daysLeft < 0 ? `${u.name} is overdue` : `${u.name} due ${u.daysLeft === 0 ? 'today' : `in ${u.daysLeft} day${u.daysLeft > 1 ? 's' : ''}`}`, detail: inr(u.amount), page: 'recurring' });
  }
  if (st.alertBudget) {
    const bs = budgetStatus(db, m, s);
    bs.rows.filter((r) => r.level === 'over' || r.level === 'critical').forEach((r) =>
      out.push({ id: `b-${r.category.id}`, level: r.level === 'over' ? 'bad' : 'warn', title: `${r.category.name}: ${LEVEL_LABEL[r.level]}`, detail: `${inr(r.spent)} of ${inr(r.budget)} (${pctStr(r.pct)})`, page: 'budget' }),
    );
    if (bs.total > 0 && bs.spent > bs.total) out.push({ id: 'b-total', level: 'bad', title: 'Monthly budget exceeded', detail: `${inr(bs.spent)} spent of ${inr(bs.total)}`, page: 'budget' });
  }
  const bal = balanceSummary(db);
  for (const { account: a, balance } of bal.accounts) {
    if (a.archived) continue;
    if (a.type === 'credit_card') {
      const cs = cardStats(a, balance);
      if (st.alertCardDue && cs.outstanding > 0 && a.dueDay) {
        const u = up.find((x) => x.kind === 'card' && x.refId === a.id);
        if (u && u.daysLeft <= 5) out.push({ id: `cd-${a.id}`, level: u.daysLeft <= 2 ? 'bad' : 'warn', title: `${a.name} payment due ${u.daysLeft === 0 ? 'today' : `in ${u.daysLeft} days`}`, detail: `Full ${inr(cs.fullDue)} · Min ${inr(cs.minDue)}`, page: 'accounts' });
      }
      if (st.alertCardDue && a.creditLimit > 0 && cs.util >= (st.cardUtilWarnPct || 30))
        out.push({ id: `cu-${a.id}`, level: cs.util >= 75 ? 'bad' : 'warn', title: `${a.name} utilisation ${pctStr(cs.util)}`, detail: `Keep it under ${st.cardUtilWarnPct || 30}% of the ${inr(a.creditLimit)} limit`, page: 'accounts' });
    } else if (st.alertLowBalance && a.lowBalanceAlert > 0 && balance < a.lowBalanceAlert) {
      out.push({ id: `lb-${a.id}`, level: 'warn', title: `Low balance in ${a.name}`, detail: `${inr(balance)} (alert below ${inr(a.lowBalanceAlert)})`, page: 'accounts' });
    }
  }
  if (st.alertHighSpending) {
    const todaySpend = s.txns.filter((t) => t.date === now && t.type === 'expense' && !t.recurring && !t.recurringId).reduce((a, t) => a + t.amount, 0);
    const from = addDays(now, -30);
    const prior = db.transactions.filter((t) => t.type === 'expense' && !t.recurring && !t.recurringId && t.date >= from && t.date < now).reduce((a, t) => a + t.amount, 0) / 30;
    if (prior > 0 && todaySpend > Math.max(prior * 2.5, prior + 500)) out.push({ id: 'hs', level: 'warn', title: 'High spending today', detail: `${inr(todaySpend)} vs your usual ${inr(Math.round(prior))}/day`, page: 'transactions' });
    anomalies(db, s.txns.filter((t) => t.date >= addDays(now, -7))).slice(0, 2).forEach((a) =>
      out.push({ id: `an-${a.txn.id}`, level: 'warn', title: `Unusual expense: ${a.txn.description || 'expense'}`, detail: `${inr(a.txn.amount)} is ${a.times.toFixed(1)}× typical`, page: 'transactions' }),
    );
  }
  if (st.alertSavingsMissed && st.monthlySavingsTarget > 0) {
    const f = forecast(db, m, s, now);
    const projSavings = f.expectedIncome - f.expectedExpense + s.setAside;
    if (s.income > 0 && projSavings < st.monthlySavingsTarget)
      out.push({ id: 'sv', level: 'warn', title: 'Savings target at risk', detail: `Projected ${inr(Math.round(projSavings))} vs target ${inr(st.monthlySavingsTarget)}`, page: 'dashboard' });
    const pm = monthSummary(db, shiftYm(m, -1));
    if (pm.income > 0 && pm.savings < st.monthlySavingsTarget)
      out.push({ id: 'sv-prev', level: 'info', title: `Missed savings target in ${monthLabel(shiftYm(m, -1))}`, detail: `Saved ${inr(pm.savings)} of ${inr(st.monthlySavingsTarget)}`, page: 'reports' });
  }
  if (st.alertBills) {
    for (const o of db.ious) {
      const left = o.amount - o.repaid;
      if (o.settled || left <= 0 || !o.dueDate || o.dueDate > addDays(now, 2)) continue;
      const late = o.dueDate < now;
      const when = late ? `was due ${prettyDate(o.dueDate)}` : o.dueDate === now ? 'due today' : `due ${prettyDate(o.dueDate)}`;
      out.push({ id: `iou-${o.id}`, level: late && o.direction === 'borrowed' ? 'bad' : 'warn', page: 'lend',
        title: o.direction === 'lent' ? `${o.person} owes you ${inr(left)}` : `Pay ${o.person} back ${inr(left)}`, detail: `${o.note ? o.note + ' · ' : ''}${when}` });
    }
  }
  const rank = { bad: 0, warn: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

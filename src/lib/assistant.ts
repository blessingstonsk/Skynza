/**
 * Skynza — the in-app money assistant.
 *
 * Runs entirely on this device: it reads your data and answers with exact numbers.
 * Optional "AI mode" (Claude, via your Apps Script) handles questions this brain doesn't understand.
 */
import type { Account, DB, Transaction, TxnType } from './types';
import { fromP, inr, pctStr, toP } from './money';
import { addDays, currentYm, daysBetween, monthEnd, monthLabel, monthStart, MONTHS, prettyDate, shiftYm, today as todayStr, weekStart } from './dates';
import {
  accountBalancesP, balanceSummary, budgetStatus, forecast, goalProgress, indexDB, monthSummary, spendCheck, summarize, topCat, upcoming,
  type SpendCheck,
} from './calc';
import { insights, parseQuick, suggestCategory } from './smart';
import { findSubscriptions, iouSummary, noSpend, planBudget, type BudgetPlan } from './extras';

export type Mood = 'happy' | 'think' | 'worry' | 'party' | 'wave';

export interface DraftTxn {
  type: TxnType;
  amount: number;
  description: string;
  categoryId: string;
  subcategoryId: string;
  accountId: string;
  date: string;
}

export interface BotReply {
  text: string;
  chips?: string[];
  mood?: Mood;
  /** A transaction Skynza wants to add — the user confirms it first. */
  draft?: DraftTxn & { check: SpendCheck; categoryLabel: string; accountLabel: string };
  /** Asks the app to open a page. */
  go?: string;
  /** A monthly budget Skynza planned — the user confirms it before it's saved. */
  plan?: BudgetPlan;
  /** A Lend & Borrow entry or goal Claude proposed (AI mode) — confirmed on a card. */
  act?: import('./aiActions').ActCard;
  /** What Skynza offered to do next; "yes / you do it / go ahead" runs this message. */
  offer?: string;
  /** Not understood locally — may be sent to AI mode. */
  unknown?: boolean;
}

const lc = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
const has = (s: string, re: RegExp) => re.test(s);
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

/** Morning 5–12, afternoon 12–5, evening 5–9, night 9 pm–5 am. */
export function timeGreeting(d = new Date()) {
  const h = d.getHours();
  return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : h >= 17 && h < 21 ? 'Good evening' : 'Good night';
}

// ------------------------------------------------------------------ periods

interface Period { from: string; to: string; label: string }

export function findPeriod(q: string, now = todayStr()): Period | null {
  const m = now.slice(0, 7);
  if (/\btoday\b/.test(q)) return { from: now, to: now, label: 'today' };
  if (/\byesterday\b/.test(q)) { const d = addDays(now, -1); return { from: d, to: d, label: 'yesterday' }; }
  if (/\blast week\b/.test(q)) { const s = addDays(weekStart(now), -7); return { from: s, to: addDays(s, 6), label: 'last week' }; }
  if (/\b(this week|week)\b/.test(q)) return { from: weekStart(now), to: now, label: 'this week' };
  if (/\blast month\b|\bprevious month\b/.test(q)) { const p = shiftYm(m, -1); return { from: monthStart(p), to: monthEnd(p), label: monthLabel(p) }; }
  if (/\bthis year\b|\byear\b/.test(q)) return { from: `${now.slice(0, 4)}-01-01`, to: now, label: `in ${now.slice(0, 4)}` };
  for (let i = 0; i < 12; i++) {
    const name = MONTHS[i].toLowerCase();
    if (new RegExp(`\\b(${name}|${name.slice(0, 3)})\\b`).test(q)) {
      let y = Number(now.slice(0, 4));
      if (i + 1 > Number(now.slice(5, 7))) y -= 1; // a later month name means last year
      const ym = `${y}-${String(i + 1).padStart(2, '0')}`;
      return { from: monthStart(ym), to: monthEnd(ym), label: monthLabel(ym) };
    }
  }
  if (/\b(this month|month)\b/.test(q)) return { from: monthStart(m), to: now, label: 'this month' };
  return null;
}

// ------------------------------------------------------------------ accounts in words

function liveAccounts(db: DB) { return db.accounts.filter((a) => !a.archived); }

export function findAccount(db: DB, q: string): Account | undefined {
  const accs = liveAccounts(db);
  const byName = accs.find((a) => a.name && q.includes(lc(a.name)));
  if (byName) return byName;
  if (/\bcash\b/.test(q)) return accs.find((a) => a.type === 'cash');
  if (/\b(credit ?card|card)\b/.test(q)) return accs.find((a) => a.type === 'credit_card');
  if (/\b(upi|gpay|g pay|google pay|phonepe|paytm|amazon pay|bhim)\b/.test(q)) return accs.find((a) => a.type === 'upi') ?? accs.find((a) => a.type === 'bank');
  if (/\b(bank|account|debit)\b/.test(q)) return accs.find((a) => a.type === 'bank');
  return undefined;
}

const accountWord = (a: Account) =>
  a.type === 'cash' ? '💵' : a.type === 'credit_card' ? '💳' : a.type === 'upi' || a.type === 'wallet' ? '📱' : '🏦';

// ------------------------------------------------------------------ categories in words

function findCategory(db: DB, q: string) {
  const cats = db.categories.filter((c) => !c.archived && c.type === 'expense');
  // longest names first so "tea / coffee" beats "tea"
  const sorted = [...cats].sort((a, b) => b.name.length - a.name.length);
  for (const c of sorted) {
    const words = lc(c.name).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    if (words.some((w) => new RegExp(`\\b${w}`).test(q))) return c;
  }
  const s = suggestCategory(db, q.replace(/\b(how much|did|i|spend|spent|on|for|in|this|last|month|week|today|the|my)\b/g, ' '));
  if (s?.type === 'expense') return db.categories.find((c) => c.id === (s.subcategoryId || s.categoryId));
  return undefined;
}

// ------------------------------------------------------------------ adding transactions by chat

const ADD_RE = /^(add|log|record|note|put|i )?\s*(spent|spend|paid|pay|bought|buy|gave|give|got|received|receive|earned|withdrew|withdraw|transferred|add|log|record)\b/;

export function parseDraft(db: DB, raw: string, now = todayStr()): DraftTxn | null {
  const q = lc(raw);
  const { amount } = parseQuick(raw.replace(/\b(yesterday|today)\b/gi, ''));
  if (!amount) return null;
  let type: TxnType = 'expense';
  if (/\b(got|received|receive|earned|salary|credited|income|refund)\b/.test(q) && !/\b(paid|spent|bought)\b/.test(q)) type = 'income';
  const date = /\byesterday\b/.test(q) ? addDays(now, -1) : now;
  const acc = findAccount(db, q);
  // description: drop the verbs, amount and filler words
  let desc = raw
    .replace(/₹|rs\.?|rupees?|inr/gi, ' ')
    .replace(/\d[\d,]*(?:\.\d+)?(?:\s*\+\s*\d[\d,]*(?:\.\d+)?)*/g, ' ')
    .replace(/\b(i|i've|ive|have|just|add|log|record|note|put|an?|the|spent|spend|paid|pay|bought|buy|gave|give|got|received|receive|earned|expense|income|today|yesterday|from|via|using|by|with|through|on|for|in|to|at|my|of)\b/gi, ' ')
    .replace(/\b(cash|upi|gpay|g pay|google pay|phonepe|paytm|amazon pay|bank|card|credit card)\b/gi, ' ')
    .replace(/[.,!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!desc) desc = type === 'income' ? 'Income' : 'Expense';
  desc = desc.charAt(0).toUpperCase() + desc.slice(1);
  const sug = suggestCategory(db, desc);
  let categoryId = '', subcategoryId = '';
  if (sug && sug.type === type) { categoryId = sug.categoryId; subcategoryId = sug.subcategoryId; }
  else if (type === 'income') categoryId = db.categories.find((c) => c.id === 'otherincome')?.id ?? db.categories.find((c) => c.type === 'income' && !c.parentId)?.id ?? '';
  else categoryId = db.categories.find((c) => c.id === 'misc')?.id ?? '';
  // account: what the user said, else the non-card account with the most money
  let accountId = acc?.id ?? '';
  if (!accountId) {
    const bal = accountBalancesP(db);
    const best = liveAccounts(db).filter((a) => a.type !== 'credit_card').sort((a, b) => (bal.get(b.id) ?? 0) - (bal.get(a.id) ?? 0))[0];
    accountId = best?.id ?? db.accounts[0]?.id ?? '';
  }
  return { type, amount, description: desc, categoryId, subcategoryId, accountId, date };
}

export function describeDraft(db: DB, d: DraftTxn): BotReply['draft'] {
  const idx = indexDB(db);
  const cat = idx.cat.get(d.subcategoryId || d.categoryId);
  const parent = idx.cat.get(d.categoryId);
  const categoryLabel = cat ? `${parent?.icon ?? cat.icon ?? ''} ${parent && cat.id !== parent.id ? `${parent.name} › ${cat.name}` : cat.name}`.trim() : 'Uncategorised';
  const acc = db.accounts.find((a) => a.id === d.accountId);
  const check = d.type === 'income' ? { ok: true, available: 0, message: '', alternatives: [] } : spendCheck(db, d.accountId, d.amount);
  return { ...d, check, categoryLabel, accountLabel: acc ? `${accountWord(acc)} ${acc.name}` : '—' };
}

// ------------------------------------------------------------------ answers

function spentIn(db: DB, p: Period, catId?: string) {
  const idx = indexDB(db);
  const txns = db.transactions.filter((t) => t.type === 'expense' && t.date >= p.from && t.date <= p.to);
  const hit = catId ? txns.filter((t) => t.categoryId === catId || t.subcategoryId === catId) : txns;
  const total = fromP(hit.reduce((a, t) => a + toP(t.amount), 0));
  return { total, count: hit.length, txns: hit, idx };
}

function balanceAnswer(db: DB, q: string): BotReply {
  const bs = balanceSummary(db);
  const acc = findAccount(db, q);
  if (acc && !/\b(total|all|overall)\b/.test(q)) {
    const b = bs.accounts.find((x) => x.account.id === acc.id)?.balance ?? 0;
    if (acc.type === 'credit_card') return { text: `${accountWord(acc)} **${acc.name}**: you owe **${inr(Math.max(0, -b))}**.`, chips: ['Total money', 'Upcoming bills'], mood: 'think' };
    const empty = b <= 0;
    return {
      text: `${accountWord(acc)} **${acc.name}** has **${inr(b)}**.${empty && acc.type === 'cash' ? ' Withdraw cash first if you want to pay in cash — say "withdrew 500 cash".' : ''}`,
      chips: ['Total money', 'How long will it last?'], mood: empty ? 'worry' : 'happy',
    };
  }
  const lines = bs.accounts.filter((x) => !x.account.archived).map((x) =>
    x.account.type === 'credit_card' ? `• ${accountWord(x.account)} ${x.account.name}: owe ${inr(Math.max(0, -x.balance))}` : `• ${accountWord(x.account)} ${x.account.name}: ${inr(x.balance)}`);
  return {
    text: `You have **${inr(bs.liquid)}** available right now.\n${lines.join('\n')}${bs.cardOutstanding > 0 ? `\nAfter card dues your net is ${inr(bs.net)}.` : ''}`,
    chips: ['How long will it last?', 'Spent this month', 'Upcoming bills'], mood: bs.liquid > 0 ? 'happy' : 'worry',
  };
}

function spendAnswer(db: DB, q: string): BotReply {
  const p = findPeriod(q) ?? { from: monthStart(currentYm()), to: todayStr(), label: 'this month' };
  const cat = /\b(on|for|in)\b/.test(q) || !/\b(total|overall|all)\b/.test(q) ? findCategory(db, q.replace(/\b(spend|spent|spending|expense|expenses)\b/g, '')) : undefined;
  const r = spentIn(db, p, cat?.id);
  if (cat) {
    const all = spentIn(db, p);
    return {
      text: r.count
        ? `You spent **${inr(r.total)}** on ${cat.icon ?? ''} ${cat.name} ${p.label} — ${r.count} payment${r.count > 1 ? 's' : ''}, ${pctStr((r.total / Math.max(1, all.total)) * 100)} of all spending.`
        : `Nothing spent on ${cat.icon ?? ''} ${cat.name} ${p.label}. 👏`,
      chips: ['Top spending', 'Budget status', 'Tips to save'], mood: 'think',
    };
  }
  const by = new Map<string, number>();
  for (const t of r.txns) { const c = topCat(r.idx, t); const k = c ? `${c.icon ?? ''} ${c.name}` : 'Other'; by.set(k, (by.get(k) ?? 0) + toP(t.amount)); }
  const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${inr(fromP(v))}`);
  return {
    text: r.count ? `You spent **${inr(r.total)}** ${p.label} across ${r.count} payment${r.count > 1 ? 's' : ''}.${top.length ? `\nBiggest: ${top.join(' · ')}` : ''}` : `No spending recorded ${p.label}.`,
    chips: ['Top spending', 'Spent today', 'Spent last month'], mood: 'think',
  };
}

function topAnswer(db: DB, q: string): BotReply {
  const p = findPeriod(q) ?? { from: monthStart(currentYm()), to: todayStr(), label: 'this month' };
  const r = spentIn(db, p);
  if (!r.count) return { text: `No spending ${p.label} yet.`, mood: 'happy' };
  const big = [...r.txns].sort((a, b) => b.amount - a.amount).slice(0, 5).map((t) => `• ${inr(t.amount)} — ${t.description || 'Expense'} (${prettyDate(t.date)})`);
  const s = summarize(db, r.txns, 0, r.idx);
  const cats = s.byCategory.slice(0, 3).map((c) => `${c.icon} ${c.name} ${inr(c.amount)}`);
  return { text: `Top categories ${p.label}: ${cats.join(' · ')}\nBiggest payments:\n${big.join('\n')}`, chips: ['Tips to save', 'Budget status'], mood: 'think' };
}

function budgetAnswer(db: DB): BotReply {
  const m = currentYm();
  const st = budgetStatus(db, m);
  if (!st.total) return { text: `You haven't set a budget yet. Shall I plan one for you from your spending? I'll warn you before you overspend.`, chips: ['Plan my budget for me', 'Open Budget'], offer: 'plan my budget', mood: 'think' };
  const over = st.rows.filter((r) => r.level === 'over').map((r) => `${r.category.icon} ${r.category.name} (${pctStr(r.pct)})`);
  const warn = st.rows.filter((r) => r.level === 'critical' || r.level === 'warning').map((r) => `${r.category.icon} ${r.category.name} (${pctStr(r.pct)})`);
  const pctUsed = (st.spent / st.total) * 100;
  let text = `You've used **${pctStr(pctUsed)}** of your ${monthLabel(m)} budget — ${inr(st.spent)} of ${inr(st.total)}, ${inr(Math.max(0, st.total - st.spent))} left.`;
  if (over.length) text += `\n✖ Overspent: ${over.join(', ')}`;
  if (warn.length) text += `\n▲ Close to the limit: ${warn.join(', ')}`;
  if (!over.length && !warn.length) text += `\nEvery category is on track. 🎯`;
  return { text, chips: ['Open Budget', 'Tips to save'], mood: over.length ? 'worry' : pctUsed > 70 ? 'think' : 'happy' };
}

export function planAnswer(db: DB): BotReply {
  const p = planBudget(db);
  if (!p) return { text: `I need a little spending history to plan from — add a week or so of expenses (or import your Excel sheet) and ask me again.`, chips: ['Add an expense', 'Open Import'], mood: 'think' };
  const had = budgetStatus(db, currentYm()).rows.length > 0;
  let text = `Here's a monthly budget I planned from what you spent in **${p.basis}**: **${inr(p.total)}** a month.`;
  if (p.trimmed > 0) text += `\nI kept bills as they are and trimmed flexible spending (food, shopping, outings…) by ${inr(p.trimmed)}.`;
  if (p.income > 0) text += p.savings > 0 ? `\nWith your usual income of ${inr(p.income)}, that leaves about **${inr(p.savings)}** to save each month. 🐖` : `\n⚠️ Your bills alone are close to your income of ${inr(p.income)} — there's little room to save. Let's look at cutting a fixed cost.`;
  text += `\nShall I set it?${had ? ' (It replaces your current budgets for these categories.)' : ''}`;
  return { text, plan: p, mood: 'think' };
}

function lastAnswer(db: DB): BotReply {
  const m = currentYm();
  const f = forecast(db, m);
  if (f.fundsSource === 'none') return { text: `I need some income or a starting balance this month to work that out.`, mood: 'think' };
  const lines = [`You have **${inr(f.fundsLeft)}** left for ${monthLabel(m)}, with ${f.daysLeft} day${f.daysLeft === 1 ? '' : 's'} to go.`];
  if (f.safeDaily > 0) lines.push(`To make it last, keep everyday spending under **${inr(f.safeDaily)} a day**.`);
  if (f.runsOutOn) lines.push(`⚠️ At your current pace it runs out around **${prettyDate(f.runsOutOn)}** — about ${inr(f.shortBy)} short.`);
  else lines.push(`✅ At your current pace it lasts the month, with about ${inr(f.leftAtMonthEnd)} to spare.`);
  if (f.pendingRecurring > 0) lines.push(`(That already counts ${inr(f.pendingRecurring)} of bills still due.)`);
  return { text: lines.join('\n'), chips: ['Tips to save', 'Upcoming bills', 'Can I afford 1000?'], mood: f.runsOutOn ? 'worry' : 'happy' };
}

function affordAnswer(db: DB, q: string): BotReply {
  const amt = parseQuick(q).amount;
  if (!amt) return { text: `How much is it? Try "Can I afford 1500?"`, mood: 'think' };
  const f = forecast(db, currentYm());
  const bs = balanceSummary(db);
  const room = f.fundsSource === 'money' ? f.leftAtMonthEnd : bs.liquid;
  if (amt > bs.liquid) return { text: `Not right now — ${inr(amt)} is more than all the money you have (${inr(bs.liquid)}).`, chips: ['How long will it last?'], mood: 'worry' };
  if (f.runsOutOn) return { text: `Careful. You *can* pay ${inr(amt)}, but your money is already on track to run out around ${prettyDate(f.runsOutOn)}. This would make it ${inr(f.shortBy + amt)} short. I'd wait until salary comes in.`, chips: ['Tips to save'], mood: 'worry' };
  if (amt <= room) return { text: `Yes 👍 After ${inr(amt)} you'd still finish the month with about **${inr(room - amt)}** spare (counting your bills and usual spending).`, chips: [`Spent ${amt} on `, 'How long will it last?'], mood: 'happy' };
  return { text: `It's tight. ${inr(amt)} is more than the ~${inr(room)} you're expected to have spare at month end, so you'd have to cut back on other spending by ${inr(amt - room)}.`, chips: ['Tips to save'], mood: 'think' };
}

function billsAnswer(db: DB): BotReply {
  const u = upcoming(db, 30).filter((x) => x.type === 'expense');
  if (!u.length) return { text: `No bills or EMIs due in the next 30 days. 🎉`, mood: 'party' };
  const lines = u.slice(0, 6).map((x) => `• ${x.name} — ${inr(x.amount)} ${x.daysLeft < 0 ? `(overdue ${-x.daysLeft}d)` : x.daysLeft === 0 ? '(today)' : `in ${x.daysLeft}d`}`);
  const total = fromP(u.reduce((a, x) => a + toP(x.amount), 0));
  return { text: `Coming up (${inr(total)} in 30 days):\n${lines.join('\n')}`, chips: ['Open Recurring', 'How long will it last?'], mood: u.some((x) => x.daysLeft < 0) ? 'worry' : 'think' };
}

function goalsAnswer(db: DB): BotReply {
  const gs = db.goals.filter((g) => !g.archived);
  if (!gs.length) return { text: `No savings goals yet. A goal (like "Emergency fund ₹50,000") helps you save a little every month.`, chips: ['Open Goals'], mood: 'think' };
  const lines = gs.map((g) => { const p = goalProgress(g); return `• ${g.icon} ${g.name}: ${inr(g.current)} of ${inr(g.target)} (${pctStr(p.pct)})${p.done ? ' ✅' : p.onTrack ? '' : ` — needs ${inr(p.requiredMonthly)}/month`}`; });
  return { text: `Your goals:\n${lines.join('\n')}`, chips: ['Open Goals'], mood: 'happy' };
}

function tipsAnswer(db: DB): BotReply {
  const m = currentYm();
  const s = monthSummary(db, m);
  const tips: string[] = [];
  const variable = s.byCategory.filter((c) => !db.categories.find((x) => x.id === c.id && x.nature === 'fixed'));
  if (variable[0]) tips.push(`Your biggest flexible spend is ${variable[0].icon} **${variable[0].name}** (${inr(variable[0].amount)}). Cutting it by 20% saves ${inr(variable[0].amount * 0.2)} a month.`);
  const small = s.txns.filter((t) => t.type === 'expense' && t.amount <= 100);
  if (small.length >= 8) tips.push(`${small.length} small payments (₹100 or less) added up to ${inr(fromP(small.reduce((a, t) => a + toP(t.amount), 0)))}. Small things add up!`);
  const f = forecast(db, m);
  if (f.safeDaily > 0) tips.push(`Set yourself a daily limit of ${inr(f.safeDaily)} and check in with me each evening.`);
  if (s.food > 0 && s.expense > 0 && s.food / s.expense > 0.25) tips.push(`Food is ${pctStr((s.food / s.expense) * 100)} of your spending — cooking a few more meals at home helps a lot.`);
  for (const i of insights(db, m, s).slice(0, 2)) tips.push(`${i.icon} ${i.text}`);
  if (!tips.length) tips.push('Record every expense for a week — just knowing where money goes cuts spending by itself.');
  return { text: `Here's what I see:\n${tips.slice(0, 4).map((t) => `• ${t}`).join('\n')}`, chips: ['Plan my budget for me', 'Top spending'], offer: 'plan my budget', mood: 'think' };
}

function recentAnswer(db: DB): BotReply {
  const r = [...db.transactions].sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt)).slice(0, 6);
  if (!r.length) return { text: 'No transactions yet. Tell me one, like "spent 50 on tea".', mood: 'wave' };
  const fmt = (t: Transaction) => `• ${prettyDate(t.date)} — ${t.description || t.type} ${t.type === 'income' ? '+' : t.type === 'expense' ? '−' : '⇄'}${inr(t.amount)}`;
  return { text: `Your latest:\n${r.map(fmt).join('\n')}`, chips: ['Open Transactions', 'Spent today'], mood: 'think' };
}

function oweAnswer(db: DB, q: string): BotReply {
  const io = iouSummary(db);
  if (parseQuick(q).amount && /\b(lent|lend|gave|borrowed|borrow|took)\b/.test(q))
    return { text: `I'll open **Lend & Borrow** so you can note it with the person's name and a pay-back date. I'll remind you when it's due. 🤝`, go: 'lend', mood: 'happy' };
  if (!io.open.length) return { text: `Nobody owes you anything, and you don't owe anyone. All square! 🤝`, chips: ['Open Lend & Borrow'], mood: 'party' };
  const who = q.match(/\b(?:does|did|is)\s+([a-z]+)\b/)?.[1];
  const person = who && io.people.find((p) => p.person.toLowerCase().startsWith(who));
  if (person) return { text: person.net > 0 ? `**${person.person}** owes you **${inr(person.net)}**.` : `You owe **${person.person}** **${inr(-person.net)}**.`, chips: ['Open Lend & Borrow'], mood: 'think' };
  const lines = io.people.slice(0, 6).map((p) => `• ${p.person} — ${p.net > 0 ? `owes you ${inr(p.net)}` : `you owe ${inr(-p.net)}`}`);
  const od = io.overdue.length ? `\n⏰ ${io.overdue.length} past the pay-back date.` : '';
  return { text: `Others owe you **${inr(io.owedToMe)}**; you owe **${inr(io.iOwe)}**.\n${lines.join('\n')}${od}`, chips: ['Open Lend & Borrow'], mood: io.overdue.length ? 'worry' : 'think' };
}

function streakAnswer(db: DB): BotReply {
  const ns = noSpend(db);
  if (ns.current >= 3) return { text: `🔥 **${ns.current} no-spend days** in a row! Your best is ${ns.best}. Keep it going!`, chips: ['Open Calendar'], mood: 'party' };
  if (ns.current > 0) return { text: `🔥 You're on a **${ns.current}-day** no-spend streak (best ${ns.best}). ${ns.thisMonth} no-spend days this month so far.`, chips: ['Open Calendar'], mood: 'happy' };
  return { text: `No streak right now${ns.spentToday ? ' — you spent on something optional today' : ''}. A no-spend day means no snacks, shopping or outings (bills don't count). ${ns.thisMonth} so far this month, best streak ${ns.best}. Try for tomorrow?`, chips: ['Open Calendar', 'Tips to save'], mood: 'think' };
}

function subsAnswer(db: DB): BotReply {
  const found = findSubscriptions(db);
  const subs = db.recurring.filter((r) => r.active && r.type === 'expense');
  const total = fromP(subs.reduce((a, r) => a + toP(r.frequency === 'yearly' ? r.amount / 12 : r.frequency === 'quarterly' ? r.amount / 3 : r.frequency === 'weekly' ? (r.amount * 52) / 12 : r.amount), 0));
  const tracked = subs.length ? `You track ${subs.length} regular payment${subs.length === 1 ? '' : 's'} (about **${inr(total)}/month**).` : `You haven't set up any regular payments yet.`;
  if (!found.length) return { text: `${tracked} I didn't spot any untracked repeat payments.`, chips: ['Any bills due?', 'Open Recurring'], mood: 'think' };
  return { text: `${tracked}\nI also found ${found.length} that look like monthly bills you haven't tracked:\n${found.slice(0, 5).map((f) => `• ${f.name} — ${inr(f.amount)}/month`).join('\n')}`, chips: ['Open Recurring'], mood: 'think' };
}

const HELP: BotReply = {
  text: `I'm **Skynza**, your money buddy. You can ask me things like:\n• "How much money do I have?"\n• "How much did I spend on food this month?"\n• "Can I afford 2000?"\n• "How long will my money last?"\n• "Any bills due?"\n• "Plan my monthly budget"\n• "Who owes me money?"\n• "What's my no-spend streak?"\n…or just tell me what you spent: **"spent 120 on lunch from cash"** and I'll add it.`,
  chips: ['How much money do I have?', 'Spent this month', 'Tips to save'], mood: 'wave',
};

const NAV: Record<string, string> = { import: 'settings', budget: 'budget', transactions: 'transactions', recurring: 'recurring', goals: 'goals', reports: 'reports', accounts: 'accounts', debt: 'debt', settings: 'settings', dashboard: 'dashboard', lend: 'lend', people: 'lend', calendar: 'calendar' };

/** Main entry: understand a message and answer it. */
export function reply(db: DB, raw: string, name = ''): BotReply {
  const q = lc(raw);
  if (!q) return HELP;
  const you = name ? `, ${name}` : '';

  const open = q.match(/^(open|go to|show me|take me to)\s+(the\s+)?(\w+)/);
  if (open && NAV[open[3]]) return { text: `Opening ${open[3]} ✨`, go: NAV[open[3]], mood: 'happy' };

  if (has(q, /^(hi|hii+|hello|hey|yo|hola|vanakkam|namaste|good (morning|afternoon|evening|night))\b/)) {
    const bs = balanceSummary(db);
    return { text: `${pick(['Hey', 'Hi', 'Hello'])}${you}! 👋 You have ${inr(bs.liquid)} available. What would you like to do?`, chips: ['Add an expense', 'How long will my money last?', 'Tips to save'], mood: 'wave' };
  }
  if (has(q, /\b(thanks|thank you|thx|ty|super|great|awesome|nice|cool)\b/) && q.split(' ').length <= 5) return { text: pick([`Anytime${you}! 😊`, 'Happy to help! 💚', 'You got it! 🙌']), mood: 'party' };
  if (has(q, /\b(who are you|your name|what are you|what can you do|help|commands)\b/)) return HELP;
  if (has(q, /^(bye|good ?night|see you|later)\b/)) return { text: `Bye${you}! Log your spends and I'll keep watch. 🌙`, mood: 'wave' };
  if (has(q, /\b(joke|funny)\b/)) return { text: pick([
    'Why did the rupee go to school? To get a little more *cents*. 😄',
    'My budget and I have a great relationship — I ignore it and it judges me silently. 😅',
    'Money talks… mine just says "bye" a lot. 👋💸',
  ]), mood: 'party' };

  if (has(q, /\b(owe|owes|owed|lent|lend|borrowed|borrow|iou|pay me back|paid me back)\b/)) return oweAnswer(db, q);
  if (has(q, /\b(streak|no[- ]?spend)\b/)) return streakAnswer(db);
  if (has(q, /\b(subscriptions?|repeat payments?|regular payments?)\b/)) return subsAnswer(db);

  // Adding a transaction: "spent 50 on tea", "got 2000 from dad", "lunch 120 cash"
  const amt = parseQuick(raw).amount;
  const looksAdd = amt && (ADD_RE.test(q) || (!/\?$/.test(q) && !/\b(how|what|can|should|did|much|afford|if)\b/.test(q)));
  if (looksAdd && !has(q, /\bafford\b/)) {
    const withdraw = /\b(withdrew|withdraw|atm)\b/.test(q);
    if (withdraw) {
      const bank = liveAccounts(db).find((a) => a.type === 'bank'), cash = liveAccounts(db).find((a) => a.type === 'cash');
      if (bank && cash) return { text: `To move ${inr(amt)} from ${bank.name} to ${cash.name}, I'll open a transfer for you.`, go: 'withdraw', mood: 'happy', chips: [] };
    }
    const d = parseDraft(db, raw);
    if (d) {
      const draft = describeDraft(db, d)!;
      if (!draft.check.ok) {
        const alt = draft.check.alternatives[0];
        return { text: `⚠️ ${draft.check.message}${alt ? `\nShall I use **${alt.account.name}** (${inr(alt.available)}) instead?` : ''}`, draft: alt ? describeDraft(db, { ...d, accountId: alt.account.id }) : draft, mood: 'worry' };
      }
      return { text: d.type === 'income' ? `Nice! 💰 Shall I add this income?` : `Got it — shall I add this?`, draft, mood: 'think' };
    }
  }

  if (has(q, /\bafford\b|can i (buy|spend|pay|get)\b|should i (buy|spend)/)) return affordAnswer(db, raw);
  if (has(q, /\b(last|run out|runs out|survive|end of (the )?month|per day|daily limit|forecast|safe to spend|left (for|till|until))\b/) && !has(q, /\blast (week|month)\b/)) return lastAnswer(db);
  if (has(q, /\b(balance|how much (money )?(do )?i have|money (do i have|left|i have)|available|wallet|in hand|total money|net worth)\b/)) return balanceAnswer(db, q);
  if (has(q, /\b(top|biggest|most|largest|highest|where (did|does) (my )?money go)\b/)) return topAnswer(db, q);
  if (has(q, /\b(spend|spent|spending|expense|expenses|cost)\b/)) return spendAnswer(db, q);
  if (has(q, /\b(cash|upi|gpay|bank|card)\b/)) return balanceAnswer(db, q);
  if (has(q, /\b(plan|make|create|set ?up|setup|set|suggest|build|prepare|do|fix|decide)\b.*\bbudget|\bbudget\b.*\b(plan|for me|yourself|suggest)/)) return planAnswer(db);
  if (has(q, /\bbudget/)) return budgetAnswer(db);
  if (has(q, /\b(bill|bills|due|upcoming|emi|rent|subscription|recurring)\b/)) return billsAnswer(db);
  if (has(q, /\b(goal|goals|saving for|save for)\b/)) return goalsAnswer(db);
  if (has(q, /\b(tip|tips|advice|advise|save more|how (can|do) i save|suggest|improve|reduce)\b/)) return tipsAnswer(db);
  if (has(q, /\b(recent|latest|last (few )?(transactions|entries|payments)|history)\b/)) return recentAnswer(db);
  if (has(q, /\b(income|earn|earned|salary)\b/)) {
    const p = findPeriod(q) ?? { from: monthStart(currentYm()), to: todayStr(), label: 'this month' };
    const inc = db.transactions.filter((t) => t.type === 'income' && t.date >= p.from && t.date <= p.to);
    return { text: `You received **${inr(fromP(inc.reduce((a, t) => a + toP(t.amount), 0)))}** ${p.label} (${inc.length} payment${inc.length === 1 ? '' : 's'}).`, chips: ['Spent this month', 'How long will it last?'], mood: 'happy' };
  }
  return {
    text: pick([`Hmm, I didn't quite get that${you}. 🤔`, `I'm not sure what you mean yet.`]) + ` Try "how much did I spend this week?" or "spent 80 on snacks".`,
    chips: ['What can you do?', 'Spent this month', 'How much money do I have?'], mood: 'think', unknown: true,
  };
}

/** What Skynza says first when you open the chat — it starts the conversation. */
export function opening(db: DB, name: string | null, now = todayStr()): BotReply[] {
  const out: BotReply[] = [];
  const hello = `${timeGreeting()}${name ? `, ${name}` : ''}! I'm **Skynza** 👋`;
  if (name === null) {
    out.push({ text: `${hello} I keep an eye on your money and answer questions about it.\nWhat should I call you?`, mood: 'wave', chips: ['Skip'] });
    return out;
  }
  const bs = balanceSummary(db);
  const f = forecast(db, currentYm());
  const todays = db.transactions.filter((t) => t.date === now && t.type === 'expense');
  let text = `${hello} You have **${inr(bs.liquid)}** available.`;
  if (f.fundsSource === 'money' && f.safeDaily > 0) text += ` Today you can spend about **${inr(f.safeDaily)}** and stay on track.`;
  out.push({ text, mood: 'wave' });
  const due = upcoming(db, 3).filter((x) => x.type === 'expense');
  if (due.length) out.push({ text: `📅 Heads up: ${due.map((x) => `${x.name} ${inr(x.amount)} ${x.daysLeft <= 0 ? 'is due' : `in ${x.daysLeft}d`}`).join(', ')}.`, mood: 'think' });
  if (f.runsOutOn) out.push({ text: `⚠️ At this pace your money runs out around ${prettyDate(f.runsOutOn)}. Want tips?`, mood: 'worry', chips: ['Tips to save', 'How long will it last?'] });
  const h = new Date().getHours();
  if (h >= 18 && !todays.length) out.push({ text: `You haven't added anything today. Did you spend anything?`, chips: ['No spending today', 'Add an expense'], mood: 'think' });
  else if (todays.length) out.push({ text: `Today so far: ${todays.length} payment${todays.length > 1 ? 's' : ''}, ${inr(fromP(todays.reduce((a, t) => a + toP(t.amount), 0)))}. Anything else to add?`, chips: ['Add an expense', 'Spent this week', 'Tips to save'], mood: 'happy' });
  else out.push({ text: `What can I do for you?`, chips: ['Add an expense', 'How long will my money last?', 'Budget status'], mood: 'happy' });
  return out;
}

/** A one-line nudge shown in the speech bubble over the avatar (null = nothing worth saying). */
export function nudge(db: DB, now = todayStr()): string | null {
  const due = upcoming(db, 2).filter((x) => x.type === 'expense');
  if (due.some((x) => x.daysLeft < 0)) return `A bill is overdue — tap me!`;
  if (due.length) return `${due[0].name} is due ${due[0].daysLeft === 0 ? 'today' : 'soon'} 📅`;
  const f = forecast(db, currentYm());
  if (f.runsOutOn && daysBetween(now, f.runsOutOn) < 10) return `Money's getting tight — want tips?`;
  const h = new Date().getHours();
  if (h >= 19 && !db.transactions.some((t) => t.date === now)) return `Spent anything today? Tell me!`;
  return null;
}

/** Money snapshot for AI mode (no account numbers, no notes). Ids let Claude propose actions. */
export function aiContext(db: DB, name: string, now = todayStr()): string {
  const m = currentYm();
  const s = monthSummary(db, m);
  const bs = balanceSummary(db);
  const f = forecast(db, m);
  const st = budgetStatus(db, m, s);
  const idx = indexDB(db);
  const months = [1, 2, 3].map((i) => shiftYm(m, -i)).map((x) => ({ m: x, s: monthSummary(db, x, idx) })).filter((x) => x.s.count > 0);
  const recent = [...db.transactions].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 40)
    .map((t) => `${t.date} ${t.type} ₹${t.amount} "${t.description.slice(0, 40)}"${t.type !== 'transfer' ? ` [${topCat(idx, t)?.id ?? '-'}]` : ''} acc:${t.accountId}`);
  const io = iouSummary(db, now);
  const ns = noSpend(db, now);
  const subs = findSubscriptions(db, now);
  const cats = db.categories.filter((c) => !c.parentId && !c.archived);
  return [
    `Today: ${now} (${new Date().toLocaleDateString('en-IN', { weekday: 'long' })}). User's name: ${name || 'unknown'}. Currency: INR.`,
    `Accounts (id: name, type, balance): ${bs.accounts.filter((a) => !a.account.archived).map((a) => `${a.account.id}: ${a.account.name}, ${a.account.type}, ₹${a.balance}`).join('; ')}. Available total ₹${bs.liquid}.`,
    `Expense categories (id: name, fixed/variable): ${cats.filter((c) => c.type === 'expense').map((c) => `${c.id}: ${c.name}, ${c.nature}`).join('; ')}.`,
    `Income categories: ${cats.filter((c) => c.type === 'income').map((c) => `${c.id}: ${c.name}`).join('; ')}.`,
    `${monthLabel(m)} so far: opening ₹${s.opening}, income ₹${s.income}, spent ₹${s.expense}, left ₹${f.fundsLeft}, ${f.daysLeft} days left, safe daily spend ₹${f.safeDaily}, ${f.runsOutOn ? `runs out ~${f.runsOutOn} (short ₹${f.shortBy})` : `lasts the month with ~₹${f.leftAtMonthEnd} spare`}, bills still due ₹${f.pendingRecurring}.`,
    `This month by category: ${s.byCategory.slice(0, 12).map((c) => `${c.id} ₹${c.amount}`).join(', ') || 'none'}.`,
    ...months.map(({ m: x, s: ms }) => `${monthLabel(x)}: income ₹${ms.income}, spent ₹${ms.expense}, saved ₹${ms.savings}; by category: ${ms.byCategory.slice(0, 12).map((c) => `${c.id} ₹${c.amount}`).join(', ')}.`),
    `Monthly savings target: ${db.settings.monthlySavingsTarget ? `₹${db.settings.monthlySavingsTarget}` : 'not set'}.`,
    st.rows.length ? `Current monthly budgets (category: limit, spent this month): ${st.rows.map((r) => `${r.category.id}: ₹${r.budget}, ₹${r.spent}`).join('; ')}.` : 'No budget set yet.',
    `Recurring bills/income: ${db.recurring.filter((r) => r.active).map((r) => `${r.name} ${r.type} ₹${r.amount} ${r.frequency}, next ${r.nextDue}`).join('; ') || 'none'}.`,
    `Untracked repeat payments spotted: ${subs.map((x) => `${x.name} ₹${x.amount}/month`).join('; ') || 'none'}.`,
    `Upcoming bills (30d): ${upcoming(db, 30).filter((x) => x.type === 'expense').map((x) => `${x.name} ₹${x.amount} on ${x.date}`).join('; ') || 'none'}.`,
    `Goals: ${db.goals.filter((g) => !g.archived).map((g) => `${g.name} ₹${g.current}/₹${g.target} by ${g.targetDate}`).join('; ') || 'none'}.`,
    `Debts/EMIs: ${db.debts.filter((d) => d.active).map((d) => `${d.name} outstanding ₹${d.outstanding}, EMI ₹${d.emi}`).join('; ') || 'none'}.`,
    `Lend & Borrow: others owe ₹${io.owedToMe}, user owes ₹${io.iOwe}${io.people.length ? ` (${io.people.slice(0, 8).map((p) => `${p.person} ${p.net > 0 ? 'owes user' : 'is owed'} ₹${Math.abs(p.net)}`).join('; ')})` : ''}.`,
    `No-spend streak: ${ns.current} days (best ${ns.best}); ${ns.thisMonth} no-spend days this month.`,
    `Last 40 transactions:\n${recent.join('\n')}`,
  ].join('\n');
}

// ------------------------------------------------------------------ your name

const NOT_NAME = /^(how|what|whats|when|where|why|who|which|show|add|spent|spend|paid|pay|got|get|give|gave|set|plan|budget|tell|list|can|could|would|is|are|am|do|does|did|will|should|shall|hi|hello|hey|thanks|thank|ok|okay|yes|no|nope|help|balance|money|cash|bank|upi|my|me|the|a|an|today|yesterday|this|that|please|open|go|check|save|lent|borrowed|owe|bill|bills|salary|expense|expenses|income|month|week|skip|later|none|nothing)$/i;

/**
 * Turns an answer to "What should I call you?" into a name, or null when it isn't one
 * (a question, an expense, an amount…). "my name is sunil kumar" → "Sunil Kumar".
 */
export function parseName(text: string): string | null {
  let t = (text ?? '').trim();
  if (!t || /[?₹\d@/:]/.test(t)) return null;
  t = t.replace(/^(hi|hello|hey|hai)\b[\s,!.]*/i, '').replace(/^(my name is|my name's|name is|i am|i'm|im|call me|it's|its|this is|i'm called)\s+/i, '');
  const words = t.replace(/[^\p{L} .'-]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3) return null;
  if (words.some((w) => NOT_NAME.test(w.replace(/[.'-]/g, '')))) return null;
  const name = words.slice(0, 2).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ').slice(0, 24);
  return name.replace(/[^\p{L}]/gu, '').length >= 2 ? name : null;
}

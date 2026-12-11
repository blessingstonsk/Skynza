/**
 * Turns the actions Claude proposes (AI mode tool calls) into Skynza's confirm cards.
 * Nothing here saves data: every action is checked against the user's real data and shown as a card.
 */
import type { DB, Goal, IOU } from './types';
import { addMonths, today as todayStr } from './dates';
import { accountBalancesP, indexDB } from './calc';
import { describeDraft, type BotReply } from './assistant';
import { suggestCategory } from './smart';
import { planBudget, type BudgetPlan } from './extras';
import { inr, round2 } from './money';
import { uid } from './defaults';

export interface ActCard { kind: 'iou' | 'goal'; title: string; lines: [string, string][]; iou?: IOU; goal?: Goal }
export interface AiAction { name: string; input: Record<string, unknown> }

const PAGES = ['dashboard', 'transactions', 'calendar', 'budget', 'accounts', 'recurring', 'goals', 'debt', 'lend', 'reports', 'settings'];
const num = (v: unknown) => (typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[₹,\s]/g, '')));
const money = (v: unknown) => { const n = num(v); return Number.isFinite(n) && n > 0 && n <= 1e9 ? round2(n) : null; };
const text = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const ymd = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) && !Number.isNaN(Date.parse(String(v))) ? String(v) : '');

/** One card per action, plus an optional page to open. Invalid actions are skipped with a note. */
export function aiActionsToReplies(db: DB, actions: AiAction[], now = todayStr()): { replies: BotReply[]; go?: string; skipped: string[] } {
  const idx = indexDB(db);
  const replies: BotReply[] = [];
  const skipped: string[] = [];
  let go: string | undefined;
  for (const a of actions.slice(0, 10)) {
    const i = a.input ?? {};
    if (a.name !== 'open_page' && replies.length >= 4) { skipped.push('more than 4 things at once'); break; }
    if (a.name === 'open_page') {
      if (PAGES.includes(String(i.page))) go = String(i.page);
    } else if (a.name === 'add_transaction') {
      const amount = money(i.amount);
      const type = i.type === 'income' ? 'income' : 'expense';
      if (!amount) { skipped.push('a transaction without a valid amount'); continue; }
      const description = text(i.description, 60) || (type === 'income' ? 'Income' : 'Expense');
      let cat = idx.cat.get(String(i.categoryId));
      if (cat?.parentId) cat = idx.cat.get(cat.parentId);
      if (!cat || cat.type !== type || cat.archived) {
        const s = suggestCategory(db, description);
        cat = s && s.type === type ? idx.cat.get(s.categoryId) : undefined;
        cat = cat ?? db.categories.find((c) => c.id === (type === 'income' ? 'otherincome' : 'misc')) ?? db.categories.find((c) => c.type === type && !c.parentId);
      }
      let acc = db.accounts.find((x) => x.id === i.accountId && !x.archived);
      if (!acc) {
        const bal = accountBalancesP(db);
        acc = db.accounts.filter((x) => !x.archived && x.type !== 'credit_card').sort((x, y) => (bal.get(y.id) ?? 0) - (bal.get(x.id) ?? 0))[0];
      }
      const date = ymd(i.date) && ymd(i.date) <= now ? ymd(i.date) : now;
      let draft = describeDraft(db, { type, amount, description, categoryId: cat?.id ?? '', subcategoryId: '', accountId: acc?.id ?? '', date })!;
      let t = type === 'income' ? '💰 Income to add:' : '📝 Expense to add:';
      if (!draft.check.ok && draft.check.alternatives[0]) {
        const alt = draft.check.alternatives[0];
        t = `⚠️ ${draft.check.message} I switched it to **${alt.account.name}** (${inr(alt.available)}):`;
        draft = describeDraft(db, { ...draft, accountId: alt.account.id })!;
      }
      replies.push({ text: t, draft, mood: draft.check.ok ? 'think' : 'worry' });
    } else if (a.name === 'set_budget') {
      const raw = Array.isArray(i.items) ? (i.items as Record<string, unknown>[]) : [];
      const hist = planBudget(db, now);
      const avg = new Map(hist?.items.map((x) => [x.categoryId, x.avg]) ?? []);
      const seen = new Set<string>();
      const items: BudgetPlan['items'] = [];
      for (const r of raw) {
        const c = idx.cat.get(String(r.categoryId));
        const amt = money(r.amount);
        if (!c || c.type !== 'expense' || c.parentId || !amt || seen.has(c.id)) continue;
        seen.add(c.id);
        items.push({ categoryId: c.id, name: c.name, icon: c.icon, amount: Math.round(amt), avg: avg.get(c.id) ?? 0, fixed: c.nature === 'fixed' });
      }
      if (!items.length) { skipped.push('a budget with no valid categories'); continue; }
      items.sort((x, y) => y.amount - x.amount);
      const total = items.reduce((s, x) => s + x.amount, 0);
      const income = hist?.income ?? 0;
      const plan: BudgetPlan = { items, total, income, savings: income > 0 ? income - total : 0, basis: 'Skynza AI', trimmed: 0 };
      replies.push({ text: '📊 Budget to set:', plan, mood: 'think' });
    } else if (a.name === 'lend_borrow') {
      const amount = money(i.amount);
      const person = text(i.person, 40);
      if (!amount || !person) { skipped.push('a lend/borrow entry without a name or amount'); continue; }
      const lent = i.direction !== 'borrowed';
      const due = ymd(i.dueDate) && ymd(i.dueDate) >= now ? ymd(i.dueDate) : '';
      const iou: IOU = { id: uid('io'), person, personId: '', direction: lent ? 'lent' : 'borrowed', amount, repaid: 0, date: now, dueDate: due, note: text(i.note, 80), settled: false };
      const lines: [string, string][] = [['Who', person], [lent ? 'Owes you' : 'You owe', inr(amount)]];
      if (due) lines.push(['Pay back by', due]);
      if (iou.note) lines.push(['Note', iou.note]);
      replies.push({ text: '🤝 Lend & Borrow entry:', act: { kind: 'iou', title: lent ? `${person} owes you` : `You owe ${person}`, lines, iou }, mood: 'think' });
    } else if (a.name === 'add_goal') {
      const target = money(i.target);
      const name = text(i.name, 40);
      if (!target || !name) { skipped.push('a goal without a name or target'); continue; }
      const monthly = money(i.monthlyContribution) ?? 0;
      const targetDate = ymd(i.targetDate) > now ? ymd(i.targetDate) : addMonths(now, 12);
      const goal: Goal = { id: uid('gl'), name, icon: '🎯', target, current: 0, targetDate, monthlyContribution: monthly, archived: false };
      replies.push({ text: '🎯 New savings goal:', act: { kind: 'goal', title: name, lines: [['Target', inr(target)], ['Per month', inr(monthly)], ['By', targetDate]], goal }, mood: 'think' });
    }
  }
  return { replies, go, skipped };
}

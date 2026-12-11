import { emptyDB } from '../src/lib/defaults';
import type { DB, IOU, Transaction } from '../src/lib/types';
import { calendarMonth, findSubscriptions, iouSummary, noSpend, planBudget } from '../src/lib/extras';
import { reply } from '../src/lib/assistant';
import { normalizeDB } from '../src/data/schema';

let n = 0;
const tx = (p: Partial<Transaction>): Transaction => ({
  id: `x${n++}`, date: '2026-12-01', type: 'expense', amount: 0, categoryId: 'misc', subcategoryId: '', accountId: 'acc-bank', toAccountId: '',
  paymentMethod: 'UPI', description: '', notes: '', recurring: false, frequency: '', recurringId: '', receiptUrl: '', importKey: '', personId: '', createdAt: '', updatedAt: '', ...p,
});
const iou = (p: Partial<IOU>): IOU => ({ id: `i${n++}`, person: 'Ravi', personId: '', direction: 'lent', amount: 0, repaid: 0, date: '2026-12-01', dueDate: '', note: '', settled: false, ...p });
const db = (t: Transaction[] = [], ious: IOU[] = []): DB => ({ ...emptyDB(), transactions: t, ious });

describe('Lend & Borrow', () => {
  it('sums what is owed both ways, nets per person and flags overdue', () => {
    const d = db([], [
      iou({ amount: 1000, repaid: 400, dueDate: '2026-12-05' }),
      iou({ person: 'ravi ', direction: 'borrowed', amount: 100 }),
      iou({ person: 'Anu', direction: 'borrowed', amount: 250.5 }),
      iou({ person: 'Old', amount: 300, settled: true }),
    ]);
    const s = iouSummary(d, '2026-12-10');
    expect(s.owedToMe).toBe(600);
    expect(s.iOwe).toBe(350.5);
    expect(s.overdue).toHaveLength(1);
    expect(s.people).toEqual([{ person: 'Ravi', net: 500 }, { person: 'Anu', net: -250.5 }]);
    expect(reply(d, 'who owes me money?').text).toContain('₹600');
    expect(reply(d, 'how much does anu owe').text).toMatch(/You owe \*\*Anu\*\* \*\*₹250\.50\*\*/);
  });
  it('loads old sheets without the new tab', () => {
    expect(normalizeDB({ transactions: [] }).ious).toEqual([]);
  });
});

describe('Spending calendar', () => {
  it('totals each day, skipping transfers, income and savings', () => {
    const d = db([
      tx({ date: '2026-12-02', amount: 120 }), tx({ date: '2026-12-02', amount: 80.5 }),
      tx({ date: '2026-12-03', type: 'income', amount: 5000, categoryId: 'salary' }),
      tx({ date: '2026-12-03', type: 'transfer', amount: 900, categoryId: '', toAccountId: 'acc-cash' }),
      tx({ date: '2026-12-04', amount: 2000, categoryId: 'savings' }),
    ]);
    const c = calendarMonth(d, '2026-12', '2026-12-10');
    expect(c.days).toHaveLength(31);
    expect(c.days[1]).toMatchObject({ amount: 200.5, count: 2, future: false });
    expect(c.days[2].amount).toBe(0);
    expect(c.days[3].amount).toBe(0);
    expect(c.total).toBe(200.5);
    expect(c.days[20].future).toBe(true);
  });
});

describe('No-spend streak', () => {
  it('ignores bills and counts back from today', () => {
    const d = db([
      tx({ date: '2026-12-01', amount: 50, categoryId: 'food' }),
      tx({ date: '2026-12-05', amount: 60, categoryId: 'food' }),
      tx({ date: '2026-12-08', amount: 9000, categoryId: 'rent' }), // fixed: doesn't break it
    ]);
    const s = noSpend(d, '2026-12-10');
    expect(s.current).toBe(5); // 6,7,8,9,10
    expect(s.best).toBe(5);
    expect(s.thisMonth).toBe(8);
    expect(noSpend(db([tx({ date: '2026-12-10', amount: 20, categoryId: 'food' })]), '2026-12-10')).toMatchObject({ current: 0, spentToday: true });
  });
});

describe('Subscription finder', () => {
  const months = ['2026-08-03', '2026-09-03', '2026-10-04', '2026-11-03', '2026-12-03'];
  it('finds a monthly payment that is not set up as recurring', () => {
    const d = db(months.map((date) => tx({ date, amount: 199, categoryId: 'subscriptions', description: 'Netflix' })));
    const f = findSubscriptions(d, '2026-12-10');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ name: 'Netflix', amount: 199, times: 5, nextDue: '2027-01-03' });
  });
  it('skips tracked ones, irregular amounts and daily habits', () => {
    const tracked = db(months.map((date) => tx({ date, amount: 199, description: 'Netflix' })));
    tracked.recurring = [{ id: 'r', name: 'netflix', type: 'expense', amount: 199, categoryId: '', subcategoryId: '', accountId: '', paymentMethod: 'UPI', frequency: 'monthly', nextDue: '2027-01-03', active: true, notes: '' }];
    expect(findSubscriptions(tracked, '2026-12-10')).toHaveLength(0);
    expect(findSubscriptions(db(months.map((date, i) => tx({ date, amount: 100 + i * 80, description: 'Swiggy' }))), '2026-12-10')).toHaveLength(0);
    const tea = months.flatMap((date) => [0, 1, 2, 3].map((k) => tx({ date: date.slice(0, 8) + String(3 + k * 5).padStart(2, '0'), amount: 15, description: 'Tea' })));
    expect(findSubscriptions(db(tea), '2026-12-25')).toHaveLength(0);
  });
});

describe('Budget planner', () => {
  const hist = (m: string) => [
    tx({ date: `${m}-01`, type: 'income', amount: 20000, categoryId: 'salary' }),
    tx({ date: `${m}-02`, amount: 6000, categoryId: 'rent' }),
    tx({ date: `${m}-05`, amount: 4000, categoryId: 'food', subcategoryId: 'food-lunch' }),
    tx({ date: `${m}-09`, amount: 3000, categoryId: 'shopping' }),
    tx({ date: `${m}-10`, amount: 30, categoryId: 'misc' }),
  ];
  it('keeps bills, trims flexible spending and protects 20% savings', () => {
    const d = db([...hist('2026-09'), ...hist('2026-10'), ...hist('2026-11')]);
    const p = planBudget(d, '2026-12-11')!;
    expect(p.basis).toBe('Sep 2026 – Nov 2026');
    expect(p.income).toBe(20000);
    const by = Object.fromEntries(p.items.map((i) => [i.categoryId, i.amount]));
    expect(by.rent).toBe(6000);
    expect(by.misc).toBeUndefined(); // too small to budget
    expect(by.food).toBeLessThan(4000);
    expect(by.shopping).toBeLessThan(3000);
    expect(p.total).toBeLessThanOrEqual(16000); // leaves ≥ 20% of income
    expect(p.savings).toBe(20000 - p.total);
  });
  it('returns nothing without history, and Skynza offers then plans', () => {
    expect(planBudget(db(), '2026-12-11')).toBeNull();
    const d = db([...hist('2026-10'), ...hist('2026-11')]);
    const r = reply(d, 'how is my budget?');
    expect(r.offer).toBe('plan my budget');
    const plan = reply(d, 'plan my monthly budget.');
    expect(plan.plan?.items.length).toBeGreaterThan(0);
    expect(reply(d, 'can you make a budget for me').plan).toBeTruthy();
  });
});

describe('Lend & Borrow money movements', () => {
  it('pays back from the chosen account and moves the balance', async () => {
    const { iouTransaction, iouMoneyOut, LOAN_CATS } = await import('../src/lib/extras');
    const { balanceSummary } = await import('../src/lib/calc');
    const owe = iou({ person: 'Anu', direction: 'borrowed', amount: 400 });
    expect(iouMoneyOut(owe, 'repay')).toBe(true);
    expect(iouMoneyOut(owe, 'start')).toBe(false);
    const t = iouTransaction(owe, 'repay', 400, 'acc-cash', 'Cash', '2026-12-11');
    expect(t).toMatchObject({ type: 'expense', amount: 400, accountId: 'acc-cash', paymentMethod: 'Cash', categoryId: 'loans', description: 'Paid back Anu' });
    const back = iouTransaction(iou({ person: 'Ravi', amount: 1000 }), 'repay', 1000, 'acc-bank', 'UPI');
    expect(back).toMatchObject({ type: 'income', categoryId: 'loansin', description: 'Ravi paid me back' });
    const d = db([tx({ type: 'income', amount: 5000, categoryId: 'salary' }), tx({ ...t, id: 'p1' }), tx({ ...back, id: 'p2' })]);
    d.categories.push(LOAN_CATS.out, LOAN_CATS.in);
    const bal = balanceSummary(d);
    expect(bal.liquid).toBe(5000 - 400 + 1000);
  });
});

import { emptyDB } from '../src/lib/defaults';
import type { DB, Transaction } from '../src/lib/types';
import { balanceSummary, budgetLevel, budgetStatus, forecast, monthSummary, openingBalanceP } from '../src/lib/calc';
import { inr, parseAmount, sumR } from '../src/lib/money';
import { parseQuick, suggestCategory, findDuplicates } from '../src/lib/smart';
import { fromP } from '../src/lib/money';

let n = 0;
const tx = (p: Partial<Transaction>): Transaction => ({
  id: `t${n++}`, date: '2026-09-01', type: 'expense', amount: 0, categoryId: 'misc', subcategoryId: '', accountId: 'acc-bank', toAccountId: '',
  paymentMethod: 'UPI', description: '', notes: '', recurring: false, frequency: '', recurringId: '', receiptUrl: '', importKey: '', createdAt: '', updatedAt: '', ...p,
});

function sample(): DB {
  const db = emptyDB();
  db.accounts.push({ ...db.accounts[0], id: 'acc-cc', name: 'Card', type: 'credit_card', creditLimit: 50000, dueDay: 15 });
  db.accounts[0].openingBalance = 1000;
  db.transactions = [
    tx({ date: '2026-08-01', type: 'income', amount: 32875, categoryId: 'salary' }),
    tx({ date: '2026-08-02', amount: 18000, categoryId: 'family' }),
    tx({ date: '2026-08-03', amount: 0.1, categoryId: 'food' }),
    tx({ date: '2026-08-03', amount: 0.2, categoryId: 'food' }),
    tx({ date: '2026-08-05', type: 'transfer', amount: 1000, accountId: 'acc-bank', toAccountId: 'acc-cash' }),
    tx({ date: '2026-08-06', amount: 2500, categoryId: 'shopping', accountId: 'acc-cc', paymentMethod: 'Credit Card' }),
    tx({ date: '2026-09-01', type: 'income', amount: 32875, categoryId: 'salary' }),
    tx({ date: '2026-09-02', type: 'transfer', amount: 2500, accountId: 'acc-bank', toAccountId: 'acc-cc' }), // card bill payment
    tx({ date: '2026-09-03', amount: 380, categoryId: 'food', subcategoryId: 'food-lunch' }),
  ];
  return db;
}

describe('money', () => {
  it('sums exactly in paise', () => {
    expect(sumR([0.1, 0.2])).toBe(0.3);
    expect(parseAmount('110+120+150')).toBe(380);
    expect(parseAmount('₹1,00,000')).toBe(100000);
    expect(parseAmount('abc')).toBeNull();
    expect(inr(100000)).toBe('₹1,00,000');
    expect(inr(1234.5)).toBe('₹1,234.50');
  });
});

describe('monthly reconciliation', () => {
  it('opening + income − expense = closing, and closing carries to next month', () => {
    const db = sample();
    const aug = monthSummary(db, '2026-08');
    const sep = monthSummary(db, '2026-09');
    expect(aug.opening).toBe(1000);
    expect(aug.income).toBe(32875);
    expect(aug.expense).toBe(20500.3);
    expect(aug.closing).toBe(fromP(100000 + 3287500 - 2050030));
    expect(sep.opening).toBe(aug.closing);
    expect(sep.closing).toBe(sep.opening + sep.income - sep.expense);
    expect(fromP(openingBalanceP(db, '2026-10'))).toBe(sep.closing);
  });

  it('transfers and card bill payments are not expenses', () => {
    const db = sample();
    const sep = monthSummary(db, '2026-09');
    expect(sep.expense).toBe(380); // the 2500 card bill payment is NOT counted again
    expect(sep.transfers).toBe(2500);
    const aug = monthSummary(db, '2026-08');
    expect(aug.byCategory.find((c) => c.id === 'shopping')?.amount).toBe(2500); // counted once, when swiped
  });

  it('account balances add up to net worth', () => {
    const db = sample();
    const b = balanceSummary(db);
    const card = b.accounts.find((a) => a.account.id === 'acc-cc')!;
    expect(card.balance).toBe(0); // swiped 2500, paid 2500
    const cash = b.accounts.find((a) => a.account.id === 'acc-cash')!;
    expect(cash.balance).toBe(1000);
    expect(b.net).toBe(monthSummary(db, '2026-09').closing);
  });

  it('deleting or editing a transaction updates totals', () => {
    const db = sample();
    db.transactions = db.transactions.filter((t) => t.categoryId !== 'family');
    expect(monthSummary(db, '2026-08').expense).toBe(2500.3);
    db.transactions = db.transactions.map((t) => (t.categoryId === 'shopping' ? { ...t, amount: 100 } : t));
    expect(monthSummary(db, '2026-08').expense).toBe(100.3);
  });

  it('family vs personal and group totals', () => {
    const s = monthSummary(sample(), '2026-08');
    expect(s.family).toBe(18000);
    expect(s.food).toBe(0.3);
    expect(s.family + s.personal + s.setAside).toBe(s.expense);
    expect(s.fixed + s.variable).toBe(s.expense);
  });
});

describe('budgets', () => {
  it('levels follow 70/90/100 thresholds', () => {
    expect(budgetLevel(69)).toBe('normal');
    expect(budgetLevel(70)).toBe('warning');
    expect(budgetLevel(90)).toBe('warning');
    expect(budgetLevel(91)).toBe('critical');
    expect(budgetLevel(100)).toBe('critical');
    expect(budgetLevel(101)).toBe('over');
  });
  it('month override beats default', () => {
    const db = sample();
    db.budgets = [{ id: 'b1', categoryId: 'food', month: 'default', amount: 5000 }, { id: 'b2', categoryId: 'food', month: '2026-09', amount: 400 }];
    const bs = budgetStatus(db, '2026-09');
    expect(bs.rows[0].budget).toBe(400);
    expect(bs.rows[0].level).toBe('critical');
    expect(budgetStatus(db, '2026-10').rows[0].budget).toBe(5000);
  });
  it('overall budget only counts budgeted categories unless an overall limit is set', () => {
    const db = sample();
    db.budgets = [{ id: 'b1', categoryId: 'shopping', month: 'default', amount: 3000 }];
    let bs = budgetStatus(db, '2026-08');
    expect(bs.total).toBe(3000);
    expect(bs.spent).toBe(2500); // family 18,000 is not in any budget
    db.settings.monthlyBudget = 25000;
    bs = budgetStatus(db, '2026-08');
    expect(bs.total).toBe(25000);
    expect(bs.spent).toBe(20500.3);
  });
  it('forecast for current month is consistent', () => {
    const db = sample();
    const f = forecast(db, '2026-09', monthSummary(db, '2026-09'), '2026-09-10');
    expect(f.isCurrent).toBe(true);
    expect(f.daysLeft).toBe(21);
    expect(f.expectedExpense).toBeGreaterThanOrEqual(380);
  });
});

describe('smart', () => {
  it('parses quick entries and categorises', () => {
    expect(parseQuick('Petrol 500')).toEqual({ description: 'Petrol', amount: 500 });
    expect(parseQuick('lunch 110+120')).toEqual({ description: 'lunch', amount: 230 });
    const db = emptyDB();
    expect(suggestCategory(db, 'Petrol')).toMatchObject({ categoryId: 'transport', subcategoryId: 'transport-petrol' });
    expect(suggestCategory(db, 'Swiggy')).toMatchObject({ categoryId: 'food', subcategoryId: 'food-eatingout' });
  });
  it('learns from history', () => {
    const db = emptyDB();
    db.transactions = [tx({ description: 'Vijay', categoryId: 'family', subcategoryId: 'family-siblings' })];
    expect(suggestCategory(db, 'vijay')).toMatchObject({ categoryId: 'family', source: 'history' });
  });
  it('detects duplicates', () => {
    const db = sample();
    const d = findDuplicates(db, { id: 'new', type: 'expense', amount: 380, date: '2026-09-04', description: 'Lunch', accountId: 'acc-bank' });
    expect(d.length).toBe(1);
  });
});

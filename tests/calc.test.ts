import { emptyDB } from '../src/lib/defaults';
import type { DB, Transaction } from '../src/lib/types';
import { balanceSummary, budgetLevel, budgetStatus, forecast, monthSummary, openingBalanceP, spendCheck } from '../src/lib/calc';
import { inr, parseAmount, sumR } from '../src/lib/money';
import { parseQuick, suggestCategory, findDuplicates } from '../src/lib/smart';
import { fromP } from '../src/lib/money';

let n = 0;
const tx = (p: Partial<Transaction>): Transaction => ({
  id: `t${n++}`, date: '2026-09-01', type: 'expense', amount: 0, categoryId: 'misc', subcategoryId: '', accountId: 'acc-bank', toAccountId: '',
  paymentMethod: 'UPI', description: '', notes: '', recurring: false, frequency: '', recurringId: '', receiptUrl: '', importKey: '', personId: '', createdAt: '', updatedAt: '', ...p,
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

describe('spending only money an account has', () => {
  it('blocks a cash expense when Cash has ₹0 and offers the bank instead', () => {
    const db = sample(); // Cash has ₹1,000 from the ATM transfer; bank has the rest
    db.transactions = db.transactions.filter((t) => t.type !== 'transfer'); // now Cash = ₹0
    const c = spendCheck(db, 'acc-cash', 50);
    expect(c.ok).toBe(false);
    expect(c.available).toBe(0);
    expect(c.message).toMatch(/Cash has no money/);
    expect(c.alternatives.map((a) => a.account.id)).toContain('acc-bank');
  });
  it('allows spending up to the balance, and blocks one rupee more', () => {
    const db = sample();
    const cash = balanceSummary(db).accounts.find((a) => a.account.id === 'acc-cash')!.balance; // ₹1,000
    expect(spendCheck(db, 'acc-cash', cash).ok).toBe(true);
    expect(spendCheck(db, 'acc-cash', cash + 1).ok).toBe(false);
  });
  it('blocks when no account has enough money', () => {
    const db = emptyDB(); // nothing received yet: Cash ₹0, Bank ₹0
    const c = spendCheck(db, 'acc-bank', 100);
    expect(c.ok).toBe(false);
    expect(c.alternatives).toHaveLength(0);
    expect(c.message).toMatch(/no other account/);
  });
  it("editing an existing expense doesn't count it twice", () => {
    const db = sample();
    db.transactions.push(tx({ id: 'big', date: '2026-09-05', amount: 1000, accountId: 'acc-cash' })); // spends all cash
    expect(spendCheck(db, 'acc-cash', 1000, 'big').ok).toBe(true); // re-saving the same expense is fine
    expect(spendCheck(db, 'acc-cash', 1, undefined).ok).toBe(false); // but a new one is not
  });
  it('credit cards are checked against their limit', () => {
    const db = sample(); // card limit ₹50,000, nothing owed
    expect(spendCheck(db, 'acc-cc', 50000).ok).toBe(true);
    expect(spendCheck(db, 'acc-cc', 50001).ok).toBe(false);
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
  it('forecast does not multiply one-off and monthly payments by the days left (Dec 2026 statement)', () => {
    const db = emptyDB();
    db.accounts[0].openingBalance = 446.68;
    const D = '2026-12-0';
    const rows: [string, 'income' | 'expense', number, string][] = [
      ['1', 'income', 35000, 'salary'], ['1', 'expense', 20000, 'family'], ['1', 'expense', 670, 'misc'], ['1', 'expense', 210, 'misc'],
      ['1', 'expense', 160, 'misc'], ['1', 'expense', 65, 'misc'], ['1', 'expense', 45, 'misc'], ['1', 'income', 165, 'otherincome'],
      ['1', 'expense', 106.8, 'transport'], ['1', 'expense', 145, 'misc'], ['1', 'expense', 220, 'misc'], ['1', 'expense', 500, 'misc'],
      ['1', 'expense', 2500, 'rent'], ['1', 'income', 2500, 'otherincome'], ['1', 'expense', 2359, 'shopping'], ['1', 'expense', 110, 'misc'],
      ['2', 'expense', 55, 'misc'], ['2', 'expense', 959, 'food'], ['2', 'expense', 106.8, 'transport'], ['2', 'expense', 120, 'food'],
      ['2', 'expense', 20, 'food'], ['2', 'expense', 150, 'misc'], ['2', 'expense', 200, 'misc'], ['3', 'expense', 45, 'food'],
      ['3', 'expense', 100, 'misc'], ['3', 'income', 200, 'otherincome'], ['3', 'expense', 37, 'food'], ['3', 'expense', 120, 'misc'],
      ['3', 'expense', 796, 'shopping'], ['4', 'expense', 20, 'food'],
    ];
    db.transactions = rows.map(([d, type, amount, categoryId]) => tx({ date: D + d, type, amount, categoryId }));
    const s = monthSummary(db, '2026-12');
    expect(s.closing).toBe(8492.08); // matches the bank statement
    const f = forecast(db, '2026-12', s, '2026-12-04');
    // Everyday spending (excludes family ₹20,000, rent ₹2,500, Amazon ₹2,359, Blinkit ₹959, Flipkart ₹796):
    // ₹3,205.60 over 4 days → ₹801.40/day for 27 more days
    expect(f.everydayDaily).toBe(801.4);
    expect(f.expectedExpense).toBeCloseTo(29819.6 + 801.4 * 27, 0);
    expect(f.expectedExpense).toBeLessThan(60000); // was ₹2,31,101.90 before the fix

    // Money-left view: everything you really have = opening ₹446.68 + all received ₹37,865 − spent ₹29,819.60
    expect(f.fundsSource).toBe('money');
    expect(f.salary).toBe(35000);
    expect(f.funds).toBe(38311.68);
    expect(f.fundsLeft).toBe(8492.08); // = the bank balance, not salary − spent
    expect(f.fundsLeft).toBe(s.closing);
    expect(f.safeDaily).toBe(303); // 8,492.08 over 28 days (incl. today), rounded down
    expect(f.dailyAllowance).toBe(303);
    // ₹801.40/day covers 10 more days (5–14 Dec), so the money runs out on 15 Dec
    expect(f.runsOutOn).toBe('2026-12-15');
    expect(f.shortBy).toBeCloseTo(801.4 * 27 - 8492.08, 1);
    expect(f.leftAtMonthEnd).toBe(0);

    // Same month, gentler everyday spending: the big one-offs + only five small purchases (₹45+20+45+37+20)
    const calm = { ...db, transactions: db.transactions.filter((t) => t.type === 'income' || t.amount >= 750 || [20, 37, 45].includes(t.amount)) };
    const g = forecast(calm, '2026-12', monthSummary(calm, '2026-12'), '2026-12-04');
    expect(g.everydayDaily).toBe(41.75); // ₹167 over 4 days
    expect(g.runsOutOn).toBe('');
    expect(g.leftAtMonthEnd).toBeCloseTo(446.68 + 37865 - 26614 - 167 - 41.75 * 27, 2); // ₹10,403.43 left on 31 Dec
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

import { ME, planSplit, splitEqual } from '../src/lib/split';
import type { Person } from '../src/lib/types';
import { LOAN_CATS } from '../src/lib/extras';

const P = (id: string, name: string): Person => ({ id, name, fullName: '', group: 'Friends', photo: '', phone: '', note: '', createdAt: '' });
const vijay = P('pv', 'Vijay'), gow = P('pg', 'Gowthaman');
const base = { description: 'Dinner', date: '2026-12-11', categoryId: 'food', payer: ME, accountId: 'acc-bank', paymentMethod: 'UPI' as const, people: [vijay, gow] };

describe('splitEqual', () => {
  it('splits to the paisa and gives leftovers to you', () => {
    expect(splitEqual(100, [ME, 'pv', 'pg'])).toEqual({ me: 33.34, pv: 33.33, pg: 33.33 });
    expect(splitEqual(1200, [ME, 'pv', 'pg'])).toEqual({ me: 400, pv: 400, pg: 400 });
    expect(splitEqual(10, ['pv', 'pg', 'px'])).toEqual({ pv: 3.34, pg: 3.33, px: 3.33 });
  });
});

describe('planSplit', () => {
  it('you paid: your share is spending, the rest is lent from the same account', () => {
    const p = planSplit({ ...base, total: 1200, shares: { me: 400, pv: 400, pg: 400 } });
    expect(p.error).toBe('');
    expect(p.txns.map((t) => [t.type, t.amount, t.categoryId, t.accountId, t.personId ?? ''])).toEqual([
      ['expense', 400, 'food', 'acc-bank', ''],
      ['expense', 400, LOAN_CATS.out.id, 'acc-bank', 'pv'],
      ['expense', 400, LOAN_CATS.out.id, 'acc-bank', 'pg'],
    ]);
    expect(p.ious.map((o) => [o.person, o.direction, o.amount, o.note])).toEqual([['Vijay', 'lent', 400, 'Split: Dinner'], ['Gowthaman', 'lent', 400, 'Split: Dinner']]);
    expect(p.owedToMe).toBe(800);
  });
  it('someone else paid: you owe them only your share and no money moves', () => {
    const p = planSplit({ ...base, total: 900, payer: 'pv', shares: { me: 250, pv: 400, pg: 250 } });
    expect(p.txns).toEqual([]);
    expect(p.ious.map((o) => [o.person, o.direction, o.amount])).toEqual([['Vijay', 'borrowed', 250]]);
    expect(p.iOwe).toBe(250);
  });
  it('catches shares that do not add up', () => {
    expect(planSplit({ ...base, total: 1000, shares: { me: 400, pv: 400, pg: 100 } }).error).toMatch(/add up to ₹900/);
    expect(planSplit({ ...base, total: 0, shares: {} }).error).toMatch(/amount/);
    expect(planSplit({ ...base, people: [], total: 100, shares: { me: 100 } }).error).toMatch(/who/);
  });
});

import { emptyDB } from '../src/lib/defaults';
import type { DB, Transaction } from '../src/lib/types';
import { findPeriod, opening, parseDraft, reply } from '../src/lib/assistant';

let n = 0;
const tx = (p: Partial<Transaction>): Transaction => ({
  id: `a${n++}`, date: '2026-12-01', type: 'expense', amount: 0, categoryId: 'misc', subcategoryId: '', accountId: 'acc-bank', toAccountId: '',
  paymentMethod: 'UPI', description: '', notes: '', recurring: false, frequency: '', recurringId: '', receiptUrl: '', importKey: '', personId: '', createdAt: '', updatedAt: '', ...p,
});
function sample(): DB {
  const db = emptyDB();
  db.transactions = [
    tx({ type: 'income', amount: 30000, categoryId: 'salary', description: 'Salary' }),
    tx({ amount: 120, categoryId: 'food', subcategoryId: 'food-tea', description: 'Tea' }),
    tx({ amount: 500, categoryId: 'transport', subcategoryId: 'transport-petrol', description: 'Petrol' }),
  ];
  return db;
}

describe('Skynza assistant', () => {
  it('understands time periods', () => {
    expect(findPeriod('how much today', '2026-12-08')).toEqual({ from: '2026-12-08', to: '2026-12-08', label: 'today' });
    expect(findPeriod('spent last month', '2026-12-08')?.from).toBe('2026-11-01');
    expect(findPeriod('in march', '2026-12-08')?.from).toBe('2026-03-01');
  });
  it('drafts an expense from a sentence, defaulting to the account with money', () => {
    const d = parseDraft(sample(), 'spent 50 on tea', '2026-12-08')!;
    expect(d).toMatchObject({ type: 'expense', amount: 50, accountId: 'acc-bank', date: '2026-12-08' });
    expect(d.description.toLowerCase()).toContain('tea');
    expect(parseDraft(sample(), 'got 2000 from dad yesterday', '2026-12-08')).toMatchObject({ type: 'income', amount: 2000, date: '2026-12-07' });
  });
  it('warns when paying from an empty cash account and offers the bank', () => {
    const r = reply(sample(), 'paid 200 for lunch from cash');
    expect(r.text).toMatch(/Cash/);
    expect(r.draft?.accountId).toBe('acc-bank');
    expect(r.draft?.check.ok).toBe(true);
  });
  it('answers balance and spending questions with exact numbers', () => {
    expect(reply(sample(), 'how much money do I have?').text).toContain('₹29,380');
    expect(reply(sample(), 'how much did I spend on petrol in december?').text).toContain('₹500');
  });
  it('asks for a name the first time, not after', () => {
    expect(opening(sample(), null)[0].text).toMatch(/call you/);
    expect(opening(sample(), 'Sunil').some((r) => /call you/.test(r.text))).toBe(false);
  });
  it('flags unknown questions for AI mode', () => {
    expect(reply(sample(), 'what is the meaning of life').unknown).toBe(true);
  });
});

import { parseName } from '../src/lib/assistant';
describe('parseName', () => {
  it('keeps real names', () => {
    expect(parseName('sunil')).toBe('Sunil');
    expect(parseName('My name is sunil kumar')).toBe('Sunil Kumar');
    expect(parseName("hi, I'm Sherine")).toBe('Sherine');
    expect(parseName('call me Appu')).toBe('Appu');
  });
  it('rejects questions, expenses and amounts', () => {
    for (const t of ['How much', 'how much did i spend today', 'How much?', 'spent 50 on tea', 'tea 20', 'what is my balance', 'yes', 'hello', 'show budget', '']) expect(parseName(t)).toBeNull();
  });
});

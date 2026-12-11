import { emptyDB } from '../src/lib/defaults';
import type { DB, Transaction } from '../src/lib/types';
import { aiActionsToReplies } from '../src/lib/aiActions';
import { aiContext } from '../src/lib/assistant';

let n = 0;
const tx = (p: Partial<Transaction>): Transaction => ({
  id: `t${n++}`, date: '2026-12-01', type: 'expense', amount: 0, categoryId: 'misc', subcategoryId: '', accountId: 'acc-bank', toAccountId: '',
  paymentMethod: 'UPI', description: '', notes: '', recurring: false, frequency: '', recurringId: '', receiptUrl: '', importKey: '', personId: '', createdAt: '', updatedAt: '', ...p,
});
const sample = (): DB => ({ ...emptyDB(), transactions: [tx({ type: 'income', amount: 30000, categoryId: 'salary' }), tx({ amount: 400, categoryId: 'food' })] });
const NOW = '2026-12-11';

describe('AI actions → cards', () => {
  it('turns add_transaction into a checked draft and moves it off an empty account', () => {
    const { replies } = aiActionsToReplies(sample(), [{ name: 'add_transaction', input: { type: 'expense', amount: 120, description: 'Lunch', categoryId: 'food', accountId: 'acc-cash', date: '2026-12-11' } }], NOW);
    expect(replies).toHaveLength(1);
    expect(replies[0].draft).toMatchObject({ amount: 120, categoryId: 'food', accountId: 'acc-bank', date: NOW });
    expect(replies[0].draft?.check.ok).toBe(true);
    expect(replies[0].text).toMatch(/switched it/);
  });
  it('repairs bad ids and future dates instead of trusting them', () => {
    const { replies } = aiActionsToReplies(sample(), [{ name: 'add_transaction', input: { type: 'expense', amount: '₹1,200', description: 'Petrol', categoryId: 'nope', accountId: 'nope', date: '2030-01-01' } }], NOW);
    expect(replies[0].draft?.categoryId).toBe('transport');
    expect(replies[0].draft?.accountId).toBe('acc-bank');
    expect(replies[0].draft?.date).toBe(NOW);
  });
  it('builds budget, lend and goal cards, skips junk and reads open_page', () => {
    const { replies, go, skipped } = aiActionsToReplies(sample(), [
      { name: 'set_budget', input: { items: [{ categoryId: 'food', amount: 3000 }, { categoryId: 'food', amount: 9 }, { categoryId: 'salary', amount: 5 }, { categoryId: 'rent', amount: 8000 }] } },
      { name: 'lend_borrow', input: { person: 'Ravi', direction: 'lent', amount: 500, dueDate: '2026-12-20', note: 'Movie' } },
      { name: 'add_goal', input: { name: 'Bike', target: 80000, monthlyContribution: 5000, targetDate: 'soon' } },
      { name: 'lend_borrow', input: { person: '', amount: 5 } },
      { name: 'open_page', input: { page: 'budget' } },
    ], NOW);
    expect(replies.map((r) => (r.plan ? 'plan' : r.act?.kind))).toEqual(['plan', 'iou', 'goal']);
    expect(replies[0].plan?.items.map((i) => [i.categoryId, i.amount])).toEqual([['rent', 8000], ['food', 3000]]);
    expect(replies[1].act?.iou).toMatchObject({ person: 'Ravi', direction: 'lent', amount: 500, dueDate: '2026-12-20', date: NOW });
    expect(replies[2].act?.goal?.targetDate).toBe('2027-12-11');
    expect(skipped).toHaveLength(1);
    expect(go).toBe('budget');
  });
  it('gives Claude ids and history but no notes', () => {
    const d = sample();
    d.transactions[1].notes = 'secret note';
    const c = aiContext(d, 'Dev', NOW);
    expect(c).toContain('acc-bank: ');
    expect(c).toContain('food: Food, variable');
    expect(c).not.toContain('secret note');
  });
});

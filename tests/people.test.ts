import { emptyDB } from '../src/lib/defaults';
import type { DB, IOU, Person, Transaction } from '../src/lib/types';
import { peopleStats, personStats, resolvePerson, suggestPersonTxns } from '../src/lib/people';
import { LOAN_CATS } from '../src/lib/extras';

let n = 0;
const tx = (p: Partial<Transaction>): Transaction => ({
  id: `t${n++}`, date: '2026-12-01', type: 'expense', amount: 0, categoryId: 'misc', subcategoryId: '', accountId: 'acc-bank', toAccountId: '',
  paymentMethod: 'UPI', description: '', notes: '', recurring: false, frequency: '', recurringId: '', receiptUrl: '', importKey: '', personId: '', createdAt: '', updatedAt: '', ...p,
});
const iou = (p: Partial<IOU>): IOU => ({ id: `i${n++}`, person: 'Ravi', personId: '', direction: 'lent', amount: 0, repaid: 0, date: '2026-12-01', dueDate: '', note: '', settled: false, ...p });
const ravi: Person = { id: 'pp1', name: 'Ravi', fullName: '', group: 'Friends', photo: '', phone: '', note: '', createdAt: '' };

describe('People', () => {
  it('adds up what you gave, received, and what is still owed', () => {
    const db: DB = {
      ...emptyDB(), people: [ravi],
      ious: [
        iou({ amount: 1000, repaid: 400 }), // old entry, linked by name
        iou({ personId: 'pp1', person: 'Ravi K', direction: 'borrowed', amount: 300, repaid: 300, settled: true }),
        iou({ person: 'Anu', direction: 'borrowed', amount: 250 }),
      ],
      transactions: [
        tx({ personId: 'pp1', amount: 500, description: 'Birthday gift' }),
        tx({ personId: 'pp1', amount: 400, categoryId: LOAN_CATS.in.id, type: 'income' }), // loan money: already counted
        tx({ amount: 999 }), // not with Ravi
      ],
    };
    const r = personStats(db, ravi);
    expect(r).toMatchObject({ gave: 1000 + 300 + 500, received: 400 + 300, owesYou: 600, youOwe: 0, net: 600 });
    const all = peopleStats(db);
    expect(all.map((x) => [x.person.name, x.saved, x.net])).toEqual([['Ravi', true, 600], ['Anu', false, -250]]);
  });
  it('reuses a person by name and creates new ones', () => {
    const db = { ...emptyDB(), people: [ravi] };
    expect(resolvePerson(db, '  ravi ')).toMatchObject({ isNew: false, person: { id: 'pp1' } });
    const r = resolvePerson(db, 'Anu  Priya');
    expect(r.isNew).toBe(true);
    expect(r.person.name).toBe('Anu Priya');
  });

  it('finds past transactions by name or bank-statement name', () => {
    const appa: Person = { ...ravi, id: 'pp2', name: 'Appa', fullName: 'Manickaraj A' };
    const db: DB = { ...emptyDB(), people: [appa], transactions: [
      tx({ id: 'a', description: 'Manickaraj A', date: '2026-12-01' }),
      tx({ id: 'b', description: 'Appa', type: 'income', date: '2026-12-08' }),
      tx({ id: 'c', description: 'Appalam and rice' }), // not a whole-word match
      tx({ id: 'd', description: 'Manickaraj' }), // without the initial
      tx({ id: 'e', description: 'Appa', personId: 'pp9' }), // already linked to someone
    ] };
    expect(suggestPersonTxns(db, appa).map((t) => t.id)).toEqual(['b', 'a', 'd']);
  });
});

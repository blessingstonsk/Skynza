/**
 * People: who you give money to and get money from.
 * Totals come from Lend & Borrow entries plus any transaction tagged with the person.
 */
import type { DB, IOU, Person, Transaction } from './types';
import { fromP, toP } from './money';
import { uid } from './defaults';
import { iouLeft, LOAN_CATS } from './extras';

export const PEOPLE_GROUPS = ['Family', 'Friends', 'Work', 'Roommates', 'Other'] as const;
export const GROUP_ICON: Record<string, string> = { Family: '🏠', Friends: '🎉', Work: '💼', Roommates: '🛏️', Other: '👤' };

export const normName = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Is this Lend & Borrow entry with this person? (linked by id, or by the same name for older entries) */
export const iouIsWith = (p: Pick<Person, 'id' | 'name'> & { fullName?: string }, o: IOU) => (o.personId ? o.personId === p.id : normName(o.person) === normName(p.name) || (!!p.fullName && normName(o.person) === normName(p.fullName)));

export interface PersonStats {
  person: Person;
  saved: boolean; // false = only known from a Lend & Borrow name, not added to People yet
  gave: number; // money that went from you to them
  received: number; // money that came from them to you
  owesYou: number; // open: they still owe you
  youOwe: number; // open: you still owe them
  net: number; // owesYou − youOwe
  ious: IOU[];
  txns: Transaction[];
  last: string; // latest date of anything with them
}

const LOAN_IDS = new Set([LOAN_CATS.out.id, LOAN_CATS.in.id]);

export function personStats(db: DB, p: Person, saved = true): PersonStats {
  const ious = db.ious.filter((o) => iouIsWith(p, o)).sort((a, b) => b.date.localeCompare(a.date));
  const txns = saved ? db.transactions.filter((t) => t.personId === p.id).sort((a, b) => b.date.localeCompare(a.date)) : [];
  let gave = 0, received = 0, owes = 0, owe = 0;
  for (const o of ious) {
    const amt = toP(o.amount), back = toP(o.repaid);
    if (o.direction === 'lent') { gave += amt; received += back; } else { received += amt; gave += back; }
    if (!o.settled) { if (o.direction === 'lent') owes += toP(iouLeft(o)); else owe += toP(iouLeft(o)); }
  }
  // Other money with them (gifts, family support, shared bills…). Loan money is already counted above.
  for (const t of txns) {
    if (LOAN_IDS.has(t.categoryId) || t.type === 'transfer') continue;
    if (t.type === 'expense') gave += toP(t.amount); else received += toP(t.amount);
  }
  const last = [ious[0]?.date ?? '', txns[0]?.date ?? ''].sort().pop() ?? '';
  return { person: p, saved, gave: fromP(gave), received: fromP(received), owesYou: fromP(owes), youOwe: fromP(owe), net: fromP(owes - owe), ious, txns, last };
}

/** Everyone: saved people plus names that only appear in Lend & Borrow. Busiest balances first. */
export function peopleStats(db: DB): PersonStats[] {
  const out = db.people.map((p) => personStats(db, p));
  const known = new Set(db.people.flatMap((p) => [normName(p.name), normName(p.fullName ?? '')]).filter(Boolean));
  const seen = new Set<string>();
  for (const o of db.ious) {
    const k = normName(o.person);
    if (!k || o.personId || known.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(personStats(db, { id: `name:${k}`, name: o.person.trim(), fullName: '', group: '', photo: '', phone: '', note: '', createdAt: '' }, false));
  }
  return out.sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || b.last.localeCompare(a.last) || a.person.name.localeCompare(b.person.name));
}

/** Finds the person with this name, or makes a new one (not saved yet: `isNew`). */
export function resolvePerson(db: DB, name: string): { person: Person; isNew: boolean } {
  const k = normName(name);
  const found = db.people.find((p) => normName(p.name) === k || (!!p.fullName && normName(p.fullName) === k));
  if (found) return { person: found, isNew: false };
  return { person: { id: uid('pp'), name: name.trim().replace(/\s+/g, ' '), fullName: '', group: '', photo: '', phone: '', note: '', createdAt: new Date().toISOString() }, isNew: true };
}

/** Stable colour for initials avatars. */
export function personColor(name: string) {
  const colors = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#6250d6', '#0f766e', '#e34948'];
  let h = 0;
  for (const ch of normName(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return colors[h % colors.length];
}

export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('') || '?';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Past transactions that look like they were with this person: the description names them
 * (their name or full name as a whole word, e.g. "Appa", "Manickaraj A"). Already-linked ones are skipped.
 */
export function suggestPersonTxns(db: DB, p: Pick<Person, 'id' | 'name' | 'fullName'>): Transaction[] {
  const names = [p.name, p.fullName, p.fullName ? p.fullName.split(' ').slice(0, -1).join(' ') : ''].map((n) => normName(n ?? '')).filter((n) => n.length >= 2);
  if (!names.length) return [];
  const res = names.map((n) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(n).replace(/ /g, '\\s+')}($|[^\\p{L}\\p{N}])`, 'iu'));
  return db.transactions
    .filter((t) => t.type !== 'transfer' && t.personId !== p.id && !t.personId && res.some((r) => r.test(t.description)))
    .sort((a, b) => b.date.localeCompare(a.date));
}

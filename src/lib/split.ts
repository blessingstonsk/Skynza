/**
 * Split a bill: one shared payment becomes your own expense plus a Lend & Borrow entry per person.
 * - You paid: your share is an expense in the bill's category; everyone else's share is money you
 *   lent them (recorded from the same account, so your balance drops by the whole bill).
 * - Someone else paid: you owe them your share (nothing leaves your account until you pay them back).
 */
import type { IOU, Person, Transaction } from './types';
import { fromP, toP } from './money';
import { iouTransaction } from './extras';
import { uid } from './defaults';

export const ME = 'me';

/** Equal shares in paise-exact rupees. Any leftover paise go to you (or the first person if you're not in the split). */
export function splitEqual(total: number, keys: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (!keys.length) return out;
  const t = toP(total), base = Math.floor(t / keys.length), extra = t - base * keys.length;
  const gets = keys.includes(ME) ? ME : keys[0];
  for (const k of keys) out[k] = fromP(base + (k === gets ? extra : 0));
  return out;
}

export interface SplitInput {
  total: number;
  description: string;
  date: string;
  categoryId: string;
  subcategoryId?: string;
  payer: string; // ME or a person id
  accountId: string; // used when you paid
  paymentMethod: Transaction['paymentMethod'];
  people: Person[]; // everyone in the split except you
  shares: Record<string, number>; // by ME / person id
}

export interface SplitPlan {
  txns: Partial<Transaction>[];
  ious: IOU[];
  error: string;
  myShare: number;
  owedToMe: number;
  iOwe: number;
}

export function planSplit(s: SplitInput): SplitPlan {
  const plan: SplitPlan = { txns: [], ious: [], error: '', myShare: 0, owedToMe: 0, iOwe: 0 };
  const total = toP(s.total);
  if (total <= 0) return { ...plan, error: 'Enter the bill amount.' };
  if (!s.people.length) return { ...plan, error: 'Pick who you shared it with.' };
  const keys = [...(s.shares[ME] !== undefined ? [ME] : []), ...s.people.map((p) => p.id)];
  if (keys.some((k) => toP(s.shares[k] ?? 0) < 0)) return { ...plan, error: 'A share can\'t be negative.' };
  const sum = keys.reduce((a, k) => a + toP(s.shares[k] ?? 0), 0);
  if (sum !== total) return { ...plan, error: `Shares add up to ₹${fromP(sum).toLocaleString('en-IN')}, but the bill is ₹${fromP(total).toLocaleString('en-IN')}.` };
  const mine = toP(s.shares[ME] ?? 0);
  plan.myShare = fromP(mine);
  const what = s.description.trim() || 'Shared bill';
  const note = `Split: ${what}`;

  if (s.payer === ME) {
    if (!s.accountId) return { ...plan, error: 'Pick the account you paid from.' };
    if (mine > 0) plan.txns.push({ type: 'expense', amount: fromP(mine), categoryId: s.categoryId, subcategoryId: s.subcategoryId ?? '', accountId: s.accountId, paymentMethod: s.paymentMethod, description: what, date: s.date, notes: `Your share of ₹${fromP(total)} split ${keys.length} ways` });
    for (const p of s.people) {
      const amt = toP(s.shares[p.id] ?? 0);
      if (amt <= 0) continue;
      const iou: IOU = { id: uid('io'), person: p.name, personId: p.id, direction: 'lent', amount: fromP(amt), repaid: 0, date: s.date, dueDate: '', note, settled: false };
      plan.ious.push(iou);
      plan.txns.push({ ...iouTransaction(iou, 'start', fromP(amt), s.accountId, s.paymentMethod, s.date), personId: p.id });
      plan.owedToMe += amt;
    }
    plan.owedToMe = fromP(plan.owedToMe);
  } else {
    const payer = s.people.find((p) => p.id === s.payer);
    if (!payer) return { ...plan, error: 'Pick who paid.' };
    if (mine <= 0) return { ...plan, error: `${payer.name} paid and you have no share — nothing for you to track.` };
    plan.ious.push({ id: uid('io'), person: payer.name, personId: payer.id, direction: 'borrowed', amount: fromP(mine), repaid: 0, date: s.date, dueDate: '', note, settled: false });
    plan.iOwe = fromP(mine);
  }
  return plan;
}

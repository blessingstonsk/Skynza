import type { Account, DB, PaymentMethod } from '../lib/types';

export const PAYMENT_METHODS: PaymentMethod[] = ['UPI', 'Cash', 'Debit Card', 'Credit Card', 'Net Banking', 'Other'];
export const ACCOUNT_TYPES: { value: Account['type']; label: string }[] = [
  { value: 'bank', label: 'Bank account' },
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI / GPay wallet' },
  { value: 'credit_card', label: 'Credit card' },
  { value: 'debit_card', label: 'Debit card' },
  { value: 'wallet', label: 'Wallet / Prepaid' },
  { value: 'other', label: 'Other' },
];
export const FREQUENCIES = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
];

export const topCategories = (db: DB, type: 'income' | 'expense') =>
  db.categories.filter((c) => c.type === type && !c.parentId && !c.archived).sort((a, b) => a.sort - b.sort);
export const childCategories = (db: DB, parentId: string) =>
  db.categories.filter((c) => c.parentId === parentId && !c.archived).sort((a, b) => a.sort - b.sort);

export const categoryOptions = (db: DB, type: 'income' | 'expense', keepId?: string) => {
  const list = topCategories(db, type);
  const keep = keepId && !list.some((c) => c.id === keepId) ? db.categories.find((c) => c.id === keepId) : undefined;
  return [...list, ...(keep ? [keep] : [])].map((c) => ({ value: c.id, label: `${c.icon ? c.icon + ' ' : ''}${c.name}` }));
};

export const accountOptions = (db: DB, keepId?: string) =>
  db.accounts
    .filter((a) => !a.archived || a.id === keepId)
    .sort((a, b) => a.sort - b.sort)
    .map((a) => ({ value: a.id, label: a.name }));

export const methodForAccount = (a?: Account): PaymentMethod =>
  !a ? 'UPI' : a.type === 'cash' ? 'Cash' : a.type === 'credit_card' ? 'Credit Card' : a.type === 'debit_card' ? 'Debit Card' : 'UPI';

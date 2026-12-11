import type { Account, Budget, Category, DB, Debt, Goal, IOU, Person, Recurring, Settings, TableName, Transaction } from '../lib/types';
import { defaultSettings } from '../lib/defaults';
import { round2 } from '../lib/money';

/** Blank records: define every column and its type. Used to coerce whatever comes back from the sheet. */
export const BLANK: { [K in TableName]: DB[K][number] } = {
  transactions: {
    id: '', date: '', type: 'expense', amount: 0, categoryId: '', subcategoryId: '', accountId: '', toAccountId: '',
    paymentMethod: 'UPI', description: '', notes: '', recurring: false, frequency: '', recurringId: '', receiptUrl: '',
    importKey: '', personId: '', createdAt: '', updatedAt: '',
  } as Transaction,
  categories: { id: '', name: '', type: 'expense', parentId: '', nature: 'variable', group: 'other', icon: '', color: '#888888', archived: false, sort: 0 } as Category,
  accounts: { id: '', name: '', type: 'bank', openingBalance: 0, color: '#888888', archived: false, lowBalanceAlert: 0, creditLimit: 0, statementDay: 0, dueDay: 0, minPaymentPct: 5, sort: 0 } as Account,
  budgets: { id: '', categoryId: '', month: 'default', amount: 0 } as Budget,
  recurring: { id: '', name: '', type: 'expense', amount: 0, categoryId: '', subcategoryId: '', accountId: '', paymentMethod: 'UPI', frequency: 'monthly', nextDue: '', active: true, notes: '' } as Recurring,
  goals: { id: '', name: '', icon: '🎯', target: 0, current: 0, targetDate: '', monthlyContribution: 0, archived: false } as Goal,
  debts: { id: '', name: '', lender: '', totalAmount: 0, outstanding: 0, emi: 0, interestRate: 0, dueDay: 0, remainingPayments: 0, accountId: '', active: true } as Debt,
  ious: { id: '', person: '', personId: '', direction: 'lent', amount: 0, repaid: 0, date: '', dueDate: '', note: '', settled: false } as IOU,
  people: { id: '', name: '', fullName: '', group: '', photo: '', phone: '', note: '', createdAt: '' } as Person,
};

export const TABLES = Object.keys(BLANK) as TableName[];
const MONEY = new Set(['amount', 'openingBalance', 'lowBalanceAlert', 'creditLimit', 'target', 'current', 'monthlyContribution', 'totalAmount', 'outstanding', 'emi', 'repaid', 'monthlySavingsTarget', 'monthlyBudget']);

function toDateStr(v: unknown): string {
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  const s = String(v ?? '');
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : s;
}

function coerce(template: Record<string, unknown>, raw: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...template };
  for (const k of Object.keys(template)) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') { continue; }
    const t = template[k];
    if (typeof t === 'number') {
      const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[₹,]/g, ''));
      out[k] = Number.isFinite(n) ? (MONEY.has(k) ? round2(n) : n) : t;
    } else if (typeof t === 'boolean') {
      out[k] = v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1' || v === 'Yes';
    } else if (k === 'date' || k === 'nextDue' || k === 'targetDate' || k === 'dueDate') {
      out[k] = toDateStr(v);
    } else if (k === 'month' && v instanceof Date) {
      out[k] = toDateStr(v).slice(0, 7);
    } else {
      out[k] = String(v);
    }
  }
  return out;
}

export function normalizeRecord<T extends TableName>(table: T, raw: Record<string, unknown>): DB[T][number] {
  return coerce(BLANK[table] as unknown as Record<string, unknown>, raw) as unknown as DB[T][number];
}

export function normalizeSettings(raw: Record<string, unknown> | undefined): Settings {
  return coerce(defaultSettings() as unknown as Record<string, unknown>, raw ?? {}) as unknown as Settings;
}

export function normalizeDB(raw: Partial<Record<keyof DB, unknown>>): DB {
  const db = {} as DB;
  for (const t of TABLES) {
    const rows = Array.isArray(raw[t]) ? (raw[t] as Record<string, unknown>[]) : [];
    (db as unknown as Record<string, unknown>)[t] = rows.filter((r) => r && r.id).map((r) => normalizeRecord(t, r));
  }
  db.settings = normalizeSettings(raw.settings as Record<string, unknown>);
  return db;
}

/** Validate a transaction; returns an error message or null. */
export function validateTxn(t: Transaction, db: DB): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date)) return 'Pick a valid date.';
  if (!(t.amount > 0)) return 'Amount must be greater than 0.';
  if (t.amount > 1e9) return 'Amount looks too large.';
  if (!t.accountId || !db.accounts.some((a) => a.id === t.accountId)) return 'Choose an account.';
  if (t.type === 'transfer') {
    if (!t.toAccountId) return 'Choose the account the money goes to.';
    if (t.toAccountId === t.accountId) return 'From and To accounts must be different.';
  } else if (!t.categoryId) return 'Choose a category.';
  if (t.recurring && !t.frequency) return 'Choose how often it repeats.';
  return null;
}

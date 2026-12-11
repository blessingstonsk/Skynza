// Core data model. Every table is stored as one tab in the Google Sheet (one row per record).

export type TxnType = 'income' | 'expense' | 'transfer';
export type Frequency = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export type PaymentMethod = 'UPI' | 'Cash' | 'Debit Card' | 'Credit Card' | 'Net Banking' | 'Other';
export type AccountType = 'bank' | 'cash' | 'upi' | 'credit_card' | 'debit_card' | 'wallet' | 'other';
/** Used for analytics groupings (family vs personal, food, transport, debt...). */
export type CategoryGroup =
  | 'family' | 'food' | 'transport' | 'housing' | 'bills' | 'debt'
  | 'shopping' | 'health' | 'education' | 'entertainment' | 'personal' | 'savings' | 'other';

export interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD
  type: TxnType;
  amount: number; // always positive, rupees (2 dp max)
  categoryId: string; // top-level category ('' for transfers)
  subcategoryId: string; // child category or ''
  accountId: string; // source account (expense/transfer) or destination (income)
  toAccountId: string; // transfer destination
  paymentMethod: PaymentMethod;
  description: string;
  notes: string;
  recurring: boolean;
  frequency: Frequency | '';
  recurringId: string; // generated from a recurring template
  receiptUrl: string;
  importKey: string; // fingerprint from import, used to avoid duplicates
  personId: string; // who it was with (People), '' = nobody
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  type: 'income' | 'expense';
  parentId: string; // '' for top-level
  nature: 'fixed' | 'variable';
  group: CategoryGroup;
  icon: string;
  color: string;
  archived: boolean;
  sort: number;
}

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  /** Balance before the first recorded transaction. Negative for credit-card outstanding. */
  openingBalance: number;
  color: string;
  archived: boolean;
  lowBalanceAlert: number; // 0 = off
  // Credit-card only
  creditLimit: number;
  statementDay: number; // day of month
  dueDay: number; // day of month
  minPaymentPct: number; // e.g. 5
  sort: number;
}

export interface Budget {
  id: string;
  categoryId: string;
  month: string; // 'default' (every month) or 'YYYY-MM' override
  amount: number;
}

export interface Recurring {
  id: string;
  name: string;
  type: 'income' | 'expense';
  amount: number;
  categoryId: string;
  subcategoryId: string;
  accountId: string;
  paymentMethod: PaymentMethod;
  frequency: Frequency;
  nextDue: string; // YYYY-MM-DD
  active: boolean;
  notes: string;
}

export interface Goal {
  id: string;
  name: string;
  icon: string;
  target: number;
  current: number;
  targetDate: string;
  monthlyContribution: number;
  archived: boolean;
}

export interface Debt {
  id: string;
  name: string;
  lender: string;
  totalAmount: number;
  outstanding: number;
  emi: number;
  interestRate: number; // annual %
  dueDay: number;
  remainingPayments: number;
  accountId: string;
  active: boolean;
}

/** Someone you give money to or get money from (People section). */
export interface Person {
  id: string;
  name: string; // what you call them, e.g. Appa
  fullName: string; // name as it shows in bank statements, e.g. Manickaraj A
  group: string; // Family, Friends, Work…
  photo: string; // small JPEG data URL ('' = show initials)
  phone: string;
  note: string;
  createdAt: string;
}

/** Money lent to / borrowed from a person (Lend & Borrow tracker). */
export interface IOU {
  id: string;
  person: string;
  personId: string; // linked People record ('' = matched by name)
  direction: 'lent' | 'borrowed'; // lent = they owe you; borrowed = you owe them
  amount: number;
  repaid: number; // paid back so far
  date: string; // YYYY-MM-DD
  dueDate: string; // '' = no due date
  note: string;
  settled: boolean;
}

export interface Settings {
  monthlySavingsTarget: number;
  monthlyBudget: number; // 0 = use sum of category budgets
  upcomingDays: number;
  alertBills: boolean;
  alertBudget: boolean;
  alertLowBalance: boolean;
  alertCardDue: boolean;
  alertRecurring: boolean;
  alertHighSpending: boolean;
  alertSavingsMissed: boolean;
  cardUtilWarnPct: number;
  emailReminders: boolean;
  theme: 'system' | 'light' | 'dark';
  // Skynza login (app lock). Only a salted PBKDF2 hash is stored, never the password.
  lockHash: string; // 'h:<hex>' or '' when no password set
  lockSalt: string; // 'h:<hex>'
  lockIterations: number;
  lockTimeout: number; // minutes of inactivity before auto-lock
  lockOff: boolean; // user chose to use Skynza without a login
  lockDevices: string; // remembered devices: comma-separated 'h:<sha256 of device key>'
}

export interface DB {
  transactions: Transaction[];
  categories: Category[];
  accounts: Account[];
  budgets: Budget[];
  recurring: Recurring[];
  goals: Goal[];
  debts: Debt[];
  ious: IOU[];
  people: Person[];
  settings: Settings;
}

export type TableName = Exclude<keyof DB, 'settings'>;
export type RecordOf<T extends TableName> = DB[T][number];

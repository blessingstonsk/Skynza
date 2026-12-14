/**
 * Import from Excel / CSV.
 *
 * Understands two layouts:
 *  1. The original monthly workbook: one tab per month ("August 2025"), and per day a block of columns
 *     [Income label | amount | Expense label | amount] under a date cell, with rows until "Total".
 *  2. A plain table with a header row (Date, Type, Category, Description, Amount, ...) — including
 *     CSV/Excel exports from this app.
 */
import type * as XLSX from 'xlsx';
import type { DB, Transaction, TxnType } from './types';
import { loadLib, type Xlsx } from './lazy';
import { suggestCategory } from './smart';
import { MONTHS, pad, daysInMonth } from './dates';
import { toP, round2 } from './money';

export interface ImportRow {
  key: string; // stable row id in the preview
  include: boolean;
  date: string;
  type: TxnType;
  amount: number;
  description: string;
  categoryId: string;
  subcategoryId: string;
  accountId: string;
  toAccountId: string;
  paymentMethod: Transaction['paymentMethod'];
  notes: string;
  source: string; // "August 2025 · day 3" etc.
  flag: string; // reason to review
  importKey: string;
  duplicate: 'exact' | 'possible' | '';
}

const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
/** The Excel tool, fetched on first use (see lazy.ts) and set by parseWorkbook. */
let X: Xlsx;

const normKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function cellDate(v: unknown): Date | null {
  // Snap to the nearest calendar day (Excel dates can arrive a few seconds before midnight).
  if (v instanceof Date && !isNaN(v.getTime())) { const d = new Date(v.getTime() + 43200000); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = X.SSF.parse_date_code(v);
    return d ? new Date(d.y, d.m - 1, d.d) : null;
  }
  if (typeof v === 'string') {
    const s = v.trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); // Indian dd/mm/yyyy
    if (m) return new Date(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]);
  }
  return null;
}
const fmtDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function cellAmount(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const s = v.replace(/[₹,\s]/g, '').replace(/^=/, '');
    if (/^-?\d*\.?\d+([+-]\d*\.?\d+)*$/.test(s)) {
      return (s.match(/[+-]?\d*\.?\d+/g) ?? []).reduce((a, p) => a + parseFloat(p), 0);
    }
  }
  return null;
}

/** "August 2025" / "Aug-25" → "2025-08" */
function sheetMonth(name: string): string | null {
  const m = name.match(/([A-Za-z]{3,9})[\s\-_']*(\d{2,4})/);
  if (!m) return null;
  const mi = MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[1].toLowerCase().slice(0, 3)));
  if (mi < 0) return null;
  const y = m[2].length === 2 ? 2000 + +m[2] : +m[2];
  return `${y}-${pad(mi + 1)}`;
}

interface RawRow { date: string; type: TxnType; label: string; amount: number; source: string; category?: string; subcategory?: string; account?: string; toAccount?: string; payment?: string; notes?: string }

// ---------------------------------------------------------------- layout 1: day blocks

function parseDayBlocks(ws: XLSX.WorkSheet, name: string): RawRow[] | null {
  const grid = X.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null });
  // find header row with several "Income" cells
  let hr = -1;
  for (let r = 0; r < Math.min(grid.length, 15); r++) {
    const n = (grid[r] ?? []).filter((v) => clean(v).toLowerCase() === 'income').length;
    if (n >= 2) { hr = r; break; }
  }
  if (hr < 0) return null;
  const month = sheetMonth(name);
  const header = grid[hr];
  const out: RawRow[] = [];
  let blockNo = 0;
  for (let c = 0; c < header.length; c++) {
    if (clean(header[c]).toLowerCase() !== 'income') continue;
    blockNo++;
    let e = -1;
    for (let k = c + 1; k <= c + 4 && k < header.length; k++) if (clean(header[k]).toLowerCase() === 'expense') { e = k; break; }
    // date: cell above the block
    let d: Date | null = null;
    for (let k = c; k <= c + 3 && !d; k++) d = cellDate(grid[hr - 1]?.[k]);
    let date: string;
    if (month) {
      // Template copies often keep an old month in the date cell; trust the tab's month, keep the day.
      const day = Math.min(d ? d.getDate() : blockNo, daysInMonth(month));
      date = `${month}-${pad(day)}`;
    } else if (d) date = fmtDate(d);
    else continue;
    const src = `${name} · ${date.slice(8)}`;
    for (let r = hr + 1; r < grid.length; r++) {
      const row = grid[r] ?? [];
      const il = clean(row[c]), ia = cellAmount(row[c + 1]);
      const el = e >= 0 ? clean(row[e]) : '', ea = e >= 0 ? cellAmount(row[e + 1]) : null;
      if (il.toLowerCase() === 'total' || el.toLowerCase() === 'total') break;
      if (ia && ia > 0) out.push({ date, type: 'income', label: il, amount: ia, source: src });
      if (ea && ea > 0) out.push({ date, type: 'expense', label: el, amount: ea, source: src });
    }
  }
  return out;
}

// ---------------------------------------------------------------- layout 2: table

const COLS: Record<string, RegExp> = {
  date: /^(date|txn date|transaction date|value date)$/i,
  type: /^(type|transaction type|txn type)$/i,
  amount: /^(amount|amt|amount \(inr\)|amount \(₹\)|value)$/i,
  income: /^(income|credit|deposit|cr)( amount)?$/i,
  expense: /^(expense|debit|withdrawal|dr)( amount)?$/i,
  category: /^category$/i,
  subcategory: /^(sub ?category)$/i,
  description: /^(description|narration|particulars|details|name|remarks|item)$/i,
  account: /^(account|from account)$/i,
  toAccount: /^(to account)$/i,
  payment: /^(payment method|payment|mode|method)$/i,
  notes: /^(notes?|memo)$/i,
};

function parseTable(ws: XLSX.WorkSheet, name: string): RawRow[] | null {
  const grid = X.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null });
  for (let hr = 0; hr < Math.min(grid.length, 10); hr++) {
    const head = (grid[hr] ?? []).map(clean);
    const col: Record<string, number> = {};
    head.forEach((h, i) => { for (const [k, re] of Object.entries(COLS)) if (col[k] === undefined && re.test(h)) col[k] = i; });
    if (col.date === undefined || (col.amount === undefined && col.income === undefined && col.expense === undefined)) continue;
    const out: RawRow[] = [];
    for (let r = hr + 1; r < grid.length; r++) {
      const row = grid[r] ?? [];
      const d = cellDate(row[col.date]);
      if (!d) continue;
      const g = (k: string) => (col[k] !== undefined ? clean(row[col[k]]) : '');
      let amount = col.amount !== undefined ? cellAmount(row[col.amount]) : null;
      let type: TxnType | null = null;
      const t = g('type').toLowerCase();
      if (t.startsWith('inc') || t === 'credit' || t === 'cr') type = 'income';
      else if (t.startsWith('exp') || t === 'debit' || t === 'dr') type = 'expense';
      else if (t.startsWith('trans')) type = 'transfer';
      if (amount === null || amount === 0) {
        const inc = col.income !== undefined ? cellAmount(row[col.income]) : null;
        const exp = col.expense !== undefined ? cellAmount(row[col.expense]) : null;
        if (inc) { amount = inc; type = type ?? 'income'; } else if (exp) { amount = exp; type = type ?? 'expense'; }
      }
      if (!amount) continue;
      if (!type) type = 'expense';
      out.push({
        date: fmtDate(d), type, label: g('description') || g('subcategory') || g('category'), amount: Math.abs(amount), source: `${name} · row ${r + 1}`,
        category: g('category'), subcategory: g('subcategory'), account: g('account'), toAccount: g('toAccount'), payment: g('payment'), notes: g('notes'),
      });
    }
    return out;
  }
  return null;
}

// ---------------------------------------------------------------- mapping to transactions

export interface ParseResult { rows: ImportRow[]; sheets: { name: string; layout: string; count: number }[] }

export async function parseFile(file: File, db: DB, defaultAccountId: string): Promise<ParseResult> {
  const [buf, xlsx] = await Promise.all([file.arrayBuffer(), loadLib('xlsx')]);
  const wb = xlsx.read(buf, { type: 'array', cellDates: false, cellFormula: false });
  return parseWorkbook(wb, db, defaultAccountId, xlsx);
}

export function parseWorkbook(wb: XLSX.WorkBook, db: DB, defaultAccountId: string, xlsx: Xlsx): ParseResult {
  X = xlsx;
  const raw: RawRow[] = [];
  const sheets: ParseResult['sheets'] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    let rows = parseDayBlocks(ws, name);
    let layout = 'Daily blocks (original sheet)';
    if (!rows) { rows = parseTable(ws, name); layout = 'Table'; }
    if (!rows) { sheets.push({ name, layout: 'Not recognised — skipped', count: 0 }); continue; }
    sheets.push({ name, layout, count: rows.length });
    raw.push(...rows);
  }
  return { rows: mapRows(raw, db, defaultAccountId), sheets };
}

function findByName<T extends { id: string; name: string }>(list: T[], name: string): T | undefined {
  const n = normKey(name);
  if (!n) return undefined;
  return list.find((x) => normKey(x.name) === n) ?? list.find((x) => normKey(x.name).startsWith(n) || n.startsWith(normKey(x.name)));
}

export function mapRows(raw: RawRow[], db: DB, defaultAccountId: string): ImportRow[] {
  const existing = new Set(db.transactions.map((t) => t.importKey).filter(Boolean));
  const seen = new Map<string, number>();
  const cash = db.accounts.find((a) => a.type === 'cash');
  const bank = db.accounts.find((a) => a.id === defaultAccountId) ?? db.accounts.find((a) => a.type !== 'cash' && a.type !== 'credit_card');
  const fallbackIncome = db.categories.find((c) => c.id === 'otherincome') ?? db.categories.find((c) => c.type === 'income' && !c.parentId);
  const fallbackExpense = db.categories.find((c) => c.id === 'misc') ?? db.categories.find((c) => c.type === 'expense' && !c.parentId);
  const exp = db.categories.filter((c) => !c.archived);

  return raw.map((r, i) => {
    const label = r.label.replace(/\s+/g, ' ').trim();
    const l = label.toLowerCase();
    let include = true, flag = '';
    let type: TxnType = r.type;
    let categoryId = '', subcategoryId = '';
    let accountId = (r.account && findByName(db.accounts, r.account)?.id) || bank?.id || defaultAccountId;
    let toAccountId = (r.toAccount && findByName(db.accounts, r.toAccount)?.id) || '';

    if (r.category) {
      const c = findByName(exp.filter((x) => !x.parentId), r.category);
      if (c) { categoryId = c.id; type = type === 'transfer' ? type : c.type; }
      if (c && r.subcategory) subcategoryId = findByName(exp.filter((x) => x.parentId === c.id), r.subcategory)?.id ?? '';
    }
    if (type === 'income' && /previous balance|last month|last amount|opening/i.test(l)) {
      include = false;
      flag = 'Opening balance — the app carries balances forward automatically';
    } else if (type === 'income' && /^(cash|gpay|g pay|atm)$/i.test(l)) {
      flag = 'Money moved between Cash and GPay? Change type to Transfer if so';
      if (l === 'cash' && cash) accountId = cash.id;
    } else if (/^tally\b/i.test(l)) {
      flag = 'Balance adjustment from the old sheet';
    }
    if (!categoryId && type !== 'transfer') {
      const s = suggestCategory(db, label);
      if (s && s.type === type) { categoryId = s.categoryId; subcategoryId = s.subcategoryId; }
    }
    if (!categoryId && type !== 'transfer') {
      categoryId = (type === 'income' ? fallbackIncome : fallbackExpense)?.id ?? '';
      if (!flag && label && type === 'expense') flag = 'No category match — please check';
    }
    if (type === 'transfer' && !toAccountId) toAccountId = db.accounts.find((a) => a.id !== accountId)?.id ?? '';
    const acc = db.accounts.find((a) => a.id === accountId);
    const amount = round2(r.amount);
    const base = `${r.date}|${type}|${toP(amount)}|${normKey(label)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const importKey = `${base}|${n}`;
    const dup = existing.has(importKey) ? 'exact' : '';
    return {
      key: `r${i}`, include: include && !dup, date: r.date, type, amount, description: label || '(no description)', categoryId, subcategoryId,
      accountId, toAccountId, paymentMethod: (r.payment as ImportRow['paymentMethod']) || (acc?.type === 'cash' ? 'Cash' : 'UPI'),
      notes: r.notes ?? '', source: r.source, flag: dup ? 'Already imported' : flag, importKey, duplicate: dup,
    };
  });
}

/** Mark rows that look like an existing manually-entered transaction (same day ±1, same amount & type). */
export function markPossibleDuplicates(rows: ImportRow[], db: DB): ImportRow[] {
  const byAmt = new Map<string, Transaction[]>();
  for (const t of db.transactions) {
    if (t.importKey) continue;
    const k = `${t.type}|${toP(t.amount)}`;
    (byAmt.get(k) ?? byAmt.set(k, []).get(k)!).push(t);
  }
  return rows.map((r) => {
    if (r.duplicate) return r;
    const c = byAmt.get(`${r.type}|${toP(r.amount)}`) ?? [];
    const near = c.find((t) => Math.abs(new Date(t.date).getTime() - new Date(r.date).getTime()) <= 86400000);
    return near ? { ...r, duplicate: 'possible', flag: `Looks like "${near.description}" on ${near.date}` } : r;
  });
}

export function rowsToTransactions(rows: ImportRow[]): Transaction[] {
  const now = new Date().toISOString();
  return rows.filter((r) => r.include).map((r, i) => ({
    id: `im${Date.now().toString(36)}${i.toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    date: r.date, type: r.type, amount: r.amount, categoryId: r.type === 'transfer' ? '' : r.categoryId, subcategoryId: r.type === 'transfer' ? '' : r.subcategoryId,
    accountId: r.accountId, toAccountId: r.type === 'transfer' ? r.toAccountId : '', paymentMethod: r.paymentMethod, description: r.description,
    notes: [r.notes, `Imported from ${r.source}`].filter(Boolean).join(' — '), recurring: false, frequency: '', recurringId: '', receiptUrl: '',
    importKey: r.importKey, personId: '', createdAt: now, updatedAt: now,
  }));
}

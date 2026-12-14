import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DB, Debt, Recurring, Settings, TableName, Transaction } from '../lib/types';
import { createAdapter, type Adapter } from './adapters';
import { uid } from '../lib/defaults';
import { emiSplit, spendCheck } from '../lib/calc';
import { nextOccurrence, today, ym } from '../lib/dates';
import { round2 } from '../lib/money';
import { sfx } from '../lib/sound';

type Rec = { id: string };
export interface Toast { id: string; text: string; tone: 'ok' | 'err' | 'info'; undo?: () => void }

interface Store {
  db: DB | null;
  adapter: Adapter;
  loading: boolean;
  loadError: string | null;
  syncing: number;
  reload(): void;
  save<T extends TableName>(table: T, records: DB[T][number] | DB[T][number][]): Promise<boolean>;
  remove(table: TableName, ids: string | string[], label?: string): Promise<boolean>;
  saveSettings(patch: Partial<Settings>): Promise<boolean>;
  replaceAll(db: DB): Promise<boolean>;
  wipe(): Promise<boolean>;
  markRecurringPaid(r: Recurring, opts?: { date?: string; amount?: number }): Promise<boolean>;
  skipRecurring(r: Recurring): Promise<boolean>;
  payEmi(d: Debt, opts?: { date?: string; accountId?: string }): Promise<boolean>;
  newTxn(partial?: Partial<Transaction>): Transaction;
  toasts: Toast[];
  toast(text: string, tone?: Toast['tone'], undo?: () => void): void;
  dismissToast(id: string): void;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
};
/** Convenience: the loaded DB (only use under the loaded gate in App). */
export const useDB = () => useStore().db as DB;

const now = () => new Date().toISOString();

export function StoreProvider({ children }: { children: ReactNode }) {
  const adapter = useMemo(createAdapter, []);
  const [db, setDb] = useState<DB | null>(null);
  const dbRef = useRef<DB | null>(null);
  dbRef.current = db;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'ok', undo?: () => void) => {
    sfx(undo ? 'delete' : tone === 'err' ? 'error' : tone === 'info' ? 'info' : 'success'); // only "delete" toasts offer Undo
    const id = uid('t');
    setToasts((t) => [...t.slice(-2), { id, text, tone, undo }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), undo ? 7000 : tone === 'err' ? 8000 : 3500);
  }, []);
  const dismissToast = useCallback((id: string) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  // Messages from code outside React, such as the Excel / PDF tool loader (lib/lazy.ts).
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ text?: string; tone?: Toast['tone'] }>).detail;
      if (d?.text) toast(d.text, d.tone ?? 'info');
    };
    window.addEventListener('skynza-toast', on);
    return () => window.removeEventListener('skynza-toast', on);
  }, [toast]);

  const reload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    adapter.load().then(
      (d) => { setDb(d); setLoading(false); },
      (e: Error) => { setLoadError(e.message); setLoading(false); },
    );
  }, [adapter]);
  useEffect(reload, [reload]);

  /**
   * Optimistic update: apply locally at once (UI and all analytics recalc immediately),
   * persist in the background, roll back + show an error if the sheet write fails.
   */
  const run = useCallback(async (apply: (d: DB) => DB, persist: () => Promise<void>, errMsg: string) => {
    const before = dbRef.current;
    if (!before) return false;
    const after = apply(before);
    dbRef.current = after;
    setDb(after);
    setSyncing((n) => n + 1);
    try {
      await persist();
      return true;
    } catch (e) {
      dbRef.current = before;
      setDb(before);
      toast(`${errMsg}: ${(e as Error).message}`, 'err');
      return false;
    } finally {
      setSyncing((n) => n - 1);
    }
  }, [toast]);

  const upsertLocal = <T extends Rec>(list: T[], recs: T[]) => {
    const map = new Map(recs.map((r) => [r.id, r]));
    const out = list.map((r) => map.get(r.id) ?? r);
    const existing = new Set(list.map((r) => r.id));
    for (const r of recs) if (!existing.has(r.id)) out.push(r);
    return out;
  };

  const save: Store['save'] = useCallback((table, records) => {
    const recs = (Array.isArray(records) ? records : [records]).map((r) =>
      table === 'transactions' ? { ...(r as Transaction), amount: round2((r as Transaction).amount), updatedAt: now(), createdAt: (r as Transaction).createdAt || now() } : r,
    ) as unknown as Rec[];
    return run(
      (d) => ({ ...d, [table]: upsertLocal(d[table] as unknown as Rec[], recs) }),
      () => adapter.upsert(table, recs),
      'Could not save',
    );
  }, [adapter, run]);

  const remove: Store['remove'] = useCallback(async (table, ids, label) => {
    const list = Array.isArray(ids) ? ids : [ids];
    const set = new Set(list);
    const removed = ((dbRef.current?.[table] ?? []) as unknown as Rec[]).filter((r) => set.has(r.id));
    const ok = await run(
      (d) => ({ ...d, [table]: (d[table] as unknown as Rec[]).filter((r) => !set.has(r.id)) }),
      () => adapter.remove(table, list),
      'Could not delete',
    );
    if (ok && label) toast(label, 'info', () => { void save(table, removed as never); });
    return ok;
  }, [adapter, run, save, toast]);

  const saveSettings: Store['saveSettings'] = useCallback((patch) => {
    const next = { ...(dbRef.current as DB).settings, ...patch };
    return run((d) => ({ ...d, settings: next }), () => adapter.saveSettings(next), 'Could not save settings');
  }, [adapter, run]);

  const replaceAll: Store['replaceAll'] = useCallback((d) => run(() => d, () => adapter.replaceAll(d), 'Restore failed'), [adapter, run]);
  const wipe: Store['wipe'] = useCallback(async () => {
    setSyncing((n) => n + 1);
    try { await adapter.wipe(); const d = await adapter.load(); setDb(d); return true; }
    catch (e) { toast('Delete failed: ' + (e as Error).message, 'err'); return false; }
    finally { setSyncing((n) => n - 1); }
  }, [adapter, toast]);

  const newTxn = useCallback((p: Partial<Transaction> = {}): Transaction => {
    const d = dbRef.current as DB;
    const acc = d.accounts.find((a) => !a.archived && a.type !== 'credit_card') ?? d.accounts[0];
    return {
      id: uid('tx'), date: today(), type: 'expense', amount: 0, categoryId: '', subcategoryId: '', accountId: acc?.id ?? '', toAccountId: '',
      paymentMethod: acc?.type === 'cash' ? 'Cash' : 'UPI', description: '', notes: '', recurring: false, frequency: '', recurringId: '',
      receiptUrl: '', importKey: '', personId: '', createdAt: '', updatedAt: '', ...p,
    };
  }, []);

  const markRecurringPaid: Store['markRecurringPaid'] = useCallback(async (r, opts = {}) => {
    const d = dbRef.current as DB;
    const date = opts.date ?? (r.nextDue <= today() ? r.nextDue : today());
    const t: Transaction = {
      ...newTxn(), date, type: r.type, amount: opts.amount ?? r.amount, categoryId: r.categoryId, subcategoryId: r.subcategoryId,
      accountId: r.accountId || d.accounts[0]?.id, paymentMethod: r.paymentMethod, description: r.name, notes: r.notes,
      recurring: true, frequency: r.frequency, recurringId: r.id, createdAt: now(), updatedAt: now(),
    };
    if (t.type === 'expense') {
      const chk = spendCheck(d, t.accountId, t.amount);
      if (!chk.ok) { toast(`${r.name} not recorded: ${chk.message}`, 'err'); return false; }
    }
    const nr = { ...r, nextDue: nextOccurrence(r.nextDue, r.frequency) };
    const ok = await run(
      (x) => ({ ...x, transactions: [...x.transactions, t], recurring: x.recurring.map((y) => (y.id === r.id ? nr : y)) }),
      async () => { await adapter.upsert('transactions', [t]); await adapter.upsert('recurring', [nr]); },
      'Could not record payment',
    );
    if (ok) toast(`${r.name} recorded`, 'ok');
    return ok;
  }, [adapter, newTxn, run, toast]);

  const skipRecurring: Store['skipRecurring'] = useCallback((r) => save('recurring', { ...r, nextDue: nextOccurrence(r.nextDue, r.frequency) }), [save]);

  const payEmi: Store['payEmi'] = useCallback(async (debt, opts = {}) => {
    const d = dbRef.current as DB;
    const { principal } = emiSplit(debt);
    const amount = Math.min(debt.emi, round2(debt.outstanding + (debt.emi - principal)));
    const emiCat = d.categories.find((c) => c.id === 'emi') ?? d.categories.find((c) => c.group === 'debt');
    const t: Transaction = {
      ...newTxn(), date: opts.date ?? today(), type: 'expense', amount, categoryId: emiCat?.id ?? '', accountId: opts.accountId || debt.accountId || d.accounts[0]?.id,
      paymentMethod: 'Net Banking', description: `${debt.name} EMI`, recurring: true, frequency: 'monthly', recurringId: `debt:${debt.id}`, createdAt: now(), updatedAt: now(),
    };
    const chk = spendCheck(d, t.accountId, t.amount);
    if (!chk.ok) { toast(`${debt.name} EMI not recorded: ${chk.message}`, 'err'); return false; }
    const nd: Debt = { ...debt, outstanding: round2(Math.max(0, debt.outstanding - principal)), remainingPayments: Math.max(0, debt.remainingPayments - 1) };
    const ok = await run(
      (x) => ({ ...x, transactions: [...x.transactions, t], debts: x.debts.map((y) => (y.id === debt.id ? nd : y)) }),
      async () => { await adapter.upsert('transactions', [t]); await adapter.upsert('debts', [nd]); },
      'Could not record EMI',
    );
    if (ok) toast(`${debt.name} EMI for ${ym(t.date)} recorded`, 'ok');
    return ok;
  }, [adapter, newTxn, run, toast]);

  const value: Store = {
    db, adapter, loading, loadError, syncing, reload, save, remove, saveSettings, replaceAll, wipe,
    markRecurringPaid, skipRecurring, payEmi, newTxn, toasts, toast, dismissToast,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

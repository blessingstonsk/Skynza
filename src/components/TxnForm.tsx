import { useEffect, useMemo, useState } from 'react';
import type { Frequency, Transaction, TxnType } from '../lib/types';
import { useDB, useStore } from '../data/store';
import { AmountInput, Field, Modal, Segmented, Select, Toggle, useConfirm } from './ui';
import { accountOptions, categoryOptions, childCategories, FREQUENCIES, methodForAccount, PAYMENT_METHODS } from './pickers';
import { parseAmount, inr } from '../lib/money';
import { findDuplicates, suggestCategory } from '../lib/smart';
import { validateTxn } from '../data/schema';
import { balancesById, spendCheck } from '../lib/calc';
import { nextOccurrence, prettyDate } from '../lib/dates';
import { uid } from '../lib/defaults';
import { Avatar } from './Avatar';

export function TxnForm({ txn, onClose }: { txn: Transaction | null; onClose: () => void }) {
  const db = useDB();
  const { save, remove, adapter, toast } = useStore();
  const confirm = useConfirm();
  const isNew = !!txn && !db.transactions.some((t) => t.id === txn.id);
  const [t, setT] = useState<Transaction | null>(txn);
  const [amountStr, setAmountStr] = useState('');
  const [catTouched, setCatTouched] = useState(false);
  const [addTemplate, setAddTemplate] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dupAck, setDupAck] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    setT(txn);
    setAmountStr(txn && txn.amount ? String(txn.amount) : '');
    setCatTouched(!!txn?.categoryId);
    setError(null);
    setDupAck(false);
  }, [txn]);

  const amount = parseAmount(amountStr) ?? 0;
  const set = (p: Partial<Transaction>) => { setT((x) => (x ? { ...x, ...p } : x)); setError(null); setDupAck(false); };

  const suggestion = useMemo(() => (t && t.type !== 'transfer' ? suggestCategory(db, t.description) : null), [db, t?.description, t?.type]);
  // Auto-apply the suggestion until the user picks a category themselves.
  useEffect(() => {
    if (!t || catTouched || !suggestion) return;
    if (suggestion.type !== t.type && t.type !== 'transfer') return;
    if (suggestion.categoryId !== t.categoryId || suggestion.subcategoryId !== t.subcategoryId) set({ categoryId: suggestion.categoryId, subcategoryId: suggestion.subcategoryId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestion, catTouched]);

  const dups = useMemo(() => (t && amount > 0 ? findDuplicates(db, { ...t, amount }) : []), [db, t, amount]);
  // Money leaving an account (expense or transfer-out) must not exceed what that account has.
  const spend = useMemo(() => (t && amount > 0 && t.type !== 'income' ? spendCheck(db, t.accountId, amount, t.id) : null), [db, t, amount]);
  const balances = useMemo(() => balancesById(db), [db]);
  if (!t) return null;

  const subs = t.categoryId ? childCategories(db, t.categoryId) : [];
  const accounts = accountOptions(db, t.accountId, balances);

  const setType = (type: TxnType) => {
    const patch: Partial<Transaction> = { type };
    if (type !== t.type) { patch.categoryId = ''; patch.subcategoryId = ''; setCatTouched(false); }
    if (type === 'transfer' && !t.toAccountId) patch.toAccountId = db.accounts.find((a) => a.id !== t.accountId && !a.archived)?.id ?? '';
    set(patch);
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const final: Transaction = { ...t, amount, description: t.description.trim(), frequency: t.recurring ? (t.frequency || 'monthly') : '', subcategoryId: t.type === 'transfer' ? '' : t.subcategoryId, categoryId: t.type === 'transfer' ? '' : t.categoryId, toAccountId: t.type === 'transfer' ? t.toAccountId : '' };
    const err = amountStr && parseAmount(amountStr) === null ? 'Amount should be a number (e.g. 250 or 110+120).' : validateTxn(final, db);
    if (err) { setError(err); return; }
    if (spend && !spend.ok) return; // the warning with fixes is already shown above the buttons
    if (dups.length && !dupAck) { setDupAck(true); return; }
    const ok = await save('transactions', final);
    if (ok && isNew && final.recurring && addTemplate && !final.recurringId && final.type !== 'transfer') {
      const rid = uid('rc');
      await save('recurring', {
        id: rid, name: final.description || db.categories.find((c) => c.id === final.categoryId)?.name || 'Recurring', type: final.type, amount: final.amount,
        categoryId: final.categoryId, subcategoryId: final.subcategoryId, accountId: final.accountId, paymentMethod: final.paymentMethod,
        frequency: final.frequency as Frequency, nextDue: nextOccurrence(final.date, final.frequency), active: true, notes: '',
      });
      await save('transactions', { ...final, recurringId: rid });
    }
    if (ok) { toast(isNew ? `Saved ${inr(final.amount)}` : 'Transaction updated'); onClose(); }
  };

  const del = async () => {
    if (await confirm.ask({ title: 'Delete transaction?', body: <p>{t.description || 'This transaction'} — {inr(t.amount)} on {prettyDate(t.date, true)}. All totals will update. You can undo right after.</p>, confirm: 'Delete' })) {
      await remove('transactions', t.id, 'Transaction deleted');
      onClose();
    }
  };

  const onReceipt = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) { setError('Receipt must be under 8 MB.'); return; }
    setUploading(true);
    try {
      const b64 = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
      const url = await adapter.uploadReceipt(`${t.date}-${f.name}`, f.type || 'application/octet-stream', b64);
      set({ receiptUrl: url });
    } catch (e) { setError('Upload failed: ' + (e as Error).message); }
    finally { setUploading(false); }
  };

  return (
    <Modal open onClose={onClose} title={isNew ? 'Add transaction' : 'Edit transaction'}
      footer={<>
        {!isNew && <button type="button" className="btn ghost danger-t" onClick={del}>Delete</button>}
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" form="txn-form" className="btn primary" disabled={uploading || (!!spend && !spend.ok)}>{dupAck ? 'Save anyway' : 'Save'}</button>
      </>}>
      <form id="txn-form" className="form" onSubmit={submit} noValidate>
        <Segmented label="Transaction type" value={t.type} onChange={setType} options={[{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }, { value: 'transfer', label: 'Transfer' }]} />
        <div className="grid2">
          <Field label="Amount" hint="You can type 110+120+150">
            <AmountInput value={amountStr} onChange={(v) => { setAmountStr(v); setError(null); setDupAck(false); }} autoFocus={isNew} />
          </Field>
          <Field label="Date"><input type="date" value={t.date} onChange={(e) => set({ date: e.target.value })} required /></Field>
        </div>
        <Field label="Description" hint={suggestion && t.type !== 'transfer' ? <>Suggested: <b>{db.categories.find((c) => c.id === suggestion.categoryId)?.name}{suggestion.subcategoryId ? ` › ${db.categories.find((c) => c.id === suggestion.subcategoryId)?.name}` : ''}</b>{catTouched && suggestion.categoryId !== t.categoryId && <button type="button" className="link" onClick={() => set({ categoryId: suggestion.categoryId, subcategoryId: suggestion.subcategoryId })}>Use</button>}</> : undefined}>
          <input value={t.description} onChange={(e) => set({ description: e.target.value })} placeholder={t.type === 'income' ? 'e.g. Stipend' : t.type === 'transfer' ? 'e.g. ATM withdrawal' : 'e.g. Petrol, Swiggy, Lunch'} maxLength={140} />
        </Field>
        {t.type !== 'transfer' ? (
          <div className="grid2">
            <Field label="Category">
              <Select value={t.categoryId} onChange={(e) => { setCatTouched(true); set({ categoryId: e.target.value, subcategoryId: '' }); }} options={[{ value: '', label: 'Choose…' }, ...categoryOptions(db, t.type, t.categoryId)]} />
            </Field>
            <Field label="Subcategory">
              <Select value={t.subcategoryId} disabled={!subs.length} onChange={(e) => { setCatTouched(true); set({ subcategoryId: e.target.value }); }} options={[{ value: '', label: subs.length ? '—' : 'None' }, ...subs.map((c) => ({ value: c.id, label: c.name }))]} />
            </Field>
          </div>
        ) : null}
        <div className="grid2">
          <Field label={t.type === 'transfer' ? 'From account' : t.type === 'income' ? 'Received in' : 'Paid from'}>
            <Select value={t.accountId} onChange={(e) => { const a = db.accounts.find((x) => x.id === e.target.value); set({ accountId: e.target.value, paymentMethod: t.type === 'transfer' ? t.paymentMethod : methodForAccount(a) }); }} options={accounts} />
          </Field>
          {t.type === 'transfer' ? (
            <Field label="To account" hint={db.accounts.find((a) => a.id === t.toAccountId)?.type === 'credit_card' ? 'Credit-card bill payment — not counted as an expense again' : undefined}>
              <Select value={t.toAccountId} onChange={(e) => set({ toAccountId: e.target.value })} options={[{ value: '', label: 'Choose…' }, ...accounts.filter((a) => a.value !== t.accountId)]} />
            </Field>
          ) : (
            <Field label="Payment method">
              <Select value={t.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value as Transaction['paymentMethod'] })} options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))} />
            </Field>
          )}
        </div>
        {t.type !== 'transfer' && (
          <div className="row wrap gap">
            <Toggle checked={t.recurring} onChange={(v) => set({ recurring: v, frequency: v ? (t.frequency || 'monthly') : '' })} label="Recurring" />
            {t.recurring && <Select aria-label="Frequency" value={t.frequency || 'monthly'} onChange={(e) => set({ frequency: e.target.value as Frequency })} options={FREQUENCIES} />}
            {t.recurring && isNew && !t.recurringId && <label className="check"><input type="checkbox" checked={addTemplate} onChange={(e) => setAddTemplate(e.target.checked)} /> Remind me next time</label>}
          </div>
        )}
        {t.type !== 'transfer' && db.people.length > 0 && (
          <Field label="Person (optional)" hint={t.type === 'income' ? 'Who gave you this money?' : 'Who was this for or paid to?'}>
            <div className="ppl-quick" role="radiogroup" aria-label="Person">
              <button type="button" role="radio" aria-checked={!t.personId} className={`ppl-chip${!t.personId ? ' on' : ''}`} onClick={() => set({ personId: '' })}>Nobody</button>
              {db.people.map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={t.personId === p.id} className={`ppl-chip${t.personId === p.id ? ' on' : ''}`} onClick={() => set({ personId: p.id })}><Avatar person={p} size={22} />{p.name}</button>
              ))}
            </div>
          </Field>
        )}
        <Field label="Notes (optional)"><textarea rows={2} value={t.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={500} /></Field>
        <Field label="Receipt (optional)">
          <div className="row gap wrap">
            <input type="file" accept="image/*,application/pdf" onChange={(e) => onReceipt(e.target.files?.[0])} disabled={uploading} />
            {uploading && <span className="muted">Uploading…</span>}
            {t.receiptUrl && <><a href={t.receiptUrl} target="_blank" rel="noreferrer">View receipt</a><button type="button" className="link" onClick={() => set({ receiptUrl: '' })}>Remove</button></>}
          </div>
        </Field>
        {spend && !spend.ok && (
          <div className="note bad" role="alert">
            <b>Not enough money.</b> {spend.message}
            {spend.alternatives.length > 0 && (
              <div className="row gap wrap" style={{ marginTop: 8 }}>
                {spend.alternatives.slice(0, 3).map(({ account: a, available }) => (
                  <button key={a.id} type="button" className="btn sm" onClick={() => set({ accountId: a.id, paymentMethod: t.type === 'transfer' ? t.paymentMethod : methodForAccount(a) })}>
                    Use {a.name} ({inr(available === Infinity ? 0 : available)})
                  </button>
                ))}
              </div>
            )}
            {db.accounts.find((a) => a.id === t.accountId)?.type === 'cash' && <div className="small" style={{ marginTop: 6 }}>Took cash from an ATM? Record it as a <b>Transfer</b> from Bank to Cash first.</div>}
          </div>
        )}
        {dups.length > 0 && (
          <div className="note warn" role="alert">
            <b>Possible duplicate.</b> {dups.slice(0, 2).map((d) => `${d.description || 'Untitled'} ${inr(d.amount)} on ${prettyDate(d.date)}`).join('; ')}. {dupAck ? 'Press “Save anyway” to keep both.' : ''}
          </div>
        )}
        {error && <div className="note bad" role="alert">{error}</div>}
      </form>
      {confirm.node}
    </Modal>
  );
}

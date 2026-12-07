import { useMemo, useRef, useState } from 'react';
import type { Transaction } from '../lib/types';
import { useDB, useStore } from '../data/store';
import { Modal, Segmented, cx } from './ui';
import { parseQuick, suggestCategory, findDuplicates } from '../lib/smart';
import { addDays, today } from '../lib/dates';
import { inr } from '../lib/money';
import { methodForAccount } from './pickers';
import { balancesById, spendCheck } from '../lib/calc';

/**
 * The fastest way to log spending: type "Petrol 500" (or tap ₹100 + a category) and press Enter.
 * Mirrors writing a line in the old daily sheet.
 */
export function QuickAdd({ open, onClose, onMore }: { open: boolean; onClose: () => void; onMore: (t: Transaction) => void }) {
  const db = useDB();
  const { save, newTxn, toast } = useStore();
  const [text, setText] = useState('');
  const [amountOverride, setAmountOverride] = useState<number | null>(null);
  const [pick, setPick] = useState<{ categoryId: string; subcategoryId: string } | null>(null);
  const [day, setDay] = useState<'today' | 'yesterday'>('today');
  // Start on the account that actually has money (not always Cash).
  const [accountId, setAccountId] = useState<string>(() => {
    const bal = balancesById(db);
    const usable = db.accounts.filter((a) => !a.archived && a.type !== 'credit_card').sort((a, b) => (bal.get(b.id) ?? 0) - (bal.get(a.id) ?? 0));
    return usable[0]?.id ?? db.accounts[0]?.id ?? '';
  });
  const [err, setErr] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const parsed = parseQuick(text);
  const amount = amountOverride ?? parsed.amount ?? 0;
  const suggestion = useMemo(() => suggestCategory(db, parsed.description), [db, parsed.description]);
  const chosen = pick ?? (suggestion && suggestion.type === 'expense' ? suggestion : null);

  // Most-used expense categories in the last 60 days → one-tap chips.
  const chips = useMemo(() => {
    const from = addDays(today(), -60);
    const n = new Map<string, { categoryId: string; subcategoryId: string; c: number; label: string }>();
    for (const t of db.transactions) {
      if (t.type !== 'expense' || t.date < from || !t.categoryId) continue;
      const k = `${t.categoryId}|${t.subcategoryId}`;
      const e = n.get(k) ?? { categoryId: t.categoryId, subcategoryId: t.subcategoryId, c: 0, label: (db.categories.find((c) => c.id === (t.subcategoryId || t.categoryId))?.name ?? '') };
      e.c++; n.set(k, e);
    }
    let list = [...n.values()].sort((a, b) => b.c - a.c).slice(0, 8);
    if (list.length < 6) {
      const defaults: [string, string][] = [['food', 'food-snacks'], ['food', 'food-lunch'], ['food', 'food-tea'], ['transport', 'transport-petrol'], ['transport', 'transport-auto'], ['food', 'food-groceries'], ['shopping', 'shopping-essentials'], ['misc', '']];
      for (const [c, s] of defaults) {
        if (list.length >= 8) break;
        if (list.some((x) => x.categoryId === c && x.subcategoryId === s)) continue;
        const cat = db.categories.find((x) => x.id === (s || c) && !x.archived);
        if (cat) list = [...list, { categoryId: c, subcategoryId: s, c: 0, label: cat.name }];
      }
    }
    return list;
  }, [db]);

  const reset = () => { setText(''); setAmountOverride(null); setPick(null); setErr(''); };
  const build = (): Transaction => {
    const acc = db.accounts.find((a) => a.id === accountId);
    const catLabel = chosen ? db.categories.find((c) => c.id === (chosen.subcategoryId || chosen.categoryId))?.name ?? '' : '';
    return newTxn({
      date: day === 'today' ? today() : addDays(today(), -1), type: 'expense', amount, description: parsed.description || catLabel,
      categoryId: chosen?.categoryId ?? '', subcategoryId: chosen?.subcategoryId ?? '', accountId, paymentMethod: methodForAccount(acc),
    });
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!(amount > 0)) { setErr('Enter an amount, e.g. “Petrol 500” or tap ₹100.'); return; }
    if (!chosen) { setErr('Pick a category below.'); return; }
    const chk = spendCheck(db, accountId, amount);
    if (!chk.ok) {
      const alt = chk.alternatives[0];
      setErr(chk.message + (alt ? ` Tap "${alt.account.name}" above to use it.` : ''));
      return;
    }
    const t = build();
    const ok = await save('transactions', t);
    if (ok) {
      const dup = findDuplicates(db, t).length > 0;
      toast(`${inr(t.amount)} · ${t.description} saved${dup ? ' — looks like a possible duplicate, check Transactions' : ''}`, dup ? 'info' : 'ok');
      reset();
      inputRef.current?.focus();
    }
  };

  const accounts = db.accounts.filter((a) => !a.archived).slice(0, 4);
  const bal = balancesById(db);
  const short = (a: (typeof accounts)[number]) => {
    const b = bal.get(a.id) ?? 0;
    return a.type === 'credit_card' ? a.name : `${a.name} · ₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(b)}`;
  };
  return (
    <Modal open={open} onClose={() => { reset(); onClose(); }} title="Quick add expense">
      <form onSubmit={submit} className="form">
        <div className="qa-input">
          <input ref={inputRef} autoFocus value={text} onChange={(e) => { setText(e.target.value); setAmountOverride(null); setErr(''); }} placeholder="Petrol 500 · Swiggy 350 · Lunch 110+120" aria-label="What and how much" enterKeyHint="done" />
          <span className="qa-amt money" aria-live="polite">{amount > 0 ? inr(amount) : '₹0'}</span>
        </div>
        <div className="chips" aria-label="Amount presets">
          {[20, 50, 100, 200, 500, 1000].map((v) => (
            <button key={v} type="button" className={cx('chip', amount === v && 'on')} onClick={() => { setAmountOverride(v); setErr(''); }}>₹{v}</button>
          ))}
        </div>
        <div className="chips" aria-label="Category">
          {chosen && !chips.some((c) => c.categoryId === chosen.categoryId && c.subcategoryId === chosen.subcategoryId) && (
            <button type="button" className="chip on">✨ {db.categories.find((c) => c.id === (chosen.subcategoryId || chosen.categoryId))?.name}</button>
          )}
          {chips.map((c) => {
            const on = chosen?.categoryId === c.categoryId && chosen?.subcategoryId === c.subcategoryId;
            return <button key={c.categoryId + c.subcategoryId} type="button" className={cx('chip', on && 'on')} aria-pressed={on} onClick={() => { setPick({ categoryId: c.categoryId, subcategoryId: c.subcategoryId }); setErr(''); }}>{db.categories.find((x) => x.id === c.categoryId)?.icon} {c.label}</button>;
          })}
        </div>
        <div className="row wrap gap between">
          <Segmented size="sm" label="Account" value={accountId} onChange={setAccountId} options={accounts.map((a) => ({ value: a.id, label: short(a) }))} />
          <Segmented size="sm" label="Day" value={day} onChange={setDay} options={[{ value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }]} />
        </div>
        {err && <div className="note bad" role="alert">{err}</div>}
        <div className="row gap">
          <button type="button" className="btn ghost" onClick={() => { const t = build(); reset(); onMore(t); }}>More options</button>
          <span className="spacer" />
          <button type="submit" className="btn primary">Add {amount > 0 ? inr(amount) : ''}</button>
        </div>
      </form>
    </Modal>
  );
}

import { useMemo, useState } from 'react';
import { useDB, useStore } from '../data/store';
import type { Recurring } from '../lib/types';
import { indexDB, upcoming } from '../lib/calc';
import { monthlyEquivalent } from '../lib/smart';
import { findSubscriptions } from '../lib/extras';
import { inr, parseAmount, round2 } from '../lib/money';
import { prettyDate, today, daysBetween } from '../lib/dates';
import { AmountInput, Card, Empty, Field, Modal, Money, Segmented, Select, Stat, Toggle, useConfirm, cx } from '../components/ui';
import { accountOptions, categoryOptions, childCategories, FREQUENCIES, methodForAccount, PAYMENT_METHODS } from '../components/pickers';
import { uid } from '../lib/defaults';

const PRESETS: [string, string, string][] = [['Rent', 'rent', ''], ['EMI', 'emi', ''], ['Mobile recharge', 'recharge', ''], ['Internet', 'internet', ''], ['Subscription', 'subscriptions', ''], ['Family support', 'family', 'family-parents'], ['Insurance', 'misc', ''], ['Electricity', 'electricity', '']];

export default function RecurringPage() {
  const db = useDB();
  const { markRecurringPaid, skipRecurring } = useStore();
  const idx = useMemo(() => indexDB(db), [db]);
  const [edit, setEdit] = useState<Recurring | null>(null);
  const [paying, setPaying] = useState<Recurring | null>(null);
  const up = useMemo(() => upcoming(db, 30), [db]);
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('skynza-subs-hidden') || '[]'); } catch { return []; } });
  const found = useMemo(() => findSubscriptions(db).filter((f) => !hidden.includes(f.key)), [db, hidden]);
  const hide = (k: string) => { const n = [...hidden, k]; setHidden(n); try { localStorage.setItem('skynza-subs-hidden', JSON.stringify(n)); } catch { /* private mode */ } };
  const active = db.recurring.filter((r) => r.active).sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  const inactive = db.recurring.filter((r) => !r.active);
  const monthlyOut = active.filter((r) => r.type === 'expense').reduce((a, r) => a + monthlyEquivalent(r.amount, r.frequency), 0);
  const monthlyIn = active.filter((r) => r.type === 'income').reduce((a, r) => a + monthlyEquivalent(r.amount, r.frequency), 0);
  const blank = (p: Partial<Recurring> = {}): Recurring => ({ id: uid('rc'), name: '', type: 'expense', amount: 0, categoryId: '', subcategoryId: '', accountId: db.accounts.find((a) => !a.archived)?.id ?? '', paymentMethod: 'UPI', frequency: 'monthly', nextDue: today(), active: true, notes: '', ...p });

  const row = (r: Recurring) => {
    const d = daysBetween(today(), r.nextDue);
    return (
      <li key={r.id} className={cx('rec-row', !r.active && 'archived')}>
        <span className="acc-i" aria-hidden>{idx.cat.get(r.categoryId)?.icon ?? '↻'}</span>
        <span className="acc-m">
          <b>{r.name}</b>
          <span className="muted small">{FREQUENCIES.find((f) => f.value === r.frequency)?.label} · {idx.cat.get(r.categoryId)?.name ?? '—'} · {idx.acc.get(r.accountId)?.name ?? '—'}</span>
        </span>
        <span className="rec-due">
          <Money v={r.amount} className={cx(r.type === 'income' && 't-pos')} />
          {r.active && <span className={cx('due small', d < 0 && 'over', d >= 0 && d <= 3 && 'soon')}>{d < 0 ? `Overdue ${-d}d` : prettyDate(r.nextDue)}</span>}
        </span>
        <span className="acc-x">
          {r.active && <button className="btn sm" onClick={() => setPaying(r)}>{r.type === 'income' ? 'Received' : 'Mark paid'}</button>}
          {r.active && <button className="btn sm ghost" onClick={() => skipRecurring(r)} title="Skip this occurrence">Skip</button>}
          <button className="btn sm ghost" onClick={() => setEdit(r)}>Edit</button>
        </span>
      </li>
    );
  };

  return (
    <div className="stack-l">
      <div className="kpis">
        <Stat label="Recurring expenses / month" value={<Money v={Math.round(monthlyOut)} />} icon="↻" />
        <Stat label="Recurring income / month" value={<Money v={Math.round(monthlyIn)} />} icon="💼" tone="pos" />
        <Stat label="Due in next 30 days" value={<Money v={up.filter((u) => u.type === 'expense' && u.kind === 'recurring').reduce((a, u) => a + u.amount, 0)} />} sub={`${up.filter((u) => u.kind === 'recurring').length} payments`} />
      </div>
      <div className="row gap wrap">
        <button className="btn primary" onClick={() => setEdit(blank())}>＋ Add recurring payment</button>
        {PRESETS.filter(([n]) => !db.recurring.some((r) => r.name.toLowerCase() === n.toLowerCase())).slice(0, 5).map(([n, c, s]) => (
          <button key={n} className="chip" onClick={() => setEdit(blank({ name: n, categoryId: db.categories.some((x) => x.id === c) ? c : '', subcategoryId: s }))}>＋ {n}</button>
        ))}
      </div>
      {found.length > 0 && (
        <Card title="🔎 Found repeat payments" className="subs-found">
          <p className="muted small">These look like monthly bills or subscriptions you pay but haven't set up here. Track them to get reminders and see them in your forecast.</p>
          <ul className="acc-list">
            {found.map((f) => (
              <li key={f.key} className="rec-row">
                <span className="acc-i" aria-hidden>{idx.cat.get(f.categoryId)?.icon ?? '🔁'}</span>
                <span className="acc-m"><b>{f.name}</b><span className="muted small">Paid {f.times} months in a row · last {prettyDate(f.lastDate)} · next around {prettyDate(f.nextDue)}</span></span>
                <span className="rec-due"><Money v={f.amount} /><span className="muted small">/ month</span></span>
                <span className="acc-x">
                  <button className="btn sm primary" onClick={() => setEdit(blank({ name: f.name, amount: f.amount, categoryId: f.categoryId, subcategoryId: f.subcategoryId, accountId: f.accountId, paymentMethod: f.paymentMethod, nextDue: f.nextDue }))}>Track it</button>
                  <button className="btn sm ghost" onClick={() => hide(f.key)}>Not a bill</button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="Active">
        {active.length === 0 ? <Empty icon="↻" title="No recurring payments yet">Add rent, EMIs, subscriptions, recharge and family transfers. They'll show up on the dashboard before they're due.</Empty> : <ul className="acc-list">{active.map(row)}</ul>}
      </Card>
      {inactive.length > 0 && <Card title="Paused"><ul className="acc-list">{inactive.map(row)}</ul></Card>}
      {edit && <RecurringEditor rec={edit} onClose={() => setEdit(null)} />}
      {paying && <PayDialog r={paying} onClose={() => setPaying(null)} onPay={async (date, amount) => { await markRecurringPaid(paying, { date, amount }); setPaying(null); }} />}
    </div>
  );
}

function PayDialog({ r, onClose, onPay }: { r: Recurring; onClose: () => void; onPay: (date: string, amount: number) => void }) {
  const [date, setDate] = useState(r.nextDue <= today() ? r.nextDue : today());
  const [amt, setAmt] = useState(String(r.amount));
  const v = parseAmount(amt);
  return (
    <Modal open onClose={onClose} title={`${r.name} — ${r.type === 'income' ? 'received' : 'paid'}`} footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!v || v <= 0} onClick={() => v && onPay(date, v)}>Record {v ? inr(v) : ''}</button></>}>
      <div className="form grid2">
        <Field label="Amount"><AmountInput value={amt} onChange={setAmt} autoFocus /></Field>
        <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <p className="muted small">Adds a transaction and moves the next due date forward.</p>
    </Modal>
  );
}

function RecurringEditor({ rec, onClose }: { rec: Recurring; onClose: () => void }) {
  const db = useDB();
  const { save, remove, toast } = useStore();
  const confirm = useConfirm();
  const isNew = !db.recurring.some((r) => r.id === rec.id);
  const [r, setR] = useState(rec);
  const [amt, setAmt] = useState(rec.amount ? String(rec.amount) : '');
  const [err, setErr] = useState('');
  const subs = r.categoryId ? childCategories(db, r.categoryId) : [];
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = parseAmount(amt);
    if (!r.name.trim()) return setErr('Name is required.');
    if (!v || v <= 0) return setErr('Enter an amount greater than 0.');
    if (!r.categoryId) return setErr('Choose a category.');
    if (!r.nextDue) return setErr('Choose the next due date.');
    if (await save('recurring', { ...r, name: r.name.trim(), amount: round2(v) })) { toast(isNew ? 'Recurring payment added' : 'Saved'); onClose(); }
  };
  const del = async () => {
    if (await confirm.ask({ title: `Delete ${r.name}?`, body: <p>Past transactions stay. Only the reminder is removed. Tip: you can pause it instead.</p>, confirm: 'Delete' })) { await remove('recurring', r.id, 'Recurring payment deleted'); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? 'Add recurring payment' : `Edit ${rec.name}`}
      footer={<>{!isNew && <button className="btn ghost danger-t" onClick={del}>Delete</button>}<span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" type="submit" form="rec-form">Save</button></>}>
      <form id="rec-form" className="form" onSubmit={submit}>
        <Segmented label="Type" value={r.type} onChange={(type) => setR({ ...r, type, categoryId: '', subcategoryId: '' })} options={[{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }]} />
        <div className="grid2">
          <Field label="Name"><input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder="e.g. Rent, Netflix, Bike EMI" autoFocus maxLength={60} /></Field>
          <Field label="Amount"><AmountInput value={amt} onChange={setAmt} /></Field>
        </div>
        <div className="grid2">
          <Field label="Category"><Select value={r.categoryId} onChange={(e) => setR({ ...r, categoryId: e.target.value, subcategoryId: '' })} options={[{ value: '', label: 'Choose…' }, ...categoryOptions(db, r.type, r.categoryId)]} /></Field>
          <Field label="Subcategory"><Select value={r.subcategoryId} disabled={!subs.length} onChange={(e) => setR({ ...r, subcategoryId: e.target.value })} options={[{ value: '', label: subs.length ? '—' : 'None' }, ...subs.map((c) => ({ value: c.id, label: c.name }))]} /></Field>
        </div>
        <div className="grid2">
          <Field label="Frequency"><Select value={r.frequency} onChange={(e) => setR({ ...r, frequency: e.target.value as Recurring['frequency'] })} options={FREQUENCIES} /></Field>
          <Field label="Next due date"><input type="date" value={r.nextDue} onChange={(e) => setR({ ...r, nextDue: e.target.value })} /></Field>
        </div>
        <div className="grid2">
          <Field label="Account"><Select value={r.accountId} onChange={(e) => setR({ ...r, accountId: e.target.value, paymentMethod: methodForAccount(db.accounts.find((a) => a.id === e.target.value)) })} options={accountOptions(db, r.accountId)} /></Field>
          <Field label="Payment method"><Select value={r.paymentMethod} onChange={(e) => setR({ ...r, paymentMethod: e.target.value as Recurring['paymentMethod'] })} options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))} /></Field>
        </div>
        <Toggle checked={r.active} onChange={(active) => setR({ ...r, active })} label="Active" hint="Paused payments don't appear in upcoming bills or forecasts" />
        <Field label="Notes"><input value={r.notes} onChange={(e) => setR({ ...r, notes: e.target.value })} maxLength={200} /></Field>
        {err && <div className="note bad" role="alert">{err}</div>}
      </form>
      {confirm.node}
    </Modal>
  );
}

import { useMemo, useState } from 'react';
import { useDB, useStore } from '../data/store';
import type { Debt } from '../lib/types';
import { debtSummary, emiSplit, paidDebtThisMonth } from '../lib/calc';
import { inr, parseAmount, pctStr, round2 } from '../lib/money';
import { addMonths, currentYm, dayInMonth, prettyDate } from '../lib/dates';
import { AmountInput, Card, Empty, Field, Modal, Money, Progress, Select, Stat, Toggle, useConfirm } from '../components/ui';
import { accountOptions } from '../components/pickers';
import { uid } from '../lib/defaults';

export default function DebtPage() {
  const db = useDB();
  const { payEmi } = useStore();
  const [edit, setEdit] = useState<Debt | null>(null);
  const sum = useMemo(() => debtSummary(db.debts), [db.debts]);
  const list = db.debts.filter((d) => d.active);
  const blank = (): Debt => ({ id: uid('db'), name: '', lender: '', totalAmount: 0, outstanding: 0, emi: 0, interestRate: 0, dueDay: 5, remainingPayments: 0, accountId: db.accounts.find((a) => a.type === 'bank')?.id ?? db.accounts[0]?.id ?? '', active: true });

  return (
    <div className="stack-l">
      <div className="kpis">
        <Stat label="Total outstanding" value={<Money v={sum.outstanding} />} icon="⊖" tone={sum.outstanding > 0 ? 'warn' : ''} />
        <Stat label="Monthly EMI burden" value={<Money v={sum.monthlyEmi} />} icon="🏦" />
        <Stat label="Remaining EMIs" value={sum.remainingEmis} icon="#" />
        <Stat label="Paid off" value={pctStr(sum.progress)} sub={sum.total ? `of ${inr(sum.total)}` : undefined} tone="pos" />
      </div>
      {sum.total > 0 && <Card><Progress value={sum.progress} level="good" label="Debt reduction progress" /><p className="muted small">Debt reduction progress across all active loans.</p></Card>}
      <div className="row gap"><button className="btn primary" onClick={() => setEdit(blank())}>＋ Add loan / EMI</button></div>
      {list.length === 0 ? <Card><Empty icon="🏦" title="No loans or EMIs">Optional — add a phone EMI, bike loan or education loan to track what's left and when it ends.</Empty></Card> : (
        <div className="cards-grid">
          {list.map((d) => {
            const prog = d.totalAmount > 0 ? ((d.totalAmount - d.outstanding) / d.totalAmount) * 100 : 0;
            const split = emiSplit(d);
            const paid = paidDebtThisMonth(db, d, currentYm());
            const endDate = d.remainingPayments > 0 ? addMonths(dayInMonth(currentYm(), d.dueDay || 1), d.remainingPayments - (paid ? 0 : 1)) : '';
            return (
              <Card key={d.id} title={<>🏦 {d.name}</>} action={<button className="btn sm ghost" onClick={() => setEdit(d)}>Edit</button>}>
                <div className="row between"><Money v={d.outstanding} className="big" /><span className="muted small">outstanding of {inr(d.totalAmount)}</span></div>
                <Progress value={prog} level="good" label={`${d.name} repaid`} />
                <dl className="kv small">
                  <dt>Monthly EMI</dt><dd className="money">{inr(d.emi)}</dd>
                  <dt>Interest rate</dt><dd>{d.interestRate}% p.a.</dd>
                  <dt>Next EMI split</dt><dd>{inr(split.principal)} principal + {inr(split.interest)} interest</dd>
                  <dt>Due</dt><dd>{d.dueDay ? `${d.dueDay}${['st', 'nd', 'rd'][((d.dueDay + 90) % 100 - 10) % 10 - 1] ?? 'th'} of every month` : '—'}</dd>
                  <dt>EMIs remaining</dt><dd>{d.remainingPayments}{endDate ? ` · ends ${prettyDate(endDate, true)}` : ''}</dd>
                  {d.lender && <><dt>Lender</dt><dd>{d.lender}</dd></>}
                </dl>
                <div className="row gap">
                  {paid ? <span className="note good">✓ EMI paid this month</span> : <button className="btn sm primary" disabled={d.outstanding <= 0} onClick={() => payEmi(d)}>Record EMI paid</button>}
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {db.debts.some((d) => !d.active) && (
        <Card title="Closed loans"><ul className="acc-list">{db.debts.filter((d) => !d.active).map((d) => <li key={d.id}><span className="acc-m"><b>{d.name}</b><span className="muted small">{inr(d.totalAmount)}</span></span><button className="btn sm ghost" onClick={() => setEdit(d)}>Edit</button></li>)}</ul></Card>
      )}
      {edit && <DebtEditor debt={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function DebtEditor({ debt, onClose }: { debt: Debt; onClose: () => void }) {
  const db = useDB();
  const { save, remove, toast } = useStore();
  const confirm = useConfirm();
  const isNew = !db.debts.some((d) => d.id === debt.id);
  const [d, setD] = useState(debt);
  const [total, setTotal] = useState(debt.totalAmount ? String(debt.totalAmount) : '');
  const [out, setOut] = useState(debt.outstanding ? String(debt.outstanding) : '');
  const [emi, setEmi] = useState(debt.emi ? String(debt.emi) : '');
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = parseAmount(total), o = out.trim() ? parseAmount(out) : t, m = parseAmount(emi);
    if (!d.name.trim()) return setErr('Name is required.');
    if (!t || t <= 0) return setErr('Total amount must be greater than 0.');
    if (o === null || o < 0 || o > t) return setErr('Outstanding must be between 0 and the total.');
    if (!m || m <= 0) return setErr('Monthly EMI must be greater than 0.');
    const remaining = d.remainingPayments > 0 ? d.remainingPayments : Math.ceil(o / m);
    if (await save('debts', { ...d, name: d.name.trim(), totalAmount: round2(t), outstanding: round2(o), emi: round2(m), remainingPayments: remaining })) { toast('Loan saved'); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? 'Add loan / EMI' : `Edit ${debt.name}`}
      footer={<>{!isNew && <button className="btn ghost danger-t" onClick={async () => { if (await confirm.ask({ title: `Delete ${d.name}?`, body: <p>Removes the loan tracker. EMI transactions already recorded stay in your history.</p>, confirm: 'Delete' })) { await remove('debts', d.id, 'Loan deleted'); onClose(); } }}>Delete</button>}<span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" type="submit" form="debt-form">Save</button></>}>
      <form id="debt-form" className="form" onSubmit={submit}>
        <div className="grid2">
          <Field label="Loan / EMI name"><input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="e.g. Phone EMI" autoFocus maxLength={50} /></Field>
          <Field label="Lender (optional)"><input value={d.lender} onChange={(e) => setD({ ...d, lender: e.target.value })} maxLength={50} /></Field>
        </div>
        <div className="grid2">
          <Field label="Total loan amount"><AmountInput value={total} onChange={setTotal} /></Field>
          <Field label="Outstanding now" hint="Defaults to the total"><AmountInput value={out} onChange={setOut} /></Field>
        </div>
        <div className="grid2">
          <Field label="Monthly EMI"><AmountInput value={emi} onChange={setEmi} /></Field>
          <Field label="Interest rate (% per year)"><input type="number" min={0} max={60} step={0.01} value={d.interestRate || ''} onChange={(e) => setD({ ...d, interestRate: Number(e.target.value) })} /></Field>
        </div>
        <div className="grid2">
          <Field label="Due day of month"><input type="number" min={1} max={31} value={d.dueDay || ''} onChange={(e) => setD({ ...d, dueDay: Number(e.target.value) })} /></Field>
          <Field label="Remaining EMIs" hint="Leave 0 to estimate from outstanding ÷ EMI"><input type="number" min={0} max={600} value={d.remainingPayments || ''} onChange={(e) => setD({ ...d, remainingPayments: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Paid from account"><Select value={d.accountId} onChange={(e) => setD({ ...d, accountId: e.target.value })} options={accountOptions(db, d.accountId)} /></Field>
        <Toggle checked={d.active} onChange={(active) => setD({ ...d, active })} label="Active" hint="Turn off when the loan is closed" />
        {err && <div className="note bad" role="alert">{err}</div>}
        <p className="muted small">Recording an EMI adds an expense under EMI and reduces the outstanding by the principal part.</p>
      </form>
      {confirm.node}
    </Modal>
  );
}

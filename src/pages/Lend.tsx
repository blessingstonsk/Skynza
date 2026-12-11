import { useMemo, useState } from 'react';
import { useDB, useStore } from '../data/store';
import type { DB, IOU } from '../lib/types';
import { iouLeft, iouMoneyOut, iouSummary, iouTransaction, LOAN_CATS } from '../lib/extras';
import { balancesById, spendCheck } from '../lib/calc';
import { methodForAccount } from '../components/pickers';
import { inr, parseAmount, round2 } from '../lib/money';
import { daysBetween, prettyDate, today } from '../lib/dates';
import { AmountInput, Card, Empty, Field, Modal, Money, Progress, Segmented, Stat, useConfirm, cx } from '../components/ui';
import { uid } from '../lib/defaults';

export default function Lend() {
  const db = useDB();
  const { save } = useStore();
  const [edit, setEdit] = useState<IOU | null>(null);
  const [pay, setPay] = useState<IOU | null>(null);
  const [show, setShow] = useState<'open' | 'settled'>('open');
  const s = useMemo(() => iouSummary(db), [db]);
  const settled = db.ious.filter((o) => o.settled || iouLeft(o) <= 0).sort((a, b) => b.date.localeCompare(a.date));
  const blank = (direction: IOU['direction']): IOU => ({ id: uid('io'), person: '', direction, amount: 0, repaid: 0, date: today(), dueDate: '', note: '', settled: false });

  const row = (o: IOU) => {
    const left = iouLeft(o);
    const d = o.dueDate ? daysBetween(today(), o.dueDate) : null;
    const lent = o.direction === 'lent';
    return (
      <li key={o.id} className={cx('rec-row iou-row', o.settled && 'archived')}>
        <span className={cx('iou-av', lent ? 'lent' : 'borrowed')} aria-hidden>{o.person.trim().charAt(0).toUpperCase() || '?'}</span>
        <span className="acc-m">
          <b>{o.person}</b>
          <span className="muted small">{lent ? 'Owes you' : 'You owe'} · since {prettyDate(o.date, true)}{o.note ? ` · ${o.note}` : ''}</span>
          {o.repaid > 0 && !o.settled && <Progress value={(o.repaid / o.amount) * 100} level="good" thin label={`${o.person} repaid`} />}
        </span>
        <span className="rec-due">
          <Money v={o.settled ? o.amount : left} className={cx(lent ? 't-pos' : 't-neg')} />
          {!o.settled && o.repaid > 0 && <span className="muted small">of {inr(o.amount)}</span>}
          {!o.settled && d !== null && <span className={cx('due small', d < 0 && 'over', d >= 0 && d <= 3 && 'soon')}>{d < 0 ? `Overdue ${-d}d` : `Due ${prettyDate(o.dueDate)}`}</span>}
          {o.settled && <span className="muted small">Settled ✓</span>}
        </span>
        <span className="acc-x">
          {!o.settled && <button className="btn sm" onClick={() => setPay(o)}>{lent ? 'Got paid' : 'Paid back'}</button>}
          {o.settled && <button className="btn sm ghost" onClick={() => save('ious', { ...o, settled: false })}>Reopen</button>}
          <button className="btn sm ghost" onClick={() => setEdit(o)}>Edit</button>
        </span>
      </li>
    );
  };

  return (
    <div className="stack-l">
      <div className="kpis">
        <Stat label="Others owe you" value={<Money v={s.owedToMe} animate />} tone="pos" icon="🤝" sub={`${s.open.filter((o) => o.direction === 'lent').length} open`} />
        <Stat label="You owe others" value={<Money v={s.iOwe} animate />} tone={s.iOwe > 0 ? 'neg' : ''} icon="🙏" sub={`${s.open.filter((o) => o.direction === 'borrowed').length} open`} />
        <Stat label="Net" value={<Money v={s.owedToMe - s.iOwe} sign animate />} tone={s.owedToMe - s.iOwe >= 0 ? 'pos' : 'neg'} sub={s.overdue.length ? `${s.overdue.length} overdue` : 'Nothing overdue'} />
      </div>
      <div className="row gap wrap">
        <button className="btn primary" onClick={() => setEdit(blank('lent'))}>＋ I lent money</button>
        <button className="btn" onClick={() => setEdit(blank('borrowed'))}>＋ I borrowed money</button>
      </div>

      {s.people.length > 1 && (
        <Card title="By person">
          <ul className="people">
            {s.people.map((p) => (
              <li key={p.person}><span className={cx('iou-av sm', p.net > 0 ? 'lent' : 'borrowed')} aria-hidden>{p.person.charAt(0).toUpperCase()}</span><span className="ell">{p.person}</span><span className="muted small">{p.net > 0 ? 'owes you' : 'you owe'}</span><b className={cx('money', p.net > 0 ? 't-pos' : 't-neg')}>{inr(Math.abs(p.net))}</b></li>
            ))}
          </ul>
        </Card>
      )}

      <Card title={<Segmented size="sm" label="Show" value={show} onChange={setShow} options={[{ value: 'open', label: `Open (${s.open.length})` }, { value: 'settled', label: `Settled (${settled.length})` }]} />}>
        {(show === 'open' ? s.open : settled).length === 0 ? (
          <Empty icon="🤝" title={show === 'open' ? 'Nobody owes anybody' : 'Nothing settled yet'}>
            {show === 'open' && 'Lent ₹500 to a friend or borrowed for a trip? Note it here so you never forget who owes whom.'}
          </Empty>
        ) : <ul className="acc-list">{(show === 'open' ? s.open : settled).map(row)}</ul>}
      </Card>
      <p className="muted small">Money you lend, borrow or pay back is recorded in the account you pick (UPI, Cash…), so your Dashboard balances stay right.</p>

      {edit && <IouEditor iou={edit} onClose={() => setEdit(null)} />}
      {pay && <Repay iou={pay} onClose={() => setPay(null)} />}
    </div>
  );
}

const ACC_ICON: Record<string, string> = { bank: '🏦', upi: '📲', cash: '💵', debit_card: '💳', wallet: '👛', other: '🗃️' };

/** Accounts money can come from / go to (no credit cards). */
const payAccounts = (db: DB) => db.accounts.filter((a) => !a.archived && a.type !== 'credit_card').sort((a, b) => a.sort - b.sort);

/** Best default: for money out, the account with the most money; for money in, UPI/bank. */
function defaultAccount(db: DB, out: boolean, amount: number) {
  const list = payAccounts(db);
  const bal = balancesById(db);
  if (out) return [...list].filter((a) => spendCheck(db, a.id, amount).ok).sort((a, b) => (bal.get(b.id) ?? 0) - (bal.get(a.id) ?? 0))[0]?.id ?? list[0]?.id ?? '';
  return (list.find((a) => a.type === 'upi' || a.type === 'bank') ?? list[0])?.id ?? '';
}

/** "Paid with UPI / Cash" picker showing each account's balance; accounts without enough money are disabled for payments. */
function AccountChoice({ value, onChange, out, amount, allowNone }: { value: string; onChange: (id: string) => void; out: boolean; amount: number; allowNone?: boolean }) {
  const db = useDB();
  const bal = balancesById(db);
  return (
    <div className="pay-pick" role="radiogroup" aria-label={out ? 'Paid from' : 'Received in'}>
      {payAccounts(db).map((a) => {
        const short = out && amount > 0 && !spendCheck(db, a.id, amount).ok;
        return (
          <button key={a.id} type="button" role="radio" aria-checked={value === a.id} disabled={short} className={cx('pay-opt', value === a.id && 'on')} onClick={() => onChange(a.id)}>
            <span className="pay-ic" aria-hidden>{ACC_ICON[a.type] ?? '🗃️'}</span>
            <b>{methodForAccount(a) === 'Cash' ? 'Cash' : a.name}</b>
            <span className="small muted">{short ? 'Not enough' : inr(bal.get(a.id) ?? 0)}</span>
          </button>
        );
      })}
      {allowNone && (
        <button type="button" role="radio" aria-checked={value === ''} className={cx('pay-opt', value === '' && 'on')} onClick={() => onChange('')}>
          <span className="pay-ic" aria-hidden>✋</span><b>Don't record</b><span className="small muted">Balance unchanged</span>
        </button>
      )}
    </div>
  );
}

/** Saves the money movement as a transaction (creating the Lend & Borrow category the first time). */
function useRecordIouMoney() {
  const { save, newTxn } = useStore();
  return async (db: DB, iou: IOU, stage: 'start' | 'repay', amount: number, accountId: string, date?: string) => {
    const acc = db.accounts.find((a) => a.id === accountId);
    if (!acc) return true;
    const out = iouMoneyOut(iou, stage);
    const cat = LOAN_CATS[out ? 'out' : 'in'];
    if (!db.categories.some((c) => c.id === cat.id) && !(await save('categories', cat))) return false;
    return save('transactions', newTxn(iouTransaction(iou, stage, amount, acc.id, methodForAccount(acc), date)));
  };
}

function Repay({ iou, onClose }: { iou: IOU; onClose: () => void }) {
  const db = useDB();
  const { save, toast } = useStore();
  const record = useRecordIouMoney();
  const left = iouLeft(iou);
  const [v, setV] = useState(String(left));
  const a = parseAmount(v);
  const lent = iou.direction === 'lent';
  const out = iouMoneyOut(iou, 'repay');
  const [acc, setAcc] = useState(() => defaultAccount(db, out, left));
  const [busy, setBusy] = useState(false);
  const chk = out && a ? spendCheck(db, acc, a) : null;
  const ok = !!a && a > 0 && a <= left + 0.001 && !!acc && (!chk || chk.ok);
  const accName = db.accounts.find((x) => x.id === acc)?.name ?? '';
  const submit = async () => {
    if (!a || !ok || busy) return;
    setBusy(true);
    const repaid = round2(iou.repaid + a);
    const done = repaid >= iou.amount - 0.001;
    // Money first (so balances on the Dashboard change), then the Lend & Borrow entry.
    if (await record(db, iou, 'repay', a, acc) && await save('ious', { ...iou, repaid, settled: done })) {
      toast(`${done ? `🎉 All settled with ${iou.person}` : `${inr(a)} recorded · ${inr(round2(iou.amount - repaid))} left`} · ${accName} ${out ? '−' : '+'}${inr(a)}`);
      onClose();
    }
    setBusy(false);
  };
  return (
    <Modal open onClose={onClose} title={lent ? `${iou.person} paid you back` : `You paid ${iou.person} back`}
      footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok || busy} onClick={submit}>{busy ? 'Saving…' : out ? `Pay ${a ? inr(a) : ''}` : `Received ${a ? inr(a) : ''}`}</button></>}>
      <div className="form">
        <Field label="Amount" hint={`${inr(left)} left of ${inr(iou.amount)}`} error={a && a > left + 0.001 ? `That's more than the ${inr(left)} left.` : null}><AmountInput value={v} onChange={setV} autoFocus /></Field>
        <div className="row gap wrap">
          <button type="button" className="chip" onClick={() => setV(String(left))}>Full {inr(left)}</button>
          {left >= 2 && <button type="button" className="chip" onClick={() => setV(String(round2(left / 2)))}>Half</button>}
        </div>
        <Field label={out ? 'How did you pay?' : 'How did you receive it?'} error={chk && !chk.ok ? chk.message : null}>
          <AccountChoice value={acc} onChange={setAcc} out={out} amount={a ?? 0} />
        </Field>
        <p className="muted small">{out ? `${inr(a ?? 0)} will be taken out of ${accName || 'this account'} and shown on your Dashboard.` : `${inr(a ?? 0)} will be added to ${accName || 'this account'} and shown on your Dashboard.`}</p>
      </div>
    </Modal>
  );
}

function IouEditor({ iou, onClose }: { iou: IOU; onClose: () => void }) {
  const db = useDB();
  const { save, remove, toast } = useStore();
  const confirm = useConfirm();
  const isNew = !db.ious.some((o) => o.id === iou.id);
  const [o, setO] = useState(iou);
  const [amount, setAmount] = useState(iou.amount ? String(iou.amount) : '');
  const [err, setErr] = useState('');
  const names = useMemo(() => [...new Set(db.ious.map((x) => x.person.trim()).filter(Boolean))], [db.ious]);
  const record = useRecordIouMoney();
  const startOut = o.direction === 'lent';
  const amt0 = parseAmount(amount) ?? 0;
  const [acc, setAcc] = useState(() => defaultAccount(db, iou.direction === 'lent', 0));
  const chk = isNew && acc && startOut && amt0 > 0 ? spendCheck(db, acc, amt0) : null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const a = parseAmount(amount);
    if (!o.person.trim()) return setErr('Who is it with?');
    if (!a || a <= 0) return setErr('Amount must be greater than 0.');
    if (a < o.repaid) return setErr(`${inr(o.repaid)} is already repaid — the amount can't be less.`);
    if (o.dueDate && o.dueDate < o.date) return setErr('The due date is before the date it was given.');
    const amt = round2(a);
    if (chk && !chk.ok) return setErr(chk.message);
    const rec = { ...o, person: o.person.trim(), note: o.note.trim(), amount: amt, settled: o.settled || o.repaid >= amt };
    if (isNew && acc && !(await record(db, rec, 'start', amt, acc, o.date <= today() ? o.date : today()))) return;
    if (await save('ious', rec)) { toast(isNew && acc ? `Saved · ${db.accounts.find((x) => x.id === acc)?.name} ${startOut ? '−' : '+'}${inr(amt)}` : 'Saved'); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? (o.direction === 'lent' ? 'I lent money' : 'I borrowed money') : `Edit · ${iou.person}`}
      footer={<>{!isNew && <button className="btn ghost danger-t" onClick={async () => { if (await confirm.ask({ title: `Delete this entry with ${o.person}?`, body: <p>It will be removed from Lend & Borrow.</p>, confirm: 'Delete' })) { await remove('ious', o.id, 'Entry deleted'); onClose(); } }}>Delete</button>}<span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" type="submit" form="iou-form">Save</button></>}>
      <form id="iou-form" className="form" onSubmit={submit}>
        <Segmented label="Direction" value={o.direction} onChange={(direction) => setO({ ...o, direction })} options={[{ value: 'lent', label: '🤝 I lent (they owe me)' }, { value: 'borrowed', label: '🙏 I borrowed (I owe)' }]} />
        <div className="grid2">
          <Field label="Person"><input value={o.person} onChange={(e) => setO({ ...o, person: e.target.value })} autoFocus maxLength={40} list="iou-people" placeholder="e.g. Ravi" /></Field>
          <Field label="Amount"><AmountInput value={amount} onChange={setAmount} /></Field>
        </div>
        <datalist id="iou-people">{names.map((n) => <option key={n} value={n} />)}</datalist>
        <div className="grid2">
          <Field label="Date"><input type="date" value={o.date} onChange={(e) => setO({ ...o, date: e.target.value })} /></Field>
          <Field label="Pay back by (optional)"><input type="date" value={o.dueDate} min={o.date} onChange={(e) => setO({ ...o, dueDate: e.target.value })} /></Field>
        </div>
        {isNew && (
          <Field label={startOut ? 'Paid from' : 'Received in'} hint="Updates that balance on your Dashboard. Pick “Don't record” if the money didn't go through your accounts." error={chk && !chk.ok ? chk.message : null}>
            <AccountChoice value={acc} onChange={setAcc} out={startOut} amount={amt0} allowNone />
          </Field>
        )}
        <Field label="Note (optional)"><input value={o.note} onChange={(e) => setO({ ...o, note: e.target.value })} maxLength={80} placeholder="e.g. Movie tickets, trip share" /></Field>
        {!isNew && o.repaid > 0 && <p className="muted small">{inr(o.repaid)} repaid so far.</p>}
        {err && <div className="note bad" role="alert">{err}</div>}
      </form>
      {confirm.node}
    </Modal>
  );
}

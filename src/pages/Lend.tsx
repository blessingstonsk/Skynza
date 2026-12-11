import { useMemo, useState } from 'react';
import { useDB, useStore } from '../data/store';
import type { IOU } from '../lib/types';
import { iouLeft, iouSummary } from '../lib/extras';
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
      <p className="muted small">This is a reminder list. It doesn't change your account balances — if the money moved through your bank or cash, also add it as a transaction (e.g. a Transfer or Other Income).</p>

      {edit && <IouEditor iou={edit} onClose={() => setEdit(null)} />}
      {pay && <Repay iou={pay} onClose={() => setPay(null)} />}
    </div>
  );
}

function Repay({ iou, onClose }: { iou: IOU; onClose: () => void }) {
  const { save, toast } = useStore();
  const left = iouLeft(iou);
  const [v, setV] = useState(String(left));
  const a = parseAmount(v);
  const ok = !!a && a > 0 && a <= left + 0.001;
  const lent = iou.direction === 'lent';
  const submit = async () => {
    if (!a || !ok) return;
    const repaid = round2(iou.repaid + a);
    const done = repaid >= iou.amount - 0.001;
    if (await save('ious', { ...iou, repaid, settled: done })) {
      toast(done ? `🎉 All settled with ${iou.person}` : `${inr(a)} recorded · ${inr(round2(iou.amount - repaid))} left`);
      onClose();
    }
  };
  return (
    <Modal open onClose={onClose} title={lent ? `${iou.person} paid you back` : `You paid ${iou.person} back`}
      footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok} onClick={submit}>Save</button></>}>
      <div className="form">
        <Field label="Amount" hint={`${inr(left)} left of ${inr(iou.amount)}`} error={a && a > left + 0.001 ? `That's more than the ${inr(left)} left.` : null}><AmountInput value={v} onChange={setV} autoFocus /></Field>
        <div className="row gap wrap">
          <button type="button" className="chip" onClick={() => setV(String(left))}>Full {inr(left)}</button>
          {left >= 2 && <button type="button" className="chip" onClick={() => setV(String(round2(left / 2)))}>Half</button>}
        </div>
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
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const a = parseAmount(amount);
    if (!o.person.trim()) return setErr('Who is it with?');
    if (!a || a <= 0) return setErr('Amount must be greater than 0.');
    if (a < o.repaid) return setErr(`${inr(o.repaid)} is already repaid — the amount can't be less.`);
    if (o.dueDate && o.dueDate < o.date) return setErr('The due date is before the date it was given.');
    const amt = round2(a);
    if (await save('ious', { ...o, person: o.person.trim(), note: o.note.trim(), amount: amt, settled: o.settled || o.repaid >= amt })) { toast('Saved'); onClose(); }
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
        <Field label="Note (optional)"><input value={o.note} onChange={(e) => setO({ ...o, note: e.target.value })} maxLength={80} placeholder="e.g. Movie tickets, trip share" /></Field>
        {!isNew && o.repaid > 0 && <p className="muted small">{inr(o.repaid)} repaid so far.</p>}
        {err && <div className="note bad" role="alert">{err}</div>}
      </form>
      {confirm.node}
    </Modal>
  );
}

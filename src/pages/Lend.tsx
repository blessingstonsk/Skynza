import { useMemo, useState } from 'react';
import { useDB, useStore } from '../data/store';
import type { DB, IOU, Person } from '../lib/types';
import { GROUP_ICON, iouIsWith, PEOPLE_GROUPS, peopleStats, resolvePerson, suggestPersonTxns, type PersonStats } from '../lib/people';
import { Avatar, photoToDataUrl } from '../components/Avatar';
import { TxnList } from '../components/TxnList';
import { useUI } from '../uiContext';
import { ME, planSplit, splitEqual } from '../lib/split';
import { suggestCategory } from '../lib/smart';
import { categoryOptions } from '../components/pickers';
import { Select } from '../components/ui';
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
  const [open, setOpen] = useState<string | null>(null); // person id being viewed
  const [editP, setEditP] = useState<Person | null>(null);
  const [grp, setGrp] = useState('All');
  const [split, setSplit] = useState(false);
  const s = useMemo(() => iouSummary(db), [db]);
  const ppl = useMemo(() => peopleStats(db), [db]);
  const groups = ['All', ...PEOPLE_GROUPS.filter((g) => ppl.some((x) => (x.person.group || '') === g))];
  const shownPpl = grp === 'All' ? ppl : ppl.filter((x) => x.person.group === grp);
  const viewing = open ? ppl.find((x) => x.person.id === open) ?? null : null;
  const personOf = (o: IOU) => db.people.find((p) => iouIsWith(p, o));
  const settled = db.ious.filter((o) => o.settled || iouLeft(o) <= 0).sort((a, b) => b.date.localeCompare(a.date));
  const blank = (direction: IOU['direction'], who?: Person): IOU => ({ id: uid('io'), person: who?.name ?? '', personId: who && !who.id.startsWith('name:') ? who.id : '', direction, amount: 0, repaid: 0, date: today(), dueDate: '', note: '', settled: false });

  const row = (o: IOU) => {
    const left = iouLeft(o);
    const d = o.dueDate ? daysBetween(today(), o.dueDate) : null;
    const lent = o.direction === 'lent';
    return (
      <li key={o.id} className={cx('rec-row iou-row', o.settled && 'archived')}>
        <Avatar person={personOf(o)} name={o.person} size={40} className={cx('iou-ring', lent ? 'lent' : 'borrowed')} />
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
        <button className="btn split-btn" onClick={() => setSplit(true)}>✂️ Split a bill</button>
      </div>

      <Card title="👥 People" action={<button className="link" onClick={() => setEditP({ id: uid('pp'), name: '', fullName: '', group: '', photo: '', phone: '', note: '', createdAt: '' })}>＋ Add person</button>}>
        {ppl.length === 0 ? <p className="muted small">Add the people you share money with — friends, family, roommates. Give them a photo and see how much you gave and how much you owe, person by person.</p> : (
          <>
          {groups.length > 2 && (
            <div className="ppl-quick ppl-groups" role="radiogroup" aria-label="Group">
              {groups.map((g) => <button key={g} type="button" role="radio" aria-checked={grp === g} className={cx('ppl-chip', grp === g && 'on')} onClick={() => setGrp(g)}>{GROUP_ICON[g] ? `${GROUP_ICON[g]} ` : ''}{g}</button>)}
            </div>
          )}
          <div className="ppl-grid">
            {shownPpl.map((x) => (
              <button key={x.person.id} type="button" className="ppl-tile" onClick={() => setOpen(x.person.id)}>
                <Avatar person={x.person} size={54} />
                <b className="ell">{x.person.name}</b>
                {x.person.group && <span className="ppl-grp">{GROUP_ICON[x.person.group] ?? ''} {x.person.group}</span>}
                <span className={cx('small', x.net > 0 ? 't-pos' : x.net < 0 ? 't-neg' : 'muted')}>{x.net > 0 ? `owes you ${inr(x.net)}` : x.net < 0 ? `you owe ${inr(-x.net)}` : 'all square'}</span>
              </button>
            ))}
            <button type="button" className="ppl-tile add" onClick={() => setEditP({ id: uid('pp'), name: '', fullName: '', group: '', photo: '', phone: '', note: '', createdAt: '' })}><span className="ppl-plus" aria-hidden>＋</span><b>Add person</b></button>
          </div>
          </>
        )}
      </Card>

      <Card title={<Segmented size="sm" label="Show" value={show} onChange={setShow} options={[{ value: 'open', label: `Open (${s.open.length})` }, { value: 'settled', label: `Settled (${settled.length})` }]} />}>
        {(show === 'open' ? s.open : settled).length === 0 ? (
          <Empty icon="🤝" title={show === 'open' ? 'Nobody owes anybody' : 'Nothing settled yet'}>
            {show === 'open' && 'Lent ₹500 to a friend or borrowed for a trip? Note it here so you never forget who owes whom.'}
          </Empty>
        ) : <ul className="acc-list">{(show === 'open' ? s.open : settled).map(row)}</ul>}
      </Card>
      <p className="muted small">Money you lend, borrow or pay back is recorded in the account you pick (UPI, Cash…), so your Dashboard balances stay right.</p>

      {viewing && !edit && !pay && !editP && <PersonSheet st={viewing} onClose={() => setOpen(null)} onLend={(d) => setEdit(blank(d, viewing.person))} onEdit={() => setEditP(viewing.person)} onPay={setPay} onEditIou={setEdit} onAdded={setOpen} />}
      {editP && <PersonEditor person={editP} onClose={(id) => { setEditP(null); if (id) setOpen(id); }} />}
      {edit && <IouEditor iou={edit} onClose={() => setEdit(null)} />}
      {split && <SplitBill onClose={() => setSplit(false)} />}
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
    return save('transactions', newTxn({ ...iouTransaction(iou, stage, amount, acc.id, methodForAccount(acc), date), personId: iou.personId }));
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
    // Link to People (adding the person the first time their name is used).
    const { person: who, isNew: newPerson } = resolvePerson(db, o.person);
    if (newPerson && !(await save('people', who))) return;
    const rec = { ...o, person: who.name, personId: who.id, note: o.note.trim(), amount: amt, settled: o.settled || o.repaid >= amt };
    if (isNew && acc && !(await record(db, rec, 'start', amt, acc, o.date <= today() ? o.date : today()))) return;
    if (await save('ious', rec)) { toast(isNew && acc ? `Saved · ${db.accounts.find((x) => x.id === acc)?.name} ${startOut ? '−' : '+'}${inr(amt)}` : 'Saved'); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? (o.direction === 'lent' ? 'I lent money' : 'I borrowed money') : `Edit · ${iou.person}`}
      footer={<>{!isNew && <button className="btn ghost danger-t" onClick={async () => { if (await confirm.ask({ title: `Delete this entry with ${o.person}?`, body: <p>It will be removed from Lend & Borrow.</p>, confirm: 'Delete' })) { await remove('ious', o.id, 'Entry deleted'); onClose(); } }}>Delete</button>}<span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" type="submit" form="iou-form">Save</button></>}>
      <form id="iou-form" className="form" onSubmit={submit}>
        <Segmented label="Direction" value={o.direction} onChange={(direction) => setO({ ...o, direction })} options={[{ value: 'lent', label: '🤝 I lent (they owe me)' }, { value: 'borrowed', label: '🙏 I borrowed (I owe)' }]} />
        <div className="grid2">
          <Field label="Person"><input value={o.person} onChange={(e) => setO({ ...o, person: e.target.value, personId: '' })} autoFocus={!o.person} maxLength={40} list="iou-people" placeholder="e.g. Ravi" /></Field>
          <Field label="Amount"><AmountInput value={amount} onChange={setAmount} /></Field>
        </div>
        {db.people.length > 0 && (
          <div className="ppl-quick" role="group" aria-label="Pick a person">
            {db.people.slice(0, 12).map((p) => (
              <button key={p.id} type="button" className={cx('ppl-chip', o.personId === p.id && 'on')} onClick={() => setO({ ...o, person: p.name, personId: p.id })}><Avatar person={p} size={22} />{p.name}</button>
            ))}
          </div>
        )}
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

/** One person: photo, totals, what you can do with them, and everything you've done with them. */
function PersonSheet({ st, onClose, onLend, onEdit, onPay, onEditIou, onAdded }: { st: PersonStats; onClose: () => void; onAdded: (id: string) => void; onLend: (d: IOU['direction']) => void; onEdit: () => void; onPay: (o: IOU) => void; onEditIou: (o: IOU) => void }) {
  const db = useDB();
  const { save, toast } = useStore();
  const { openTxn } = useUI();
  const p = st.person;
  const addToPeople = async () => {
    const who: Person = { ...p, fullName: '', group: '', id: uid('pp'), createdAt: new Date().toISOString() };
    if (await save('people', who) && await save('ious', st.ious.map((o) => ({ ...o, personId: who.id })))) { toast(`${who.name} added to People`); onAdded(who.id); }
  };
  return (
    <Modal open onClose={onClose} title={p.name} wide
      footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Close</button></>}>
      <div className="ppl-head">
        <Avatar person={p} size={84} className="ppl-big" />
        <div>
          <div className={cx('big', st.net > 0 ? 't-pos' : st.net < 0 ? 't-neg' : '')}>{st.net > 0 ? `Owes you ${inr(st.net)}` : st.net < 0 ? `You owe ${inr(-st.net)}` : 'All square 🤝'}</div>
          {(p.fullName || p.group) && <div className="muted small">{[p.fullName, p.group && `${GROUP_ICON[p.group] ?? ''} ${p.group}`].filter(Boolean).join(' · ')}</div>}
          {p.phone && <div className="small"><a href={`tel:${p.phone}`}>📞 {p.phone}</a></div>}
          {p.note && <div className="muted small">{p.note}</div>}
          <div className="row gap wrap" style={{ marginTop: 8 }}>
            {st.saved ? <button type="button" className="btn sm ghost" onClick={onEdit}>✎ Edit · photo</button> : <button type="button" className="btn sm primary" onClick={addToPeople}>＋ Add to People</button>}
          </div>
        </div>
      </div>
      <div className="kpis ppl-kpis">
        <Stat label="You gave" value={<Money v={st.gave} />} icon="↗" />
        <Stat label="You received" value={<Money v={st.received} />} icon="↙" tone="pos" />
        <Stat label="Owes you" value={<Money v={st.owesYou} />} tone={st.owesYou > 0 ? 'pos' : ''} />
        <Stat label="You owe" value={<Money v={st.youOwe} />} tone={st.youOwe > 0 ? 'neg' : ''} />
      </div>
      <div className="row gap wrap">
        <button type="button" className="btn primary sm" onClick={() => onLend('lent')}>＋ I lent {p.name.split(' ')[0]}</button>
        <button type="button" className="btn sm" onClick={() => onLend('borrowed')}>＋ I borrowed</button>
        {st.saved && <button type="button" className="btn sm ghost" onClick={() => { onClose(); openTxn({ type: 'expense', personId: p.id, description: `For ${p.name}` }); }}>＋ Spent on / gave {p.name.split(' ')[0]}</button>}
      </div>
      {st.saved && <FoundTxns person={p} />}
      {st.ious.length > 0 && (
        <>
          <h3 className="ppl-h3">Lend &amp; Borrow</h3>
          <ul className="acc-list">
            {st.ious.map((o) => {
              const left = iouLeft(o);
              return (
                <li key={o.id} className="rec-row">
                  <span className="acc-m"><b>{o.direction === 'lent' ? `You lent ${inr(o.amount)}` : `You borrowed ${inr(o.amount)}`}</b><span className="muted small">{prettyDate(o.date, true)}{o.note ? ` · ${o.note}` : ''}{o.repaid > 0 ? ` · ${inr(o.repaid)} paid back` : ''}</span></span>
                  <span className="rec-due">{o.settled || left <= 0 ? <span className="muted small">Settled ✓</span> : <Money v={left} className={o.direction === 'lent' ? 't-pos' : 't-neg'} />}</span>
                  <span className="acc-x">
                    {!o.settled && left > 0 && <button type="button" className="btn sm" onClick={() => onPay(o)}>{o.direction === 'lent' ? 'Got paid' : 'Paid back'}</button>}
                    <button type="button" className="btn sm ghost" onClick={() => onEditIou(o)}>Edit</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {st.txns.length > 0 && (
        <>
          <h3 className="ppl-h3">Transactions</h3>
          <TxnList db={db} txns={st.txns} onEdit={(t) => { onClose(); openTxn(t); }} limit={20} />
        </>
      )}
      {!st.ious.length && !st.txns.length && <p className="muted small">Nothing with {p.name} yet.</p>}
    </Modal>
  );
}

/** Add / edit a person, including their photo. */
function PersonEditor({ person, onClose }: { person: Person; onClose: (openId?: string) => void }) {
  const db = useDB();
  const { save, remove, toast } = useStore();
  const confirm = useConfirm();
  const isNew = !db.people.some((p) => p.id === person.id);
  const [p, setP] = useState(person);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = async (f?: File) => {
    if (!f) return;
    setErr('');
    try { setP({ ...p, photo: await photoToDataUrl(f) }); } catch (e) { setErr((e as Error).message); }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = p.name.trim().replace(/\s+/g, ' ');
    if (!name) return setErr('Type their name.');
    const clash = db.people.find((x) => x.id !== p.id && [x.name, x.fullName].some((n) => n && n.trim().toLowerCase() === name.toLowerCase()));
    if (clash) return setErr(`${clash.name} is already in People.`);
    setBusy(true);
    const rec = { ...p, name, fullName: (p.fullName ?? '').trim().replace(/\s+/g, ' '), group: p.group ?? '', phone: p.phone.trim(), note: p.note.trim(), createdAt: p.createdAt || new Date().toISOString() };
    const oldName = person.name;
    let ok = await save('people', rec);
    // Link Lend & Borrow entries written with this name (and keep names in step after a rename).
    const linked = db.ious.filter((o) => o.personId === rec.id || (!o.personId && o.person.trim().toLowerCase() === (isNew ? name : oldName).trim().toLowerCase()));
    if (ok && linked.length) ok = await save('ious', linked.map((o) => ({ ...o, personId: rec.id, person: name })));
    setBusy(false);
    if (ok) { toast(isNew ? `${name} added` : 'Saved'); onClose(rec.id); }
  };
  const del = async () => {
    if (!(await confirm.ask({ title: `Remove ${p.name}?`, body: <p>They're removed from People. Their Lend &amp; Borrow entries and transactions stay (with their name).</p>, confirm: 'Remove' }))) return;
    const ious = db.ious.filter((o) => o.personId === p.id).map((o) => ({ ...o, personId: '' }));
    const txns = db.transactions.filter((t) => t.personId === p.id).map((t) => ({ ...t, personId: '' }));
    if (ious.length) await save('ious', ious);
    if (txns.length) await save('transactions', txns);
    await remove('people', p.id, `${p.name} removed`);
    onClose();
  };
  return (
    <Modal open onClose={() => onClose(isNew ? undefined : person.id)} title={isNew ? 'Add a person' : `Edit ${person.name}`}
      footer={<>{!isNew && <button className="btn ghost danger-t" onClick={del}>Remove</button>}<span className="spacer" /><button className="btn" onClick={() => onClose(isNew ? undefined : person.id)}>Cancel</button><button className="btn primary" type="submit" form="person-form" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <form id="person-form" className="form" onSubmit={submit}>
        <div className="ppl-photo">
          <Avatar person={{ name: p.name || '?', photo: p.photo }} size={96} className="ppl-big" />
          <div className="stack">
            <label className="btn sm">📷 {p.photo ? 'Change photo' : 'Add photo'}<input type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
            {p.photo && <button type="button" className="btn sm ghost" onClick={() => setP({ ...p, photo: '' })}>Remove photo</button>}
            <span className="muted small">Saved small inside your Google Sheet.</span>
          </div>
        </div>
        <div className="grid2">
          <Field label="Name" hint="What you call them"><input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} autoFocus={isNew} maxLength={40} placeholder="e.g. Appa" /></Field>
          <Field label="Full name (optional)" hint="As in bank statements — helps find past payments"><input value={p.fullName} onChange={(e) => setP({ ...p, fullName: e.target.value })} maxLength={60} placeholder="e.g. Manickaraj A" /></Field>
        </div>
        <Field label="Group">
          <div className="ppl-quick" role="radiogroup" aria-label="Group">
            {PEOPLE_GROUPS.map((g) => <button key={g} type="button" role="radio" aria-checked={p.group === g} className={cx('ppl-chip', p.group === g && 'on')} onClick={() => setP({ ...p, group: p.group === g ? '' : g })}>{GROUP_ICON[g]} {g}</button>)}
          </div>
        </Field>
        <div className="grid2">
          <Field label="Phone (optional)"><input type="tel" value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} maxLength={20} /></Field>
          <Field label="Note (optional)"><input value={p.note} onChange={(e) => setP({ ...p, note: e.target.value })} maxLength={60} placeholder="e.g. Roommate" /></Field>
        </div>
        {err && <div className="note bad" role="alert">{err}</div>}
      </form>
      {confirm.node}
    </Modal>
  );
}

/** Past transactions that mention this person, ready to be linked to their profile in one tap. */
function FoundTxns({ person }: { person: Person }) {
  const db = useDB();
  const { save, toast } = useStore();
  const found = useMemo(() => suggestPersonTxns(db, person), [db, person]);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  if (!found.length) return null;
  const picked = found.filter((t) => !skip.has(t.id));
  const link = async () => {
    setBusy(true);
    const ok = await save('transactions', picked.map((t) => ({ ...t, personId: person.id, updatedAt: new Date().toISOString() })));
    setBusy(false);
    if (ok) { toast(`${picked.length} transaction${picked.length === 1 ? '' : 's'} added to ${person.name}`); setSkip(new Set()); }
  };
  return (
    <div className="ppl-found">
      <div className="row gap wrap" style={{ alignItems: 'center' }}>
        <b>🔗 Found {found.length} past transaction{found.length === 1 ? '' : 's'} with {person.name}</b>
        <span className="spacer" />
        <button type="button" className="btn sm primary" disabled={busy || !picked.length} onClick={link}>{busy ? 'Adding…' : `Add ${picked.length} to profile`}</button>
      </div>
      <ul>
        {found.map((t) => (
          <li key={t.id}>
            <label className="check">
              <input type="checkbox" checked={!skip.has(t.id)} onChange={(e) => { const n = new Set(skip); if (e.target.checked) n.delete(t.id); else n.add(t.id); setSkip(n); }} />
              <span className="ell">{prettyDate(t.date, true)} · {t.description}</span>
            </label>
            <b className={cx('money', t.type === 'income' && 't-pos')}>{t.type === 'income' ? '+' : '−'}{inr(t.amount)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** ✂️ Split a bill: your share becomes spending, everyone else's share goes into Lend & Borrow. */
function SplitBill({ onClose }: { onClose: () => void }) {
  const db = useDB();
  const { save, newTxn, toast } = useStore();
  const [amount, setAmount] = useState('');
  const [what, setWhat] = useState('');
  const [date, setDate] = useState(today());
  const [cat, setCat] = useState<{ id: string; sub: string; touched: boolean }>({ id: db.categories.some((c) => c.id === 'food') ? 'food' : db.categories.find((c) => c.type === 'expense' && !c.parentId)?.id ?? '', sub: '', touched: false });
  const [picked, setPicked] = useState<Person[]>([]);
  const [newName, setNewName] = useState('');
  const [withMe, setWithMe] = useState(true);
  const [payer, setPayer] = useState(ME);
  const [mode, setMode] = useState<'equal' | 'custom'>('equal');
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const total = round2(parseAmount(amount) ?? 0);
  const [acc, setAcc] = useState(() => defaultAccount(db, true, 0));
  const keys = [...(withMe ? [ME] : []), ...picked.map((p) => p.id)];
  const shares = mode === 'equal' ? splitEqual(total, keys) : Object.fromEntries(keys.map((k) => [k, round2(parseAmount(custom[k] ?? '') ?? 0)]));
  const plan = planSplit({ total, description: what, date, categoryId: cat.id, subcategoryId: cat.sub, payer, accountId: acc, paymentMethod: methodForAccount(db.accounts.find((a) => a.id === acc) ?? db.accounts[0]), people: picked, shares });
  const customLeft = mode === 'custom' ? round2(total - keys.reduce((a, k) => a + (shares[k] ?? 0), 0)) : 0;
  const nameOf = (k: string) => (k === ME ? 'You' : picked.find((p) => p.id === k)?.name ?? '?');

  const onWhat = (v: string) => {
    setWhat(v);
    if (cat.touched) return;
    const sg = suggestCategory(db, v);
    if (sg && sg.type === 'expense') setCat({ id: sg.categoryId, sub: sg.subcategoryId, touched: false });
  };
  const toggle = (p: Person) => {
    const on = picked.some((x) => x.id === p.id);
    setPicked(on ? picked.filter((x) => x.id !== p.id) : [...picked, p]);
    if (on && payer === p.id) setPayer(ME);
  };
  const addName = () => {
    const n = newName.trim();
    if (!n) return;
    const { person } = resolvePerson({ ...db, people: [...db.people, ...picked] }, n);
    if (!picked.some((x) => x.id === person.id)) setPicked([...picked, person]);
    setNewName('');
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (plan.error) return setErr(plan.error);
    if (payer === ME) { const chk = spendCheck(db, acc, total); if (!chk.ok) return setErr(chk.message); }
    setBusy(true);
    const fresh = picked.filter((p) => !db.people.some((x) => x.id === p.id)).map((p) => ({ ...p, createdAt: new Date().toISOString() }));
    let ok = !fresh.length || await save('people', fresh);
    if (ok && plan.txns.some((t) => t.categoryId === LOAN_CATS.out.id) && !db.categories.some((c) => c.id === LOAN_CATS.out.id)) ok = await save('categories', LOAN_CATS.out);
    if (ok && plan.txns.length) ok = await save('transactions', plan.txns.map((t) => newTxn(t)));
    if (ok && plan.ious.length) ok = await save('ious', plan.ious);
    setBusy(false);
    if (!ok) return;
    toast(payer === ME ? `✂️ Split saved · your share ${inr(plan.myShare)} · others owe you ${inr(plan.owedToMe)}` : `✂️ Split saved · you owe ${plan.ious[0]?.person} ${inr(plan.iOwe)}`);
    onClose();
  };
  const payerName = payer === ME ? 'You' : picked.find((p) => p.id === payer)?.name ?? '';
  return (
    <Modal open onClose={onClose} title="✂️ Split a bill" wide
      footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" type="submit" form="split-form" disabled={busy || !!plan.error}>{busy ? 'Saving…' : 'Save split'}</button></>}>
      <form id="split-form" className="form" onSubmit={submit}>
        <div className="grid2">
          <Field label="Bill amount"><AmountInput value={amount} onChange={(v) => { setAmount(v); setErr(''); }} autoFocus /></Field>
          <Field label="Date"><input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <div className="grid2">
          <Field label="What was it?"><input value={what} onChange={(e) => onWhat(e.target.value)} placeholder="e.g. Dinner at Chottu Bhai" maxLength={80} /></Field>
          <Field label="Category (your share)"><Select value={cat.id} onChange={(e) => setCat({ id: e.target.value, sub: '', touched: true })} options={categoryOptions(db, 'expense', cat.id)} /></Field>
        </div>

        <Field label="Split with">
          <div className="ppl-quick">
            <button type="button" className={cx('ppl-chip', withMe && 'on')} aria-pressed={withMe} onClick={() => { setWithMe(!withMe); }}><span className="split-me" aria-hidden>🙋</span>Me</button>
            {[...db.people, ...picked.filter((p) => !db.people.some((x) => x.id === p.id))].map((p) => (
              <button key={p.id} type="button" aria-pressed={picked.some((x) => x.id === p.id)} className={cx('ppl-chip', picked.some((x) => x.id === p.id) && 'on')} onClick={() => toggle(p)}><Avatar person={p} size={22} />{p.name}</button>
            ))}
            <span className="split-add">
              <input value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addName(); } }} placeholder="＋ Someone new" maxLength={40} aria-label="Add someone new" />
              {newName.trim() && <button type="button" className="btn sm" onClick={addName}>Add</button>}
            </span>
          </div>
        </Field>

        {picked.length > 0 && (
          <Field label="Who paid?">
            <div className="ppl-quick" role="radiogroup" aria-label="Who paid">
              {[ME, ...picked.map((p) => p.id)].map((k) => (
                <button key={k} type="button" role="radio" aria-checked={payer === k} className={cx('ppl-chip', payer === k && 'on')} onClick={() => setPayer(k)}>
                  {k === ME ? <span className="split-me" aria-hidden>🙋</span> : <Avatar person={picked.find((p) => p.id === k)} size={22} />}{k === ME ? 'I paid' : nameOf(k)}
                </button>
              ))}
            </div>
          </Field>
        )}

        {payer === ME && picked.length > 0 && (
          <Field label="Paid from"><AccountChoice value={acc} onChange={setAcc} out amount={total} /></Field>
        )}

        {keys.length > 0 && total > 0 && (
          <div className="split-box">
            <div className="row gap wrap" style={{ alignItems: 'center' }}>
              <b>Shares</b><span className="spacer" />
              <Segmented size="sm" label="How to split" value={mode} onChange={(m) => { setMode(m); if (m === 'custom') setCustom(Object.fromEntries(keys.map((k) => [k, String(splitEqual(total, keys)[k] ?? '')]))); }} options={[{ value: 'equal', label: 'Equally' }, { value: 'custom', label: 'Custom' }]} />
            </div>
            <ul className="split-list">
              {keys.map((k, i) => {
                const p = picked.find((x) => x.id === k);
                const owes = payer === ME ? k !== ME : k === ME;
                return (
                  <li key={k} style={{ '--i': i } as React.CSSProperties}>
                    {k === ME ? <span className="split-me big" aria-hidden>🙋</span> : <Avatar person={p} size={30} />}
                    <span className="ell">{nameOf(k)}{k === payer && <span className="tag">paid</span>}</span>
                    <span className="muted small split-what">{k === ME ? (payer === ME ? 'your spending' : `you owe ${payerName}`) : payer === ME ? 'owes you' : k === payer ? '' : 'not tracked'}</span>
                    {mode === 'equal' ? <b className={cx('money', owes && (payer === ME ? 't-pos' : 't-neg'))}>{inr(shares[k] ?? 0)}</b>
                      : <span className="split-in"><AmountInput value={custom[k] ?? ''} onChange={(v) => setCustom({ ...custom, [k]: v })} aria-label={`${nameOf(k)}'s share`} /></span>}
                  </li>
                );
              })}
            </ul>
            {mode === 'custom' && customLeft !== 0 && <p className={cx('small', customLeft < 0 ? 't-neg' : 'muted')}>{customLeft > 0 ? `${inr(customLeft)} still to share out` : `${inr(-customLeft)} more than the bill`}</p>}
            {!plan.error && (
              <p className="small split-sum">
                {payer === ME
                  ? <>{inr(total)} leaves {db.accounts.find((a) => a.id === acc)?.name ?? 'your account'}: {plan.myShare > 0 ? <><b>{inr(plan.myShare)}</b> is your spending</> : 'none of it is yours'}{plan.owedToMe > 0 && <>, <b className="t-pos">{inr(plan.owedToMe)}</b> goes to Lend &amp; Borrow as money others owe you</>}.</>
                  : <>{payerName} paid, so nothing leaves your account now. You'll owe <b className="t-neg">{payerName} {inr(plan.iOwe)}</b> — pay it back from Lend &amp; Borrow.</>}
              </p>
            )}
          </div>
        )}
        {err && <div className="note bad" role="alert">{err}</div>}
      </form>
    </Modal>
  );
}

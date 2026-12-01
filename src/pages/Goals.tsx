import { useState } from 'react';
import { useDB, useStore } from '../data/store';
import type { Goal } from '../lib/types';
import { goalProgress } from '../lib/calc';
import { inr, parseAmount, pctStr, round2 } from '../lib/money';
import { addMonths, prettyDate, today } from '../lib/dates';
import { AmountInput, Card, Empty, Field, Modal, Money, Progress, Stat, useConfirm } from '../components/ui';
import { uid } from '../lib/defaults';

const PRESETS: [string, string][] = [['Emergency Fund', '🛟'], ['Laptop', '💻'], ['Bike', '🏍️'], ['Travel', '✈️'], ['Wedding', '💍'], ['Investment', '📈'], ['General Savings', '🐖']];

export default function Goals() {
  const db = useDB();
  const [edit, setEdit] = useState<Goal | null>(null);
  const [add, setAdd] = useState<Goal | null>(null);
  const goals = db.goals.filter((g) => !g.archived);
  const totalTarget = goals.reduce((a, g) => a + g.target, 0);
  const totalSaved = goals.reduce((a, g) => a + g.current, 0);
  const monthly = goals.reduce((a, g) => a + (goalProgress(g).done ? 0 : g.monthlyContribution), 0);
  const blank = (name = '', icon = '🎯'): Goal => ({ id: uid('gl'), name, icon, target: 0, current: 0, targetDate: addMonths(today(), 12), monthlyContribution: 0, archived: false });

  return (
    <div className="stack-l">
      <div className="kpis">
        <Stat label="Saved towards goals" value={<Money v={totalSaved} />} sub={totalTarget ? `${pctStr((totalSaved / totalTarget) * 100)} of ${inr(totalTarget)}` : undefined} tone="pos" />
        <Stat label="Planned per month" value={<Money v={monthly} />} />
        <Stat label="Goals on track" value={`${goals.filter((g) => goalProgress(g).onTrack).length} / ${goals.length}`} />
      </div>
      <div className="row gap wrap">
        <button className="btn primary" onClick={() => setEdit(blank())}>＋ New goal</button>
        {PRESETS.filter(([n]) => !db.goals.some((g) => g.name === n)).map(([n, i]) => <button key={n} className="chip" onClick={() => setEdit(blank(n, i))}>{i} {n}</button>)}
      </div>
      {goals.length === 0 ? <Card><Empty icon="🎯" title="No savings goals yet">Pick one above. Each goal shows how much you need per month to reach it on time.</Empty></Card> : (
        <div className="cards-grid">
          {goals.map((g) => {
            const p = goalProgress(g);
            return (
              <Card key={g.id} title={<>{g.icon} {g.name}</>} action={<button className="btn sm ghost" onClick={() => setEdit(g)}>Edit</button>}>
                <div className="row between"><Money v={g.current} className="big" /><span className="muted">of {inr(g.target)}</span></div>
                <Progress value={p.pct} level={p.done || p.onTrack ? 'good' : 'warning'} label={`${g.name} progress`} />
                <div className="row between small"><span>{pctStr(p.pct)}</span><span className="muted">{inr(p.remaining)} to go</span></div>
                <dl className="kv small">
                  {g.targetDate && <><dt>Target date</dt><dd>{prettyDate(g.targetDate, true)} · {p.monthsLeft} month{p.monthsLeft !== 1 ? 's' : ''}</dd></>}
                  <dt>Your monthly contribution</dt><dd className="money">{inr(g.monthlyContribution)}</dd>
                  {!p.done && <><dt>Needed per month</dt><dd className="money">{inr(Math.ceil(p.requiredMonthly))}</dd></>}
                  {!p.done && g.monthlyContribution > 0 && Number.isFinite(p.monthsAtCurrentRate) && <><dt>At current rate</dt><dd>{prettyDate(addMonths(today(), p.monthsAtCurrentRate), true)}</dd></>}
                </dl>
                <div className={p.done ? 'note good' : p.onTrack ? 'note good' : 'note warn'}>{p.done ? '🎉 Goal reached!' : p.onTrack ? '✓ On track' : `⚠ Behind — add ${inr(Math.ceil(p.requiredMonthly - g.monthlyContribution))} more per month`}</div>
                <div className="row gap"><button className="btn sm primary" onClick={() => setAdd(g)}>＋ Add money</button></div>
              </Card>
            );
          })}
        </div>
      )}
      {edit && <GoalEditor goal={edit} onClose={() => setEdit(null)} />}
      {add && <AddMoney goal={add} onClose={() => setAdd(null)} />}
    </div>
  );
}

function AddMoney({ goal, onClose }: { goal: Goal; onClose: () => void }) {
  const { save, toast } = useStore();
  const [v, setV] = useState(goal.monthlyContribution ? String(goal.monthlyContribution) : '');
  const [withdraw, setWithdraw] = useState(false);
  const a = parseAmount(v);
  return (
    <Modal open onClose={onClose} title={`${goal.icon} ${goal.name}`} footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!a || a <= 0} onClick={async () => { if (!a) return; const next = round2(Math.max(0, goal.current + (withdraw ? -a : a))); if (await save('goals', { ...goal, current: next })) { toast(`${goal.name}: ${inr(next)}`); onClose(); } }}>{withdraw ? 'Withdraw' : 'Add'}</button></>}>
      <div className="form">
        <Field label={withdraw ? 'Amount to withdraw' : 'Amount added'}><AmountInput value={v} onChange={setV} autoFocus /></Field>
        <label className="check"><input type="checkbox" checked={withdraw} onChange={(e) => setWithdraw(e.target.checked)} /> Withdraw from goal instead</label>
        <p className="muted small">Goal balances track money you've set aside. To also move it between accounts, record a Transfer (e.g. Bank → Savings account).</p>
      </div>
    </Modal>
  );
}

function GoalEditor({ goal, onClose }: { goal: Goal; onClose: () => void }) {
  const db = useDB();
  const { save, remove, toast } = useStore();
  const confirm = useConfirm();
  const isNew = !db.goals.some((g) => g.id === goal.id);
  const [g, setG] = useState(goal);
  const [target, setTarget] = useState(goal.target ? String(goal.target) : '');
  const [current, setCurrent] = useState(goal.current ? String(goal.current) : '');
  const [monthly, setMonthly] = useState(goal.monthlyContribution ? String(goal.monthlyContribution) : '');
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = parseAmount(target), c = current.trim() ? parseAmount(current) : 0, m = monthly.trim() ? parseAmount(monthly) : 0;
    if (!g.name.trim()) return setErr('Name the goal.');
    if (!t || t <= 0) return setErr('Target amount must be greater than 0.');
    if (c === null || m === null) return setErr('Amounts must be numbers.');
    if (await save('goals', { ...g, name: g.name.trim(), target: round2(t), current: round2(c), monthlyContribution: round2(m) })) { toast('Goal saved'); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? 'New savings goal' : `Edit ${goal.name}`}
      footer={<>{!isNew && <button className="btn ghost danger-t" onClick={async () => { if (await confirm.ask({ title: `Delete ${g.name}?`, body: <p>The goal and its progress will be removed.</p>, confirm: 'Delete' })) { await remove('goals', g.id, 'Goal deleted'); onClose(); } }}>Delete</button>}<span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" type="submit" form="goal-form">Save</button></>}>
      <form id="goal-form" className="form" onSubmit={submit}>
        <div className="grid2">
          <Field label="Goal name"><input value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} autoFocus maxLength={40} /></Field>
          <Field label="Icon"><input value={g.icon} onChange={(e) => setG({ ...g, icon: e.target.value })} maxLength={4} /></Field>
        </div>
        <div className="grid2">
          <Field label="Target amount"><AmountInput value={target} onChange={setTarget} /></Field>
          <Field label="Saved so far"><AmountInput value={current} onChange={setCurrent} /></Field>
        </div>
        <div className="grid2">
          <Field label="Target date"><input type="date" value={g.targetDate} onChange={(e) => setG({ ...g, targetDate: e.target.value })} /></Field>
          <Field label="Monthly contribution"><AmountInput value={monthly} onChange={setMonthly} /></Field>
        </div>
        {err && <div className="note bad" role="alert">{err}</div>}
      </form>
      {confirm.node}
    </Modal>
  );
}

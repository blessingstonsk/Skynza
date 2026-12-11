import { useMemo, useState } from 'react';
import { useDB } from '../data/store';
import { useUI } from '../uiContext';
import { calendarMonth, noSpend } from '../lib/extras';
import { inr, inrShort } from '../lib/money';
import { currentYm, monthLabel, parseYmd, prettyDate, today } from '../lib/dates';
import { Card, Money, Stat, cx } from '../components/ui';
import { TxnList } from '../components/TxnList';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function Calendar() {
  const db = useDB();
  const { month, openTxn } = useUI();
  const now = today();
  const cal = useMemo(() => calendarMonth(db, month, now), [db, month, now]);
  const ns = useMemo(() => noSpend(db, now), [db, now]);
  const [pick, setPick] = useState<string | null>(null);
  const sel = pick && pick.startsWith(month) ? pick : month === currentYm() ? now : null;
  const lead = (parseYmd(`${month}-01`).getDay() + 6) % 7; // Monday first
  const past = cal.days.filter((d) => !d.future);
  const avg = cal.spendDays ? cal.total / Math.max(1, past.length) : 0;
  const top = [...cal.days].sort((a, b) => b.amount - a.amount)[0];
  const level = (v: number) => (v <= 0 ? 0 : Math.min(4, Math.ceil((v / (cal.max || 1)) * 4)));
  const dayTx = sel ? db.transactions.filter((t) => t.date === sel).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [];

  return (
    <div className="stack-l">
      <div className="kpis">
        <Stat label={`Spent in ${monthLabel(month, true)}`} value={<Money v={cal.total} animate />} sub={`avg ${inr(Math.round(avg))}/day`} icon="🗓️" />
        <Stat label="No-spend streak" value={`${ns.current} day${ns.current === 1 ? '' : 's'}`} sub={`Best: ${ns.best} days`} icon="🔥" tone={ns.current >= 2 ? 'pos' : ''} />
        <Stat label="Biggest day" value={top && top.amount > 0 ? <Money v={top.amount} /> : '—'} sub={top && top.amount > 0 ? prettyDate(top.date, true) : 'No spending yet'} icon="📈" />
      </div>

      <Card title={`Spending calendar · ${monthLabel(month)}`} action={<span className="cal-legend small muted" aria-hidden>Less<i className="l0" /><i className="l1" /><i className="l2" /><i className="l3" /><i className="l4" />More</span>}>
        <div className="cal" role="grid" aria-label={`Spending by day, ${monthLabel(month)}`}>
          {DOW.map((d) => <div key={d} className="cal-h" role="columnheader">{d}</div>)}
          {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} className="cal-b" aria-hidden />)}
          {cal.days.map((d, i) => (
            <button key={d.date} type="button" role="gridcell" style={{ animationDelay: `${i * 14}ms` }}
              className={cx('cal-d', `l${level(d.amount)}`, d.future && 'future', d.date === now && 'today', d.date === sel && 'sel', !d.future && d.amount === 0 && 'zero')}
              aria-label={`${prettyDate(d.date, true)}: ${d.amount ? inr(d.amount) : 'no spending'}`} aria-pressed={d.date === sel}
              onClick={() => setPick(d.date)}>
              <span className="cal-n">{Number(d.date.slice(8))}</span>
              {d.amount > 0 && <span className="cal-a">{inrShort(d.amount)}</span>}
              {!d.future && d.amount === 0 && <span className="cal-z" aria-hidden>✓</span>}
            </button>
          ))}
        </div>
        <p className="muted small">✓ = nothing spent that day. Tap a day to see what you spent.</p>
      </Card>

      {sel && (
        <Card title={`${prettyDate(sel, true)} · ${inr(cal.days.find((d) => d.date === sel)?.amount ?? 0)}`} action={<button className="link" onClick={() => openTxn({ date: sel })}>＋ Add</button>}>
          {dayTx.length ? <TxnList db={db} txns={dayTx} onEdit={openTxn} /> : <p className="muted small">No transactions on this day.</p>}
        </Card>
      )}

      {month === currentYm() && (
        <Card title="🔥 No-spend challenge">
          <div className="streak">
            <div className="streak-flame" aria-hidden data-on={ns.current > 0}>{ns.current}</div>
            <div>
              <p><b>{ns.current > 0 ? `${ns.current} day${ns.current === 1 ? '' : 's'} without optional spending${ns.spentToday ? '' : ' (including today, so far)'}.` : ns.spentToday ? 'You spent on something optional today — the streak starts again tomorrow.' : 'Start a streak today: skip snacks, shopping and outings.'}</b></p>
              <p className="muted small">{ns.thisMonth} of {ns.daysSoFar} days this month were no-spend days · best streak {ns.best} days. Bills, rent, EMIs and recurring payments don't break a streak.</p>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

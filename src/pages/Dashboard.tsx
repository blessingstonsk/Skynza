import { useMemo } from 'react';
import { useDB, useStore } from '../data/store';
import { useUI } from '../uiContext';
import { balanceSummary, budgetStatus, budgetLevel, dailySeries, forecast, goalProgress, indexDB, monthSummary, monthlyTrend, upcoming } from '../lib/calc';
import { insights, alerts as computeAlerts } from '../lib/smart';
import { Card, Empty, Money, Progress, Stat, cx } from '../components/ui';
import { CategoryDonut, SpendBars, TrendChart } from '../components/charts';
import { TxnList } from '../components/TxnList';
import { inr, pctStr } from '../lib/money';
import { currentYm, monthEnd, monthLabel, monthStart, prettyDate, today } from '../lib/dates';

export default function Dashboard() {
  const db = useDB();
  const { month, go, openTxn, openQuick } = useUI();
  const { markRecurringPaid, payEmi } = useStore();
  const idx = useMemo(() => indexDB(db), [db]);
  const s = useMemo(() => monthSummary(db, month, idx), [db, month, idx]);
  const f = useMemo(() => forecast(db, month, s), [db, month, s]);
  const bs = useMemo(() => budgetStatus(db, month, s), [db, month, s]);
  const bal = useMemo(() => balanceSummary(db), [db]);
  const ins = useMemo(() => insights(db, month, s), [db, month, s]);
  const trend = useMemo(() => monthlyTrend(db, month, 6, idx), [db, month, idx]);
  const daily = useMemo(() => dailySeries(s.txns, monthStart(month), month === currentYm() ? today() : monthEnd(month)), [s, month]);
  const up = useMemo(() => upcoming(db, Math.max(db.settings.upcomingDays, 7)), [db]);
  const al = useMemo(() => computeAlerts(db).filter((a) => a.level !== 'info').slice(0, 4), [db]);
  const isCur = month === currentYm();

  if (db.transactions.length === 0) {
    return (
      <Card>
        <Empty icon="👋" title="Welcome! Let's set up your tracker" action={
          <div className="row gap wrap center">
            <button className="btn primary" onClick={() => go('settings', { filter: { tab: 'import' } })}>Import my Excel sheet</button>
            <button className="btn" onClick={openQuick}>Add first expense</button>
            <button className="btn ghost" onClick={() => go('accounts')}>Set account balances</button>
          </div>}>
          Import your existing month sheets, or start logging today. Press <kbd>N</kbd> any time (or the ＋ button) to add an expense in seconds.
        </Empty>
      </Card>
    );
  }

  const target = db.settings.monthlySavingsTarget;
  const budgetPct = bs.total > 0 ? (bs.spent / bs.total) * 100 : 0;
  const hasData = s.count > 0;

  return (
    <div className="stack-l">
      {/* Q1, Q2, Q4, Q5 — answered first */}
      <section className="hero" aria-label={`${monthLabel(month)} summary`}>
        <div className="hero-main">
          <span className="muted">{isCur ? 'Left this month' : `Closing balance · ${monthLabel(month)}`}</span>
          <Money v={s.closing} className={cx('hero-v', s.closing < 0 && 't-neg')} />
          <span className="muted small">Opening {inr(s.opening)} + income {inr(s.income)} − expenses {inr(s.expense)}</span>
        </div>
        <div className="hero-row">
          <Stat label="Received" value={<Money v={s.income} />} tone="pos" onClick={() => go('transactions', { filter: { type: 'income' } })} />
          <Stat label="Spent" value={<Money v={s.expense} />} onClick={() => go('transactions', { filter: { type: 'expense' } })} />
          <Stat label="Saved" value={<Money v={s.savings} />} tone={s.savings < 0 ? 'neg' : 'pos'} sub={s.income > 0 ? `${pctStr(s.savingsRate)} of income` : undefined} />
        </div>
      </section>

      {al.length > 0 && (
        <div className="alert-strip" role="region" aria-label="Alerts">
          {al.map((a) => (
            <button key={a.id} type="button" className={cx('alert-pill', `al-${a.level}`)} onClick={() => a.page && go(a.page as never)}>
              <span aria-hidden>{a.level === 'bad' ? '⛔' : '⚠️'}</span> <b>{a.title}</b> <span className="muted">{a.detail}</span>
            </button>
          ))}
        </div>
      )}

      <div className="grid-dash">
        <Card title="Financial health" className="span2">
          <div className="health">
            <div>
              <div className="muted small">Current balance (all accounts)</div>
              <div className="big"><Money v={bal.liquid} /></div>
              {bal.cardOutstanding > 0 && <div className="small muted">Card dues {inr(bal.cardOutstanding)} · Net {inr(bal.net)}</div>}
            </div>
            {isCur && f.fundsSource !== 'none' && (
              <div>
                <div className="muted small">{f.fundsSource === 'salary' ? 'Salary left this month' : 'Income left this month'}</div>
                <div className={cx('big', f.fundsLeft < 0 && 't-neg')}><Money v={f.fundsLeft} /></div>
                <Progress value={f.funds > 0 ? (s.expense / f.funds) * 100 : 0} level={budgetLevel(f.funds > 0 ? (s.expense / f.funds) * 100 : 0)} label="Salary used" thin />
                <div className="small muted">{inr(s.expense)} spent of {inr(f.funds)} {f.fundsSource === 'salary' ? 'salary' : 'income'}</div>
              </div>
            )}
            {f.dailyAllowance !== null && isCur && (
              <div>
                <div className="muted small">You can spend per day</div>
                <div className={cx('big', f.dailyAllowance <= 0 && 't-neg')}><Money v={Math.max(0, f.dailyAllowance)} /></div>
                <div className="small muted">so it lasts till {prettyDate(monthEnd(month))} · {f.daysLeft} day{f.daysLeft !== 1 ? 's' : ''} left{f.pendingRecurring > 0 ? ` · after ${inr(f.pendingRecurring)} upcoming bills` : ''}</div>
              </div>
            )}
            {f.budgetRemaining !== null && (
              <div>
                <div className="muted small">Budget remaining</div>
                <div className={cx('big', f.budgetRemaining < 0 && 't-neg')}><Money v={f.budgetRemaining} /></div>
                <Progress value={budgetPct} level={budgetLevel(budgetPct)} label="Budget used" thin />
                <div className="small muted">{pctStr(budgetPct)} of {inr(bs.total)} used{bs.scope ? ' (budgeted categories)' : ''}</div>
              </div>
            )}
            {target > 0 && (
              <div>
                <div className="muted small">Savings vs target</div>
                <div className="big"><Money v={s.savings} /> <span className="muted small">/ {inr(target)}</span></div>
                <Progress value={(s.savings / target) * 100} level={s.savings >= target ? 'good' : 'neutral'} label="Savings target" thin />
              </div>
            )}
            {f.isCurrent && hasData && f.fundsSource !== 'none' && (
              <div>
                <div className="muted small">At your current pace</div>
                {f.runsOutOn ? (
                  <>
                    <div className="big t-neg">{f.fundsLeft <= 0 ? 'Salary used up' : `Runs out ~${prettyDate(f.runsOutOn)}`}</div>
                    <div className="small">
                      Everyday spending ~<b className="money">{inr(Math.round(f.everydayDaily))}/day</b> vs <b className="money">{inr(f.safeDaily)}/day</b> you can afford.
                      {f.everydayDaily > f.safeDaily ? <> Cut about <b className="money">{inr(Math.ceil(f.everydayDaily - f.safeDaily))}/day</b> to last the month.</> : null}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="big t-pos">Lasts the month</div>
                    <div className="small">About <b className="money">{inr(f.leftAtMonthEnd)}</b> of your {f.fundsSource === 'salary' ? 'salary' : 'income'} left on {prettyDate(monthEnd(month))}.</div>
                  </>
                )}
                <div className="small muted">
                  Only {f.fundsSource === 'salary' ? 'your salary' : "this month's income"} is counted. Family, rent, bills and one-off purchases (₹750+) count once; only everyday spending is projected.
                  {f.basedOnDays < 7 && !f.hasHistory ? ` Rough — based on ${f.basedOnDays} day${f.basedOnDays !== 1 ? 's' : ''} of data.` : ''}
                </div>
              </div>
            )}
            {f.budgetRemaining === null && target === 0 && (
              <p className="muted small">Set a <button className="link" onClick={() => go('budget')}>monthly budget</button> or savings target to track them here.</p>
            )}
          </div>
        </Card>

        <Card title="Upcoming bills & payments" action={<button className="link" onClick={() => go('recurring')}>All</button>}>
          {up.length === 0 ? <p className="muted small">Nothing due in the next {Math.max(db.settings.upcomingDays, 7)} days. Add rent, EMIs and subscriptions under <button className="link" onClick={() => go('recurring')}>Recurring</button>.</p> : (
            <ul className="up-list">
              {up.slice(0, 6).map((u) => (
                <li key={u.key}>
                  <span className={cx('due', u.daysLeft < 0 && 'over', u.daysLeft >= 0 && u.daysLeft <= 2 && 'soon')}>{u.daysLeft < 0 ? 'Overdue' : prettyDate(u.date)}</span>
                  <span className="ell">{u.name}</span>
                  <b className={cx('money', u.type === 'income' && 't-pos')}>{inr(u.amount)}</b>
                  {u.kind === 'recurring' && <button className="btn sm" onClick={() => { const r = db.recurring.find((x) => x.id === u.refId); if (r) void markRecurringPaid(r); }}>{u.type === 'income' ? 'Received' : 'Paid'}</button>}
                  {u.kind === 'debt' && <button className="btn sm" onClick={() => { const d = db.debts.find((x) => x.id === u.refId); if (d) void payEmi(d); }}>Paid</button>}
                  {u.kind === 'card' && <button className="btn sm" onClick={() => openTxn({ type: 'transfer', amount: u.amount, toAccountId: u.refId, description: `${u.name} payment`, accountId: db.accounts.find((a) => a.type === 'bank')?.id ?? db.accounts[0].id, paymentMethod: 'Net Banking' })}>Pay</button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {!hasData ? (
        <Card><Empty icon="📭" title={`No transactions in ${monthLabel(month)}`} action={<button className="btn primary" onClick={openQuick}>Add expense</button>} /></Card>
      ) : (
        <>
          <div className="kpis" aria-label="This month by type">
            <Stat label="Fixed" value={<Money v={s.fixed} />} icon="📌" />
            <Stat label="Variable" value={<Money v={s.variable} />} icon="🔀" />
            <Stat label="Recurring" value={<Money v={s.recurring} />} icon="↻" />
            <Stat label="Family / Support" value={<Money v={s.family} />} icon="👨‍👩‍👧" onClick={() => go('transactions', { filter: { group: 'family' } })} />
            <Stat label="Food" value={<Money v={s.food} />} icon="🍽️" onClick={() => go('transactions', { filter: { group: 'food' } })} />
            <Stat label="Transport" value={<Money v={s.transport} />} icon="🛵" onClick={() => go('transactions', { filter: { group: 'transport' } })} />
            <Stat label="EMI / Debt" value={<Money v={s.debt} />} icon="🏦" onClick={() => go('debt')} />
            <Stat label="Transactions" value={s.count} icon="🧾" sub={`avg ${inr(Math.round(f.avgDaily))}/day`} />
          </div>

          <div className="grid-dash">
            <Card title="Where the money went" action={<button className="link" onClick={() => go('reports')}>Analytics</button>}>
              <CategoryDonut items={s.byCategory} total={s.expense} onPick={(id) => go('transactions', { filter: { category: id } })} />
            </Card>
            <Card title="Insights" className="insights-card">
              {ins.length === 0 ? <p className="muted small">Insights appear once there's a little more data.</p> : (
                <ul className="insights">
                  {ins.slice(0, 8).map((i) => <li key={i.id} className={`in-${i.tone}`}><span aria-hidden>{i.icon}</span><span>{i.text}</span></li>)}
                </ul>
              )}
            </Card>
          </div>

          <div className="grid-dash">
            <Card title={`Daily spending · ${monthLabel(month, true)}`}>
              <SpendBars data={daily.map((d) => ({ key: d.date, amount: d.amount }))} labelFmt={(d) => prettyDate(d, true)} avg={f.avgDaily} />
            </Card>
            <Card title="Last 6 months">
              <TrendChart data={trend} />
            </Card>
          </div>
        </>
      )}

      <div className="grid-dash">
        <Card title="Recent transactions" action={<button className="link" onClick={() => go('transactions')}>See all</button>}>
          <TxnList db={db} txns={[...db.transactions].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 6)} onEdit={openTxn} />
        </Card>
        <Card title="Savings goals" action={<button className="link" onClick={() => go('goals')}>Manage</button>}>
          {db.goals.filter((g) => !g.archived).length === 0 ? <p className="muted small">No goals yet. <button className="link" onClick={() => go('goals')}>Add one</button> — e.g. Emergency Fund or a Laptop.</p> : (
            <ul className="goal-mini">
              {db.goals.filter((g) => !g.archived).slice(0, 4).map((g) => {
                const p = goalProgress(g);
                return (
                  <li key={g.id}>
                    <div className="row between"><span>{g.icon} {g.name}</span><span className="small"><b className="money">{inr(g.current)}</b> <span className="muted">/ {inr(g.target)}</span></span></div>
                    <Progress value={p.pct} level={p.done || p.onTrack ? 'good' : 'warning'} label={`${g.name} progress`} thin />
                    <div className="small muted">{p.done ? 'Reached 🎉' : p.onTrack ? `On track · ${pctStr(p.pct)}` : `Behind — needs ${inr(Math.ceil(p.requiredMonthly))}/month`}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

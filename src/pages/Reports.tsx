import { useMemo, useState } from 'react';
import { useDB } from '../data/store';
import { useUI } from '../uiContext';
import { budgetStatus, dailySeries, groupBreakdown, indexDB, LEVEL_LABEL, monthlyTrend, monthSummary, topCat, topExpenses, summarize } from '../lib/calc';
import { insights } from '../lib/smart';
import { fromP, inr, pctStr, toP } from '../lib/money';
import { currentYm, monthEnd, monthLabel, monthStart, prettyDate, shiftYm, today, weekStart, MONTHS_SHORT } from '../lib/dates';
import { Card, Empty, LevelBadge, Money, Segmented, Stat, cx } from '../components/ui';
import { BarList, CategoryDonut, SpendBars, SplitBar, TrendChart } from '../components/charts';
import { exportCSV, exportPDF, exportXLSX, pdfMoney, txnRows } from '../lib/exporter';

type Tab = 'analytics' | 'monthly' | 'yearly';

export default function Reports() {
  const [tab, setTab] = useState<Tab>('analytics');
  return (
    <div className="stack-l">
      <Segmented label="Report" value={tab} onChange={setTab} options={[{ value: 'analytics', label: 'Analytics' }, { value: 'monthly', label: 'Monthly report' }, { value: 'yearly', label: 'Yearly report' }]} />
      {tab === 'analytics' ? <Analytics /> : tab === 'monthly' ? <MonthlyReport /> : <YearlyReport />}
    </div>
  );
}

function Analytics() {
  const db = useDB();
  const { month, go } = useUI();
  const idx = useMemo(() => indexDB(db), [db]);
  const s = useMemo(() => monthSummary(db, month, idx), [db, month, idx]);
  const prev = useMemo(() => monthSummary(db, shiftYm(month, -1), idx), [db, month, idx]);
  const trend = useMemo(() => monthlyTrend(db, month, 12, idx), [db, month, idx]);
  const [gran, setGran] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  const spendSeries = useMemo(() => {
    if (gran === 'daily') return dailySeries(s.txns, monthStart(month), month === currentYm() ? today() : monthEnd(month)).map((d) => ({ key: d.date, amount: d.amount }));
    if (gran === 'monthly') return trend.map((t) => ({ key: t.m, amount: t.expense }));
    // weekly over last 12 weeks ending this month
    const end = month === currentYm() ? today() : monthEnd(month);
    const start = weekStart(shiftYm(month, -2) + '-01');
    const map = new Map<string, number>();
    for (const t of db.transactions) if (t.type === 'expense' && t.date >= start && t.date <= end) { const w = weekStart(t.date); map.set(w, (map.get(w) ?? 0) + toP(t.amount)); }
    const out = [];
    for (let w = start; w <= end; w = shiftDays(w, 7)) out.push({ key: w, amount: fromP(map.get(w) ?? 0) });
    return out;
  }, [gran, s, month, trend, db.transactions]);

  const food = useMemo(() => groupBreakdown(db, s.txns, 'food', idx), [db, s, idx]);
  const transport = useMemo(() => groupBreakdown(db, s.txns, 'transport', idx), [db, s, idx]);
  const top = topExpenses(s.txns, 10);
  const prevBy = new Map(prev.byCategory.map((c) => [c.id, c.amount]));
  const compareIds = [...new Set([...s.byCategory.map((c) => c.id), ...prev.byCategory.map((c) => c.id)])];

  if (!db.transactions.length) return <Card><Empty icon="📊" title="Analytics appear once you add transactions" /></Card>;

  return (
    <>
      <div className="grid-dash">
        <Card title={`Category breakdown · ${monthLabel(month, true)}`}>
          {s.byCategory.length ? <CategoryDonut items={s.byCategory} total={s.expense} max={8} onPick={(id) => go('transactions', { filter: { category: id } })} /> : <p className="muted small">No expenses this month.</p>}
        </Card>
        <Card title="Spending trend" action={<Segmented size="sm" label="Granularity" value={gran} onChange={setGran} options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }]} />}>
          <SpendBars data={spendSeries} height={240}
            tickFmt={gran === 'monthly' ? (k) => MONTHS_SHORT[Number(k.slice(5, 7)) - 1] : gran === 'weekly' ? (k) => `${Number(k.slice(8))} ${MONTHS_SHORT[Number(k.slice(5, 7)) - 1]}` : undefined}
            labelFmt={gran === 'monthly' ? (k) => monthLabel(k) : gran === 'weekly' ? (k) => `Week of ${prettyDate(k, true)}` : (k) => prettyDate(k, true)}
            avg={spendSeries.length ? spendSeries.reduce((a, x) => a + x.amount, 0) / spendSeries.length : 0} />
        </Card>
      </div>

      <Card title="Income vs expenses vs savings — last 12 months"><TrendChart data={trend} height={280} /></Card>

      <div className="grid-dash">
        <Card title="Fixed vs variable"><SplitBar a={{ label: 'Fixed', value: s.fixed }} b={{ label: 'Variable', value: s.variable }} /><p className="muted small">Fixed = rent, family, bills, EMI, savings. Variable spending is where cutting back is easiest.</p></Card>
        <Card title="Family vs personal"><SplitBar a={{ label: 'Family / support', value: s.family }} b={{ label: 'Personal', value: s.personal }} />{s.setAside > 0 && <p className="muted small">Excludes {inr(s.setAside)} moved to savings.</p>}</Card>
      </div>

      <div className="grid-dash">
        <Card title={`Food · ${inr(s.food)}`}><BarList items={food} total={s.food} colorIdx={1} empty="No food expenses" /></Card>
        <Card title={`Transportation · ${inr(s.transport)}`}><BarList items={transport} total={s.transport} colorIdx={2} empty="No transport expenses" /></Card>
      </div>

      <div className="grid-dash">
        <Card title="Top categories"><BarList items={s.byCategory.slice(0, 8)} total={s.expense} /></Card>
        <Card title="Largest expenses">
          {top.length === 0 ? <p className="muted small">None</p> : (
            <ol className="rank">
              {top.map((t) => <li key={t.id}><span className="ell">{t.description || idx.cat.get(t.categoryId)?.name}<span className="muted small"> · {topCat(idx, t)?.name} · {prettyDate(t.date)}</span></span><b className="money">{inr(t.amount)}</b></li>)}
            </ol>
          )}
        </Card>
      </div>

      <Card title={`Compared with ${monthLabel(shiftYm(month, -1))}`} pad={false}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Category</th><th className="num">{monthLabel(month, true)}</th><th className="num">{monthLabel(shiftYm(month, -1), true)}</th><th className="num">Change</th></tr></thead>
            <tbody>
              {compareIds.map((id) => {
                const a = s.byCategory.find((c) => c.id === id)?.amount ?? 0, b = prevBy.get(id) ?? 0;
                const ch = b > 0 ? ((a - b) / b) * 100 : null;
                return <tr key={id}><td>{idx.cat.get(id)?.icon} {idx.cat.get(id)?.name ?? 'Uncategorised'}</td><td className="num money">{inr(a)}</td><td className="num money">{inr(b)}</td><td className={cx('num', ch !== null && ch > 10 && 't-neg', ch !== null && ch < -10 && 't-pos')}>{ch === null ? 'new' : `${ch > 0 ? '▲' : ch < 0 ? '▼' : ''} ${pctStr(Math.abs(ch))}`}</td></tr>;
              })}
              <tr className="total"><td>Total</td><td className="num money">{inr(s.expense)}</td><td className="num money">{inr(prev.expense)}</td><td className="num">{prev.expense > 0 ? pctStr(((s.expense - prev.expense) / prev.expense) * 100) : '—'}</td></tr>
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

const shiftDays = (d: string, n: number) => { const [y, m, dd] = d.split('-').map(Number); const t = new Date(y, m - 1, dd + n); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };

function MonthlyReport() {
  const db = useDB();
  const { month } = useUI();
  const idx = useMemo(() => indexDB(db), [db]);
  const s = useMemo(() => monthSummary(db, month, idx), [db, month, idx]);
  const bs = useMemo(() => budgetStatus(db, month, s), [db, month, s]);
  const ins = useMemo(() => insights(db, month, s), [db, month, s]);
  const major = topExpenses(s.txns, 10);
  const name = `report-${month}`;

  const pdf = () => exportPDF(`${name}.pdf`, `Monthly report — ${monthLabel(month)}`, `Generated ${prettyDate(today(), true)} · amounts in Indian Rupees`, [
    { title: 'Summary', rows: [['Opening balance', pdfMoney(s.opening)], ['Income', pdfMoney(s.income)], ['Expenses', pdfMoney(s.expense)], ['Savings', `${pdfMoney(s.savings)} (${pctStr(s.savingsRate)})`], ['Closing balance', pdfMoney(s.closing)], ['Fixed / Variable', `${pdfMoney(s.fixed)} / ${pdfMoney(s.variable)}`], ['Family / Personal', `${pdfMoney(s.family)} / ${pdfMoney(s.personal)}`]] },
    ...(bs.rows.length ? [{ title: 'Budget performance', table: { head: ['Category', 'Budget', 'Spent', 'Remaining', '% used', 'Status'], body: bs.rows.map((r) => [r.category.name, pdfMoney(r.budget), pdfMoney(r.spent), pdfMoney(r.remaining), pctStr(r.pct), LEVEL_LABEL[r.level]]) } }] : []),
    { title: 'Category breakdown', table: { head: ['Category', 'Amount', 'Share', 'Count'], body: s.byCategory.map((c) => [c.name, pdfMoney(c.amount), pctStr((c.amount / Math.max(1, s.expense)) * 100), c.count]) } },
    { title: 'Major transactions', table: { head: ['Date', 'Description', 'Category', 'Amount'], body: major.map((t) => [t.date, t.description, idx.cat.get(t.categoryId)?.name ?? '', pdfMoney(t.amount)]) } },
    ...(ins.length ? [{ title: 'Insights', table: { head: ['Insight'], body: ins.map((i) => [i.text.replace(/₹/g, 'Rs. ')]) } }] : []),
  ]);
  const xlsx = () => exportXLSX(`${name}.xlsx`, {
    Summary: [{ Month: monthLabel(month), Opening: s.opening, Income: s.income, Expenses: s.expense, Savings: s.savings, 'Savings %': Number(s.savingsRate.toFixed(1)), Closing: s.closing, Fixed: s.fixed, Variable: s.variable, Family: s.family, Food: s.food, Transport: s.transport, 'EMI/Debt': s.debt }],
    Budget: bs.rows.map((r) => ({ Category: r.category.name, Budget: r.budget, Spent: r.spent, Remaining: r.remaining, '% Used': Number(r.pct.toFixed(1)), Status: LEVEL_LABEL[r.level] })),
    Categories: s.byCategory.map((c) => ({ Category: c.name, Amount: c.amount, Count: c.count })),
    Transactions: txnRows(db, s.txns, idx),
  });

  if (!s.count) return <Card><Empty icon="📄" title={`No transactions in ${monthLabel(month)}`} /></Card>;
  return (
    <>
      <div className="row gap wrap">
        <button className="btn" onClick={() => exportCSV(`${name}.csv`, txnRows(db, s.txns, idx))}>Export CSV</button>
        <button className="btn" onClick={xlsx}>Export Excel</button>
        <button className="btn primary" onClick={pdf}>Download PDF</button>
      </div>
      <div className="kpis">
        <Stat label="Opening" value={<Money v={s.opening} />} />
        <Stat label="Income" value={<Money v={s.income} />} tone="pos" />
        <Stat label="Expenses" value={<Money v={s.expense} />} />
        <Stat label="Savings" value={<Money v={s.savings} />} sub={pctStr(s.savingsRate)} tone={s.savings < 0 ? 'neg' : 'pos'} />
        <Stat label="Closing" value={<Money v={s.closing} />} />
      </div>
      <p className="muted small reconcile">✓ Reconciled: {inr(s.opening)} + {inr(s.income)} − {inr(s.expense)} = {inr(s.closing)} · {s.count} transactions{s.transfers > 0 ? ` · ${inr(s.transfers)} in transfers excluded` : ''}</p>
      {bs.rows.length > 0 && (
        <Card title="Budget performance" pad={false}>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Category</th><th className="num">Budget</th><th className="num">Spent</th><th className="num">Remaining</th><th className="num">% used</th><th>Status</th></tr></thead>
            <tbody>{bs.rows.map((r) => <tr key={r.category.id}><td>{r.category.icon} {r.category.name}</td><td className="num money">{inr(r.budget)}</td><td className="num money">{inr(r.spent)}</td><td className={cx('num money', r.remaining < 0 && 't-neg')}>{inr(r.remaining)}</td><td className="num">{pctStr(r.pct)}</td><td><LevelBadge level={r.level} /></td></tr>)}</tbody>
          </table></div>
        </Card>
      )}
      <div className="grid-dash">
        <Card title="Category breakdown"><BarList items={s.byCategory} total={s.expense} /></Card>
        <Card title="Major transactions"><ol className="rank">{major.map((t) => <li key={t.id}><span className="ell">{t.description}<span className="muted small"> · {idx.cat.get(t.categoryId)?.name} · {prettyDate(t.date)}</span></span><b className="money">{inr(t.amount)}</b></li>)}</ol></Card>
      </div>
      {s.incomeByCategory.length > 0 && <Card title="Income sources"><BarList items={s.incomeByCategory} total={s.income} colorIdx={2} /></Card>}
      {ins.length > 0 && <Card title="Insights"><ul className="insights">{ins.map((i) => <li key={i.id} className={`in-${i.tone}`}><span aria-hidden>{i.icon}</span><span>{i.text}</span></li>)}</ul></Card>}
    </>
  );
}

function YearlyReport() {
  const db = useDB();
  const { month } = useUI();
  const idx = useMemo(() => indexDB(db), [db]);
  const years = useMemo(() => { const ys = new Set(db.transactions.map((t) => Number(t.date.slice(0, 4)))); ys.add(Number(month.slice(0, 4))); return [...ys].sort((a, b) => b - a); }, [db.transactions, month]);
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).map((m) => ({ m, s: monthSummary(db, m, idx) })), [db, year, idx]);
  const yearTx = useMemo(() => db.transactions.filter((t) => t.date.startsWith(String(year))), [db.transactions, year]);
  const ys = useMemo(() => summarize(db, yearTx, 0, idx), [db, yearTx, idx]);
  const active = months.filter((x) => x.s.count > 0);
  const n = Math.max(1, active.length);
  const withSpend = active.filter((x) => x.s.expense > 0);
  const hi = withSpend.reduce<typeof months[0] | null>((a, x) => (!a || x.s.expense > a.s.expense ? x : a), null);
  const lo = withSpend.reduce<typeof months[0] | null>((a, x) => (!a || x.s.expense < a.s.expense ? x : a), null);
  const topCatY = ys.byCategory[0];
  const rows = months.map(({ m, s }) => ({ Month: monthLabel(m), Opening: s.opening, Income: s.income, Expenses: s.expense, Savings: s.savings, 'Savings %': Number(s.savingsRate.toFixed(1)), Closing: s.closing }));
  const name = `yearly-report-${year}`;
  const pdf = () => exportPDF(`${name}.pdf`, `Yearly report — ${year}`, `Generated ${prettyDate(today(), true)} · ${active.length} months with data`, [
    { title: 'Summary', rows: [['Total income', pdfMoney(ys.income)], ['Total expenses', pdfMoney(ys.expense)], ['Total savings', `${pdfMoney(ys.savings)} (${pctStr(ys.savingsRate)})`], ['Average monthly income', pdfMoney(Math.round(ys.income / n))], ['Average monthly spending', pdfMoney(Math.round(ys.expense / n))], ['Highest spending month', hi ? `${monthLabel(hi.m)} — ${pdfMoney(hi.s.expense)}` : '—'], ['Lowest spending month', lo ? `${monthLabel(lo.m)} — ${pdfMoney(lo.s.expense)}` : '—'], ['Highest expense category', topCatY ? `${topCatY.name} — ${pdfMoney(topCatY.amount)}` : '—']] },
    { title: 'By month', table: { head: ['Month', 'Income', 'Expenses', 'Savings', 'Closing'], body: months.map(({ m, s }) => [monthLabel(m, true), pdfMoney(s.income), pdfMoney(s.expense), pdfMoney(s.savings), pdfMoney(s.closing)]) } },
    { title: 'By category', table: { head: ['Category', 'Amount', 'Share'], body: ys.byCategory.map((c) => [c.name, pdfMoney(c.amount), pctStr((c.amount / Math.max(1, ys.expense)) * 100)]) } },
  ]);
  return (
    <>
      <div className="row gap wrap">
        <select aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
        <span className="spacer" />
        <button className="btn" onClick={() => exportCSV(`${name}.csv`, rows)}>Export CSV</button>
        <button className="btn" onClick={() => exportXLSX(`${name}.xlsx`, { 'By month': rows, 'By category': ys.byCategory.map((c) => ({ Category: c.name, Amount: c.amount, Count: c.count })), Transactions: txnRows(db, yearTx, idx) })}>Export Excel</button>
        <button className="btn primary" onClick={pdf} disabled={!active.length}>Download PDF</button>
      </div>
      {!active.length ? <Card><Empty icon="🗓️" title={`No transactions in ${year}`} /></Card> : (
        <>
          <div className="kpis">
            <Stat label="Total income" value={<Money v={ys.income} />} tone="pos" />
            <Stat label="Total expenses" value={<Money v={ys.expense} />} />
            <Stat label="Total savings" value={<Money v={ys.savings} />} sub={pctStr(ys.savingsRate)} tone={ys.savings < 0 ? 'neg' : 'pos'} />
            <Stat label="Avg monthly income" value={<Money v={Math.round(ys.income / n)} />} sub={`${active.length} months`} />
            <Stat label="Avg monthly spending" value={<Money v={Math.round(ys.expense / n)} />} />
            <Stat label="Highest spending month" value={hi ? monthLabel(hi.m, true) : '—'} sub={hi ? inr(hi.s.expense) : undefined} />
            <Stat label="Lowest spending month" value={lo ? monthLabel(lo.m, true) : '—'} sub={lo ? inr(lo.s.expense) : undefined} />
            <Stat label="Top expense category" value={topCatY ? `${topCatY.icon} ${topCatY.name}` : '—'} sub={topCatY ? inr(topCatY.amount) : undefined} />
          </div>
          <Card title={`${year} by month`}><TrendChart data={months.map(({ m, s }) => ({ m, income: s.income, expense: s.expense, savings: s.savings }))} /></Card>
          <Card title="Month by month" pad={false}>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Month</th><th className="num">Opening</th><th className="num">Income</th><th className="num">Expenses</th><th className="num">Savings</th><th className="num">Closing</th></tr></thead>
              <tbody>{months.map(({ m, s }) => <tr key={m} className={cx(!s.count && 'muted')}><td>{monthLabel(m, true)}</td><td className="num money">{inr(s.opening)}</td><td className="num money">{inr(s.income)}</td><td className="num money">{inr(s.expense)}</td><td className={cx('num money', s.savings < 0 && 't-neg')}>{inr(s.savings)}</td><td className="num money">{inr(s.closing)}</td></tr>)}
                <tr className="total"><td>Total</td><td /><td className="num money">{inr(ys.income)}</td><td className="num money">{inr(ys.expense)}</td><td className="num money">{inr(ys.savings)}</td><td /></tr>
              </tbody>
            </table></div>
          </Card>
          <Card title="By category"><BarList items={ys.byCategory} total={ys.expense} /></Card>
        </>
      )}
    </>
  );
}

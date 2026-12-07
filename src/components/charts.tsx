import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceLine } from 'recharts';
import { inr, inrShort, pctStr } from '../lib/money';
import type { CatAmount } from '../lib/calc';
import { monthLabel, parseYmd } from '../lib/dates';

const LIGHT = { series: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'], grid: '#e7e5df', axis: '#6b6a64', income: '#1baf7a', expense: '#eb6834', savings: '#2a78d6', other: '#a8a69e' };
const DARK = { series: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'], grid: '#33332f', axis: '#a3a29a', income: '#199e70', expense: '#d95926', savings: '#3987e5', other: '#6e6d66' };

export function useChartTheme() {
  const get = () => {
    const forced = document.documentElement.dataset.theme;
    const dark = forced ? forced === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    return dark ? DARK : LIGHT;
  };
  const [t, setT] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setT(get());
    mq.addEventListener('change', on);
    const mo = new MutationObserver(on);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { mq.removeEventListener('change', on); mo.disconnect(); };
  }, []);
  return t;
}

function Tip({ active, payload, label, labelFmt }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string; labelFmt?: (l: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="tip">
      {label !== undefined && <div className="tip-h">{labelFmt ? labelFmt(String(label)) : label}</div>}
      {payload.map((p) => (
        <div key={p.name} className="tip-r"><span className="sw" style={{ background: p.color }} />{p.name}<b className="money">{inr(p.value)}</b></div>
      ))}
    </div>
  );
}

/** Income vs Expense vs Savings per month. */
export function TrendChart({ data, height = 260 }: { data: { m: string; income: number; expense: number; savings: number }[]; height?: number }) {
  const th = useChartTheme();
  return (
    <div style={{ height }} role="img" aria-label="Monthly income, expenses and savings">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke={th.grid} />
          <XAxis dataKey="m" tickFormatter={(m) => monthLabel(m, true).split(' ')[0]} tick={{ fill: th.axis, fontSize: 12 }} axisLine={false} tickLine={false} />
          <YAxis tickFormatter={inrShort} tick={{ fill: th.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={54} />
          <ReferenceLine y={0} stroke={th.axis} />
          <Tooltip content={<Tip labelFmt={(m) => monthLabel(m)} />} cursor={{ fill: th.grid, opacity: 0.5 }} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="income" name="Income" fill={th.income} radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Bar dataKey="expense" name="Expenses" fill={th.expense} radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Bar dataKey="savings" name="Savings" fill={th.savings} radius={[4, 4, 0, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Spending per day/week/month bucket. */
export function SpendBars({ data, height = 200, labelFmt, tickFmt, avg }: { data: { key: string; amount: number }[]; height?: number; labelFmt?: (k: string) => string; tickFmt?: (k: string) => string; avg?: number }) {
  const th = useChartTheme();
  return (
    <div style={{ height }} role="img" aria-label="Spending over time">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="18%">
          <CartesianGrid vertical={false} stroke={th.grid} />
          <XAxis dataKey="key" tickFormatter={tickFmt ?? ((d) => String(parseYmd(d).getDate()))} tick={{ fill: th.axis, fontSize: 11 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={8} />
          <YAxis tickFormatter={inrShort} tick={{ fill: th.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={50} />
          <Tooltip content={<Tip labelFmt={labelFmt} />} cursor={{ fill: th.grid, opacity: 0.5 }} />
          {avg !== undefined && avg > 0 && <ReferenceLine y={avg} stroke={th.axis} strokeDasharray="4 4" label={{ value: `avg ${inrShort(avg)}`, position: 'insideTopRight', fill: th.axis, fontSize: 11 }} />}
          <Bar dataKey="amount" name="Spent" fill={th.series[0]} radius={[4, 4, 0, 0]} maxBarSize={28} animationDuration={800} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Donut + ranked legend list (the list doubles as the table view). */
export function CategoryDonut({ items, total, onPick, max = 7 }: { items: CatAmount[]; total: number; onPick?: (id: string) => void; max?: number }) {
  const th = useChartTheme();
  const top = items.slice(0, max);
  const rest = items.slice(max).reduce((a, c) => a + c.amount, 0);
  const data = [...top.map((c, i) => ({ ...c, fill: th.series[i % th.series.length] })), ...(rest > 0 ? [{ id: '_other', name: 'Other', icon: '', color: '', amount: rest, count: 0, fill: th.other }] : [])];
  if (!data.length) return null;
  return (
    <div className="donut-wrap">
      <div className="donut" role="img" aria-label="Spending by category">
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data} dataKey="amount" nameKey="name" innerRadius="62%" outerRadius="100%" paddingAngle={data.length > 1 ? 1.5 : 0} stroke="none" animationBegin={150} animationDuration={900}>
              {data.map((d) => <Cell key={d.id} fill={d.fill} />)}
            </Pie>
            <Tooltip content={<Tip />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="donut-c"><span className="muted small">Total</span><b className="money">{inrShort(total)}</b></div>
      </div>
      <ul className="legend-list">
        {data.map((d) => (
          <li key={d.id}>
            <button type="button" className="legend-row" onClick={() => d.id !== '_other' && onPick?.(d.id)} disabled={!onPick || d.id === '_other'}>
              <span className="sw" style={{ background: d.fill }} />
              <span className="ell">{d.icon} {d.name}</span>
              <span className="muted small">{pctStr((d.amount / Math.max(1, total)) * 100)}</span>
              <b className="money">{inr(d.amount)}</b>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ranked horizontal bars in plain HTML — readable on phones, exact values always visible. */
export function BarList({ items, total, colorIdx = 0, empty = 'No data' }: { items: { id: string; name: string; amount: number; icon?: string; sub?: string }[]; total?: number; colorIdx?: number; empty?: string }) {
  const th = useChartTheme();
  const max = Math.max(1, ...items.map((i) => i.amount));
  if (!items.length) return <p className="muted small">{empty}</p>;
  return (
    <ul className="barlist">
      {items.map((i) => (
        <li key={i.id}>
          <div className="barlist-t"><span className="ell">{i.icon} {i.name}{i.sub && <span className="muted small"> · {i.sub}</span>}</span><b className="money">{inr(i.amount)}{total ? <span className="muted small"> {pctStr((i.amount / Math.max(1, total)) * 100)}</span> : null}</b></div>
          <div className="barlist-b"><span style={{ width: `${(i.amount / max) * 100}%`, background: th.series[colorIdx] }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** A single 100% bar split in two (fixed vs variable, family vs personal). */
export function SplitBar({ a, b }: { a: { label: string; value: number }; b: { label: string; value: number } }) {
  const th = useChartTheme();
  const tot = a.value + b.value;
  const pa = tot > 0 ? (a.value / tot) * 100 : 50;
  return (
    <div>
      <div className="split" role="img" aria-label={`${a.label} ${pctStr(pa)}, ${b.label} ${pctStr(100 - pa)}`}>
        <span style={{ width: `${pa}%`, background: th.series[0] }} />
        <span style={{ width: `${100 - pa}%`, background: th.series[1] }} />
      </div>
      <div className="split-l">
        <span><i className="sw" style={{ background: th.series[0] }} />{a.label} <b className="money">{inr(a.value)}</b> <span className="muted">{tot ? pctStr(pa) : ''}</span></span>
        <span><i className="sw" style={{ background: th.series[1] }} />{b.label} <b className="money">{inr(b.value)}</b> <span className="muted">{tot ? pctStr(100 - pa) : ''}</span></span>
      </div>
    </div>
  );
}

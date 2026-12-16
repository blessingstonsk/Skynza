import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { inr, inrShort, pctStr } from '../lib/money';
import type { CatAmount } from '../lib/calc';
import { monthLabel, parseYmd } from '../lib/dates';
import { arcPath, barPath, barSlots, niceTicks, sliceAngles, sliceAt, tickIndexes } from '../lib/chartMath';
import { cx } from './ui';

// Charts drawn as plain SVG (no chart library, which keeps the app file small).
// Colours are CSS variables (--ch-* in styles.css), so they follow the light/dark theme by themselves.

const SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `var(--ch-${i})`);

/** The element's width in CSS pixels, kept current as it resizes (0 until measured). */
function useWidth<T extends HTMLElement>(): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Closes a tooltip opened by a tap once the next tap lands outside the chart. */
function useTapOutside(ref: RefObject<HTMLElement>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: globalThis.PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);
}

/** Keyboard focus (Tab), as opposed to focus from a click or tap. */
const keyboardFocus = (el: Element) => { try { return el.matches(':focus-visible'); } catch { return false; } };

/** What the mouse, finger or keyboard is on: item i, at x/y inside the chart box. */
interface Hover { i: number; x: number; y: number; touch: boolean }

/**
 * The hover/tap box. It sits beside the point and flips sides to stay inside the chart; for a finger
 * it goes above the point so the finger does not hide it. After it appears it glides between points.
 */
function Tip({ x, y, above, children }: { x: number; y: number; above: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.offsetParent as HTMLElement | null | undefined;
    if (!el || !box) return;
    const w = box.clientWidth, h = box.clientHeight, tw = el.offsetWidth, th = el.offsetHeight, g = 12;
    let left = x + g;
    if (left + tw > w) left = x - g - tw >= 0 ? x - g - tw : Math.max(0, w - tw);
    let top = above ? y - g - th : y + g;
    if (above ? top < 0 : top + th > h) top = above ? y + g : y - g - th;
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(0, top))}px)`;
    if (!placed.current) { // appear in place, without gliding in from the corner
      placed.current = true;
      el.style.transition = 'none';
      void el.offsetWidth;
      el.style.transition = '';
    }
  });
  return <div ref={ref} className="tip ch-tip" aria-hidden="true">{children}</div>;
}

interface BarSeries { name: string; color: string }
interface BarRow { key: string; values: number[] }

const LEGEND_H = 24; // the legend row under a chart
const AXIS_H = 24; // the month/day labels under the bars

/** The dashed average line, labelled at its right end. */
function AvgLine({ y, x0, x1, font, text }: { y: number; x0: number; x1: number; font: number; text: string }) {
  const below = y - 5 - font < 0; // no room above the line: write the label under it
  return (
    <g>
      <line className="ch-avg" x1={x0} x2={x1} y1={y} y2={y} />
      <text className="ch-ax ch-halo" x={x1 - 4} y={below ? y + 5 : y - 5} dy={below ? '0.71em' : undefined} textAnchor="end" fontSize={font}>{text}</text>
    </g>
  );
}

/**
 * Bars over time, one or more series side by side, with a y axis in ₹, a tooltip on hover, tap or
 * arrow keys, an optional legend and a table of the same numbers for screen readers.
 */
function Bars({ label, keyName, rows, series, height, yWidth, font, xFmt, tipFmt, maxBar, catGap, barGap = 2, avg, zeroLine, legend }: {
  label: string; keyName: string; rows: BarRow[]; series: BarSeries[]; height: number; yWidth: number; font: number;
  xFmt: (key: string) => string; tipFmt: (key: string) => string; maxBar: number; catGap: number; barGap?: number;
  avg?: number; zeroLine?: boolean; legend?: boolean;
}) {
  const [box, w] = useWidth<HTMLDivElement>();
  const [hov, setHov] = useState<Hover | null>(null);
  useTapOutside(box, hov !== null, () => setHov(null));

  const n = rows.length;
  const svgH = height - (legend ? LEGEND_H : 0);
  const x0 = yWidth, x1 = Math.max(x0 + 1, w - 4), y0 = 8, y1 = Math.max(y0 + 1, svgH - AXIS_H);
  const band = (x1 - x0) / Math.max(1, n);
  const vals = rows.flatMap((r) => r.values);
  const ticks = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals));
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const Y = (v: number) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
  const zero = Y(0);
  const { offsets, size } = barSlots(band, series.length, catGap, barGap, maxBar);
  const labels = rows.map((r) => xFmt(r.key));
  const shown = tickIndexes(n, band, Math.max(0, ...labels.map((l) => l.length)) * font * 0.62 + 8);
  const replay = `${n}|${rows[0]?.key}|${rows[n - 1]?.key}`; // a different set of bars grows in again
  const atBar = (i: number): Hover => ({ i, x: x0 + (i + 0.5) * band, y: y0, touch: false });

  const onPointer = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    if (!n || px < x0 || px > x1) { setHov(null); return; }
    setHov({ i: Math.min(n - 1, Math.floor((px - x0) / band)), x: px, y: Math.min(e.clientY - r.top, y1), touch: e.pointerType === 'touch' });
  };
  const onKey = (e: KeyboardEvent) => {
    const c = hov ? hov.i : -1;
    const keys: Record<string, number> = { ArrowRight: c < 0 ? 0 : Math.min(n - 1, c + 1), ArrowLeft: c < 0 ? n - 1 : Math.max(0, c - 1), Home: 0, End: n - 1, Escape: -1 };
    const to = keys[e.key];
    if (to === undefined || !n) return;
    e.preventDefault();
    setHov(to < 0 ? null : atBar(to));
  };

  return (
    <div className="chart">
      <div ref={box} className="ch-box" style={{ height: svgH }}>
        {w > 0 && (
          <svg width={w} height={svgH} role="img" aria-label={label} tabIndex={0}
            onPointerDown={onPointer} onPointerMove={onPointer}
            onPointerLeave={(e) => { if (e.pointerType !== 'touch') setHov(null); }}
            onPointerCancel={() => setHov(null)}
            onKeyDown={onKey}
            onFocus={(e) => { if (!hov && n && keyboardFocus(e.currentTarget)) setHov(atBar(n - 1)); }}
            onBlur={() => setHov(null)}>
            {ticks.map((t) => (
              <g key={t}>
                <line className="ch-grid" x1={x0} x2={x1} y1={Y(t)} y2={Y(t)} />
                <text className="ch-ax" x={x0 - 8} y={Y(t)} dy="0.355em" textAnchor="end" fontSize={font}>{inrShort(t)}</text>
              </g>
            ))}
            {shown.map((i) => <text key={i} className="ch-ax" x={x0 + (i + 0.5) * band} y={y1 + 8} dy="0.71em" textAnchor="middle" fontSize={font}>{labels[i]}</text>)}
            {hov && <rect className="ch-cur" x={x0 + hov.i * band} y={y0} width={band} height={y1 - y0} />}
            <g key={replay}>
              {rows.map((r, i) => r.values.map((v, j) => (v ? (
                <path key={`${i}.${j}`} className={cx('ch-bar', v < 0 && 'dn')}
                  d={barPath(x0 + i * band + offsets[j], Math.min(Y(v), zero), size, Math.abs(Y(v) - zero), 4, v < 0)}
                  style={{ fill: series[j].color, animationDelay: `${Math.round(60 + (i / Math.max(1, n - 1)) * 240)}ms` }} />
              ) : null)))}
            </g>
            {zeroLine && <line className="ch-zero" x1={x0} x2={x1} y1={zero} y2={zero} />}
            {avg !== undefined && avg > 0 && <AvgLine y={Y(avg)} x0={x0} x1={x1} font={font} text={`avg ${inrShort(avg)}`} />}
          </svg>
        )}
        {hov && rows[hov.i] && (
          <Tip x={hov.x} y={hov.y} above={hov.touch}>
            <div className="tip-h">{tipFmt(rows[hov.i].key)}</div>
            {series.map((s, j) => (
              <div key={s.name} className="tip-r"><span className="sw" style={{ background: s.color }} />{s.name}<b className="money">{inr(rows[hov.i].values[j])}</b></div>
            ))}
          </Tip>
        )}
      </div>
      {legend && (
        <div className="ch-legend" aria-hidden="true">
          {series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}
        </div>
      )}
      <table className="sr-only">
        <caption>{label}</caption>
        <thead><tr><th scope="col">{keyName}</th>{series.map((s) => <th key={s.name} scope="col">{s.name}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.key}><th scope="row">{tipFmt(r.key)}</th>{r.values.map((v, j) => <td key={j}>{inr(v)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const TREND: BarSeries[] = [
  { name: 'Income', color: 'var(--ch-income)' },
  { name: 'Expenses', color: 'var(--ch-expense)' },
  { name: 'Savings', color: 'var(--ch-savings)' },
];

/** Income vs Expense vs Savings per month. */
export function TrendChart({ data, height = 260 }: { data: { m: string; income: number; expense: number; savings: number }[]; height?: number }) {
  return (
    <Bars label="Monthly income, expenses and savings" keyName="Month" series={TREND} height={height} legend zeroLine
      rows={data.map((d) => ({ key: d.m, values: [d.income, d.expense, d.savings] }))}
      yWidth={54} font={12} maxBar={22} catGap={0.22}
      xFmt={(m) => monthLabel(m, true).split(' ')[0]} tipFmt={(m) => monthLabel(m)} />
  );
}

const SPENT: BarSeries[] = [{ name: 'Spent', color: 'var(--ch-1)' }];

/** Spending per day/week/month bucket. */
export function SpendBars({ data, height = 200, labelFmt, tickFmt, avg }: { data: { key: string; amount: number }[]; height?: number; labelFmt?: (k: string) => string; tickFmt?: (k: string) => string; avg?: number }) {
  return (
    <Bars label="Spending over time" keyName="Period" series={SPENT} height={height} avg={avg}
      rows={data.map((d) => ({ key: d.key, values: [d.amount] }))}
      yWidth={50} font={11} maxBar={28} catGap={0.18}
      xFmt={tickFmt ?? ((d) => String(parseYmd(d).getDate()))} tipFmt={labelFmt ?? ((k) => k)} />
  );
}

const R_OUT = 50, R_IN = 31; // in the donut's 100 × 100 drawing: the hole is 62% across
const SWEEP = 256; // just over the ring's circumference (2π × 40.5); the chSweep keyframes in styles.css start from it

/** Donut + ranked legend list (the list doubles as the table view). */
export function CategoryDonut({ items, total, onPick, max = 7 }: { items: CatAmount[]; total: number; onPick?: (id: string) => void; max?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Hover | null>(null);
  const [hi, setHi] = useState<number | null>(null); // legend row under the mouse or keyboard focus
  useTapOutside(box, tip !== null, () => setTip(null));
  const maskId = `dn${useId().replace(/[^\w-]/g, '')}`;
  const top = items.slice(0, max);
  const rest = items.slice(max).reduce((a, c) => a + c.amount, 0);
  const data = [...top.map((c, i) => ({ ...c, fill: SERIES[i % SERIES.length] })), ...(rest > 0 ? [{ id: '_other', name: 'Other', icon: '', color: '', amount: rest, count: 0, fill: 'var(--ch-other)' }] : [])];
  if (!data.length) return null;
  const slices = sliceAngles(data.map((d) => d.amount));
  const on = tip ? tip.i : hi;
  const t = tip ? data[tip.i] : undefined;
  const share = (v: number) => pctStr((v / Math.max(1, total)) * 100);

  const onPointer = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const b = box.current?.getBoundingClientRect();
    const s = Math.min(r.width, r.height) / 100;
    const dx = (e.clientX - r.left - r.width / 2) / s, dy = (e.clientY - r.top - r.height / 2) / s;
    const d = Math.hypot(dx, dy);
    const i = b && d >= R_IN && d <= R_OUT ? sliceAt(slices, (Math.atan2(dx, -dy) * 180) / Math.PI) : -1;
    setTip(b && i >= 0 ? { i, x: e.clientX - b.left, y: e.clientY - b.top, touch: e.pointerType === 'touch' } : null);
  };

  return (
    <div className="donut-wrap">
      <div className="donut" ref={box}>
        <svg viewBox="0 0 100 100" width="100%" height="100%" role="img" aria-label="Spending by category"
          onPointerDown={onPointer} onPointerMove={onPointer}
          onPointerLeave={(e) => { if (e.pointerType !== 'touch') setTip(null); }}
          onPointerCancel={() => setTip(null)}>
          <mask id={maskId}>
            {/* A ring that draws itself clockwise from 12 o'clock and reveals the slices (new data sweeps in again). */}
            <circle key={data.map((x) => x.id).join()} className="ch-sweep" cx={50} cy={50} r={(R_IN + R_OUT) / 2} fill="none" stroke="#fff"
              strokeWidth={R_OUT - R_IN + 2} strokeDasharray={SWEEP} transform="rotate(-90 50 50)" />
          </mask>
          <g mask={`url(#${maskId})`}>
            {data.map((x, i) => (
              <path key={x.id} className={cx('ch-slice', on !== null && on !== i && 'dim')} d={arcPath(50, 50, R_IN, R_OUT, slices[i].a0, slices[i].a1)} style={{ fill: x.fill }} />
            ))}
          </g>
        </svg>
        <div className="donut-c"><span className="muted small">Total</span><b className="money">{inrShort(total)}</b></div>
        {tip && t && (
          <Tip x={tip.x} y={tip.y} above={tip.touch}>
            <div className="tip-r"><span className="sw" style={{ background: t.fill }} />{t.icon ? `${t.icon} ` : ''}{t.name}<b className="money">{inr(t.amount)}</b></div>
            <div className="muted">{share(t.amount)} of spending</div>
          </Tip>
        )}
      </div>
      <ul className="legend-list">
        {data.map((d, i) => (
          <li key={d.id}>
            <button type="button" className={cx('legend-row', on === i && 'on')} onClick={() => d.id !== '_other' && onPick?.(d.id)} disabled={!onPick || d.id === '_other'}
              onPointerEnter={() => setHi(i)} onPointerLeave={() => setHi(null)} onFocus={() => setHi(i)} onBlur={() => setHi(null)}>
              <span className="sw" style={{ background: d.fill }} />
              <span className="ell">{d.icon} {d.name}</span>
              <span className="muted small">{share(d.amount)}</span>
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
  const max = Math.max(1, ...items.map((i) => i.amount));
  if (!items.length) return <p className="muted small">{empty}</p>;
  return (
    <ul className="barlist">
      {items.map((i) => (
        <li key={i.id}>
          <div className="barlist-t"><span className="ell">{i.icon} {i.name}{i.sub && <span className="muted small"> · {i.sub}</span>}</span><b className="money">{inr(i.amount)}{total ? <span className="muted small"> {pctStr((i.amount / Math.max(1, total)) * 100)}</span> : null}</b></div>
          <div className="barlist-b"><span style={{ width: `${(i.amount / max) * 100}%`, background: SERIES[colorIdx % SERIES.length] }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** A single 100% bar split in two (fixed vs variable, family vs personal). */
export function SplitBar({ a, b }: { a: { label: string; value: number }; b: { label: string; value: number } }) {
  const tot = a.value + b.value;
  const pa = tot > 0 ? (a.value / tot) * 100 : 50;
  return (
    <div>
      <div className="split" role="img" aria-label={`${a.label} ${pctStr(pa)}, ${b.label} ${pctStr(100 - pa)}`}>
        <span style={{ width: `${pa}%`, background: SERIES[0] }} />
        <span style={{ width: `${100 - pa}%`, background: SERIES[1] }} />
      </div>
      <div className="split-l">
        <span><i className="sw" style={{ background: SERIES[0] }} />{a.label} <b className="money">{inr(a.value)}</b> <span className="muted">{tot ? pctStr(pa) : ''}</span></span>
        <span><i className="sw" style={{ background: SERIES[1] }} />{b.label} <b className="money">{inr(b.value)}</b> <span className="muted">{tot ? pctStr(100 - pa) : ''}</span></span>
      </div>
    </div>
  );
}

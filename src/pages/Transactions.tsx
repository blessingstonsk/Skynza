import { useEffect, useMemo, useState } from 'react';
import { useDB, useStore } from '../data/store';
import { useUI } from '../uiContext';
import type { Transaction } from '../lib/types';
import { indexDB, topCat } from '../lib/calc';
import { anomalies, findDuplicates } from '../lib/smart';
import { addDays, monthEnd, monthLabel, monthStart, prettyDate, today, weekStart } from '../lib/dates';
import { fromP, inr, toP } from '../lib/money';
import { Card, Empty, Segmented, Select, useConfirm, cx } from '../components/ui';
import { TxnList } from '../components/TxnList';
import { PAYMENT_METHODS, topCategories } from '../components/pickers';
import { exportCSV, exportXLSX, txnRows } from '../lib/exporter';

type Range = 'today' | 'yesterday' | 'week' | 'month' | 'custom' | 'all';

export default function Transactions() {
  const db = useDB();
  const { remove } = useStore();
  const { month, openTxn, openQuick, navFilter } = useUI();
  const confirm = useConfirm();
  const idx = useMemo(() => indexDB(db), [db]);
  const [range, setRange] = useState<Range>('month');
  const [from, setFrom] = useState(monthStart(month));
  const [to, setTo] = useState(monthEnd(month));
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [cat, setCat] = useState('');
  const [group, setGroup] = useState('');
  const [acc, setAcc] = useState('');
  const [method, setMethod] = useState('');
  const [rec, setRec] = useState('');
  const [flag, setFlag] = useState('');
  const [view, setView] = useState<'list' | 'table'>(() => (window.innerWidth > 900 ? 'table' : 'list'));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => {
    if (!navFilter) return;
    setType(navFilter.type ?? ''); setCat(navFilter.category ?? ''); setGroup(navFilter.group ?? '');
    if (navFilter.category || navFilter.group) setType('expense');
  }, [navFilter]);
  useEffect(() => { if (range === 'month') { setFrom(monthStart(month)); setTo(monthEnd(month)); } }, [month, range]);

  const [lo, hi] = useMemo((): [string, string] => {
    const t = today();
    switch (range) {
      case 'today': return [t, t];
      case 'yesterday': return [addDays(t, -1), addDays(t, -1)];
      case 'week': return [weekStart(t), t];
      case 'month': return [monthStart(month), monthEnd(month)];
      case 'custom': return [from || '0000-01-01', to || '9999-12-31'];
      default: return ['0000-01-01', '9999-12-31'];
    }
  }, [range, month, from, to]);

  const anomalyIds = useMemo(() => new Set(anomalies(db, db.transactions.filter((t) => t.date >= lo && t.date <= hi)).map((a) => a.txn.id)), [db, lo, hi]);

  const filtered = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return db.transactions.filter((t) => {
      if (t.date < lo || t.date > hi) return false;
      if (type && t.type !== type) return false;
      if (cat && t.categoryId !== cat && t.subcategoryId !== cat) return false;
      if (group && topCat(idx, t)?.group !== group) return false;
      if (acc && t.accountId !== acc && t.toAccountId !== acc) return false;
      if (method && t.paymentMethod !== method) return false;
      if (rec === 'yes' && !(t.recurring || t.recurringId)) return false;
      if (rec === 'no' && (t.recurring || t.recurringId)) return false;
      if (flag === 'anomaly' && !anomalyIds.has(t.id)) return false;
      if (flag === 'dup' && findDuplicates(db, t).length === 0) return false;
      if (flag === 'receipt' && !t.receiptUrl) return false;
      if (!terms.length) return true;
      const hay = [t.description, t.notes, idx.cat.get(t.categoryId)?.name, idx.cat.get(t.subcategoryId)?.name, idx.acc.get(t.accountId)?.name, idx.acc.get(t.toAccountId)?.name, t.paymentMethod, t.date, prettyDate(t.date, true), String(t.amount), t.type].join(' ').toLowerCase();
      return terms.every((w) => {
        const n = w.replace(/[₹,]/g, '');
        if (/^[<>]=?\d+$/.test(n)) { const v = Number(n.replace(/[<>=]/g, '')); return n.startsWith('>=') ? t.amount >= v : n.startsWith('<=') ? t.amount <= v : n[0] === '>' ? t.amount > v : t.amount < v; }
        return hay.includes(n);
      });
    });
  }, [db, idx, lo, hi, q, type, cat, group, acc, method, rec, flag, anomalyIds]);

  const totals = useMemo(() => {
    let i = 0, e = 0;
    for (const t of filtered) { if (t.type === 'income') i += toP(t.amount); else if (t.type === 'expense') e += toP(t.amount); }
    return { inc: fromP(i), exp: fromP(e) };
  }, [filtered]);

  const activeFilters = [type, cat, group, acc, method, rec, flag].filter(Boolean).length;
  const clear = () => { setType(''); setCat(''); setGroup(''); setAcc(''); setMethod(''); setRec(''); setFlag(''); setQ(''); };

  const bulkDelete = async () => {
    const n = selected.size;
    if (!n) return;
    if (await confirm.ask({ title: `Delete ${n} transaction${n > 1 ? 's' : ''}?`, body: <p>All totals, balances and reports will update. You can undo right after.</p>, confirm: 'Delete' })) {
      await remove('transactions', [...selected], `${n} deleted`);
      setSelected(new Set());
    }
  };

  const fname = `transactions-${range === 'month' ? month : `${lo}_${hi}`.replace(/0000-01-01|9999-12-31/g, 'all')}`;
  const allCats = [...topCategories(db, 'expense'), ...topCategories(db, 'income')];

  return (
    <div className="stack">
      <div className="toolbar">
        <Segmented label="Date range" value={range} onChange={setRange} size="sm" options={[
          { value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }, { value: 'week', label: 'This week' },
          { value: 'month', label: monthLabel(month, true) }, { value: 'custom', label: 'Custom' }, { value: 'all', label: 'All' },
        ]} />
        {range === 'custom' && (
          <div className="row gap">
            <input type="date" aria-label="From date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <span className="muted">to</span>
            <input type="date" aria-label="To date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        )}
      </div>
      <div className="toolbar">
        <input type="search" className="grow" placeholder="Search: petrol, 500, >1000, GPay, Family, 12 Aug…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search transactions" />
        <button type="button" className={cx('btn', activeFilters > 0 && 'primary-o')} onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>Filters{activeFilters ? ` (${activeFilters})` : ''}</button>
        <Segmented label="View" size="sm" value={view} onChange={setView} options={[{ value: 'list', label: 'List' }, { value: 'table', label: 'Table' }]} />
      </div>
      {showFilters && (
        <Card>
          <div className="filters">
            <Select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} options={[{ value: '', label: 'All types' }, { value: 'income', label: 'Income' }, { value: 'expense', label: 'Expense' }, { value: 'transfer', label: 'Transfer' }]} />
            <Select aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)} options={[{ value: '', label: 'All categories' }, ...allCats.flatMap((c) => [{ value: c.id, label: `${c.icon} ${c.name}`, group: c.type === 'income' ? 'Income' : 'Expense' }, ...db.categories.filter((s) => s.parentId === c.id).map((s) => ({ value: s.id, label: `   › ${s.name}`, group: c.type === 'income' ? 'Income' : 'Expense' }))])]} />
            <Select aria-label="Account" value={acc} onChange={(e) => setAcc(e.target.value)} options={[{ value: '', label: 'All accounts' }, ...db.accounts.map((a) => ({ value: a.id, label: a.name }))]} />
            <Select aria-label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)} options={[{ value: '', label: 'All methods' }, ...PAYMENT_METHODS.map((m) => ({ value: m, label: m }))]} />
            <Select aria-label="Recurring" value={rec} onChange={(e) => setRec(e.target.value)} options={[{ value: '', label: 'Recurring & one-off' }, { value: 'yes', label: 'Recurring only' }, { value: 'no', label: 'One-off only' }]} />
            <Select aria-label="Flags" value={flag} onChange={(e) => setFlag(e.target.value)} options={[{ value: '', label: 'No flag filter' }, { value: 'anomaly', label: 'Unusually large' }, { value: 'dup', label: 'Possible duplicates' }, { value: 'receipt', label: 'With receipt' }]} />
            {group && <span className="chip on">Group: {group} <button className="link" onClick={() => setGroup('')} aria-label="Clear group">✕</button></span>}
            <button type="button" className="link" onClick={clear}>Clear all</button>
          </div>
        </Card>
      )}

      <div className="sumbar">
        <span>{filtered.length} transaction{filtered.length !== 1 ? 's' : ''}</span>
        <span>In <b className="money t-pos">{inr(totals.inc)}</b></span>
        <span>Out <b className="money">{inr(totals.exp)}</b></span>
        <span>Net <b className={cx('money', totals.inc - totals.exp < 0 && 't-neg')}>{inr(totals.inc - totals.exp)}</b></span>
        <span className="spacer" />
        {selected.size > 0 && <button className="btn sm danger" onClick={bulkDelete}>Delete {selected.size}</button>}
        {selected.size > 0 && <button className="btn sm" onClick={() => setSelected(new Set())}>Clear selection</button>}
        <button className="btn sm" disabled={!filtered.length} onClick={() => exportCSV(`${fname}.csv`, txnRows(db, filtered, idx))}>CSV</button>
        <button className="btn sm" disabled={!filtered.length} onClick={() => exportXLSX(`${fname}.xlsx`, { Transactions: txnRows(db, filtered, idx) })}>Excel</button>
      </div>

      {filtered.length === 0 ? (
        <Card><Empty icon="🔎" title={db.transactions.length ? 'No transactions match' : 'No transactions yet'} action={db.transactions.length ? <button className="btn" onClick={clear}>Clear search & filters</button> : <button className="btn primary" onClick={openQuick}>Add expense</button>} /></Card>
      ) : view === 'list' ? (
        <Card pad={false}><TxnList db={db} txns={filtered} onEdit={openTxn} selectable selected={selected} onSelect={setSelected} highlight={anomalyIds} /></Card>
      ) : (
        <Card pad={false}><TxnTable txns={filtered} onEdit={openTxn} selected={selected} onSelect={setSelected} anomalyIds={anomalyIds} /></Card>
      )}
      {confirm.node}
    </div>
  );
}

function TxnTable({ txns, onEdit, selected, onSelect, anomalyIds }: { txns: Transaction[]; onEdit: (t: Transaction) => void; selected: Set<string>; onSelect: (s: Set<string>) => void; anomalyIds: Set<string> }) {
  const db = useDB();
  const idx = useMemo(() => indexDB(db), [db]);
  const [sort, setSort] = useState<{ k: 'date' | 'amount' | 'category'; dir: 1 | -1 }>({ k: 'date', dir: -1 });
  const [shown, setShown] = useState(300);
  const rows = useMemo(() => [...txns].sort((a, b) => {
    const v = sort.k === 'amount' ? a.amount - b.amount : sort.k === 'category' ? (idx.cat.get(a.categoryId)?.name ?? '').localeCompare(idx.cat.get(b.categoryId)?.name ?? '') : a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);
    return v * sort.dir;
  }), [txns, sort, idx]);
  const th = (k: typeof sort.k, label: string, cls = '') => (
    <th className={cls} aria-sort={sort.k === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-b" onClick={() => setSort((s) => ({ k, dir: s.k === k ? (s.dir === 1 ? -1 : 1) : -1 }))}>{label}{sort.k === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</button>
    </th>
  );
  const all = rows.length > 0 && rows.every((t) => selected.has(t.id));
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th><input type="checkbox" aria-label="Select all" checked={all} onChange={(e) => onSelect(e.target.checked ? new Set(rows.map((t) => t.id)) : new Set())} /></th>
            {th('date', 'Date')}{th('category', 'Category')}<th>Description</th>{th('amount', 'Amount', 'num')}<th>Payment</th><th>Account</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, shown).map((t) => (
            <tr key={t.id} className={cx(anomalyIds.has(t.id) && 'hl')} onClick={(e) => { if ((e.target as HTMLElement).tagName !== 'INPUT') onEdit(t); }}>
              <td><input type="checkbox" aria-label={`Select ${t.description}`} checked={selected.has(t.id)} onChange={() => { const n = new Set(selected); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); onSelect(n); }} /></td>
              <td className="nowrap">{prettyDate(t.date, true)}</td>
              <td>{t.type === 'transfer' ? <span className="muted">Transfer</span> : <>{idx.cat.get(t.categoryId)?.icon} {idx.cat.get(t.categoryId)?.name ?? '—'}{t.subcategoryId && <span className="muted"> › {idx.cat.get(t.subcategoryId)?.name}</span>}</>}</td>
              <td><button type="button" className="link-row" onClick={() => onEdit(t)}>{t.description || '—'}</button>{(t.recurring || t.recurringId) && <span className="tag">↻</span>}{anomalyIds.has(t.id) && <span className="tag warn" title="Unusually large">!</span>}</td>
              <td className={cx('num money', t.type === 'income' && 't-pos', t.type === 'transfer' && 'muted')}>{t.type === 'income' ? '+' : t.type === 'expense' ? '−' : ''}{inr(t.amount)}</td>
              <td>{t.paymentMethod}</td>
              <td className="nowrap">{idx.acc.get(t.accountId)?.name}{t.type === 'transfer' && <> → {idx.acc.get(t.toAccountId)?.name}</>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > shown && <button type="button" className="btn ghost block" onClick={() => setShown((n) => n + 300)}>Show more ({rows.length - shown})</button>}
    </div>
  );
}

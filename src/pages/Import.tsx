import { useMemo, useState } from 'react';
import { useDB, useStore } from '../data/store';
import { parseFile, markPossibleDuplicates, rowsToTransactions, type ImportRow, type ParseResult } from '../lib/importer';
import { inr, parseAmount } from '../lib/money';
import { Card, Field, Select, Spinner, Toggle, cx } from '../components/ui';
import { accountOptions, categoryOptions, childCategories } from '../components/pickers';
import { monthLabel } from '../lib/dates';

export function ImportPanel() {
  const db = useDB();
  const { save, toast } = useStore();
  const [res, setRes] = useState<ParseResult | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [sameDesc, setSameDesc] = useState(true);
  const [month, setMonth] = useState('');
  const [defAcc, setDefAcc] = useState(db.accounts.find((a) => a.type !== 'cash' && a.type !== 'credit_card')?.id ?? db.accounts[0]?.id ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [page, setPage] = useState(0);
  const PAGE = 100;

  const load = async (f: File, acc = defAcc) => {
    setErr(''); setBusy(true); setFile(f);
    try {
      const r = await parseFile(f, db, acc);
      setRes(r);
      setRows(markPossibleDuplicates(r.rows, db));
      setPage(0);
      if (!r.rows.length) setErr('No transactions found. The file should either be your monthly sheet (Income/Expense blocks per day) or a table with Date and Amount columns.');
    } catch (e) {
      setErr('Could not read this file: ' + (e as Error).message);
    } finally { setBusy(false); }
  };

  const update = (key: string, patch: Partial<ImportRow>) => {
    setRows((rs) => {
      const target = rs.find((r) => r.key === key);
      if (!target) return rs;
      const applyAll = sameDesc && (patch.categoryId !== undefined || patch.subcategoryId !== undefined || patch.type !== undefined);
      const d = target.description.toLowerCase();
      return rs.map((r) => (r.key === key || (applyAll && r.description.toLowerCase() === d && r.type === target.type && !r.duplicate) ? { ...r, ...patch, flag: r.key === key || applyAll ? (r.flag.startsWith('No category') ? '' : r.flag) : r.flag } : r));
    });
  };

  const months = useMemo(() => [...new Set(rows.map((r) => r.date.slice(0, 7)))].sort(), [rows]);
  const visible = rows.filter((r) => (!onlyFlagged || r.flag) && (!month || r.date.startsWith(month)));
  const included = rows.filter((r) => r.include);
  const inc = included.filter((r) => r.type === 'income').reduce((a, r) => a + r.amount, 0);
  const exp = included.filter((r) => r.type === 'expense').reduce((a, r) => a + r.amount, 0);
  const bad = included.filter((r) => r.type !== 'transfer' && !r.categoryId).length;

  const commit = async () => {
    const txns = rowsToTransactions(rows);
    if (!txns.length) return;
    setBusy(true);
    let ok = true;
    for (let i = 0; i < txns.length && ok; i += 400) ok = await save('transactions', txns.slice(i, i + 400));
    setBusy(false);
    if (ok) { toast(`Imported ${txns.length} transactions`); setRes(null); setRows([]); setFile(null); }
  };

  return (
    <div className="stack">
      <Card title="Import from Excel or CSV">
        <div className="form">
          <p className="small">Works with your existing monthly workbook (one tab per month, Income/Expense columns for each day) and with plain tables that have <b>Date</b> and <b>Amount</b> columns (plus optional Type, Category, Description, Account). Nothing is saved until you confirm.</p>
          <div className="grid2">
            <Field label="Excel (.xlsx) or CSV file"><input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); }} disabled={busy} /></Field>
            <Field label="Default account for imported rows" hint="Your sheet's 'Gpay' column → Bank / GPay"><Select value={defAcc} onChange={(e) => { setDefAcc(e.target.value); if (file) void load(file, e.target.value); }} options={accountOptions(db)} /></Field>
          </div>
          {busy && <Spinner label="Reading file" />}
          {err && <div className="note bad" role="alert">{err}</div>}
        </div>
      </Card>

      {res && rows.length > 0 && (
        <>
          <Card title="What was found">
            <ul className="small sheets-found">{res.sheets.map((s) => <li key={s.name}><b>{s.name}</b> — {s.layout}{s.count ? ` · ${s.count} rows` : ''}</li>)}</ul>
            <div className="sumbar">
              <span><b>{included.length}</b> of {rows.length} rows selected</span>
              <span>Income <b className="money t-pos">{inr(inc)}</b></span>
              <span>Expenses <b className="money">{inr(exp)}</b></span>
              <span>{rows.filter((r) => r.duplicate === 'exact').length} already imported (skipped)</span>
              <span>{rows.filter((r) => r.flag && !r.duplicate).length} need a look</span>
            </div>
            <div className="note info small">“Previous Balance” rows are skipped because the app carries each month's closing balance into the next month automatically. Rows labelled Cash/GPay under Income may be money moved between your accounts — change them to <b>Transfer</b> if so, so they don't count as income.</div>
          </Card>

          <Card title="Preview & correct" pad={false} action={
            <div className="row gap wrap">
              <select aria-label="Filter month" value={month} onChange={(e) => { setMonth(e.target.value); setPage(0); }}><option value="">All months</option>{months.map((m) => <option key={m} value={m}>{monthLabel(m, true)}</option>)}</select>
              <Toggle checked={onlyFlagged} onChange={(v) => { setOnlyFlagged(v); setPage(0); }} label="Only rows to review" />
              <Toggle checked={sameDesc} onChange={setSameDesc} label="Apply category to same description" />
            </div>}>
            <div className="table-wrap">
              <table className="table import-t">
                <thead><tr><th><input type="checkbox" aria-label="Include all visible" checked={visible.every((r) => r.include)} onChange={(e) => { const keys = new Set(visible.map((r) => r.key)); setRows((rs) => rs.map((r) => (keys.has(r.key) ? { ...r, include: e.target.checked } : r))); }} /></th><th>Date</th><th>Type</th><th>Category</th><th>Description</th><th className="num">Amount</th><th>Account</th></tr></thead>
                <tbody>
                  {visible.slice(page * PAGE, page * PAGE + PAGE).map((r) => {
                    const subs = r.categoryId ? childCategories(db, r.categoryId) : [];
                    return (
                      <tr key={r.key} className={cx(!r.include && 'muted', r.flag && 'flag')}>
                        <td><input type="checkbox" aria-label="Include row" checked={r.include} onChange={(e) => update(r.key, { include: e.target.checked })} /></td>
                        <td><input type="date" value={r.date} onChange={(e) => update(r.key, { date: e.target.value })} aria-label="Date" /></td>
                        <td><select aria-label="Type" value={r.type} onChange={(e) => { const type = e.target.value as ImportRow['type']; update(r.key, { type, categoryId: type === 'transfer' ? '' : (type === r.type ? r.categoryId : ''), subcategoryId: '', toAccountId: type === 'transfer' ? (db.accounts.find((a) => a.id !== r.accountId)?.id ?? '') : '' }); }}><option value="expense">Expense</option><option value="income">Income</option><option value="transfer">Transfer</option></select></td>
                        <td>
                          {r.type === 'transfer' ? (
                            <select aria-label="To account" value={r.toAccountId} onChange={(e) => update(r.key, { toAccountId: e.target.value })}>{accountOptions(db).filter((a) => a.value !== r.accountId).map((a) => <option key={a.value} value={a.value}>→ {a.label}</option>)}</select>
                          ) : (
                            <div className="row gap-s">
                              <select aria-label="Category" value={r.categoryId} onChange={(e) => update(r.key, { categoryId: e.target.value, subcategoryId: '' })}><option value="">—</option>{categoryOptions(db, r.type).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                              {subs.length > 0 && <select aria-label="Subcategory" value={r.subcategoryId} onChange={(e) => update(r.key, { subcategoryId: e.target.value })}><option value="">—</option>{subs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
                            </div>
                          )}
                        </td>
                        <td><input value={r.description} onChange={(e) => update(r.key, { description: e.target.value })} aria-label="Description" />{r.flag && <div className="field-h warn-t">{r.flag}</div>}</td>
                        <td className="num"><input className="num-in" inputMode="decimal" defaultValue={r.amount} onBlur={(e) => { const v = parseAmount(e.target.value); if (v && v > 0) update(r.key, { amount: v }); else e.target.value = String(r.amount); }} aria-label="Amount" /></td>
                        <td><select aria-label="Account" value={r.accountId} onChange={(e) => update(r.key, { accountId: e.target.value })}>{accountOptions(db).map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {visible.length > PAGE && (
              <div className="row gap center pad">
                <button className="btn sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>‹ Prev</button>
                <span className="small">Rows {page * PAGE + 1}–{Math.min(visible.length, (page + 1) * PAGE)} of {visible.length}</span>
                <button className="btn sm" disabled={(page + 1) * PAGE >= visible.length} onClick={() => setPage((p) => p + 1)}>Next ›</button>
              </div>
            )}
          </Card>
          <div className="row gap sticky-actions">
            {bad > 0 && <span className="note bad small">{bad} selected rows have no category</span>}
            <span className="spacer" />
            <button className="btn" onClick={() => { setRes(null); setRows([]); }}>Cancel</button>
            <button className="btn primary" disabled={busy || !included.length || bad > 0} onClick={commit}>Import {included.length} transactions</button>
          </div>
        </>
      )}
    </div>
  );
}

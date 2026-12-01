import { useMemo, useState } from 'react';
import { useDB, useStore } from '../data/store';
import { useUI } from '../uiContext';
import type { Budget } from '../lib/types';
import { budgetLevel, budgetStatus, effectiveBudgets, forecast, indexDB, monthSummary } from '../lib/calc';
import { inr, parseAmount, pctStr, round2 } from '../lib/money';
import { monthLabel, shiftYm } from '../lib/dates';
import { AmountInput, Card, Field, LevelBadge, Money, Progress, Stat, Toggle, cx } from '../components/ui';
import { topCategories } from '../components/pickers';
import { uid } from '../lib/defaults';

export default function BudgetPage() {
  const db = useDB();
  const { save, remove, toast } = useStore();
  const { month, go } = useUI();
  const idx = useMemo(() => indexDB(db), [db]);
  const s = useMemo(() => monthSummary(db, month, idx), [db, month, idx]);
  const bs = useMemo(() => budgetStatus(db, month, s), [db, month, s]);
  const f = useMemo(() => forecast(db, month, s), [db, month, s]);
  const eff = useMemo(() => effectiveBudgets(db.budgets, month), [db.budgets, month]);
  const [editing, setEditing] = useState<string | null>(null);

  // 3-month average spend per category → suggested budget
  const avg = useMemo(() => {
    const m = new Map<string, number>();
    const hist = [1, 2, 3].map((i) => monthSummary(db, shiftYm(month, -i), idx)).filter((h) => h.count > 0);
    for (const h of hist) for (const c of h.byCategory) m.set(c.id, (m.get(c.id) ?? 0) + c.amount / hist.length);
    return m;
  }, [db, month, idx]);

  const cats = topCategories(db, 'expense');
  const unbudgeted = cats.filter((c) => !eff.has(c.id));
  const spentBy = new Map(s.byCategory.map((c) => [c.id, c.amount]));
  const totalPct = bs.total > 0 ? (bs.spent / bs.total) * 100 : 0;

  const suggestAll = async () => {
    const recs: Budget[] = [];
    for (const c of cats) {
      const a = avg.get(c.id);
      if (!a || eff.has(c.id)) continue;
      recs.push({ id: uid('bg'), categoryId: c.id, month: 'default', amount: Math.ceil(a / 100) * 100 });
    }
    if (!recs.length) { toast('No spending history to suggest from yet', 'info'); return; }
    await save('budgets', recs);
    toast(`Added ${recs.length} budgets from your 3-month average`);
  };

  return (
    <div className="stack-l">
      <div className="kpis">
        <Stat label={`Budget · ${monthLabel(month, true)}`} value={bs.total > 0 ? <Money v={bs.total} /> : '—'} sub={db.settings.monthlyBudget > 0 ? 'Overall limit' : bs.rows.length ? 'Sum of category budgets' : 'Not set'} />
        <Stat label={bs.scope ? 'Spent in budgeted categories' : 'Spent'} value={<Money v={bs.total > 0 ? bs.spent : s.expense} />} sub={bs.total > 0 ? `${pctStr(totalPct)} used${bs.scope ? ` · ${inr(s.expense)} total` : ''}` : undefined} tone={totalPct > 100 ? 'neg' : ''} />
        <Stat label="Remaining" value={bs.total > 0 ? <Money v={bs.total - bs.spent} /> : '—'} tone={bs.total - bs.spent < 0 ? 'neg' : 'pos'} />
        {f.isCurrent && f.dailyAllowance !== null && <Stat label="Per day to stay on budget" value={<Money v={Math.max(0, f.dailyAllowance)} />} sub={`${f.daysLeft} days left`} />}
        {f.isCurrent && bs.total > 0 && <Stat label="Projected spend (all)" value={<Money v={f.expectedExpense} />} tone={f.projectedOverBudget > 0 ? 'neg' : ''} sub={f.projectedOverBudget > 0 ? `Over by ${inr(f.projectedOverBudget)}` : 'Within budget'} />}
      </div>
      {bs.total > 0 && (
        <Card>
          <div className="row between small"><span>Overall</span><LevelBadge level={budgetLevel(totalPct)} /></div>
          <Progress value={totalPct} level={budgetLevel(totalPct)} label="Overall budget used" />
          <p className="muted small legend-levels"><span className="lv-dot lv-normal" /> under 70% · <span className="lv-dot lv-warning" /> 70–90% warning · <span className="lv-dot lv-critical" /> 90–100% critical · <span className="lv-dot lv-over" /> over 100%</p>
        </Card>
      )}

      <Card title="Category budgets" action={avg.size > 0 && unbudgeted.length > 0 ? <button className="btn sm" onClick={suggestAll}>Suggest from my spending</button> : undefined} pad={false}>
        <div className="table-wrap">
          <table className="table budget-t">
            <thead><tr><th>Category</th><th className="num">Budget</th><th className="num">Spent</th><th className="num">Remaining</th><th className="w-prog">% used</th><th /></tr></thead>
            <tbody>
              {bs.rows.map((r) => (
                <tr key={r.category.id}>
                  <td><button type="button" className="link-row" onClick={() => go('transactions', { filter: { category: r.category.id } })}>{r.category.icon} {r.category.name}</button>{r.isOverride && <span className="tag" title="Only for this month">{monthLabel(month, true)}</span>}</td>
                  <td className="num money">{inr(r.budget)}</td>
                  <td className="num money">{inr(r.spent)}</td>
                  <td className={cx('num money', r.remaining < 0 && 't-neg')}>{inr(r.remaining)}</td>
                  <td className="w-prog"><Progress value={r.pct} level={r.level} label={`${r.category.name} used`} /><div className="row between small"><span>{pctStr(r.pct)}</span><LevelBadge level={r.level} /></div></td>
                  <td><button className="btn sm ghost" onClick={() => setEditing(r.category.id)}>Edit</button></td>
                </tr>
              ))}
              {bs.rows.length === 0 && <tr><td colSpan={6} className="muted center pad">No budgets yet. Set one for categories below, e.g. Food ₹5,000, Petrol ₹2,000.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      {unbudgeted.length > 0 && (
        <Card title="Categories without a budget">
          <ul className="chip-list">
            {unbudgeted.map((c) => (
              <li key={c.id}>
                <button className="chip" onClick={() => setEditing(c.id)}>
                  {c.icon} {c.name} {spentBy.get(c.id) ? <span className="muted money">· spent {inr(spentBy.get(c.id)!)}</span> : null} <b>＋</b>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Monthly targets">
        <MonthlyTargets />
      </Card>

      {editing && <BudgetEditor categoryId={editing} month={month} avg={avg.get(editing)} onClose={() => setEditing(null)} onSave={async (amount, onlyThisMonth) => {
        const existing = db.budgets.find((b) => b.categoryId === editing && b.month === (onlyThisMonth ? month : 'default'));
        if (amount <= 0) { if (existing) await remove('budgets', existing.id); }
        else await save('budgets', { id: existing?.id ?? uid('bg'), categoryId: editing, month: onlyThisMonth ? month : 'default', amount: round2(amount) });
        if (!onlyThisMonth) { const ov = db.budgets.find((b) => b.categoryId === editing && b.month === month); if (ov && amount > 0) await remove('budgets', ov.id); }
        setEditing(null);
      }} />}
    </div>
  );
}

function MonthlyTargets() {
  const db = useDB();
  const { saveSettings, toast } = useStore();
  const [b, setB] = useState(db.settings.monthlyBudget ? String(db.settings.monthlyBudget) : '');
  const [t, setT] = useState(db.settings.monthlySavingsTarget ? String(db.settings.monthlySavingsTarget) : '');
  return (
    <form className="grid2" onSubmit={async (e) => { e.preventDefault(); await saveSettings({ monthlyBudget: parseAmount(b) ?? 0, monthlySavingsTarget: parseAmount(t) ?? 0 }); toast('Targets saved'); }}>
      <Field label="Overall monthly spending limit" hint="Leave empty to use the sum of category budgets"><AmountInput value={b} onChange={setB} /></Field>
      <Field label="Monthly savings target"><AmountInput value={t} onChange={setT} /></Field>
      <div><button className="btn primary" type="submit">Save targets</button></div>
    </form>
  );
}

function BudgetEditor({ categoryId, month, avg, onClose, onSave }: { categoryId: string; month: string; avg?: number; onClose: () => void; onSave: (amount: number, onlyThisMonth: boolean) => void }) {
  const db = useDB();
  const c = db.categories.find((x) => x.id === categoryId)!;
  const def = db.budgets.find((b) => b.categoryId === categoryId && b.month === 'default');
  const ov = db.budgets.find((b) => b.categoryId === categoryId && b.month === month);
  const [amt, setAmt] = useState(String((ov ?? def)?.amount ?? ''));
  const [only, setOnly] = useState(!!ov);
  const [err, setErr] = useState('');
  return (
    <div className="sheet-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="sheet" onSubmit={(e) => { e.preventDefault(); const v = amt.trim() === '' ? 0 : parseAmount(amt); if (v === null || v < 0) { setErr('Enter a valid amount'); return; } onSave(v, only); }} aria-label={`Budget for ${c.name}`}>
        <h2>{c.icon} {c.name} budget</h2>
        <Field label="Monthly amount" error={err} hint={avg ? `Your 3-month average: ${inr(Math.round(avg))}` : 'Set 0 or leave empty to remove'}><AmountInput value={amt} onChange={setAmt} autoFocus /></Field>
        <Toggle checked={only} onChange={setOnly} label={`Only for ${monthLabel(month)}`} hint="Otherwise applies to every month" />
        <div className="row gap"><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" type="submit">Save</button></div>
      </form>
    </div>
  );
}

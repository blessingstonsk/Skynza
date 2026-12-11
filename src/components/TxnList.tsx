import { useMemo, useState } from 'react';
import type { DB, Transaction } from '../lib/types';
import { indexDB } from '../lib/calc';
import { prettyDate } from '../lib/dates';
import { fromP, inr, toP } from '../lib/money';
import { cx } from './ui';
import { Avatar } from './Avatar';

/** Transactions grouped by day with day totals — the same "one block per day" idea as the old sheet. */
export function TxnList({ db, txns, onEdit, selectable, selected, onSelect, limit, highlight }: {
  db: DB; txns: Transaction[]; onEdit: (t: Transaction) => void; selectable?: boolean; selected?: Set<string>; onSelect?: (ids: Set<string>) => void; limit?: number; highlight?: Set<string>;
}) {
  const idx = useMemo(() => indexDB(db), [db]);
  const [shown, setShown] = useState(limit ?? 200);
  const sorted = useMemo(() => [...txns].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)), [txns]);
  const visible = sorted.slice(0, shown);
  const days = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of visible) (m.get(t.date) ?? m.set(t.date, []).get(t.date)!).push(t);
    return [...m.entries()];
  }, [visible]);
  const dayTotals = useMemo(() => {
    const m = new Map<string, { inc: number; exp: number }>();
    for (const t of sorted) {
      const e = m.get(t.date) ?? { inc: 0, exp: 0 };
      if (t.type === 'income') e.inc += toP(t.amount); else if (t.type === 'expense') e.exp += toP(t.amount);
      m.set(t.date, e);
    }
    return m;
  }, [sorted]);

  const toggle = (id: string) => {
    if (!onSelect || !selected) return;
    const n = new Set(selected);
    if (n.has(id)) n.delete(id); else n.add(id);
    onSelect(n);
  };

  return (
    <div className="txlist">
      {days.map(([date, list]) => {
        const tot = dayTotals.get(date)!;
        return (
          <section key={date} className="txday" aria-label={prettyDate(date, true)}>
            <header className="txday-h">
              {selectable && <input type="checkbox" aria-label={`Select all on ${date}`} checked={list.every((t) => selected?.has(t.id))} onChange={(e) => { const n = new Set(selected); list.forEach((t) => (e.target.checked ? n.add(t.id) : n.delete(t.id))); onSelect?.(n); }} />}
              <span className="txday-d">{prettyDate(date)}</span>
              <span className="txday-t">
                {tot.inc > 0 && <span className="t-pos money">+{inr(fromP(tot.inc))}</span>}
                {tot.exp > 0 && <span className="money">−{inr(fromP(tot.exp))}</span>}
              </span>
            </header>
            <ul>
              {list.map((t) => {
                const cat = idx.cat.get(t.categoryId);
                const sub = idx.cat.get(t.subcategoryId);
                const acc = idx.acc.get(t.accountId);
                const to = idx.acc.get(t.toAccountId);
                return (
                  <li key={t.id} className={cx('txrow', highlight?.has(t.id) && 'hl')}>
                    {selectable && <input type="checkbox" aria-label={`Select ${t.description}`} checked={!!selected?.has(t.id)} onChange={() => toggle(t.id)} />}
                    <button type="button" className="txrow-b" onClick={() => onEdit(t)}>
                      <span className="txrow-i" aria-hidden style={{ background: cat ? `${cat.color}22` : undefined }}>{t.type === 'transfer' ? '⇄' : cat?.icon || '•'}</span>
                      <span className="txrow-m">
                        <span className="txrow-d ell">{t.description || sub?.name || cat?.name || (t.type === 'transfer' ? 'Transfer' : 'Untitled')}</span>
                        <span className="txrow-s ell">
                          {t.type === 'transfer' ? `${acc?.name ?? '?'} → ${to?.name ?? '?'}` : `${cat?.name ?? 'Uncategorised'}${sub ? ` › ${sub.name}` : ''} · ${acc?.name ?? ''}${t.paymentMethod && acc?.type !== 'cash' ? ` · ${t.paymentMethod}` : ''}`}
                          {t.personId && (() => { const p = db.people.find((x) => x.id === t.personId); return p ? <span className="tag tag-person"><Avatar person={p} size={14} />{p.name}</span> : null; })()}
                          {(t.recurring || t.recurringId) && <span className="tag">↻</span>}
                          {t.receiptUrl && <span className="tag" title="Receipt attached">📎</span>}
                        </span>
                      </span>
                      <span className={cx('txrow-a money', t.type === 'income' && 't-pos', t.type === 'transfer' && 'muted')}>
                        {t.type === 'income' ? '+' : t.type === 'expense' ? '−' : ''}{inr(t.amount)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {sorted.length > shown && (
        <button type="button" className="btn ghost block" onClick={() => setShown((n) => n + 200)}>Show more ({sorted.length - shown} older)</button>
      )}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { useDB, useStore } from '../data/store';
import { useUI } from '../uiContext';
import type { Account } from '../lib/types';
import { accountBalancesP, balanceSummary, cardStats } from '../lib/calc';
import { fromP, inr, parseAmount, pctStr, round2, toP } from '../lib/money';
import { dayInMonth, currentYm, shiftYm, prettyDate, today } from '../lib/dates';
import { AmountInput, Card, Empty, Field, Modal, Money, Progress, Select, Stat, Toggle, useConfirm, cx } from '../components/ui';
import { ACCOUNT_TYPES } from '../components/pickers';
import { SERIES, uid } from '../lib/defaults';

const TYPE_ICON: Record<Account['type'], string> = { bank: '🏦', cash: '💵', upi: '📲', credit_card: '💳', debit_card: '💳', wallet: '👛', other: '🗃️' };

export default function Accounts() {
  const db = useDB();
  const { openTxn } = useUI();
  const bal = useMemo(() => balanceSummary(db), [db]);
  const [edit, setEdit] = useState<Account | null>(null);
  const [recon, setRecon] = useState<{ account: Account; balance: number } | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const regular = bal.accounts.filter((x) => x.account.type !== 'credit_card' && (showArchived || !x.account.archived));
  const cards = bal.accounts.filter((x) => x.account.type === 'credit_card' && (showArchived || !x.account.archived));
  const byType = (types: Account['type'][]) => regular.filter((x) => types.includes(x.account.type)).reduce((a, x) => a + toP(x.balance), 0);
  const blank = (type: Account['type'] = 'bank'): Account => ({ id: uid('acc'), name: '', type, openingBalance: 0, color: SERIES[db.accounts.length % SERIES.length], archived: false, lowBalanceAlert: 0, creditLimit: 0, statementDay: 0, dueDay: 0, minPaymentPct: 5, sort: db.accounts.length });
  const firstBank = db.accounts.find((a) => a.type !== 'credit_card' && a.type !== 'cash' && !a.archived) ?? db.accounts[0];

  return (
    <div className="stack-l">
      <div className="kpis">
        <Stat label="Bank / UPI" value={<Money v={fromP(byType(['bank', 'upi', 'debit_card', 'wallet', 'other']))} />} icon="🏦" />
        <Stat label="Cash" value={<Money v={fromP(byType(['cash']))} />} icon="💵" />
        <Stat label="Credit card outstanding" value={<Money v={bal.cardOutstanding} />} icon="💳" tone={bal.cardOutstanding > 0 ? 'warn' : ''} />
        <Stat label="Total available" value={<Money v={bal.liquid} />} sub={bal.cardOutstanding > 0 ? `Net after card dues ${inr(bal.net)}` : undefined} tone={bal.liquid < 0 ? 'neg' : 'pos'} />
      </div>

      <div className="row gap wrap">
        <button className="btn primary" onClick={() => setEdit(blank())}>＋ Add account</button>
        <button className="btn" onClick={() => setEdit(blank('credit_card'))}>＋ Add credit card</button>
        <button className="btn" onClick={() => openTxn({ type: 'transfer', description: 'Transfer', accountId: firstBank?.id, toAccountId: db.accounts.find((a) => a.type === 'cash')?.id ?? '', paymentMethod: 'Other' })}>⇄ Transfer / ATM withdrawal</button>
        <span className="spacer" />
        <Toggle checked={showArchived} onChange={setShowArchived} label="Show archived" />
      </div>

      <Card title="Accounts">
        {regular.length === 0 ? <Empty title="No accounts" /> : (
          <ul className="acc-list">
            {regular.map(({ account: a, balance }) => (
              <li key={a.id} className={cx(a.archived && 'archived')}>
                <span className="acc-i" style={{ background: `${a.color}22` }} aria-hidden>{TYPE_ICON[a.type]}</span>
                <span className="acc-m"><b>{a.name}</b><span className="muted small">{ACCOUNT_TYPES.find((t) => t.value === a.type)?.label}{a.archived ? ' · archived' : ''}{a.lowBalanceAlert > 0 && balance < a.lowBalanceAlert ? ' · ⚠️ low balance' : ''}</span></span>
                <Money v={balance} className={cx('acc-b', balance < 0 && 't-neg')} />
                <span className="acc-x">
                  <button className="btn sm ghost" onClick={() => setRecon({ account: a, balance })} title="Match the app to your real balance">Reconcile</button>
                  <button className="btn sm ghost" onClick={() => setEdit(a)}>Edit</button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="muted small">Transfers between accounts (e.g. ATM withdrawal from GPay to Cash) are never counted as income or expense.</p>
      </Card>

      <Card title="Credit cards">
        {cards.length === 0 ? <p className="muted small">No credit cards. Add one to track limit, utilisation, statement and due dates. Card purchases are expenses when you swipe; paying the bill is a transfer, so nothing is counted twice.</p> : (
          <div className="cards-grid">
            {cards.map(({ account: a, balance }) => {
              const cs = cardStats(a, balance);
              const warn = db.settings.cardUtilWarnPct || 30;
              const m = currentYm();
              const due = a.dueDay ? (dayInMonth(m, a.dueDay) >= today() ? dayInMonth(m, a.dueDay) : dayInMonth(shiftYm(m, 1), a.dueDay)) : '';
              const stmt = a.statementDay ? (dayInMonth(m, a.statementDay) >= today() ? dayInMonth(m, a.statementDay) : dayInMonth(shiftYm(m, 1), a.statementDay)) : '';
              return (
                <div key={a.id} className={cx('ccard', a.archived && 'archived')}>
                  <div className="row between"><b>💳 {a.name}</b><button className="btn sm ghost" onClick={() => setEdit(a)}>Edit</button></div>
                  <div className="ccard-grid">
                    <span className="muted small">Outstanding</span><b className="money">{inr(cs.outstanding)}</b>
                    <span className="muted small">Credit limit</span><span className="money">{a.creditLimit ? inr(a.creditLimit) : '—'}</span>
                    <span className="muted small">Available</span><span className="money">{a.creditLimit ? inr(cs.available) : '—'}</span>
                    <span className="muted small">Statement date</span><span>{stmt ? prettyDate(stmt) : '—'}</span>
                    <span className="muted small">Payment due</span><span>{due ? prettyDate(due) : '—'}</span>
                    <span className="muted small">Minimum due</span><span className="money">{inr(cs.minDue)}</span>
                    <span className="muted small">Full payment</span><span className="money">{inr(cs.fullDue)}</span>
                  </div>
                  {a.creditLimit > 0 && (
                    <>
                      <Progress value={cs.util} level={cs.util >= 75 ? 'over' : cs.util >= warn ? 'warning' : 'good'} label="Utilisation" />
                      <div className="small">{cs.util >= warn ? '⚠️ ' : ''}Utilisation {pctStr(cs.util)}{cs.util >= warn ? ` — high (keep under ${warn}%)` : ''}</div>
                    </>
                  )}
                  <div className="row gap wrap">
                    <button className="btn sm primary" disabled={cs.outstanding <= 0} onClick={() => openTxn({ type: 'transfer', amount: cs.fullDue, accountId: firstBank?.id, toAccountId: a.id, description: `${a.name} bill payment`, paymentMethod: 'Net Banking' })}>Pay full</button>
                    <button className="btn sm" disabled={cs.outstanding <= 0} onClick={() => openTxn({ type: 'transfer', amount: cs.minDue, accountId: firstBank?.id, toAccountId: a.id, description: `${a.name} minimum payment`, paymentMethod: 'Net Banking' })}>Pay minimum</button>
                    <button className="btn sm ghost" onClick={() => openTxn({ type: 'expense', accountId: a.id, paymentMethod: 'Credit Card' })}>Add card expense</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {edit && <AccountEditor account={edit} onClose={() => setEdit(null)} />}
      {recon && <Reconcile {...recon} onClose={() => setRecon(null)} />}
    </div>
  );
}

function AccountEditor({ account, onClose }: { account: Account; onClose: () => void }) {
  const db = useDB();
  const { save, remove, toast } = useStore();
  const confirm = useConfirm();
  const isNew = !db.accounts.some((a) => a.id === account.id);
  const [a, setA] = useState(account);
  const [opening, setOpening] = useState(account.type === 'credit_card' ? String(-account.openingBalance || '') : String(account.openingBalance || ''));
  const [limit, setLimit] = useState(String(account.creditLimit || ''));
  const [low, setLow] = useState(String(account.lowBalanceAlert || ''));
  const [err, setErr] = useState('');
  const used = db.transactions.some((t) => t.accountId === a.id || t.toAccountId === a.id) || db.recurring.some((r) => r.accountId === a.id);
  const isCard = a.type === 'credit_card';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!a.name.trim()) { setErr('Give the account a name.'); return; }
    if (db.accounts.some((x) => x.id !== a.id && x.name.trim().toLowerCase() === a.name.trim().toLowerCase())) { setErr('An account with this name already exists.'); return; }
    const ob = opening.trim() ? parseAmount(opening.replace(/^-/, '')) : 0;
    if (ob === null) { setErr('Opening balance must be a number.'); return; }
    const negative = opening.trim().startsWith('-');
    const rec: Account = { ...a, name: a.name.trim(), openingBalance: round2(isCard ? -(ob ?? 0) : negative ? -(ob ?? 0) : ob ?? 0), creditLimit: isCard ? parseAmount(limit) ?? 0 : 0, lowBalanceAlert: isCard ? 0 : parseAmount(low) ?? 0 };
    if (await save('accounts', rec)) { toast(isNew ? 'Account added' : 'Account saved'); onClose(); }
  };
  const del = async () => {
    if (used) {
      if (await confirm.ask({ title: 'Archive account?', body: <p>This account has transactions, so it can't be deleted without changing your history. Archiving hides it from pickers but keeps all past records and balances.</p>, confirm: 'Archive', danger: false })) {
        await save('accounts', { ...a, archived: true }); onClose();
      }
      return;
    }
    if (await confirm.ask({ title: 'Delete account?', body: <p>{a.name} has no transactions and will be removed.</p>, confirm: 'Delete' })) { await remove('accounts', a.id); onClose(); }
  };

  return (
    <Modal open onClose={onClose} title={isNew ? (isCard ? 'Add credit card' : 'Add account') : `Edit ${account.name}`}
      footer={<>{!isNew && (a.archived ? <button className="btn ghost" onClick={async () => { await save('accounts', { ...a, archived: false }); onClose(); }}>Unarchive</button> : <button className="btn ghost danger-t" onClick={del}>{used ? 'Archive' : 'Delete'}</button>)}<span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" type="submit" form="acc-form">Save</button></>}>
      <form id="acc-form" className="form" onSubmit={submit}>
        <div className="grid2">
          <Field label="Name"><input value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} placeholder={isCard ? 'e.g. HDFC Millennia' : 'e.g. SBI, GPay, Cash'} autoFocus maxLength={40} /></Field>
          <Field label="Type"><Select value={a.type} onChange={(e) => setA({ ...a, type: e.target.value as Account['type'] })} options={ACCOUNT_TYPES} /></Field>
        </div>
        <Field label={isCard ? 'Outstanding before first transaction' : 'Opening balance'} hint={isCard ? 'Amount you already owed when you started tracking' : 'Balance before your first recorded transaction. Use Reconcile later to match your real balance.'}>
          <AmountInput value={opening} onChange={setOpening} />
        </Field>
        {isCard ? (
          <>
            <div className="grid2">
              <Field label="Credit limit"><AmountInput value={limit} onChange={setLimit} /></Field>
              <Field label="Minimum payment %"><input type="number" min={0} max={100} step={0.5} value={a.minPaymentPct} onChange={(e) => setA({ ...a, minPaymentPct: Number(e.target.value) })} /></Field>
            </div>
            <div className="grid2">
              <Field label="Statement day (1–31)"><input type="number" min={1} max={31} value={a.statementDay || ''} onChange={(e) => setA({ ...a, statementDay: Number(e.target.value) })} /></Field>
              <Field label="Payment due day (1–31)"><input type="number" min={1} max={31} value={a.dueDay || ''} onChange={(e) => setA({ ...a, dueDay: Number(e.target.value) })} /></Field>
            </div>
          </>
        ) : (
          <Field label="Low balance alert below" hint="Optional"><AmountInput value={low} onChange={setLow} /></Field>
        )}
        {err && <div className="note bad" role="alert">{err}</div>}
      </form>
      {confirm.node}
    </Modal>
  );
}

function Reconcile({ account, balance, onClose }: { account: Account; balance: number; onClose: () => void }) {
  const db = useDB();
  const { save, toast } = useStore();
  const [v, setV] = useState('');
  const actual = parseAmount(v.replace(/^-/, ''));
  const signed = actual === null ? null : v.trim().startsWith('-') ? -actual : actual;
  const diff = signed === null ? 0 : round2(signed - balance);
  const apply = async () => {
    if (signed === null) return;
    // Shift the opening balance so today's computed balance equals the real one. History stays intact.
    const current = fromP(accountBalancesP(db).get(account.id) ?? 0);
    const delta = round2(signed - current);
    if (await save('accounts', { ...account, openingBalance: round2(account.openingBalance + delta) })) { toast(`${account.name} balance set to ${inr(signed)}`); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title={`Reconcile ${account.name}`} footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={signed === null || diff === 0} onClick={apply}>Set balance</button></>}>
      <div className="form">
        <p>The app thinks <b>{account.name}</b> has <b className="money">{inr(balance)}</b>. Enter what your bank/wallet actually shows today.</p>
        <Field label="Actual balance now"><AmountInput value={v} onChange={setV} autoFocus /></Field>
        {signed !== null && diff !== 0 && <p className="muted small">Difference {inr(diff, { sign: true })}. This adjusts the account's opening balance so your monthly opening/closing balances keep reconciling. Transactions are not changed.</p>}
      </div>
    </Modal>
  );
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { UICtx, type Page, type UI } from './uiContext';
import { useDB, useStore } from './data/store';
import type { Transaction } from './lib/types';
import { currentYm, monthLabel, shiftYm, MONTHS } from './lib/dates';
import { alerts as computeAlerts } from './lib/smart';
import { TxnForm } from './components/TxnForm';
import { QuickAdd } from './components/QuickAdd';
import { Modal, Spinner, cx } from './components/ui';
import { LockGate, useLock } from './components/LockGate';
import { SkynzaChat, SkynzaWelcome, SkynzaAvatar } from './components/Skynza';
import { useTilt3D } from './components/tilt';
import { pageEnterSounds, pageSound } from './lib/sound';
import Dashboard from './pages/Dashboard';
import Transactions from './pages/Transactions';
import BudgetPage from './pages/Budget';
import Accounts from './pages/Accounts';
import RecurringPage from './pages/Recurring';
import Goals from './pages/Goals';
import DebtPage from './pages/Debt';
import Reports from './pages/Reports';
import Calendar from './pages/Calendar';
import Lend from './pages/Lend';
import SettingsPage from './pages/Settings';

const NAV: { id: Page; label: string; icon: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: '◉' },
  { id: 'transactions', label: 'Transactions', icon: '☰' },
  { id: 'calendar', label: 'Calendar', icon: '▦' },
  { id: 'budget', label: 'Budget', icon: '◔' },
  { id: 'accounts', label: 'Accounts', icon: '▣' },
  { id: 'recurring', label: 'Recurring', icon: '↻' },
  { id: 'goals', label: 'Goals', icon: '◎' },
  { id: 'debt', label: 'Debt', icon: '⊖' },
  { id: 'lend', label: 'People & Lend', icon: '☺' },
  { id: 'reports', label: 'Reports', icon: '▤' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
];
const MOBILE_MAIN: Page[] = ['dashboard', 'transactions', 'budget', 'reports'];


function readHash(): Page {
  const h = window.location.hash.replace('#', '') as Page;
  return NAV.some((n) => n.id === h) ? h : 'dashboard';
}

export default function App() {
  const { loading, loadError, reload, db } = useStore();
  if (loading && !db) return <div className="boot"><Spinner label="Loading your data" /><p className="muted">Loading your finances…</p></div>;
  if (loadError && !db) return (
    <div className="boot">
      <p className="empty-t">Couldn't load your data</p>
      <p className="muted">{loadError}</p>
      <button className="btn primary" onClick={reload}>Try again</button>
    </div>
  );
  return <Themed><LockGate><Shell /></LockGate></Themed>;
}

/** Applies the chosen theme everywhere, including the login screen. */
function Themed({ children }: { children: ReactNode }) {
  const t = useDB().settings.theme;
  useEffect(() => {
    if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  }, [t]);
  return <>{children}</>;
}

function Shell() {
  const db = useDB();
  const { syncing, toasts, dismissToast, adapter, newTxn } = useStore();
  const { lock, enabled: lockOn } = useLock();
  const [page, setPage] = useState<Page>(readHash);
  const [month, setMonth] = useState(currentYm());
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [quick, setQuick] = useState(false);
  const [more, setMore] = useState(false);
  const [bell, setBell] = useState(false);
  const [navFilter, setNavFilter] = useState<Record<string, string> | null>(null);
  const [sky, setSky] = useState(false);
  useTilt3D();

  useEffect(() => {
    const on = () => { setPage(readHash()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  // keyboard: "n" opens quick add
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === 'n' && !e.ctrlKey && !e.metaKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) && !document.querySelector('dialog[open]')) { e.preventDefault(); setQuick(true); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  // Every page change plays that page's menu note (links, buttons, Skynza or the back button),
  // then the page's entrance effects get their sounds.
  const shownPage = useRef(page);
  useEffect(() => {
    if (shownPage.current !== page) pageSound(NAV.findIndex((n) => n.id === page));
    shownPage.current = page;
  }, [page]);
  useEffect(() => { pageEnterSounds(); }, [page, month]);

  const alerts = useMemo(() => computeAlerts(db), [db]);
  const ui: UI = {
    month, setMonth, navFilter,
    go: (p, o) => { setNavFilter(o?.filter ?? null); window.location.hash = p; setPage(p); setMore(false); setBell(false); window.scrollTo(0, 0); },
    openTxn: (t) => setEditing(t && 'id' in t && t.id && db.transactions.some((x) => x.id === t.id) ? (t as Transaction) : newTxn(t ?? {})),
    openQuick: () => setQuick(true),
  };

  const title = NAV.find((n) => n.id === page)!.label;
  const monthScoped = ['dashboard', 'budget', 'reports', 'transactions', 'calendar'].includes(page);

  return (
    <UICtx.Provider value={ui}>
      <div className="app">
        <aside className="side" aria-label="Main navigation">
          <a href="#dashboard" className="brand" data-sfx="nav:0" aria-label="Skynza: go to the Dashboard" title="Go to the Dashboard" onClick={(e) => { e.preventDefault(); ui.go('dashboard'); }}><span className="logo coin" aria-hidden><span className="coin-f">₹</span><span className="coin-b">S</span></span><span><span className="brand-n">Skynza</span><span className="brand-t">Track every rupee. Grow every month.</span></span></a>
          <nav>
            {NAV.map((n, i) => (
              <a key={n.id} href={`#${n.id}`} data-sfx={`nav:${i}`} className={cx('nav-i', page === n.id && 'on')} aria-current={page === n.id ? 'page' : undefined} onClick={(e) => { e.preventDefault(); ui.go(n.id); }}>
                <span className="nav-ic" aria-hidden>{n.icon}</span>{n.label}
              </a>
            ))}
          </nav>
          <button type="button" className="sky-nav" data-sfx="robot" onClick={() => setSky(true)}><SkynzaAvatar size={30} /><span><b>Ask Skynza</b><span className="muted small block">Your money buddy</span></span></button>
          <div className="side-f muted small">
            {lockOn && <button type="button" className="btn sm ghost logout" data-sfx="lock" onClick={lock}>⎋ Log out</button>}
            <span>{adapter.kind === 'sheets' ? '🔒 Saved to your Google Sheet' : '⚠️ Local mode — data stays in this browser'}</span>
          </div>
        </aside>

        <main className="main">
          <header className="top">
            <a href="#dashboard" className="top-brand" data-sfx="nav:0" aria-label="Skynza: go to the Dashboard" onClick={(e) => { e.preventDefault(); ui.go('dashboard'); }}><span className="logo sm" aria-hidden>₹</span><b>Skynza</b><span>Track every rupee. Grow every month.</span></a>
            <h1>{title}</h1>
            {monthScoped && <div className="top-month"><MonthPicker month={month} onChange={setMonth} /></div>}
            <div className="top-r">
              {lockOn && <button type="button" className="icon-btn lock-now" data-sfx="lock" onClick={lock} aria-label="Log out" title="Log out">⎋</button>}
              <span className={cx('sync', syncing > 0 && 'on')} aria-live="polite">{syncing > 0 ? 'Saving…' : ''}</span>
              <button type="button" className="icon-btn bell" data-sfx="info" onClick={() => setBell(true)} aria-label={`Alerts (${alerts.length})`}>
                🔔{alerts.length > 0 && <span className={cx('dot', alerts.some((a) => a.level === 'bad') && 'bad')}>{alerts.length}</span>}
              </button>
            </div>
          </header>
          <div className="content">
            <div key={`${page}-${month}`} className="page-anim">
              <PageView page={page} />
            </div>
          </div>
        </main>

        <button type="button" className="fab" data-sfx="pop" onClick={() => setQuick(true)} aria-label="Quick add expense (N)">＋</button>

        <nav className="bottom" aria-label="Main navigation">
          {MOBILE_MAIN.map((id) => {
            const n = NAV.find((x) => x.id === id)!;
            return <button key={id} type="button" data-sfx={`nav:${NAV.indexOf(n)}`} className={cx(page === id && 'on')} aria-current={page === id ? 'page' : undefined} onClick={() => ui.go(id)}><span aria-hidden>{n.icon}</span>{n.label}</button>;
          })}
          <button type="button" className={cx(!MOBILE_MAIN.includes(page) && 'on')} onClick={() => setMore(true)}><span aria-hidden>⋯</span>More</button>
        </nav>

        <Modal open={more} onClose={() => setMore(false)} title="More">
          <div className="more-grid">
            <button type="button" className="more-i" data-sfx="robot" onClick={() => { setMore(false); setSky(true); }}><span aria-hidden>💬</span>Ask Skynza</button>
            {NAV.filter((n) => !MOBILE_MAIN.includes(n.id)).map((n) => (
              <button key={n.id} type="button" data-sfx={`nav:${NAV.indexOf(n)}`} className={cx('more-i', page === n.id && 'on')} onClick={() => ui.go(n.id)}><span aria-hidden>{n.icon}</span>{n.label}</button>
            ))}
          </div>
        </Modal>

        <Modal open={bell} onClose={() => setBell(false)} title="Alerts">
          {alerts.length === 0 ? <p className="muted">All clear — no bills due, budgets on track.</p> : (
            <ul className="alerts">
              {alerts.map((a) => (
                <li key={a.id} className={cx('alert', `al-${a.level}`)}>
                  <button type="button" onClick={() => a.page && ui.go(a.page as Page)}>
                    <span aria-hidden>{a.level === 'bad' ? '⛔' : a.level === 'warn' ? '⚠️' : 'ℹ️'}</span>
                    <span><b>{a.title}</b><span className="muted small block">{a.detail}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="muted small">Choose which alerts appear in Settings → Alerts.</p>
        </Modal>

        <SkynzaChat open={sky} onOpen={() => setSky(true)} onClose={() => setSky(false)} />
        <SkynzaWelcome />

        <QuickAdd open={quick} onClose={() => setQuick(false)} onMore={(t) => { setQuick(false); setEditing(t); }} />
        {editing && <TxnForm txn={editing} onClose={() => setEditing(null)} />}

        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={cx('toast', `to-${t.tone}`)}>
              <span>{t.text}</span>
              {t.undo && <button type="button" className="link" data-sfx="pop" onClick={() => { t.undo!(); dismissToast(t.id); }}>Undo</button>}
              <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>✕</button>
            </div>
          ))}
        </div>
      </div>
    </UICtx.Provider>
  );
}

function PageView({ page }: { page: Page }): ReactNode {
  switch (page) {
    case 'transactions': return <Transactions />;
    case 'budget': return <BudgetPage />;
    case 'accounts': return <Accounts />;
    case 'recurring': return <RecurringPage />;
    case 'goals': return <Goals />;
    case 'debt': return <DebtPage />;
    case 'lend': return <Lend />;
    case 'calendar': return <Calendar />;
    case 'reports': return <Reports />;
    case 'settings': return <SettingsPage />;
    default: return <Dashboard />;
  }
}

export function MonthPicker({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const [y, m] = month.split('-').map(Number);
  const years = useMemo(() => { const now = new Date().getFullYear(); const out = []; for (let i = now + 1; i >= now - 10; i--) out.push(i); return out; }, []);
  return (
    <div className="mpick" role="group" aria-label="Month">
      <button type="button" className="icon-btn" data-sfx="prev" onClick={() => onChange(shiftYm(month, -1))} aria-label="Previous month">‹</button>
      <select aria-label="Month" value={m} onChange={(e) => onChange(`${y}-${String(e.target.value).padStart(2, '0')}`)}>
        {MONTHS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
      </select>
      <select aria-label="Year" value={y} onChange={(e) => onChange(`${e.target.value}-${String(m).padStart(2, '0')}`)}>
        {years.map((yy) => <option key={yy} value={yy}>{yy}</option>)}
      </select>
      <button type="button" className="icon-btn" data-sfx="next" onClick={() => onChange(shiftYm(month, 1))} aria-label="Next month">›</button>
      {month !== currentYm() && <button type="button" className="link small" onClick={() => onChange(currentYm())} title={monthLabel(currentYm())}>Today</button>}
    </div>
  );
}

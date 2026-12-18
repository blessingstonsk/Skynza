import { useEffect, useState } from 'react';
import { useDB, useStore } from '../data/store';
import { useUI } from '../uiContext';
import type { Category, CategoryGroup, DB, Settings } from '../lib/types';
import { Card, Field, Modal, Segmented, Select, Toggle, useConfirm, cx } from '../components/ui';
import { ImportPanel } from './Import';
import { exportAllXLSX, exportCSV, exportJSON, txnRows } from '../lib/exporter';
import { normalizeDB } from '../data/schema';
import { SERIES, uid } from '../lib/defaults';
import { checkPassword, createLock, forgetDevice, passwordProblem, rememberedCount, touchSession } from '../lib/lock';
import { useLock } from '../components/LockGate';
import { getSkynzaName, setSkynzaName } from '../components/Skynza';
import { parseName, timeGreeting } from '../lib/assistant';
import { greetingSpeech, say, setSoundPrefs, sfx, soundPrefs, type SoundPrefs } from '../lib/sound';

type Tab = 'general' | 'skynza' | 'security' | 'categories' | 'import' | 'backup' | 'alerts' | 'privacy';
const GROUPS: { value: CategoryGroup; label: string }[] = [
  { value: 'family', label: 'Family / support' }, { value: 'food', label: 'Food' }, { value: 'transport', label: 'Transport' }, { value: 'housing', label: 'Housing' },
  { value: 'bills', label: 'Bills & utilities' }, { value: 'debt', label: 'EMI / debt' }, { value: 'shopping', label: 'Shopping' }, { value: 'health', label: 'Health' },
  { value: 'education', label: 'Education' }, { value: 'entertainment', label: 'Entertainment' }, { value: 'personal', label: 'Personal' }, { value: 'savings', label: 'Savings / investment' }, { value: 'other', label: 'Other' },
];

export default function SettingsPage() {
  const { navFilter } = useUI();
  const [tab, setTab] = useState<Tab>((navFilter?.tab as Tab) || 'general');
  useEffect(() => { if (navFilter?.tab) setTab(navFilter.tab as Tab); }, [navFilter]);
  return (
    <div className="stack-l">
      <div className="tabs" role="tablist">
        {([['general', 'General'], ['skynza', 'Skynza AI'], ['security', 'Login & security'], ['categories', 'Categories'], ['import', 'Import'], ['backup', 'Export & backup'], ['alerts', 'Alerts'], ['privacy', 'Data & privacy']] as [Tab, string][]).map(([v, l]) => (
          <button key={v} role="tab" aria-selected={tab === v} className={cx(tab === v && 'on')} onClick={() => setTab(v)}>{l}</button>
        ))}
      </div>
      {tab === 'general' && <><General /><Sounds /></>}
      {tab === 'categories' && <Categories />}
      {tab === 'import' && <ImportPanel />}
      {tab === 'backup' && <Backup />}
      {tab === 'alerts' && <Alerts />}
      {tab === 'privacy' && <Privacy />}
      {tab === 'security' && <Security />}
      {tab === 'skynza' && <SkynzaAI />}
    </div>
  );
}

function General() {
  const db = useDB();
  const { saveSettings } = useStore();
  return (
    <Card title="General">
      <div className="form">
        <Field label="Theme"><Segmented label="Theme" value={db.settings.theme} onChange={(theme) => saveSettings({ theme })} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></Field>
        <Field label="Show upcoming bills for the next (days)"><input type="number" min={1} max={60} value={db.settings.upcomingDays} onChange={(e) => saveSettings({ upcomingDays: Math.max(1, Math.min(60, Number(e.target.value) || 7)) })} /></Field>
        <p className="muted small">Currency: Indian Rupee (₹), Indian number grouping (₹1,00,000). Budgets and savings target are set on the Budget page.</p>
        <p className="muted small">Tip: press <kbd>N</kbd> anywhere to quick-add an expense.</p>
      </div>
    </Card>
  );
}

function Sounds() {
  const [p, setP] = useState(soundPrefs);
  useEffect(() => {
    const on = () => setP(soundPrefs());
    window.addEventListener('skynza-sound', on);
    return () => window.removeEventListener('skynza-sound', on);
  }, []);
  const change = (x: Partial<SoundPrefs>) => { setSoundPrefs(x); if (x.sfx) sfx('toggleOn'); };
  const name = getSkynzaName() || '';
  const tune = () => [0, 2, 4, 7, 9].forEach((i, k) => setTimeout(() => sfx('nav', { i }), k * 150));
  return (
    <Card title="Sounds">
      <div className="form">
        <Toggle checked={p.sfx} onChange={(v) => change({ sfx: v })} label="Sound effects" hint="Clicks, a little tune on the menu, chimes when you save, and Skynza's robot beeps." />
        <Toggle checked={p.fx} onChange={(v) => change({ fx: v })} label="Hover and animation sounds" hint="Soft notes when the mouse moves over the menu, cards, rows and buttons, plus money counting up, bars filling and the calendar rolling in." />
        <Toggle checked={p.greet} onChange={(v) => change({ greet: v })} label="Say hello out loud" hint={`When you open the app, Skynza says "${timeGreeting()}${name ? `, ${name}` : ''}!" (your name is under Skynza AI).`} />
        <Field label={`Volume · ${Math.round(p.volume * 100)}%`}>
          <input type="range" min={0} max={100} step={5} value={Math.round(p.volume * 100)} onChange={(e) => change({ volume: Number(e.target.value) / 100 })} onPointerUp={() => sfx('success')} onKeyUp={() => sfx('tick')} aria-label="Volume" />
        </Field>
        <div className="row gap wrap">
          <button type="button" className="btn sm" data-sfx="robot">🤖 Robot</button>
          <button type="button" className="btn sm" data-sfx="none" onClick={tune}>🎵 Menu tune</button>
          <button type="button" className="btn sm" data-sfx="success">✓ Saved</button>
          <button type="button" className="btn sm" data-sfx="coin">₹ Coin</button>
          <button type="button" className="btn sm" data-sfx="none" onClick={() => void say(greetingSpeech(new Date(), name))}>🗣 Say hello</button>
        </div>
        <p className="muted small">
          <b>Hear the hello as soon as Skynza opens.</b> Browsers keep every site quiet until you click on it. To let
          Skynza greet you straight away, allow sound for this site once: in Chrome, click the icon to the left of the web
          address → Site settings → Sound → Allow. Then open Skynza in a new tab.
        </p>
        <p className="muted small">Saved on this device only. A phone on silent may stay quiet.</p>
      </div>
    </Card>
  );
}

function Categories() {
  const db = useDB();
  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [edit, setEdit] = useState<Category | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const tops = db.categories.filter((c) => c.type === type && !c.parentId && (showArchived || !c.archived)).sort((a, b) => a.sort - b.sort);
  const counts = new Map<string, number>();
  for (const t of db.transactions) { counts.set(t.categoryId, (counts.get(t.categoryId) ?? 0) + 1); if (t.subcategoryId) counts.set(t.subcategoryId, (counts.get(t.subcategoryId) ?? 0) + 1); }
  const blank = (parentId = ''): Category => {
    const parent = db.categories.find((c) => c.id === parentId);
    return { id: uid('cat'), name: '', type, parentId, nature: parent?.nature ?? 'variable', group: parent?.group ?? 'other', icon: '', color: parent?.color ?? SERIES[tops.length % SERIES.length], archived: false, sort: db.categories.length };
  };
  return (
    <Card title="Categories" action={<button className="btn sm primary" onClick={() => setEdit(blank())}>＋ Category</button>}>
      <div className="row gap wrap between">
        <Segmented label="Type" value={type} onChange={setType} options={[{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }]} />
        <Toggle checked={showArchived} onChange={setShowArchived} label="Show archived" />
      </div>
      <ul className="cat-tree">
        {tops.map((c) => (
          <li key={c.id} className={cx(c.archived && 'archived')}>
            <div className="cat-row">
              <span className="sw" style={{ background: c.color }} />
              <span className="grow">{c.icon} <b>{c.name}</b> <span className="muted small">{c.nature} · {GROUPS.find((g) => g.value === c.group)?.label} · {counts.get(c.id) ?? 0} txns</span></span>
              <button className="btn sm ghost" onClick={() => setEdit(blank(c.id))}>＋ Sub</button>
              <button className="btn sm ghost" onClick={() => setEdit(c)}>Edit</button>
            </div>
            <ul>
              {db.categories.filter((s) => s.parentId === c.id && (showArchived || !s.archived)).sort((a, b) => a.sort - b.sort).map((s) => (
                <li key={s.id} className={cx('cat-row sub', s.archived && 'archived')}><span className="grow">{s.name} <span className="muted small">{counts.get(s.id) ?? 0} txns</span></span><button className="btn sm ghost" onClick={() => setEdit(s)}>Edit</button></li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {edit && <CategoryEditor cat={edit} used={counts.get(edit.id) ?? 0} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function CategoryEditor({ cat, used, onClose }: { cat: Category; used: number; onClose: () => void }) {
  const db = useDB();
  const { save, remove, toast } = useStore();
  const confirm = useConfirm();
  const isNew = !db.categories.some((c) => c.id === cat.id);
  const [c, setC] = useState(cat);
  const [err, setErr] = useState('');
  const children = db.categories.filter((x) => x.parentId === c.id);
  const inBudgets = db.budgets.some((b) => b.categoryId === c.id) || db.recurring.some((r) => r.categoryId === c.id || r.subcategoryId === c.id);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!c.name.trim()) return setErr('Name is required.');
    if (db.categories.some((x) => x.id !== c.id && x.parentId === c.parentId && x.type === c.type && x.name.trim().toLowerCase() === c.name.trim().toLowerCase())) return setErr('A category with this name already exists here.');
    const recs = [{ ...c, name: c.name.trim() }];
    // keep children's nature/group in sync with their parent for analytics
    if (!c.parentId) children.forEach((ch) => recs.push({ ...ch, nature: c.nature, group: c.group, color: c.color }));
    if (await save('categories', recs)) { toast('Category saved'); onClose(); }
  };
  const del = async () => {
    const childUsed = children.some((ch) => db.transactions.some((t) => t.subcategoryId === ch.id));
    if (used > 0 || childUsed || inBudgets) {
      if (await confirm.ask({ title: `Archive ${c.name}?`, body: <p>{used > 0 ? `${used} transactions use this category` : 'It is used by a budget or recurring payment'}, so deleting would change your history. Archiving hides it from pickers but keeps all past records and reports correct.</p>, confirm: 'Archive', danger: false })) {
        await save('categories', [{ ...c, archived: true }, ...children.map((ch) => ({ ...ch, archived: true }))]); onClose();
      }
      return;
    }
    if (await confirm.ask({ title: `Delete ${c.name}?`, body: <p>Not used by any transaction{children.length ? `. Its ${children.length} subcategories will be deleted too` : ''}.</p>, confirm: 'Delete' })) {
      await remove('categories', [c.id, ...children.map((x) => x.id)]); onClose();
    }
  };
  const parents = db.categories.filter((x) => x.type === c.type && !x.parentId && x.id !== c.id && !x.archived);
  return (
    <Modal open onClose={onClose} title={isNew ? (c.parentId ? 'New subcategory' : 'New category') : `Edit ${cat.name}`}
      footer={<>{!isNew && (c.archived ? <button className="btn ghost" onClick={async () => { await save('categories', { ...c, archived: false }); onClose(); }}>Unarchive</button> : <button className="btn ghost danger-t" onClick={del}>{used || inBudgets ? 'Archive' : 'Delete'}</button>)}<span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" type="submit" form="cat-form">Save</button></>}>
      <form id="cat-form" className="form" onSubmit={submit}>
        <div className="grid2">
          <Field label="Name"><input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} autoFocus maxLength={40} /></Field>
          <Field label="Icon (emoji)"><input value={c.icon} onChange={(e) => setC({ ...c, icon: e.target.value })} maxLength={4} /></Field>
        </div>
        {(isNew || !children.length) && (
          <Field label="Parent category" hint="Leave as None for a top-level category"><Select value={c.parentId} onChange={(e) => { const p = db.categories.find((x) => x.id === e.target.value); setC({ ...c, parentId: e.target.value, ...(p ? { nature: p.nature, group: p.group, color: p.color } : {}) }); }} options={[{ value: '', label: 'None (top level)' }, ...parents.map((p) => ({ value: p.id, label: `${p.icon} ${p.name}` }))]} /></Field>
        )}
        {!c.parentId && c.type === 'expense' && (
          <div className="grid2">
            <Field label="Fixed or variable" hint="Fixed = rent, EMI, bills, family support"><Segmented label="Nature" value={c.nature} onChange={(nature) => setC({ ...c, nature })} options={[{ value: 'fixed', label: 'Fixed' }, { value: 'variable', label: 'Variable' }]} /></Field>
            <Field label="Analytics group"><Select value={c.group} onChange={(e) => setC({ ...c, group: e.target.value as CategoryGroup })} options={GROUPS} /></Field>
          </div>
        )}
        {!c.parentId && <Field label="Colour"><div className="row gap-s">{SERIES.map((col) => <button key={col} type="button" className={cx('swatch', c.color === col && 'on')} style={{ background: col }} aria-label={`Colour ${col}`} onClick={() => setC({ ...c, color: col })} />)}</div></Field>}
        {err && <div className="note bad" role="alert">{err}</div>}
      </form>
      {confirm.node}
    </Modal>
  );
}

function Backup() {
  const db = useDB();
  const { replaceAll, toast } = useStore();
  const confirm = useConfirm();
  const [err, setErr] = useState('');
  const restore = async (f?: File) => {
    if (!f) return;
    setErr('');
    try {
      const json = JSON.parse(await f.text());
      const data = json?.data ?? json;
      if (!data || !Array.isArray(data.transactions) || !Array.isArray(data.categories)) throw new Error('This is not a Skynza backup file.');
      const next: DB = normalizeDB(data);
      if (await confirm.ask({ title: 'Restore backup?', body: <p>This replaces <b>all</b> current data ({db.transactions.length} transactions) with the backup ({next.transactions.length} transactions, exported {json.exportedAt ? new Date(json.exportedAt).toLocaleString('en-IN') : 'unknown date'}). Download a backup of the current data first if unsure.</p>, confirm: 'Replace my data' })) {
        if (await replaceAll(next)) toast('Backup restored');
      }
    } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="stack">
      <Card title="Export all data">
        <p className="small">Your records always stay yours. Download everything at any time.</p>
        <div className="row gap wrap">
          <button className="btn primary" onClick={() => exportAllXLSX(db)}>Excel (.xlsx) — all tables</button>
          <button className="btn" onClick={() => exportCSV(`transactions-all-${new Date().toISOString().slice(0, 10)}.csv`, txnRows(db, db.transactions))}>CSV — all transactions</button>
          <button className="btn" onClick={() => exportJSON(db)}>JSON backup (full restore)</button>
        </div>
      </Card>
      <Card title="Restore from JSON backup">
        <Field label="Backup file (.json)" error={err}><input type="file" accept="application/json,.json" onChange={(e) => restore(e.target.files?.[0])} /></Field>
      </Card>
      {confirm.node}
    </div>
  );
}

function Alerts() {
  const db = useDB();
  const { saveSettings, adapter, toast } = useStore();
  const s = db.settings;
  const tog = (k: keyof Settings, label: string, hint?: string) => <Toggle checked={!!s[k]} onChange={(v) => saveSettings({ [k]: v } as Partial<Settings>)} label={label} hint={hint} />;
  return (
    <div className="stack">
      <Card title="In-app alerts">
        <div className="form">
          {tog('alertBills', 'Upcoming bills', 'Rent, utilities, EMIs')}
          {tog('alertRecurring', 'Recurring payments due', 'Subscriptions, family transfers, etc.')}
          {tog('alertBudget', 'Budget critical / exceeded')}
          {tog('alertLowBalance', 'Low account balance', 'Set the threshold per account on the Accounts page')}
          {tog('alertCardDue', 'Credit-card due date & high utilisation')}
          <Field label="Warn when card utilisation is above (%)"><input type="number" min={10} max={100} value={s.cardUtilWarnPct} onChange={(e) => saveSettings({ cardUtilWarnPct: Number(e.target.value) || 30 })} /></Field>
          {tog('alertHighSpending', 'Unusually high spending', 'A day or a single expense far above your normal')}
          {tog('alertSavingsMissed', 'Savings target at risk / missed')}
        </div>
      </Card>
      <Card title="E-mail reminders">
        {adapter.kind === 'sheets' ? (
          <Toggle checked={s.emailReminders} onChange={async (v) => { try { await adapter.setEmailReminders(v); await saveSettings({ emailReminders: v }); toast(v ? 'Daily 8 AM reminder e-mail turned on' : 'E-mail reminders off'); } catch (e) { toast('Could not change reminders: ' + (e as Error).message, 'err'); } }} label="E-mail me at 8 AM when bills are due in the next 3 days" hint="Sent by your own Google account to your own address" />
        ) : <p className="muted small">Available when the app runs from your Google Sheet.</p>}
      </Card>
    </div>
  );
}

function Privacy() {
  const db = useDB();
  const { adapter, wipe, toast } = useStore();
  const confirm = useConfirm();
  const [url, setUrl] = useState('');
  useEffect(() => { adapter.sheetUrl().then(setUrl).catch(() => setUrl('')); }, [adapter]);
  return (
    <div className="stack">
      <Card title="Where your data lives">
        {adapter.kind === 'sheets' ? (
          <p className="small">🔒 Everything is stored in <b>your own Google Sheet</b>{url && <> (<a href={url} target="_blank" rel="noreferrer">open sheet</a>)</>}. The app runs inside your Google account with access set to “Only myself”, so nobody else can open it. No data is sent anywhere else, and no personal details are collected.</p>
        ) : (
          <p className="small">⚠️ Local mode: data is stored only in this browser's storage. Clearing browser data deletes it. Deploy to Google Apps Script (see README) to store it in your Google Sheet.</p>
        )}
        <p className="muted small">{db.transactions.length} transactions · {db.categories.length} categories · {db.accounts.length} accounts</p>
      </Card>
      <Card title="Delete all data" className="danger-zone">
        <p className="small">Permanently removes every transaction, account, budget, goal and setting from {adapter.kind === 'sheets' ? 'your Google Sheet' : 'this browser'}. This cannot be undone.</p>
        <div className="row gap wrap">
          <button className="btn" onClick={() => exportJSON(db)}>Download backup first</button>
          <button className="btn danger" onClick={async () => {
            if (await confirm.ask({ title: 'Delete ALL data?', body: <p>This permanently deletes {db.transactions.length} transactions and everything else. Download a JSON backup first if you might want it back.</p>, confirm: 'Delete everything', requireText: 'DELETE' })) {
              if (await wipe()) toast('All data deleted', 'info');
            }
          }}>Delete all data…</button>
        </div>
      </Card>
      {confirm.node}
    </div>
  );
}

function Security() {
  const db = useDB();
  const { saveSettings, toast } = useStore();
  const { lock, remembered } = useLock();
  const s = db.settings;
  const devices = rememberedCount(s.lockDevices);
  const on = !!s.lockHash;
  const [cur, setCur] = useState('');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const reset = () => { setCur(''); setA(''); setB(''); setErr(''); };

  const setPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (on && !(await checkPassword(cur, s))) return setErr('Current password is wrong.');
    const p = passwordProblem(a);
    if (p) return setErr(p);
    if (a !== b) return setErr("The two new passwords don't match.");
    setBusy(true);
    const ok = await saveSettings({ ...(await createLock(a)), lockOff: false, lockDevices: '' });
    setBusy(false);
    if (ok) { touchSession(s.lockTimeout || 5); reset(); toast(on ? 'Password changed' : 'Login turned on'); }
  };
  const turnOff = async () => {
    if (!(await checkPassword(cur, s))) return setErr('Enter your current password to turn the login off.');
    await forgetDevice('');
    if (await saveSettings({ lockHash: '', lockSalt: '', lockOff: true, lockDevices: '' })) { reset(); toast('Login turned off', 'info'); }
  };

  return (
    <div className="stack">
      <Card title={on ? 'Skynza login is ON' : 'Skynza login is OFF'}>
        <p className="small">{on
          ? 'Your finances are protected by your Skynza password. When a device is not remembered, Skynza also locks itself after the time below without use.'
          : 'Anyone who can open your Google account in this browser can see your finances. Turn on a password below.'}</p>
        {on && (
          <div className="row gap wrap">
            <Field label="Lock automatically after">
              <Select value={String(s.lockTimeout || 5)} onChange={(e) => saveSettings({ lockTimeout: Number(e.target.value) })}
                options={[1, 5, 15, 30, 60].map((m) => ({ value: String(m), label: `${m} minute${m > 1 ? 's' : ''} of no use` }))} />
            </Field>
            <button type="button" className="btn" onClick={lock}>⎋ Log out now</button>
          </div>
        )}
        {on && <p className="small">Skynza asks for the password every time the page loads{remembered ? '. This device is remembered, so it opens without the password here' : ''}.</p>}
      </Card>
      {on && (
        <Card title="Remembered devices">
          <p className="small">{devices === 0 ? 'No devices are remembered — every device asks for the password.' : `${devices} device${devices > 1 ? 's are' : ' is'} remembered and open${devices > 1 ? '' : 's'} without the password${remembered ? ' (including this one)' : ''}.`} Tick <b>Remember this device</b> on the login screen to add one. Logging out on a remembered device forgets it; changing your password forgets all of them.</p>
          <button type="button" className="btn danger" disabled={devices === 0} onClick={async () => { await forgetDevice(''); if (await saveSettings({ lockDevices: '' })) { toast('All devices forgotten — the password will be asked everywhere', 'info'); lock(); } }}>Forget all devices</button>
        </Card>
      )}
      <Card title={on ? 'Change password' : 'Turn on login'}>
        <form className="form" onSubmit={setPassword}>
          {on && <Field label="Current password"><input type="password" value={cur} onChange={(e) => { setCur(e.target.value); setErr(''); }} autoComplete="current-password" /></Field>}
          <div className="grid2">
            <Field label="New password (min 4 characters)"><input type="password" value={a} onChange={(e) => { setA(e.target.value); setErr(''); }} autoComplete="new-password" /></Field>
            <Field label="Confirm new password"><input type="password" value={b} onChange={(e) => { setB(e.target.value); setErr(''); }} autoComplete="new-password" /></Field>
          </div>
          {err && <div className="note bad" role="alert">{err}</div>}
          <div className="row gap wrap">
            <button className="btn primary" type="submit" disabled={busy || !a || !b || (on && !cur)}>{on ? 'Change password' : 'Turn on login'}</button>
            {on && <button type="button" className="btn ghost danger-t" disabled={!cur} onClick={turnOff}>Turn login off</button>}
          </div>
        </form>
        <p className="muted small">Only a salted, scrambled fingerprint (PBKDF2-SHA256) is saved in your sheet's Settings tab — never the password. Forgot it? Delete the value next to <b>lockHash</b> in that tab and reload.</p>
      </Card>
    </div>
  );
}

function SkynzaAI() {
  const { adapter, toast } = useStore();
  const [status, setStatus] = useState<boolean | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const sheets = adapter.kind === 'sheets';
  useEffect(() => { if (sheets) adapter.aiStatus().then(setStatus, () => setStatus(false)); else setStatus(false); }, [adapter, sheets]);
  const saveKey = async (v: string) => {
    setBusy(true);
    try { const on = await adapter.aiSetKey(v); setStatus(on); setKey(''); toast(on ? 'AI mode is ready — turn on ✨ AI in the Skynza chat' : 'API key removed — Skynza is on-device only', 'info'); }
    catch (e) { toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <Card title="Skynza, your money buddy">
        <p className="small">Tap the little robot at the bottom-right (or <b>Ask Skynza</b> in the menu). Skynza answers questions about your balances, spending, budgets, bills and goals, and adds expenses when you type them like <b>"spent 120 on lunch from cash"</b>. It also talks first — a greeting, a heads-up about bills, or a check-in in the evening.</p>
        <p className="small">Everything above runs <b>on this device</b> — nothing is sent anywhere.</p>
        <SkynzaNameField />
      </Card>
      <Card title={status ? 'AI mode: ready ✨' : 'AI mode (optional)'}>
        <p className="small">AI mode makes Skynza think with <b>Claude</b> (Anthropic's AI): it understands any message, reacts like a person, plans budgets and can <b>prepare actions</b> — an expense, a budget, a Lend &amp; Borrow entry or a goal. Every action appears as a card and is saved <b>only when you confirm it</b>. With AI mode on, each message and a money summary (balances, category ids and names, the last 3 months by category, budgets, bills, goals, debts, Lend &amp; Borrow totals and your last 40 transactions) go to Anthropic's API. Account numbers and notes are never sent. Each message costs a little on your Anthropic account (roughly ₹2–5). Turn it on or off any time with the <b>✨ AI</b> button in the chat.</p>
        <p className="small">You need your own Anthropic API key (from <b>console.anthropic.com</b> → API keys; usage is billed to your Anthropic account). The key is stored only in your Apps Script's private Script Properties — not in your Sheet and never sent back to the browser.</p>
        {!sheets ? <p className="muted small">AI mode works in the Google Sheet version of Skynza.</p> : (
          <form className="row gap wrap" onSubmit={(e) => { e.preventDefault(); void saveKey(key); }}>
            <Field label={status ? 'Replace API key' : 'Anthropic API key'}><input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoComplete="off" /></Field>
            <button className="btn primary" type="submit" disabled={busy || !key.trim()}>Save key</button>
            {status && <button className="btn ghost danger-t" type="button" disabled={busy} onClick={() => saveKey('')}>Remove key</button>}
          </form>
        )}
      </Card>
    </div>
  );
}

/** What Skynza calls you (used in the welcome and the chat). Stored on this device only. */
function SkynzaNameField() {
  const { toast } = useStore();
  const [v, setV] = useState(() => getSkynzaName() ?? '');
  const [err, setErr] = useState('');
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.trim()) { setSkynzaName(''); setErr(''); toast("Okay — Skynza won't use a name", 'info'); return; }
    const n = parseName(v);
    if (!n) return setErr('That doesn\'t look like a name — just type what Skynza should call you, e.g. Priya.');
    setSkynzaName(n); setV(n); setErr(''); toast(`Skynza will call you ${n}`);
  };
  return (
    <form className="row gap wrap" style={{ alignItems: 'flex-end', marginTop: 8 }} onSubmit={save}>
      <Field label="What should Skynza call you?" hint="Used in the welcome and the chat. Saved on this device only.">
        <input value={v} onChange={(e) => { setV(e.target.value); setErr(''); }} maxLength={30} placeholder="Your name" />
      </Field>
      <button type="submit" className="btn">Save name</button>
      {err && <div className="note bad" role="alert" style={{ flexBasis: '100%' }}>{err}</div>}
    </form>
  );
}

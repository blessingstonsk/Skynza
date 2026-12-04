import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useDB, useStore } from '../data/store';
import { checkPassword, clearFails, createLock, endSession, failState, passwordProblem, recordFail, sessionValid, touchSession } from '../lib/lock';
import { Spinner } from './ui';

interface LockApi { lock: () => void; enabled: boolean }
const LockCtx = createContext<LockApi>({ lock: () => {}, enabled: false });
export const useLock = () => useContext(LockCtx);

/** Shows the Skynza login (or first-time "create password") before any money data is shown. */
export function LockGate({ children }: { children: ReactNode }) {
  const db = useDB();
  const s = db.settings;
  const enabled = !!s.lockHash;
  const [unlocked, setUnlocked] = useState(() => !enabled || sessionValid());
  const timeout = s.lockTimeout || 5;

  // Password removed (e.g. reset from the sheet) → open; password set elsewhere → ask.
  useEffect(() => { if (!enabled) setUnlocked(true); }, [enabled]);

  const lock = useCallback(() => { endSession(); setUnlocked(false); }, []);

  // Keep the session alive while you use the app; lock after `timeout` minutes idle.
  const last = useRef(Date.now());
  useEffect(() => {
    if (!enabled || !unlocked) return;
    touchSession(timeout);
    const onAct = () => {
      if (Date.now() - last.current > 5000) { last.current = Date.now(); touchSession(timeout); }
    };
    const evs = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, onAct, { passive: true }));
    const t = window.setInterval(() => { if (!sessionValid()) lock(); }, 15000);
    const onVis = () => { if (document.visibilityState === 'visible' && !sessionValid()) lock(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { evs.forEach((e) => window.removeEventListener(e, onAct)); window.clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [enabled, unlocked, timeout, lock]);

  if (!enabled && !s.lockOff) return <CreatePassword onDone={() => setUnlocked(true)} />;
  if (enabled && !unlocked) return <Login onUnlock={() => { touchSession(timeout); setUnlocked(true); }} />;
  return <LockCtx.Provider value={{ lock, enabled }}>{children}</LockCtx.Provider>;
}

function Brand({ sub }: { sub: string }) {
  return (
    <div className="lock-brand">
      <span className="logo lg" aria-hidden>₹</span>
      <h1>Skynza</h1>
      <p className="muted">Track every rupee. Grow every month.</p>
      <p className="lock-sub">{sub}</p>
    </div>
  );
}

function PasswordInput({ value, onChange, label, autoFocus, autoComplete }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean; autoComplete: string }) {
  const [show, setShow] = useState(false);
  return (
    <label className="field">
      <span className="field-l">{label}</span>
      <span className="pw-in">
        <input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} autoComplete={autoComplete} spellCheck={false} />
        <button type="button" className="link small" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? 'Hide' : 'Show'}</button>
      </span>
    </label>
  );
}

function Login({ onUnlock }: { onUnlock: () => void }) {
  const db = useDB();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [forgot, setForgot] = useState(false);
  const wait = Math.max(0, Math.ceil((failState().until - now) / 1000));
  useEffect(() => { if (!wait) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [wait]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (wait || busy || !pw) return;
    setBusy(true); setErr('');
    const ok = await checkPassword(pw, db.settings);
    setBusy(false);
    if (ok) { clearFails(); onUnlock(); return; }
    const f = recordFail();
    setPw(''); setNow(Date.now());
    setErr(f.until > Date.now() ? 'Too many wrong tries. Please wait.' : `Wrong password. ${5 - (f.count % 5)} tries left before a short wait.`);
  };

  return (
    <main className="lock">
      <form className="lock-card" onSubmit={submit}>
        <Brand sub="Enter your password to open your finances." />
        <PasswordInput label="Password" value={pw} onChange={(v) => { setPw(v); setErr(''); }} autoFocus autoComplete="current-password" />
        {err && <div className="note bad" role="alert">{err}</div>}
        <button className="btn primary block-btn" type="submit" disabled={busy || !pw || wait > 0}>
          {busy ? 'Checking…' : wait ? `Try again in ${wait}s` : 'Log in'}
        </button>
        <button type="button" className="link small" onClick={() => setForgot((v) => !v)} aria-expanded={forgot}>Forgot password?</button>
        {forgot && (
          <div className="note info small">
            Open the Google Sheet that stores your Skynza data → <b>Settings</b> tab → delete the value next to <b>lockHash</b> → reload Skynza. You'll be asked to create a new password. Only your Google account can open that sheet.
          </div>
        )}
      </form>
    </main>
  );
}

function CreatePassword({ onDone }: { onDone: () => void }) {
  const { saveSettings } = useStore();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = passwordProblem(a);
    if (p) return setErr(p);
    if (a !== b) return setErr("The two passwords don't match.");
    setBusy(true);
    const lock = await createLock(a);
    const ok = await saveSettings({ ...lock, lockOff: false });
    setBusy(false);
    if (ok) { clearFails(); touchSession(5); onDone(); }
    else setErr('Could not save your password. Check your connection and try again.');
  };

  return (
    <main className="lock">
      <form className="lock-card" onSubmit={submit}>
        <Brand sub="Create a password to protect your finances. You'll enter it each time you open Skynza." />
        <PasswordInput label="New password (min 4 characters)" value={a} onChange={(v) => { setA(v); setErr(''); }} autoFocus autoComplete="new-password" />
        <PasswordInput label="Confirm password" value={b} onChange={(v) => { setB(v); setErr(''); }} autoComplete="new-password" />
        {err && <div className="note bad" role="alert">{err}</div>}
        <button className="btn primary block-btn" type="submit" disabled={busy || !a || !b}>{busy ? <Spinner label="Saving" /> : 'Create password & continue'}</button>
        <p className="muted small">Only a scrambled fingerprint of your password is saved — never the password itself.</p>
        <SkipLink />
      </form>
    </main>
  );
}

function SkipLink() {
  const { saveSettings } = useStore();
  return <button type="button" className="link small" onClick={() => void saveSettings({ lockOff: true })}>Skip — use Skynza without a password</button>;
}

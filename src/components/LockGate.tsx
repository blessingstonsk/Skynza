import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useDB, useStore } from '../data/store';
import {
  checkPassword, clearFails, createLock, endSession, failState, forgetDevice, isRememberedDevice, passwordProblem,
  recordFail, rememberDevice, sessionValid, touchSession,
} from '../lib/lock';
import { Spinner } from './ui';
import { sfx } from '../lib/sound';

interface LockApi { lock: () => void; enabled: boolean; remembered: boolean }
const LockCtx = createContext<LockApi>({ lock: () => {}, enabled: false, remembered: false });
export const useLock = () => useContext(LockCtx);

type Mode = 'checking' | 'locked' | 'open';

/**
 * Skynza login. Every page load asks for the password, unless this device was remembered.
 * Unremembered sessions also auto-lock after inactivity.
 */
export function LockGate({ children }: { children: ReactNode }) {
  const db = useDB();
  const { saveSettings } = useStore();
  const s = db.settings;
  const enabled = !!s.lockHash;
  const timeout = s.lockTimeout || 5;
  const [mode, setMode] = useState<Mode>(enabled ? 'checking' : 'open');
  const [remembered, setRemembered] = useState(false);

  // On load (and whenever the password or device list changes): remembered device → open.
  useEffect(() => {
    let alive = true;
    if (!enabled) { setMode('open'); setRemembered(false); return; }
    isRememberedDevice(s.lockDevices).then((r) => {
      if (!alive) return;
      setRemembered(r);
      setMode((m) => (r ? 'open' : m === 'open' && sessionValid() ? 'open' : 'locked'));
    });
    return () => { alive = false; };
  }, [enabled, s.lockHash, s.lockDevices]);

  const lock = useCallback(async () => {
    endSession();
    if (remembered) {
      // Logging out on a remembered device also forgets it.
      const next = await forgetDevice(s.lockDevices);
      setRemembered(false);
      void saveSettings({ lockDevices: next });
    }
    setMode('locked');
  }, [remembered, s.lockDevices, saveSettings]);

  // Not remembered: keep the session alive while in use, lock after `timeout` minutes idle.
  const last = useRef(Date.now());
  useEffect(() => {
    if (!enabled || mode !== 'open' || remembered) return;
    if (!sessionValid()) touchSession(timeout);
    const onAct = () => {
      if (Date.now() - last.current > 5000) { last.current = Date.now(); touchSession(timeout); }
    };
    const evs = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, onAct, { passive: true }));
    const check = () => { if (!sessionValid()) { endSession(); setMode('locked'); } };
    const t = window.setInterval(check, 15000);
    const onVis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { evs.forEach((e) => window.removeEventListener(e, onAct)); window.clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [enabled, mode, remembered, timeout]);

  const unlocked = async (remember: boolean, devicesNow: string) => {
    if (remember) {
      const next = await rememberDevice(devicesNow);
      if (next !== null) { setRemembered(true); await saveSettings({ lockDevices: next }); }
    }
    touchSession(timeout);
    setMode('open');
  };

  if (!enabled && !s.lockOff) return <CreatePassword onDone={unlocked} />;
  if (mode === 'checking') return <main className="lock"><Spinner label="Checking this device" /></main>;
  if (mode === 'locked') return <Login onUnlock={(r) => unlocked(r, s.lockDevices)} />;
  return <LockCtx.Provider value={{ lock: () => void lock(), enabled, remembered }}>{children}</LockCtx.Provider>;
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

function RememberBox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check remember">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>Remember this device <span className="muted small">— don't ask for the password here again</span></span>
    </label>
  );
}

function Login({ onUnlock }: { onUnlock: (remember: boolean) => Promise<void> }) {
  const db = useDB();
  const [pw, setPw] = useState('');
  const [remember, setRemember] = useState(false);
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
    if (ok) { clearFails(); await onUnlock(remember); return; }
    setBusy(false);
    sfx('error');
    const f = recordFail();
    setPw(''); setNow(Date.now());
    setErr(f.until > Date.now() ? 'Too many wrong tries. Please wait.' : `Wrong password. ${5 - (f.count % 5)} tries left before a short wait.`);
  };

  return (
    <main className="lock">
      <form className="lock-card" onSubmit={submit}>
        <Brand sub="Enter your password to open your finances." />
        <PasswordInput label="Password" value={pw} onChange={(v) => { setPw(v); setErr(''); }} autoFocus autoComplete="current-password" />
        <RememberBox checked={remember} onChange={setRemember} />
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

function CreatePassword({ onDone }: { onDone: (remember: boolean, devicesNow: string) => Promise<void> }) {
  const { saveSettings } = useStore();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [remember, setRemember] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = passwordProblem(a);
    if (p) return setErr(p);
    if (a !== b) return setErr("The two passwords don't match.");
    setBusy(true);
    const ok = await saveSettings({ ...(await createLock(a)), lockOff: false, lockDevices: '' });
    if (ok) { clearFails(); await onDone(remember, ''); }
    else { setBusy(false); setErr('Could not save your password. Check your connection and try again.'); }
  };

  return (
    <main className="lock">
      <form className="lock-card" onSubmit={submit}>
        <Brand sub="Create a password to protect your finances. Skynza will ask for it every time it opens." />
        <PasswordInput label="New password (min 4 characters)" value={a} onChange={(v) => { setA(v); setErr(''); }} autoFocus autoComplete="new-password" />
        <PasswordInput label="Confirm password" value={b} onChange={(v) => { setB(v); setErr(''); }} autoComplete="new-password" />
        <RememberBox checked={remember} onChange={setRemember} />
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

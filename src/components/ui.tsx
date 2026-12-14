import { useEffect, useId, useRef, useState, type ReactNode, type SelectHTMLAttributes, type InputHTMLAttributes } from 'react';
import { inr } from '../lib/money';
import type { BudgetLevel } from '../lib/calc';
import { LEVEL_LABEL } from '../lib/calc';
import { countSound, sfx } from '../lib/sound';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Card({ title, action, children, className, pad = true }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('card', className)}>
      {(title || action) && (
        <header className="card-h">
          {title && <h2>{title}</h2>}
          {action && <div className="card-a">{action}</div>}
        </header>
      )}
      <div className={pad ? 'card-b' : ''}>{children}</div>
    </section>
  );
}

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Smoothly counts from the previous value to the new one (ease-out). Exact final value is always shown. */
export function useCountUp(value: number, ms = 750) {
  const [shown, setShown] = useState(reducedMotion() ? value : 0);
  const current = useRef(reducedMotion() ? value : 0); // the number on screen right now
  useEffect(() => {
    if (reducedMotion() || current.current === value) { current.current = value; setShown(value); return; }
    countSound();
    const start = performance.now(), a = current.current, b = value;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - start) / ms)); // frame time can be slightly before `start`
      const v = k >= 1 ? b : a + (b - a) * (1 - Math.pow(1 - k, 3));
      current.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // If interrupted (value changed mid-count), the next run continues from what is on screen.
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

export function Money({ v, sign, className, decimals, animate }: { v: number; sign?: boolean; className?: string; decimals?: boolean; animate?: boolean }) {
  if (animate) return <AnimatedMoney v={v} sign={sign} className={className} decimals={decimals} />;
  return <span className={cx('money', className)}>{inr(v, { sign, decimals })}</span>;
}
function AnimatedMoney({ v, sign, className, decimals }: { v: number; sign?: boolean; className?: string; decimals?: boolean }) {
  const shown = useCountUp(v);
  const done = shown === v;
  // While counting, show whole rupees; settle on the exact amount (with paise) at the end.
  return <span className={cx('money', className)} aria-label={inr(v, { sign, decimals })}>{inr(done ? v : Math.round(shown), { sign, decimals: done ? decimals : false })}</span>;
}

export function Stat({ label, value, sub, tone, icon, onClick }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'pos' | 'neg' | 'warn' | ''; icon?: ReactNode; onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={cx('stat', onClick && 'clickable')} onClick={onClick} type={onClick ? 'button' : undefined}>
      <div className="stat-l">{icon && <span className="stat-i" aria-hidden>{icon}</span>}{label}</div>
      <div className={cx('stat-v', tone && `t-${tone}`)}>{value}</div>
      {sub && <div className="stat-s">{sub}</div>}
    </Tag>
  );
}

const LEVEL_ICON: Record<BudgetLevel, string> = { normal: '●', warning: '▲', critical: '◆', over: '✖' };
export function LevelBadge({ level }: { level: BudgetLevel }) {
  return <span className={cx('badge', `lv-${level}`)}><span aria-hidden>{LEVEL_ICON[level]}</span> {LEVEL_LABEL[level]}</span>;
}

export function Progress({ value, level, label, thin }: { value: number; level?: BudgetLevel | 'good' | 'neutral'; label?: string; thin?: boolean }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cx('prog', thin && 'thin')} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={cx('prog-f', `lv-${level ?? 'neutral'}`)} style={{ width: `${v}%` }} />
    </div>
  );
}

export function Empty({ icon = '🗂️', title, children, action }: { icon?: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-i" aria-hidden>{icon}</div>
      <p className="empty-t">{title}</p>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <div className="spinner" role="status" aria-label={label}><span /></div>;
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const openedAt = useRef(0);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      sfx('open');
      openedAt.current = Date.now();
      // React's autoFocus fires before the dialog is shown, so focus the first field explicitly.
      const f = d.querySelector<HTMLElement>('.modal-b input:not([type="checkbox"]):not([type="file"]):not([type="date"]), .modal-b textarea');
      f?.focus();
    }
    if (!open && d.open) { d.close(); sfx('close'); }
  }, [open]);
  // A dialog that is removed while open (e.g. the transaction form after saving) also closes with a sound.
  useEffect(() => { const d = ref.current; return () => { if (d?.open && Date.now() - openedAt.current > 150) sfx('close'); }; }, []);
  return (
    <dialog ref={ref} className={cx('modal', wide && 'wide')} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-label={title}>
      {open && (
        <div className="modal-in">
          <header className="modal-h">
            <h2>{title}</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close" type="button">✕</button>
          </header>
          <div className="modal-b">{children}</div>
          {footer && <footer className="modal-f">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

/** Confirmation dialog for destructive actions. */
export function useConfirm() {
  const [state, setState] = useState<{ title: string; body: ReactNode; confirm: string; danger: boolean; typed?: string; resolve: (v: boolean) => void } | null>(null);
  const [typed, setTyped] = useState('');
  const ask = (o: { title: string; body: ReactNode; confirm?: string; danger?: boolean; requireText?: string }) =>
    new Promise<boolean>((resolve) => { setTyped(''); setState({ title: o.title, body: o.body, confirm: o.confirm ?? 'Confirm', danger: o.danger ?? true, typed: o.requireText, resolve }); });
  const close = (v: boolean) => { state?.resolve(v); setState(null); };
  const blocked = !!state?.typed && typed.trim().toUpperCase() !== state.typed.toUpperCase();
  const node = (
    <Modal open={!!state} onClose={() => close(false)} title={state?.title ?? ''}
      footer={<><button className="btn" onClick={() => close(false)}>Cancel</button><button className={cx('btn', state?.danger ? 'danger' : 'primary')} disabled={blocked} onClick={() => close(true)}>{state?.confirm}</button></>}>
      <div className="stack">{state?.body}
        {state?.typed && <Field label={`Type ${state.typed} to confirm`}><input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></Field>}
      </div>
    </Modal>
  );
  return { ask, node };
}

export function Field({ label, children, hint, error, className }: { label: string; children: ReactNode; hint?: ReactNode; error?: string | null; className?: string }) {
  const id = useId();
  return (
    <label className={cx('field', className)} htmlFor={undefined} id={id}>
      <span className="field-l">{label}</span>
      {children}
      {hint && !error && <span className="field-h">{hint}</span>}
      {error && <span className="field-e" role="alert">{error}</span>}
    </label>
  );
}

export function Select({ options, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string; group?: string }[] }) {
  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  return (
    <select {...p}>
      {groups.map((g) =>
        g ? (
          <optgroup key={g} label={g}>
            {options.filter((o) => o.group === g).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </optgroup>
        ) : (
          options.filter((o) => !o.group).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)
        ),
      )}
    </select>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label, size }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string; size?: 'sm' }) {
  return (
    <div className={cx('seg', size)} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={cx(value === o.value && 'on')} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-t" aria-hidden />
      <span><span className="toggle-l">{label}</span>{hint && <span className="field-h">{hint}</span>}</span>
    </label>
  );
}

/** Amount input that accepts "110+120+150" like the old Excel cells. */
export function AmountInput({ value, onChange, autoFocus, id, ...rest }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; id?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <div className="amount-in">
      <span aria-hidden>₹</span>
      <input id={id} inputMode="decimal" autoComplete="off" placeholder="0" value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} {...rest} />
    </div>
  );
}

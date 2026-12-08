import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDB, useStore } from '../data/store';
import { useUI } from '../uiContext';
import type { Page } from '../uiContext';
import { aiContext, describeDraft, nudge, opening, reply, type BotReply, type Mood } from '../lib/assistant';
import { balancesById } from '../lib/calc';
import { inr } from '../lib/money';
import { prettyDate } from '../lib/dates';
import { methodForAccount } from './pickers';
import { cx } from './ui';

// ------------------------------------------------------------------ 3D avatar

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Where the pointer is relative to an element, -1..1 on each axis (so the avatar can look at it). */
function useLook(ref: React.RefObject<HTMLElement>) {
  const [look, setLook] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (reduced()) return;
    let raf = 0;
    const on = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const clamp = (v: number) => Math.max(-1, Math.min(1, v));
        setLook({ x: clamp((e.clientX - cx) / 320), y: clamp((e.clientY - cy) / 320) });
      });
    };
    window.addEventListener('pointermove', on, { passive: true });
    return () => { window.removeEventListener('pointermove', on); cancelAnimationFrame(raf); };
  }, [ref]);
  return look;
}

export function SkynzaAvatar({ mood = 'happy', talking, size = 64, className }: { mood?: Mood; talking?: boolean; size?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const look = useLook(ref);
  return (
    <div ref={ref} className={cx('sky-av', `m-${mood}`, talking && 'talk', className)} style={{ '--s': `${size}px` } as React.CSSProperties} aria-hidden>
      <div className="sky-float">
        <div className="sky-ring r1" /><div className="sky-ring r2" />
        <div className="sky-head" style={{ transform: `rotateY(${look.x * 28}deg) rotateX(${-look.y * 22}deg)` }}>
          <div className="sky-ant"><i /></div>
          <div className="sky-face" style={{ transform: `translate3d(${look.x * size * 0.07}px, ${look.y * size * 0.06}px, ${size * 0.22}px)` }}>
            <span className="sky-brow l" /><span className="sky-brow r" />
            <span className="sky-eye l" /><span className="sky-eye r" />
            <span className="sky-blush l" /><span className="sky-blush r" />
            <span className="sky-mouth" />
          </div>
          <div className="sky-shine" />
        </div>
      </div>
      <div className="sky-shadow" />
    </div>
  );
}

// ------------------------------------------------------------------ chat

interface Msg { id: string; from: 'bot' | 'me'; text: string; chips?: string[]; mood?: Mood; draft?: BotReply['draft']; draftState?: 'open' | 'added' | 'cancelled'; ai?: boolean }

const NAME_KEY = 'skynza-name', CHAT_KEY = 'skynza-chat', AI_KEY = 'skynza-ai', VOICE_KEY = 'skynza-voice', SEEN_KEY = 'skynza-seen';
const mid = () => Math.random().toString(36).slice(2, 10);
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } } };

/** **bold**, *italic* and line breaks — rendered as React nodes (never as raw HTML). */
function Rich({ text }: { text: string }) {
  const lines = text.split('\n');
  return <>{lines.map((line, i) => (
    <Fragment key={i}>
      {line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((p, j) =>
        p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <b key={j}>{p.slice(2, -2)}</b>
          : p.startsWith('*') && p.endsWith('*') && p.length > 2 ? <i key={j}>{p.slice(1, -1)}</i> : <Fragment key={j}>{p}</Fragment>)}
      {i < lines.length - 1 && <br />}
    </Fragment>
  ))}</>;
}

function speak(text: string) {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/\*+/g, '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').replace(/₹/g, 'rupees ').replace(/•/g, ''));
    u.lang = 'en-IN';
    u.rate = 1.02;
    u.pitch = 1.1;
    const v = synth.getVoices().find((x) => /en-IN/i.test(x.lang)) ?? synth.getVoices().find((x) => /^en/i.test(x.lang));
    if (v) u.voice = v;
    synth.speak(u);
  } catch { /* speech not available */ }
}

type SR = { lang: string; interimResults: boolean; start(): void; stop(): void; onresult: (e: { results: { 0: { transcript: string } }[] }) => void; onend: () => void; onerror: () => void };
const SpeechRec = (): (new () => SR) | null => (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition ?? null;

export function SkynzaChat({ open: wanted, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
  // closed → intro (the buddy's opening animation) → open (chat window)
  const [phase, setPhase] = useState<'closed' | 'intro' | 'open'>('closed');
  const [fly, setFly] = useState<React.CSSProperties>({});
  const launchRef = useRef<HTMLButtonElement>(null);
  const open = phase === 'open';
  useEffect(() => {
    if (!wanted) { setPhase('closed'); return; }
    if (phase !== 'closed') return;
    if (reduced()) { setPhase('open'); return; }
    // Fly from the launcher to the centre, then on to where the chat header's avatar sits.
    const vw = window.innerWidth, vh = window.innerHeight;
    const r = launchRef.current?.getBoundingClientRect();
    const from = r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: vw - 60, y: vh - 130 };
    const phone = vw <= 860;
    const pw = Math.min(410, vw - 32), ph = Math.min(660, vh - 48);
    const to = phone ? { x: 40, y: 38 } : { x: vw - 24 - pw + 40, y: vh - 24 - ph + 38 };
    setFly({ '--fx': `${from.x - vw / 2}px`, '--fy': `${from.y - vh / 2}px`, '--tx': `${to.x - vw / 2}px`, '--ty': `${to.y - vh / 2}px` } as React.CSSProperties);
    setPhase('intro');
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== 'intro') return;
    const t = setTimeout(() => setPhase('open'), 2100);
    return () => clearTimeout(t);
  }, [phase]);

  const db = useDB();
  const { adapter, save, newTxn, toast } = useStore();
  const ui = useUI();
  const [name, setName] = useState<string | null>(() => ls.get(NAME_KEY));
  const [msgs, setMsgs] = useState<Msg[]>(() => { try { return JSON.parse(sessionStorage.getItem(CHAT_KEY) || '[]'); } catch { return []; } });
  const [typing, setTyping] = useState(false);
  const [input, setInput] = useState('');
  const [mood, setMood] = useState<Mood>('wave');
  const [talking, setTalking] = useState(false);
  const [aiAvail, setAiAvail] = useState(false);
  const [aiOn, setAiOn] = useState(() => ls.get(AI_KEY) === '1');
  const [voice, setVoice] = useState(() => ls.get(VOICE_KEY) === '1');
  const [listening, setListening] = useState(false);
  const [bubble, setBubble] = useState<string | null>(null);
  const [burst, setBurst] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const queue = useRef(Promise.resolve());
  const dbRef = useRef(db); dbRef.current = db;
  const recRef = useRef<SR | null>(null);

  useEffect(() => { try { sessionStorage.setItem(CHAT_KEY, JSON.stringify(msgs.slice(-60))); } catch { /* full */ } }, [msgs]);
  useEffect(() => { if (adapter.kind === 'sheets') adapter.aiStatus().then(setAiAvail, () => setAiAvail(false)); }, [adapter, open]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: reduced() ? 'auto' : 'smooth' }); }, [msgs, typing]);
  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 350); }, [open]);
  useEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onClose(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [open, onClose]);

  /** Bot "types" for a moment, then the message pops in (and is spoken if voice is on). */
  const say = useCallback((r: BotReply | BotReply[], ai = false) => {
    const list = Array.isArray(r) ? r : [r];
    for (const b of list) {
      queue.current = queue.current.then(() => new Promise<void>((done) => {
        setTyping(true);
        setMood('think');
        const delay = reduced() ? 0 : Math.min(1300, 350 + b.text.length * 9);
        setTimeout(() => {
          setTyping(false);
          setMsgs((m) => [...m, { id: mid(), from: 'bot', text: b.text, chips: b.chips, mood: b.mood, draft: b.draft, draftState: b.draft ? 'open' : undefined, ai }]);
          setMood(b.mood ?? 'happy');
          if (b.mood === 'party') setBurst((x) => x + 1);
          setTalking(true);
          setTimeout(() => setTalking(false), Math.min(2600, 500 + b.text.length * 22));
          if (ls.get(VOICE_KEY) === '1') speak(b.text);
          if (b.go) {
            if (b.go === 'withdraw') {
              const bank = dbRef.current.accounts.find((a) => !a.archived && a.type === 'bank');
              const cash = dbRef.current.accounts.find((a) => !a.archived && a.type === 'cash');
              setTimeout(() => ui.openTxn({ type: 'transfer', description: 'ATM withdrawal', accountId: bank?.id, toAccountId: cash?.id, paymentMethod: 'Other' }), 500);
            } else setTimeout(() => ui.go(b.go as Page), 600);
          }
          done();
        }, delay);
      }));
    }
  }, [ui]);

  // Skynza starts the conversation the first time the chat opens in a session.
  useEffect(() => {
    if (open && msgs.length === 0) say(opening(dbRef.current, name));
    if (open) { ls.set(SEEN_KEY, '1'); setBubble(null); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // …and taps you on the shoulder when there's something worth saying.
  useEffect(() => {
    const t = setTimeout(() => {
      if (open) return;
      const n = !ls.get(SEEN_KEY) ? `Hi! I'm Skynza 👋 Ask me anything about your money.` : nudge(dbRef.current);
      if (n) setBubble(n);
    }, 3500);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!bubble) return; const t = setTimeout(() => setBubble(null), 12000); return () => clearTimeout(t); }, [bubble]);

  const askingName = name === null && msgs.length > 0;

  const addDraft = async (m: Msg) => {
    const d = m.draft!;
    const fresh = describeDraft(dbRef.current, d)!;
    if (!fresh.check.ok) { say({ text: `⚠️ ${fresh.check.message}`, mood: 'worry' }); return; }
    const acc = dbRef.current.accounts.find((a) => a.id === d.accountId);
    const t = newTxn({ type: d.type, amount: d.amount, description: d.description, categoryId: d.categoryId, subcategoryId: d.subcategoryId, accountId: d.accountId, date: d.date, paymentMethod: acc ? methodForAccount(acc) : 'UPI' });
    const ok = await save('transactions', t);
    setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, draftState: ok ? 'added' : 'open' } : x)));
    if (ok) {
      const left = (balancesById(dbRef.current).get(d.accountId) ?? 0) + (d.type === 'income' ? d.amount : -d.amount);
      say({ text: `Added ✅ ${acc ? `${acc.name} now has **${inr(left)}**.` : ''}`, mood: 'party', chips: ['Add another', 'Spent today', 'How long will my money last?'] });
    }
  };
  const cancelDraft = (m: Msg) => {
    setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, draftState: 'cancelled' } : x)));
    say({ text: 'Okay, not added. 👍', mood: 'happy' });
  };
  const editDraft = (m: Msg) => {
    const d = m.draft!;
    setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, draftState: 'cancelled' } : x)));
    ui.openTxn({ type: d.type, amount: d.amount, description: d.description, categoryId: d.categoryId, subcategoryId: d.subcategoryId, accountId: d.accountId, date: d.date });
  };

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    setInput('');
    setMsgs((m) => [...m, { id: mid(), from: 'me', text }]);
    const q = text.toLowerCase();

    if (askingName) {
      if (/^(skip|no|later)$/i.test(text)) { ls.set(NAME_KEY, ''); setName(''); say([{ text: 'No problem!', mood: 'happy' }, ...opening(dbRef.current, '')]); return; }
      const nm = text.replace(/^(my name is|i am|i'm|im|call me|it's|its|this is)\s+/i, '').replace(/[^\p{L} .'-]/gu, '').trim().split(/\s+/).slice(0, 2).join(' ').slice(0, 24);
      const fixed = nm ? nm.charAt(0).toUpperCase() + nm.slice(1) : '';
      ls.set(NAME_KEY, fixed); setName(fixed);
      say([{ text: `Nice to meet you${fixed ? `, **${fixed}**` : ''}! 🤝`, mood: 'party' }, ...opening(dbRef.current, fixed)]);
      return;
    }
    // reply to an open "shall I add this?" card
    const pending = [...msgs].reverse().find((m) => m.draft && m.draftState === 'open');
    if (pending && /^(yes|yeah|yep|ok|okay|sure|add|add it|do it|confirm|y|haan|ha)\b/i.test(q)) { void addDraft(pending); return; }
    if (pending && /^(no|nope|cancel|don't|dont|n|stop)\b/i.test(q)) { cancelDraft(pending); return; }

    if (/^(add an expense|add another|add expense)$/i.test(text)) { say({ text: `Tell me what you spent — like **"tea 20 cash"**, **"petrol 500"** or **"got 2000 from dad"**.`, mood: 'happy' }); return; }
    if (/^no spending today$/i.test(text)) { say({ text: `A no-spend day! 🎉 That's how savings grow${name ? `, ${name}` : ''}.`, mood: 'party' }); return; }
    if (/^(forget my name|change my name)$/i.test(text)) { localStorage.removeItem(NAME_KEY); setName(null); say({ text: 'Sure — what should I call you?', mood: 'wave' }); return; }

    const r = reply(dbRef.current, text, name ?? '');
    if (r.unknown && aiOn && aiAvail) {
      setTyping(true); setMood('think');
      try {
        const history = [...msgs, { id: '', from: 'me' as const, text }].slice(-12).map((m) => ({ role: m.from === 'me' ? 'user' as const : 'assistant' as const, content: m.text }));
        const out = await adapter.aiChat(history, aiContext(dbRef.current, name ?? ''));
        setTyping(false);
        say({ text: out, mood: 'happy' }, true);
      } catch (e) {
        setTyping(false);
        say({ ...r, text: `${(e as Error).message}\n${r.text}` });
      }
      return;
    }
    say(r);
  };

  const onChip = (c: string) => {
    if (c.endsWith(' ')) { setInput(c); inputRef.current?.focus(); return; }
    void send(c);
  };

  const toggleMic = () => {
    const Rec = SpeechRec();
    if (!Rec) { toast('Voice input is not available in this browser', 'info'); return; }
    if (listening) { recRef.current?.stop(); return; }
    try {
      const rec = new Rec();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.onresult = (e) => { const t = e.results[0]?.[0]?.transcript ?? ''; if (t) void send(t); };
      rec.onend = () => setListening(false);
      rec.onerror = () => { setListening(false); toast('Could not hear you — check microphone permission', 'info'); };
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch { setListening(false); }
  };

  const lastBot = useMemo(() => { for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].from === 'bot') return msgs[i].id; return ''; }, [msgs]);
  const hasMic = typeof window !== 'undefined' && !!SpeechRec();

  return (
    <>
      {phase === 'intro' && (
        <div className="sky-intro" style={fly} onClick={() => setPhase('open')} role="presentation">
          <div className="sky-intro-burst" aria-hidden><i /><i /><i /></div>
          <div className="sky-intro-sparks" aria-hidden>{Array.from({ length: 12 }, (_, i) => <i key={i} style={{ '--a': `${i * 30}deg` } as React.CSSProperties} />)}</div>
          <div className="sky-intro-av"><SkynzaAvatar mood="wave" talking size={120} /></div>
          <div className="sky-intro-hi">Hi{name ? `, ${name}` : ''}! I'm <b>Skynza</b> 👋</div>
        </div>
      )}

      {!open && (
        <div className={cx('sky-launch-wrap', phase === 'intro' && 'away')}>
          {bubble && (
            <button type="button" className="sky-bubble" onClick={onOpen}>
              {bubble}
              <span className="sky-bubble-x" role="button" aria-label="Dismiss" onClick={(e) => { e.stopPropagation(); setBubble(null); }}>✕</span>
            </button>
          )}
          <button ref={launchRef} type="button" className={cx('sky-launch', bubble && 'has-news')} onClick={onOpen} aria-label="Chat with Skynza">
            <SkynzaAvatar mood={bubble ? 'wave' : 'happy'} size={54} />
          </button>
        </div>
      )}

      {open && (
        <section className="sky-panel" role="dialog" aria-label="Chat with Skynza" aria-modal="false">
          <header className="sky-h">
            <SkynzaAvatar mood={mood} talking={talking || typing} size={52} className="sky-h-av" />
            <div className="sky-h-t">
              <b>Skynza</b>
              <span className="muted small">{typing ? 'typing…' : aiOn && aiAvail ? '✨ AI mode · your money buddy' : '● online · your money buddy'}</span>
            </div>
            {aiAvail && (
              <button type="button" className={cx('chip sm', aiOn && 'on')} onClick={() => { const v = !aiOn; setAiOn(v); ls.set(AI_KEY, v ? '1' : '0'); toast(v ? 'AI mode on — questions I don\'t know go to Claude' : 'AI mode off — everything stays on this device', 'info'); }} title="Send questions I can't answer to Claude AI">✨ AI</button>
            )}
            <button type="button" className={cx('icon-btn', voice && 'on')} aria-pressed={voice} onClick={() => { const v = !voice; setVoice(v); ls.set(VOICE_KEY, v ? '1' : '0'); if (!v) window.speechSynthesis?.cancel(); }} aria-label={voice ? 'Mute Skynza' : 'Let Skynza speak'} title={voice ? 'Mute' : 'Speak replies'}>{voice ? '🔊' : '🔈'}</button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close chat">✕</button>
          </header>

          <div className="sky-list" ref={listRef} aria-live="polite">
            {msgs.map((m) => (
              <div key={m.id} className={cx('sky-msg', m.from === 'me' ? 'me' : 'bot')}>
                <div className="sky-b">
                  {m.ai && <span className="sky-ai-tag">✨ AI</span>}
                  <Rich text={m.text} />
                </div>
                {m.draft && (
                  <div className={cx('sky-draft', m.draftState)}>
                    <div className="sky-draft-amt">{m.draft.type === 'income' ? '+' : '−'}{inr(m.draft.amount)}</div>
                    <dl>
                      <dt>What</dt><dd>{m.draft.description}</dd>
                      <dt>Category</dt><dd>{m.draft.categoryLabel}</dd>
                      <dt>{m.draft.type === 'income' ? 'Into' : 'From'}</dt><dd>{m.draft.accountLabel}</dd>
                      <dt>Date</dt><dd>{prettyDate(m.draft.date)}</dd>
                    </dl>
                    {m.draftState === 'open' ? (
                      <div className="row gap">
                        <button type="button" className="btn sm primary" onClick={() => addDraft(m)}>✓ Add it</button>
                        <button type="button" className="btn sm" onClick={() => editDraft(m)}>✎ Change</button>
                        <button type="button" className="btn sm ghost" onClick={() => cancelDraft(m)}>Cancel</button>
                      </div>
                    ) : <div className="muted small">{m.draftState === 'added' ? '✅ Added' : 'Not added'}</div>}
                  </div>
                )}
                {m.id === lastBot && m.chips && m.chips.length > 0 && !typing && (
                  <div className="sky-chips">
                    {m.chips.map((c) => <button key={c} type="button" className="chip" onClick={() => onChip(c)}>{c.trim()}{c.endsWith(' ') ? '…' : ''}</button>)}
                  </div>
                )}
              </div>
            ))}
            {typing && <div className="sky-msg bot"><div className="sky-b sky-typing" aria-label="Skynza is typing"><i /><i /><i /></div></div>}
          </div>

          <form className="sky-in" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
            {hasMic && <button type="button" className={cx('icon-btn sky-mic', listening && 'on')} onClick={toggleMic} aria-label={listening ? 'Stop listening' : 'Speak to Skynza'}>🎤</button>}
            <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} placeholder={askingName ? 'Your name…' : listening ? 'Listening…' : 'Ask, or say "spent 50 on tea"'} aria-label="Message Skynza" autoComplete="off" maxLength={500} />
            <button type="submit" className="btn primary sky-send" disabled={!input.trim()} aria-label="Send">➤</button>
          </form>
          {burst > 0 && <Confetti key={burst} />}
        </section>
      )}
    </>
  );
}

/** A small 3D confetti burst for happy moments. */
function Confetti() {
  const bits = useMemo(() => Array.from({ length: 22 }, (_, i) => ({
    x: (Math.random() - 0.5) * 320, y: -80 - Math.random() * 220, r: Math.random() * 720 - 360, d: Math.random() * 0.25,
    c: ['#0f766e', '#eda100', '#e87ba4', '#2a78d6', '#1baf7a', '#eb6834'][i % 6],
  })), []);
  if (reduced()) return null;
  return (
    <div className="sky-confetti" aria-hidden>
      {bits.map((b, i) => <i key={i} style={{ '--x': `${b.x}px`, '--y': `${b.y}px`, '--r': `${b.r}deg`, background: b.c, animationDelay: `${b.d}s` } as React.CSSProperties} />)}
    </div>
  );
}


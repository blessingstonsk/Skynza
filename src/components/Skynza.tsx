import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDB, useStore } from '../data/store';
import { useUI } from '../uiContext';
import type { Page } from '../uiContext';
import { aiContext, describeDraft, nudge, opening, parseName, planAnswer, reply, timeGreeting, type BotReply, type Mood } from '../lib/assistant';
import { uid } from '../lib/defaults';
import { aiActionsToReplies } from '../lib/aiActions';
import { resolvePerson } from '../lib/people';
import { balancesById, balanceSummary, forecast } from '../lib/calc';
import { currentYm } from '../lib/dates';
import { inr } from '../lib/money';
import { prettyDate } from '../lib/dates';
import { methodForAccount } from './pickers';
import { cx } from './ui';
import { audioAllowed, greetingSpeech, say as talk, sfx, soundPrefs, speechText, unlockAudio } from '../lib/sound';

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

/** Pick the buddy's face from what Claude said. */
function guessMood(t: string): Mood {
  if (/🎉|🥳|congrat|well done|great job|awesome|nice work|amazing/i.test(t)) return 'party';
  if (/⚠️|careful|overspent|over budget|run out|short by|too much|worried|tight/i.test(t)) return 'worry';
  if (/^(hi|hey|hello)\b/i.test(t)) return 'wave';
  return 'happy';
}

interface Msg { id: string; from: 'bot' | 'me'; text: string; chips?: string[]; mood?: Mood; draft?: BotReply['draft']; draftState?: 'open' | 'added' | 'cancelled'; plan?: BotReply['plan']; planState?: 'open' | 'applied' | 'cancelled'; act?: BotReply['act']; actState?: 'open' | 'done' | 'cancelled'; offer?: string; ai?: boolean }

const NAME_KEY = 'skynza-name', CHAT_KEY = 'skynza-chat', AI_KEY = 'skynza-ai', VOICE_KEY = 'skynza-voice', SEEN_KEY = 'skynza-seen';
const mid = () => Math.random().toString(36).slice(2, 10);
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } } };

/** The name Skynza calls you: null = never asked, '' = you chose not to say. A saved non-name (e.g. "How much") counts as never asked. */
export function getSkynzaName(): string | null {
  const v = ls.get(NAME_KEY);
  if (v === null || v === '') return v;
  return parseName(v);
}
/** Save (or clear, with '') the name and tell any open chat about it. */
export function setSkynzaName(v: string) {
  ls.set(NAME_KEY, v);
  window.dispatchEvent(new CustomEvent('skynza-name', { detail: v }));
}
/** Skynza calls you "SK" (as asked, Dec 2026). Set once per device, so a name changed later in Settings stays. */
export function setDefaultName() {
  if (ls.get('skynza-name-sk')) return;
  ls.set(NAME_KEY, 'SK');
  ls.set('skynza-name-sk', '1');
}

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
  // Sounds: the robot chirp on the click itself (data-sfx="robot"), sparkles as the rings burst,
  // a "hi" as the greeting appears, and a goodbye chirp when the chat closes.
  const lastPhase = useRef(phase);
  useEffect(() => {
    if (lastPhase.current === 'open' && phase === 'closed') sfx('robotBye');
    lastPhase.current = phase;
    if (phase !== 'intro') return;
    const t = [setTimeout(() => setPhase('open'), 2100), setTimeout(() => sfx('sparkle'), 620), setTimeout(() => sfx('robotHi'), 950)];
    return () => t.forEach(clearTimeout);
  }, [phase]);

  const db = useDB();
  const { adapter, save, newTxn, toast } = useStore();
  const ui = useUI();
  const [name, setName] = useState<string | null>(getSkynzaName);
  useEffect(() => {
    const on = (e: Event) => setName((e as CustomEvent<string>).detail);
    window.addEventListener('skynza-name', on);
    return () => window.removeEventListener('skynza-name', on);
  }, []);
  const [msgs, setMsgs] = useState<Msg[]>(() => { try { return JSON.parse(sessionStorage.getItem(CHAT_KEY) || '[]'); } catch { return []; } });
  const [typing, setTyping] = useState(false);
  const [input, setInput] = useState('');
  const [mood, setMood] = useState<Mood>('wave');
  const [talking, setTalking] = useState(false);
  const [aiAvail, setAiAvail] = useState(false);
  const [aiOn, setAiOn] = useState(() => ls.get(AI_KEY) !== '0'); // on by default once a key is saved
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
          setMsgs((m) => [
            ...m.map((x) => ({
              ...x,
              draftState: b.draft && x.draftState === 'open' ? 'cancelled' as const : x.draftState,
              planState: b.plan && x.planState === 'open' ? 'cancelled' as const : x.planState,
              actState: b.act && x.actState === 'open' && x.act?.kind === b.act.kind ? 'cancelled' as const : x.actState,
            })),
            { id: mid(), from: 'bot', text: b.text, chips: b.chips, mood: b.mood, draft: b.draft, draftState: b.draft ? 'open' : undefined, plan: b.plan, planState: b.plan ? 'open' : undefined, act: b.act, actState: b.act ? 'open' : undefined, offer: b.offer, ai },
          ]);
          setMood(b.mood ?? 'happy');
          if (b.mood === 'party') setBurst((x) => x + 1);
          setTalking(true);
          setTimeout(() => setTalking(false), Math.min(2600, 500 + b.text.length * 22));
          const voiceOn = ls.get(VOICE_KEY) === '1';
          // robot chatter as the reply pops in (just a soft ping when Skynza reads it aloud)
          if (b.mood === 'party') sfx('party');
          else if (b.mood === 'worry') sfx('worry');
          else if (voiceOn) sfx('receive');
          else sfx('babble', { n: 2 + Math.round(b.text.length / 40) });
          if (voiceOn) void talk(speechText(b.text));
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
  useEffect(() => {
    if (!bubble) return;
    // a little "ding-ding" as the bubble pops up (after the welcome, so it doesn't talk over the hello)
    let wait: ReturnType<typeof setTimeout> | undefined;
    const ding = (tries = 0) => {
      if (document.body.classList.contains('sky-welcoming') && tries < 15) { wait = setTimeout(() => ding(tries + 1), 400); return; }
      sfx('nudge');
    };
    ding();
    const t = setTimeout(() => setBubble(null), 12000);
    return () => { clearTimeout(t); if (wait) clearTimeout(wait); };
  }, [bubble]);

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

  const applyPlan = async (m: Msg) => {
    const p = m.plan!;
    const d = dbRef.current;
    const recs = p.items.map((it) => ({ id: d.budgets.find((b) => b.month === 'default' && b.categoryId === it.categoryId)?.id ?? uid('bg'), categoryId: it.categoryId, month: 'default', amount: it.amount }));
    const ok = await save('budgets', recs);
    setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, planState: ok ? 'applied' : 'open' } : x)));
    if (ok) say({ text: `Done ✅ Your monthly budget is set — **${inr(p.total)}** across ${p.items.length} categories. I'll warn you when a category gets close to its limit.`, mood: 'party', chips: ['Budget status', 'Open Budget', 'Tips to save'] });
  };
  const cancelPlan = (m: Msg) => {
    setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, planState: 'cancelled' } : x)));
    say({ text: 'Okay, I left your budget as it is. You can change any amount on the Budget page.', mood: 'happy', chips: ['Open Budget'] });
  };

  const applyAct = async (m: Msg) => {
    const a = m.act!;
    let ok: boolean;
    if (a.kind === 'iou') {
      const { person, isNew } = resolvePerson(dbRef.current, a.iou!.person);
      ok = (!isNew || await save('people', person)) && await save('ious', { ...a.iou!, person: person.name, personId: person.id });
    } else ok = await save('goals', a.goal!);
    setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, actState: ok ? 'done' : 'open' } : x)));
    if (ok) say({ text: a.kind === 'iou' ? `Saved in Lend & Borrow ✅ I'll remind you${a.iou!.dueDate ? ' when it\'s due' : ''}.` : `Goal created ✅ Add money to it from the Goals page whenever you save.`, mood: 'party', chips: [a.kind === 'iou' ? 'Open Lend & Borrow' : 'Open Goals'] });
  };
  const cancelAct = (m: Msg) => {
    setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, actState: 'cancelled' } : x)));
    say({ text: 'Okay, not saved. 👍', mood: 'happy' });
  };

  /** Chat history for Claude, including what each card proposed and what the user did with it. */
  const historyFor = (list: Msg[]) => list.slice(-14).map((m) => {
    let content = m.text;
    if (m.draft) content += ` [card: ${m.draft.type} ${inr(m.draft.amount)} "${m.draft.description}" ${m.draft.categoryLabel}, ${m.draft.accountLabel}, ${m.draft.date} — ${m.draftState === 'added' ? 'user added it' : m.draftState === 'cancelled' ? 'not added' : 'waiting for the user'}]`;
    if (m.plan) content += ` [card: monthly budget ${m.plan.items.map((i) => `${i.name} ${inr(i.amount)}`).join(', ')} — ${m.planState === 'applied' ? 'user set it' : m.planState === 'cancelled' ? 'not set' : 'waiting for the user'}]`;
    if (m.act) content += ` [card: ${m.act.title}, ${m.act.lines.map(([k, v]) => `${k} ${v}`).join(', ')} — ${m.actState === 'done' ? 'user saved it' : m.actState === 'cancelled' ? 'not saved' : 'waiting for the user'}]`;
    return { role: m.from === 'me' ? 'user' as const : 'assistant' as const, content };
  });

  const askAI = async (text: string, fallback: () => BotReply) => {
    setTyping(true); setMood('think');
    sfx('think');
    const hum = setInterval(() => sfx('think'), 2400); // soft "computing" bleeps while Claude thinks
    try {
      const d = dbRef.current;
      const out = await adapter.aiChat(historyFor([...msgs, { id: '', from: 'me', text }]), aiContext(d, name ?? ''), {
        categories: d.categories.filter((c) => !c.parentId && !c.archived).map((c) => c.id),
        accounts: d.accounts.filter((a) => !a.archived).map((a) => a.id),
      });
      setTyping(false);
      const { replies, go, skipped } = aiActionsToReplies(dbRef.current, out.actions);
      const note = skipped.length ? `\n(I couldn't prepare ${skipped.join(', ')}.)` : '';
      const first: BotReply = { text: (out.text || (replies.length ? 'Here you go:' : 'Done.')) + note, mood: guessMood(out.text), go };
      say([first, ...replies], true);
    } catch (e) {
      setTyping(false);
      const r = fallback();
      say({ ...r, text: `⚠️ ${(e as Error).message}\n${r.text}` });
    } finally { clearInterval(hum); }
  };

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    sfx('send');
    setInput('');
    setMsgs((m) => [...m, { id: mid(), from: 'me', text }]);
    const q = text.toLowerCase();

    if (askingName) {
      if (/^(skip|no|later)$/i.test(text)) { ls.set(NAME_KEY, ''); setName(''); say([{ text: 'No problem!', mood: 'happy' }, ...opening(dbRef.current, '')]); return; }
      const fixed = parseName(text);
      if (fixed) {
        ls.set(NAME_KEY, fixed); setName(fixed);
        say([{ text: `Nice to meet you, **${fixed}**! 🤝`, mood: 'party' }, ...opening(dbRef.current, fixed)]);
        return;
      }
      // Not a name (a question or an expense) — answer it now, ask for the name another time.
      setName('');
    }
    // reply to an open "shall I add this?" card
    const pending = [...msgs].reverse().find((m) => m.draft && m.draftState === 'open');
    if (pending && /^(yes|yeah|yep|ok|okay|sure|add|add it|do it|confirm|y|haan|ha)\b/i.test(q)) { void addDraft(pending); return; }
    if (pending && /^(no|nope|cancel|don't|dont|n|stop)\b/i.test(q)) { cancelDraft(pending); return; }
    // "yes / you set it / go ahead / do it for me" — act on what Skynza just proposed or offered
    const agree = /^(yes|yeah|yep|yup|ya|ok|okay|k|sure|y|haan|ha|han|fine|please|go ahead|go on|apply|confirm|done|set|set it|do it|do that|proceed)\b|\b(you|u|yourself)\b.*\b(set|do|make|create|plan|decide|handle|fix)\b|\b(set|do|make|plan|decide)\b.*\b(it|that|one|for me|yourself)\b/i.test(q);
    const refuse = /^(no|nope|nah|cancel|don't|dont|n|stop|later|not now)\b/i.test(q);
    const plan = [...msgs].reverse().find((m) => m.plan && m.planState === 'open');
    if (plan && agree) { void applyPlan(plan); return; }
    if (plan && refuse) { cancelPlan(plan); return; }
    const act = [...msgs].reverse().find((m) => m.act && m.actState === 'open');
    if (act && /^(yes|yeah|yep|ok|okay|sure|y|save|save it|add it|do it|confirm|go ahead|haan|ha)\b/i.test(q)) { void applyAct(act); return; }
    if (act && refuse) { cancelAct(act); return; }
    const last = [...msgs].reverse().find((m) => m.from === 'bot');
    if (last?.offer && agree) {
      if (last.offer === 'plan my budget') say(planAnswer(dbRef.current)); else say(reply(dbRef.current, last.offer, name ?? ''));
      return;
    }
    if (last?.offer && refuse) { say({ text: 'No problem — just ask whenever you want. 👍', mood: 'happy' }); return; }

    if (/^(add an expense|add another|add expense)$/i.test(text)) { say({ text: `Tell me what you spent — like **"tea 20 cash"**, **"petrol 500"** or **"got 2000 from dad"**.`, mood: 'happy' }); return; }
    if (/^no spending today$/i.test(text)) { say({ text: `A no-spend day! 🎉 That's how savings grow${name ? `, ${name}` : ''}.`, mood: 'party' }); return; }
    const callMe = /^(call me|my name is)\s+/i.test(text) ? parseName(text) : null;
    if (callMe) { setSkynzaName(callMe); say({ text: `Got it — I'll call you **${callMe}** from now on. 😊`, mood: 'party' }); return; }
    if (/^(forget my name|change my name)$/i.test(text)) { localStorage.removeItem(NAME_KEY); setName(null); say({ text: 'Sure — what should I call you?', mood: 'wave' }); return; }

    // AI mode: Claude reads the message and your data, answers and proposes actions.
    if (aiOn && aiAvail) { await askAI(text, () => reply(dbRef.current, text, name ?? '')); return; }
    say(reply(dbRef.current, text, name ?? ''));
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
            <button type="button" className="sky-bubble" data-sfx="robot" onClick={onOpen}>
              {bubble}
              <span className="sky-bubble-x" role="button" aria-label="Dismiss" data-sfx="close" onClick={(e) => { e.stopPropagation(); setBubble(null); }}>✕</span>
            </button>
          )}
          <button ref={launchRef} type="button" className={cx('sky-launch', bubble && 'has-news')} data-sfx="robot" onClick={onOpen} aria-label="Chat with Skynza">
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
            <button type="button" className={cx('icon-btn', voice && 'on')} aria-pressed={voice} data-sfx={voice ? 'toggleOff' : 'toggleOn'} onClick={() => { const v = !voice; setVoice(v); ls.set(VOICE_KEY, v ? '1' : '0'); if (!v) window.speechSynthesis?.cancel(); }} aria-label={voice ? 'Mute Skynza' : 'Let Skynza speak'} title={voice ? 'Mute' : 'Speak replies'}>{voice ? '🔊' : '🔈'}</button>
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
                {m.plan && (
                  <div className={cx('sky-draft sky-plan', m.planState === 'applied' ? 'added' : m.planState)}>
                    <div className="sky-draft-amt">{inr(m.plan.total)}<span className="muted small"> / month</span></div>
                    <ul className="sky-plan-l">
                      {m.plan.items.map((it) => (
                        <li key={it.categoryId}><span>{it.icon} {it.name}{it.fixed && <span className="muted small"> · bill</span>}</span><b className="money">{inr(it.amount)}</b>{!it.fixed && it.avg > it.amount && <span className="muted small sky-plan-was">was ~{inr(it.avg)}</span>}</li>
                      ))}
                    </ul>
                    {m.plan.income > 0 && <div className="small">Income ~{inr(m.plan.income)} · saves <b className={m.plan.savings > 0 ? 't-pos' : 't-neg'}>{inr(m.plan.savings)}</b></div>}
                    {m.planState === 'open' ? (
                      <div className="row gap">
                        <button type="button" className="btn sm primary" onClick={() => applyPlan(m)}>✓ Set this budget</button>
                        <button type="button" className="btn sm" onClick={() => { setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, planState: 'cancelled' } : x))); ui.go('budget'); }}>✎ Adjust</button>
                        <button type="button" className="btn sm ghost" onClick={() => cancelPlan(m)}>Cancel</button>
                      </div>
                    ) : <div className="muted small">{m.planState === 'applied' ? '✅ Budget set' : 'Not set'}</div>}
                  </div>
                )}
                {m.act && (
                  <div className={cx('sky-draft', m.actState === 'done' ? 'added' : m.actState)}>
                    <div className="sky-draft-amt sm">{m.act.kind === 'iou' ? '🤝' : '🎯'} {m.act.title}</div>
                    <dl>{m.act.lines.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>
                    {m.actState === 'open' ? (
                      <div className="row gap">
                        <button type="button" className="btn sm primary" onClick={() => applyAct(m)}>✓ Save</button>
                        <button type="button" className="btn sm ghost" onClick={() => cancelAct(m)}>Cancel</button>
                      </div>
                    ) : <div className="muted small">{m.actState === 'done' ? '✅ Saved' : 'Not saved'}</div>}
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
            {hasMic && <button type="button" className={cx('icon-btn sky-mic', listening && 'on')} data-sfx={listening ? 'micOff' : 'micOn'} onClick={toggleMic} aria-label={listening ? 'Stop listening' : 'Speak to Skynza'}>🎤</button>}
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


// ------------------------------------------------------------------ welcome (on opening the app)

const WELCOME_KEY = 'skynza-welcomed';

/**
 * Plays once each time the app is opened (per browser tab session): Skynza flies in, waves,
 * says "Good morning, SK!" out loud with a one-line money check, then flies down into its corner
 * button. Tap anywhere or press any key to skip. Calmer version for people who prefer reduced motion.
 * Browsers only allow sound after a tap, so when the app opens without one (no login screen),
 * a "Tap for sound" button turns it on.
 */
export function SkynzaWelcome() {
  const db = useDB();
  const [phase, setPhase] = useState<'in' | 'hello' | 'out' | 'done'>(() => {
    try { return sessionStorage.getItem(WELCOME_KEY) ? 'done' : 'in'; } catch { return 'done'; }
  });
  const [fly, setFly] = useState<React.CSSProperties>({});
  const [typed, setTyped] = useState(0);
  const calm = useMemo(reduced, []);
  const name = useMemo(() => getSkynzaName() || '', []);
  const prefs = useMemo(soundPrefs, []);
  const [needTap, setNeedTap] = useState(() => !audioAllowed() && (prefs.sfx || prefs.greet));
  const [listen, setListen] = useState(0); // bumped by "Tap for sound": a little more time to hear the hello
  const [speaking, setSpeaking] = useState(false);
  const spoken = useRef(false);
  /** Say "Good morning, S K!" out loud: once, and only when the page may make sound. */
  const greet = useCallback(() => {
    if (spoken.current || !prefs.greet || !audioAllowed()) return;
    spoken.current = true;
    void talk(greetingSpeech(new Date(), name));
    setSpeaking(true);
    setTimeout(() => setSpeaking(false), 1700);
  }, [prefs, name]);
  const hello = `${timeGreeting()}${name ? `, ${name}` : ''}! 👋`;
  const letters = useMemo(() => Array.from(hello), [hello]); // whole characters, so the emoji never splits
  const line = useMemo(() => {
    const bs = balanceSummary(db);
    const f = forecast(db, currentYm());
    if (!db.transactions.length) return `Welcome to Skynza — let's track every rupee together.`;
    const parts = [`${inr(bs.liquid)} available`];
    if (f.fundsSource === 'money' && f.safeDaily > 0) parts.push(`spend about ${inr(f.safeDaily)} today`);
    return `Welcome back to Skynza · ${parts.join(' · ')}`;
  }, [db]);

  // Timeline: fly in → say hello → fly to the corner button → gone.
  // Set before any other effect runs, so the page behind stays quiet (no counting sounds) during the welcome.
  useLayoutEffect(() => { if (phase !== 'done') document.body.classList.add('sky-welcoming'); }, [phase]);
  useEffect(() => {
    if (phase === 'done') return;
    try { sessionStorage.setItem(WELCOME_KEY, '1'); } catch { /* private mode */ }
    const t = phase === 'in' ? setTimeout(() => setPhase('hello'), calm ? 300 : 1150)
      : phase === 'hello' ? setTimeout(() => setPhase('out'), listen ? 2400 : calm ? 2200 : 2600)
      : setTimeout(() => setPhase('done'), calm ? 400 : 900);
    return () => clearTimeout(t);
  }, [phase, calm, listen]);
  useEffect(() => { if (phase === 'done') document.body.classList.remove('sky-welcoming'); }, [phase]);

  // Sounds: a whoosh as Skynza flies in, a sparkly landing with coin clinks, the spoken hello,
  // and a dive into the corner button.
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, f: () => void) => { timers.push(setTimeout(f, ms)); };
    if (phase === 'in') sfx(calm ? 'sparkle' : 'whoosh');
    else if (phase === 'hello') {
      sfx('land');
      if (!calm) { [150, 340, 580].forEach((ms) => at(ms, () => sfx('coin'))); at(900, () => sfx('pop')); }
      at(calm ? 50 : 220, greet);
    } else if (phase === 'out') { sfx(calm ? 'close' : 'dive'); greet(); } // skipped before the hello? say it on the way out
    return () => timers.forEach(clearTimeout);
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const turnOnSound = () => {
    unlockAudio();
    setNeedTap(false);
    if (phase === 'hello') { sfx('land'); greet(); setListen((x) => x + 1); } else sfx('sparkle');
  };

  // Before flying out, aim at the corner button.
  useEffect(() => {
    if (phase !== 'out') return;
    const btn = document.querySelector('.sky-launch');
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    setFly({ '--tx': `${r.left + r.width / 2 - window.innerWidth / 2}px`, '--ty': `${r.top + r.height / 2 - window.innerHeight / 2}px` } as React.CSSProperties);
  }, [phase]);

  // Type the greeting out, letter by letter (with soft key ticks when Skynza isn't saying it).
  useEffect(() => {
    if (phase !== 'hello') return;
    if (calm) { setTyped(letters.length); return; }
    const ticks = !prefs.greet;
    let n = 0;
    const iv = setInterval(() => {
      n += 1;
      setTyped(n);
      if (ticks && letters[n - 1]?.trim()) sfx('type');
      if (n >= letters.length) clearInterval(iv);
    }, 38);
    return () => clearInterval(iv);
  }, [phase, letters, calm, prefs]);

  // Any key skips.
  useEffect(() => {
    if (phase === 'done' || phase === 'out') return;
    const on = () => setPhase('out');
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [phase]);

  if (phase === 'done') return null;
  return (
    <div className={cx('sky-welcome', `w-${phase}`, calm && 'calm')} style={fly} onClick={() => phase !== 'out' && setPhase('out')} role="dialog" aria-label="Welcome">
      <div className="sky-w-stars" aria-hidden>{Array.from({ length: 26 }, (_, i) => <i key={i} style={{ '--x': `${(i * 37) % 100}%`, '--y': `${(i * 61) % 100}%`, '--d': `${(i % 7) * 0.35}s` } as React.CSSProperties} />)}</div>
      <div className="sky-w-trail" aria-hidden>{Array.from({ length: 8 }, (_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}</div>
      <div className="sky-w-ring" aria-hidden><i /><i /></div>
      <div className="sky-w-coins" aria-hidden>{Array.from({ length: 10 }, (_, i) => <i key={i} style={{ '--a': `${i * 36}deg`, '--r': `${120 + (i % 3) * 40}px` } as React.CSSProperties}>₹</i>)}</div>
      <div className="sky-w-av"><SkynzaAvatar mood={phase === 'hello' ? 'wave' : 'happy'} talking={phase === 'hello' && (typed < letters.length || speaking)} size={140} /></div>
      <div className="sky-w-say" aria-live="polite">
        <div className="sky-w-hello">{letters.slice(0, typed).join('') || '\u00a0'}<span className="sky-w-caret" aria-hidden /></div>
        <div className="sky-w-line">{line}</div>
      </div>
      {needTap && phase !== 'out' && (
        <button type="button" className="sky-w-sound" data-sfx="none" onClick={(e) => { e.stopPropagation(); turnOnSound(); }}>🔊 Tap for sound</button>
      )}
      <button type="button" className="sky-w-skip" onClick={(e) => { e.stopPropagation(); setPhase('out'); }}>Skip</button>
    </div>
  );
}

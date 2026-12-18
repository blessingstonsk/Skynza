/**
 * Skynza's sounds: small effects made on the fly with the Web Audio API (no sound files, so the
 * app stays one small file) and Skynza's voice (the browser's built-in speech).
 *
 * Browsers only let a page make sound after the person has tapped, clicked or pressed a key on
 * it, unless they have allowed sound for the site (Chrome: Site settings → Sound → Allow).
 * Skynza checks once as it opens (checkSoundOnOpen); until sound is allowed, everything here
 * quietly does nothing, so no sounds pile up to play all at once later.
 */
import { timeGreeting } from './assistant';

export type Sfx =
  | 'tap' | 'tick' | 'nav' | 'tab' | 'open' | 'close' | 'toggleOn' | 'toggleOff'
  | 'success' | 'error' | 'info' | 'delete' | 'party' | 'pop' | 'lock'
  | 'robot' | 'robotHi' | 'robotBye' | 'send' | 'receive' | 'think' | 'babble' | 'worry' | 'micOn' | 'micOff'
  | 'whoosh' | 'land' | 'sparkle' | 'coin' | 'type' | 'dive'
  | 'hover' | 'hoverNav' | 'hoverCard' | 'hoverKey' | 'robotPeek' | 'count' | 'fill' | 'ripple' | 'nudge' | 'prev' | 'next';

interface Opt { i?: number; n?: number }
type Maker = (c: AudioContext, out: AudioNode, t: number, o: Opt) => void;

// ------------------------------------------------------------------ preferences (this device only)

const KEY = { sfx: 'skynza-sfx', fx: 'skynza-fx', greet: 'skynza-greet', volume: 'skynza-volume' } as const;
const mem = new Map<string, string>(); // used when storage is blocked
const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return mem.get(k) ?? null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { mem.set(k, v); } },
};

/** sfx: all sound effects · fx: the hover and animation sounds · greet: the spoken hello · volume 0..1 */
export interface SoundPrefs { sfx: boolean; fx: boolean; greet: boolean; volume: number }
let prefsCache: SoundPrefs | null = null; // read on every hover, so kept in memory

/** Everything on, volume 80%, unless changed in Settings. */
export function soundPrefs(): SoundPrefs {
  if (prefsCache) return prefsCache;
  const v = store.get(KEY.volume);
  const n = Number(v);
  return (prefsCache = {
    sfx: store.get(KEY.sfx) !== '0',
    fx: store.get(KEY.fx) !== '0',
    greet: store.get(KEY.greet) !== '0',
    volume: v === null || v === '' || !Number.isFinite(n) ? 0.8 : Math.max(0, Math.min(1, n)),
  });
}

export function setSoundPrefs(p: Partial<SoundPrefs>) {
  if (p.sfx !== undefined) store.set(KEY.sfx, p.sfx ? '1' : '0');
  if (p.fx !== undefined) store.set(KEY.fx, p.fx ? '1' : '0');
  if (p.greet !== undefined) store.set(KEY.greet, p.greet ? '1' : '0');
  if (p.volume !== undefined) store.set(KEY.volume, String(Math.max(0, Math.min(1, p.volume))));
  prefsCache = null;
  if (ctx && master) master.gain.setTargetAtTime(soundPrefs().volume * BOOST, ctx.currentTime, 0.02);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('skynza-sound'));
}

// ------------------------------------------------------------------ the audio engine

const BOOST = 1.6; // overall loudness = volume × BOOST; the limiter keeps peaks clean
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let gestured = false;
let openAllowed = false; // the browser let the page make sound before any tap
let speechPrimed = false;

type Activation = { hasBeenActive: boolean; isActive: boolean };
const activation = (): Activation | undefined =>
  typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { userActivation?: Activation }).userActivation;

/** May the page make sound? After the first tap, click or key press, or from the start if the browser allows it. */
export function audioAllowed(): boolean {
  if (typeof window === 'undefined') return false;
  return gestured || openAllowed || !!activation()?.hasBeenActive;
}

/** Builds the audio engine once. Before the first tap the browser may keep it paused. */
function makeEngine(): AudioContext | null {
  if (ctx || typeof window === 'undefined') return ctx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try { ctx = new AC({ latencyHint: 'interactive' }); } catch { return null; }
  master = ctx.createGain();
  master.gain.value = soundPrefs().volume * BOOST;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10; limiter.knee.value = 8; limiter.ratio.value = 6; limiter.attack.value = 0.003; limiter.release.value = 0.2;
  master.connect(limiter).connect(ctx.destination);
  return ctx;
}

/** The audio engine, or null while the page may not make sound yet. */
function engine(): AudioContext | null {
  if (!audioAllowed()) return null;
  const c = makeEngine();
  if (c && c.state !== 'running') void c.resume().catch(() => undefined);
  return c;
}

/**
 * Checks once, as the app opens, whether the browser lets the page make sound before any tap.
 * Browsers normally don't, but Chrome does once Sound is set to "Allow" for the site: then the
 * welcome plays and Skynza says hello by itself, with nothing to click.
 */
export function checkSoundOnOpen() {
  if (typeof window === 'undefined' || openAllowed) return;
  const p = soundPrefs();
  if (!p.sfx && !p.greet) return; // every sound is off: nothing to check
  const nav = navigator as Navigator & { getAutoplayPolicy?: (type: string) => string };
  if (typeof nav.getAutoplayPolicy === 'function') { // Firefox can tell without starting anything
    let policy = '';
    try { policy = nav.getAutoplayPolicy('audiocontext'); } catch { /* can't tell */ }
    if (policy === 'allowed') soundOnOpen();
    return;
  }
  const c = makeEngine(); // elsewhere, start the engine and see whether it runs
  if (!c) return;
  if (c.state === 'running') { soundOnOpen(); return; }
  const on = () => {
    if (c.state !== 'running') return;
    c.removeEventListener('statechange', on);
    if (!gestured) soundOnOpen(); // it started by itself, not because of a tap
  };
  c.addEventListener('statechange', on);
}

function soundOnOpen() {
  openAllowed = true;
  note('sound allowed before any tap', true);
  playWaiting();
}

const waiting = new Set<() => void>(); // sounds held back until the page may make sound

function playWaiting() {
  const run = [...waiting];
  waiting.clear();
  for (const f of run) { try { f(); } catch { /* keep going */ } }
}

/** Call from a tap, click or key press: wakes the audio engine and plays anything that was waiting for it. */
export function unlockAudio() {
  if (typeof window === 'undefined') return;
  const ua = activation();
  if (ua && !ua.hasBeenActive) return; // e.g. the touch-down of a tap, which doesn't count until the finger lifts
  gestured = true;
  engine();
  if (!waiting.size) return;
  primeSpeech(); // iPhone and iPad: the first words have to start inside the tap
  playWaiting();
}

/**
 * Runs f as soon as the page may make sound: right away if it already may, otherwise at the first
 * tap, click or key press anywhere on the page. Returns a function that cancels it.
 */
export function whenSoundAllowed(f: () => void): () => void {
  if (audioAllowed()) { f(); return () => undefined; }
  waiting.add(f);
  return () => { waiting.delete(f); };
}

/** iPhone and iPad only speak after one utterance started inside a tap, so start a silent one. */
function primeSpeech() {
  if (speechPrimed || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  speechPrimed = true;
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (!ios) return;
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); } catch { /* no speech */ }
}

// ------------------------------------------------------------------ building blocks

const PENTA = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093]; // C major pentatonic, C5–C7
const SPARK = [2093, 2349.32, 2637.02, 3135.96, 3520, 4186.01];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
function pick<T>(a: T[]): T { return a[Math.floor(Math.random() * a.length)]; }

interface ToneOpt { f: number; f2?: number; glide?: number; dur: number; vol: number; type?: OscillatorType; attack?: number; vib?: [rate: number, depth: number] }

function tone(c: AudioContext, out: AudioNode, t: number, p: ToneOpt) {
  const o = c.createOscillator(), g = c.createGain();
  const a = p.attack ?? 0.004, end = t + a + p.dur;
  o.type = p.type ?? 'sine';
  o.frequency.setValueAtTime(p.f, t);
  if (p.f2) o.frequency.exponentialRampToValueAtTime(p.f2, t + (p.glide ?? p.dur));
  if (p.vib) {
    const lfo = c.createOscillator(), depth = c.createGain();
    lfo.frequency.value = p.vib[0]; depth.gain.value = p.vib[1];
    lfo.connect(depth).connect(o.frequency);
    lfo.start(t); lfo.stop(end + 0.05);
  }
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(p.vol, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  o.connect(g).connect(out);
  o.start(t); o.stop(end + 0.05);
}

function lowpass(c: AudioContext, out: AudioNode, f: number) {
  const n = c.createBiquadFilter();
  n.type = 'lowpass'; n.frequency.value = f; n.connect(out);
  return n;
}

function noise(c: AudioContext) {
  if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
  const len = Math.floor(c.sampleRate * 1.2);
  const b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return (noiseBuf = b);
}

/** Filtered noise: whooshes, swishes and soft clicks. */
function hiss(c: AudioContext, out: AudioNode, t: number, p: { dur: number; vol: number; from: number; to: number; q?: number; kind?: BiquadFilterType; attack?: number }) {
  const s = c.createBufferSource();
  s.buffer = noise(c); s.loop = true;
  const f = c.createBiquadFilter();
  f.type = p.kind ?? 'bandpass'; f.Q.value = p.q ?? 0.9;
  f.frequency.setValueAtTime(p.from, t);
  f.frequency.exponentialRampToValueAtTime(p.to, t + p.dur);
  const g = c.createGain(), a = Math.min(p.attack ?? 0.01, p.dur * 0.8);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(p.vol, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + p.dur);
  s.connect(f).connect(g).connect(out);
  s.start(t); s.stop(t + p.dur + 0.05);
}

/** A small bell: a sine plus two fading overtones. */
function bell(c: AudioContext, out: AudioNode, t: number, f: number, vol: number, dur = 0.45) {
  tone(c, out, t, { f, dur, vol });
  tone(c, out, t, { f: f * 2.01, dur: dur * 0.45, vol: vol * 0.3 });
  tone(c, out, t, { f: f * 3.02, dur: dur * 0.22, vol: vol * 0.12 });
}

/** One robot "bip": a softened square wave with a bright overtone, optionally sliding in pitch. */
function blip(c: AudioContext, out: AudioNode, t: number, f: number, f2: number | undefined, dur: number, vol: number) {
  tone(c, lowpass(c, out, 2400), t, { f, f2, dur, vol, type: 'square', attack: 0.003 });
  tone(c, out, t, { f: f * 2, f2: f2 ? f2 * 2 : undefined, dur: dur * 0.8, vol: vol * 0.3 });
}

function twinkles(c: AudioContext, out: AudioNode, t: number, n: number, vol = 0.022) {
  let at = t;
  for (let k = 0; k < n; k++) { bell(c, out, at, pick(SPARK), vol, rnd(0.18, 0.32)); at += rnd(0.035, 0.065); }
}

/** Sends a sound to the left (-1) or right (+1) speaker. */
function pan(c: AudioContext, out: AudioNode, p: number): AudioNode {
  if (typeof c.createStereoPanner !== 'function') return out;
  const n = c.createStereoPanner();
  n.pan.value = p; n.connect(out);
  return n;
}

// ------------------------------------------------------------------ the sounds

const MAKERS: Record<Sfx, Maker> = {
  // everyday clicks
  tap: (c, o, t) => { tone(c, o, t, { f: 1500, f2: 1050, dur: 0.035, vol: 0.08 }); hiss(c, o, t, { dur: 0.018, vol: 0.014, from: 4000, to: 6000, kind: 'highpass' }); },
  tick: (c, o, t) => tone(c, o, t, { f: 2200, dur: 0.022, vol: 0.05, type: 'triangle' }),
  nav: (c, o, t, { i = 0 }) => { // every menu item has its own note, so moving around the menu plays a little tune
    const f = PENTA[((i % PENTA.length) + PENTA.length) % PENTA.length];
    tone(c, o, t, { f, dur: 0.24, vol: 0.1 });
    tone(c, o, t, { f: f * 4, dur: 0.04, vol: 0.025 });
    tone(c, o, t + 0.05, { f: f * 1.5, dur: 0.18, vol: 0.04, type: 'triangle' });
    hiss(c, o, t, { dur: 0.1, vol: 0.012, from: 1500, to: 5000 });
  },
  tab: (c, o, t) => tone(c, o, t, { f: 1046.5, f2: 1318.51, glide: 0.05, dur: 0.09, vol: 0.07, type: 'triangle' }),
  open: (c, o, t) => { hiss(c, o, t, { dur: 0.22, vol: 0.035, from: 350, to: 3200, attack: 0.09 }); tone(c, o, t, { f: 520, f2: 880, dur: 0.15, vol: 0.05 }); },
  close: (c, o, t) => { hiss(c, o, t, { dur: 0.17, vol: 0.03, from: 3000, to: 380, attack: 0.03 }); tone(c, o, t, { f: 760, f2: 430, dur: 0.12, vol: 0.045 }); },
  toggleOn: (c, o, t) => { tone(c, o, t, { f: 880, dur: 0.04, vol: 0.06, type: 'triangle' }); tone(c, o, t + 0.055, { f: 1318.51, dur: 0.07, vol: 0.06, type: 'triangle' }); },
  toggleOff: (c, o, t) => { tone(c, o, t, { f: 1318.51, dur: 0.04, vol: 0.05, type: 'triangle' }); tone(c, o, t + 0.055, { f: 880, dur: 0.07, vol: 0.05, type: 'triangle' }); },
  success: (c, o, t) => { bell(c, o, t, 783.99, 0.07, 0.35); bell(c, o, t + 0.08, 1046.5, 0.07, 0.4); bell(c, o, t + 0.16, 1318.51, 0.08, 0.65); },
  error: (c, o, t) => {
    const lp = lowpass(c, o, 1100);
    tone(c, lp, t, { f: 320, f2: 235, dur: 0.13, vol: 0.13, type: 'triangle' });
    tone(c, lp, t + 0.14, { f: 235, f2: 155, dur: 0.22, vol: 0.13, type: 'triangle' });
  },
  info: (c, o, t) => bell(c, o, t, 1046.5, 0.06, 0.45),
  delete: (c, o, t) => { hiss(c, o, t, { dur: 0.26, vol: 0.05, from: 2600, to: 260, kind: 'lowpass', q: 0.7, attack: 0.02 }); tone(c, o, t + 0.02, { f: 440, f2: 130, dur: 0.24, vol: 0.07 }); },
  party: (c, o, t) => { [1046.5, 1318.51, 1567.98, 2093].forEach((f, k) => bell(c, o, t + k * 0.065, f, 0.06, 0.45)); twinkles(c, o, t + 0.26, 6); },
  pop: (c, o, t) => tone(c, o, t, { f: 360, f2: 980, glide: 0.05, dur: 0.07, vol: 0.08 }),
  lock: (c, o, t) => { // a latch: click-clack
    hiss(c, o, t, { dur: 0.025, vol: 0.06, from: 3000, to: 2000, q: 2 }); tone(c, o, t, { f: 1900, dur: 0.02, vol: 0.05, type: 'triangle' });
    hiss(c, o, t + 0.07, { dur: 0.03, vol: 0.07, from: 1500, to: 900, q: 2 }); tone(c, o, t + 0.07, { f: 1100, dur: 0.03, vol: 0.06, type: 'triangle' });
  },

  // Skynza, the robot buddy
  robot: (c, o, t) => { // cute "bee-boo-bi-dee-dweee!", a little different every time
    let at = t;
    for (let k = 0; k < 4; k++) {
      const f = pick(PENTA.slice(3, 9)), dur = rnd(0.05, 0.085);
      blip(c, o, at, f, f * (Math.random() < 0.5 ? rnd(1.25, 1.6) : rnd(0.7, 0.85)), dur, 0.045);
      at += dur + rnd(0.015, 0.035);
    }
    tone(c, o, at, { f: 1318.51, f2: 2093, glide: 0.12, dur: 0.18, vol: 0.05, vib: [24, 70] });
  },
  robotHi: (c, o, t) => {
    blip(c, o, t, 783.99, 1046.5, 0.07, 0.045);
    blip(c, o, t + 0.09, 1046.5, 1318.51, 0.07, 0.045);
    tone(c, o, t + 0.18, { f: 1318.51, f2: 2093, glide: 0.16, dur: 0.24, vol: 0.055, vib: [18, 50] });
  },
  robotBye: (c, o, t) => {
    blip(c, o, t, 1567.98, 1318.51, 0.07, 0.04);
    blip(c, o, t + 0.09, 1174.66, 1046.5, 0.07, 0.04);
    tone(c, o, t + 0.18, { f: 880, f2: 440, glide: 0.25, dur: 0.28, vol: 0.05, vib: [14, 40] });
  },
  send: (c, o, t) => { tone(c, o, t, { f: 520, f2: 1560, glide: 0.09, dur: 0.1, vol: 0.06 }); hiss(c, o, t, { dur: 0.12, vol: 0.018, from: 900, to: 4500 }); },
  receive: (c, o, t) => { tone(c, o, t, { f: 1318.51, dur: 0.05, vol: 0.05 }); tone(c, o, t + 0.065, { f: 1760, dur: 0.09, vol: 0.05 }); },
  think: (c, o, t) => { for (let k = 0; k < 3; k++) blip(c, o, t + k * 0.08, pick([523.25, 587.33, 659.25, 783.99]), undefined, 0.035, 0.022); },
  babble: (c, o, t, { n = 4 }) => { // robot chatter as a reply pops in
    let at = t;
    for (let k = 0; k < Math.max(2, Math.min(8, n)); k++) {
      const f = pick(PENTA.slice(2, 9)), dur = rnd(0.04, 0.075);
      blip(c, o, at, f, Math.random() < 0.35 ? f * rnd(1.15, 1.4) : undefined, dur, 0.032);
      at += dur + rnd(0.02, 0.05);
    }
  },
  worry: (c, o, t) => { tone(c, o, t, { f: 698.46, f2: 659.25, dur: 0.12, vol: 0.06 }); tone(c, o, t + 0.15, { f: 523.25, f2: 392, glide: 0.2, dur: 0.24, vol: 0.06, vib: [9, 14] }); },
  micOn: (c, o, t) => { tone(c, o, t, { f: 660, dur: 0.05, vol: 0.06 }); tone(c, o, t + 0.06, { f: 990, dur: 0.08, vol: 0.06 }); },
  micOff: (c, o, t) => { tone(c, o, t, { f: 990, dur: 0.05, vol: 0.05 }); tone(c, o, t + 0.06, { f: 660, dur: 0.08, vol: 0.05 }); },

  // the welcome
  whoosh: (c, o, t) => { // the swoop in
    hiss(c, o, t, { dur: 1.1, vol: 0.09, from: 180, to: 2600, q: 0.8, attack: 0.7 });
    tone(c, o, t, { f: 150, f2: 600, glide: 1, dur: 1, vol: 0.03, attack: 0.5 });
    twinkles(c, o, t + 0.45, 4, 0.015);
  },
  land: (c, o, t) => { // a soft thump, a chord and sparkles as the rings and coins burst out
    tone(c, o, t, { f: 170, f2: 55, dur: 0.22, vol: 0.16 });
    hiss(c, o, t, { dur: 0.18, vol: 0.05, from: 700, to: 120, kind: 'lowpass', attack: 0.005 });
    [1046.5, 1318.51, 1567.98].forEach((f) => bell(c, o, t + 0.05, f, 0.035, 0.9));
    twinkles(c, o, t + 0.08, 8);
  },
  sparkle: (c, o, t) => twinkles(c, o, t, 7),
  coin: (c, o, t) => {
    tone(c, o, t, { f: 2637.02, dur: 0.16, vol: 0.04 }); tone(c, o, t, { f: 3951, dur: 0.1, vol: 0.018 });
    tone(c, o, t + 0.085, { f: 3135.96, dur: 0.22, vol: 0.04 }); tone(c, o, t + 0.085, { f: 4698.6, dur: 0.12, vol: 0.016 });
  },
  type: (c, o, t) => tone(c, o, t, { f: rnd(2100, 2600), dur: 0.012, vol: 0.02, type: 'triangle', attack: 0.002 }),
  dive: (c, o, t) => { // down into the corner button, which pops back up
    hiss(c, o, t, { dur: 0.75, vol: 0.07, from: 2800, to: 250, attack: 0.1 });
    tone(c, o, t, { f: 1200, f2: 300, glide: 0.7, dur: 0.7, vol: 0.03 });
    tone(c, o, t + 0.8, { f: 360, f2: 980, glide: 0.05, dur: 0.07, vol: 0.08 });
  },

  // hovering (the mouse moving onto something that lifts, glows or tilts)
  hover: (c, o, t, { i = 0 }) => { // a soft glassy blip; neighbours get neighbouring notes
    const f = PENTA[5 + (i % 6)];
    tone(c, o, t, { f, f2: f * 0.985, dur: 0.045, vol: 0.035 });
    tone(c, o, t, { f: f * 2, dur: 0.02, vol: 0.008 });
  },
  hoverNav: (c, o, t, { i = 0 }) => { // the menu item's own note, softly: sweeping the menu plays a harp run
    const f = PENTA[((i % PENTA.length) + PENTA.length) % PENTA.length];
    tone(c, o, t, { f, dur: 0.11, vol: 0.045 });
    tone(c, o, t, { f: f * 2, dur: 0.05, vol: 0.012 });
  },
  hoverCard: (c, o, t, { i = 0 }) => { // an airy lift for cards, tiles and wallets
    const f = PENTA[2 + (i % 6)];
    hiss(c, o, t, { dur: 0.09, vol: 0.016, from: 900, to: 3200, attack: 0.03 });
    tone(c, o, t, { f, dur: 0.16, vol: 0.03, attack: 0.012 });
    tone(c, o, t, { f: f * 1.5, dur: 0.12, vol: 0.012, attack: 0.012, type: 'triangle' });
  },
  hoverKey: (c, o, t, { i = 0 }) => { // calendar days: one marimba note per weekday
    const f = PENTA[3 + (i % 7)];
    tone(c, o, t, { f, dur: 0.07, vol: 0.04 });
    tone(c, o, t, { f: f * 4, dur: 0.015, vol: 0.01 });
  },
  robotPeek: (c, o, t) => { // Skynza notices you: a curious "bwee-dip?"
    blip(c, o, t, 880, 1174.66, 0.05, 0.03);
    blip(c, o, t + 0.07, 1318.51, 1760, 0.06, 0.03);
  },

  // other effects
  count: (c, o, t) => { // money counting up: quick ticks that slow down like the numbers, then a tiny "ting"
    const n = 9;
    for (let j = 1; j <= n; j++) tone(c, o, t + 0.72 * (1 - Math.pow(1 - j / n, 1 / 3)), { f: 1800 + j * 60, dur: 0.012, vol: 0.018, type: 'triangle', attack: 0.002 });
    bell(c, o, t + 0.74, 2637.02, 0.025, 0.25);
  },
  fill: (c, o, t) => { // progress bars growing
    hiss(c, o, t, { dur: 0.8, vol: 0.018, from: 400, to: 3500, q: 1.2, attack: 0.4 });
    tone(c, o, t, { f: 392, f2: 784, glide: 0.8, dur: 0.8, vol: 0.02, attack: 0.3 });
  },
  ripple: (c, o, t) => { for (let k = 0; k < 7; k++) tone(c, o, t + k * 0.045, { f: PENTA[3 + k], dur: 0.06, vol: 0.02 }); }, // calendar days rolling in
  nudge: (c, o, t) => { bell(c, o, t, 1318.51, 0.045, 0.35); bell(c, o, t + 0.12, 1567.98, 0.045, 0.5); }, // Skynza's speech bubble pops up
  prev: (c, o, t) => { const p = pan(c, o, -0.6); hiss(c, p, t, { dur: 0.16, vol: 0.04, from: 3000, to: 700, attack: 0.03 }); tone(c, p, t, { f: 987.77, f2: 659.25, dur: 0.1, vol: 0.035 }); },
  next: (c, o, t) => { const p = pan(c, o, 0.6); hiss(c, p, t, { dur: 0.16, vol: 0.04, from: 700, to: 3000, attack: 0.03 }); tone(c, p, t, { f: 659.25, f2: 987.77, dur: 0.1, vol: 0.035 }); },
};

export const SFX_NAMES = Object.keys(MAKERS) as Sfx[];

// ------------------------------------------------------------------ playing

const GAP: Partial<Record<Sfx, number>> = {
  type: 22, tick: 25, tap: 30, coin: 60, babble: 120, robot: 220, think: 300,
  hover: 25, hoverNav: 25, hoverKey: 25, hoverCard: 40, robotPeek: 250, count: 700, fill: 600, ripple: 400, nudge: 1000,
};
const HOVERS: Sfx[] = ['hover', 'hoverNav', 'hoverCard', 'hoverKey', 'robotPeek'];
/** The "Hover and animation sounds" setting turns these off. */
const FX = new Set<Sfx>([...HOVERS, 'count', 'fill', 'ripple']);
/** Stay quiet right after a more specific sound (a menu note, a chime…), and never count as one. */
const MINOR = new Set<Sfx>(['tap', 'tick', 'open', 'close', ...HOVERS]);
/** Play alongside everything else: they never replace a click's tap and never silence the sounds above. */
const BACKGROUND = new Set<Sfx>(['type', 'count', 'fill', 'ripple', 'nudge', ...HOVERS]);
const lastAt = new Map<Sfx, number>();
let lastSpecific = -1e9;
let pendingTap: ReturnType<typeof setTimeout> | null = null;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** A list of the last sounds on window.__skynzaSfx, handy for checking what played. */
function note(what: string, played: boolean) {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { __skynzaSfx?: { what: string; played: boolean; at: number }[] };
  const list = (w.__skynzaSfx ??= []);
  list.push({ what, played, at: Math.round(now()) });
  if (list.length > 40) list.shift();
}

/** Play a sound effect. Returns false when sounds are off, not allowed yet, or the same sound just played. */
export function sfx(name: Sfx, o: Opt = {}): boolean {
  if (!BACKGROUND.has(name) && pendingTap) { clearTimeout(pendingTap); pendingTap = null; } // a specific sound replaces the plain click
  const p = soundPrefs();
  if (!p.sfx || (FX.has(name) && !p.fx) || !(name in MAKERS)) return false;
  const c = engine();
  if (!c || !master) { note(name, false); return false; }
  const t0 = now(); // after engine(): starting the audio engine the first time can take a while
  if (t0 - (lastAt.get(name) ?? -1e9) < (GAP[name] ?? 40)) return false;
  if (MINOR.has(name) && t0 - lastSpecific < 180) return false;
  lastAt.set(name, t0);
  if (!MINOR.has(name) && !BACKGROUND.has(name)) lastSpecific = t0;
  try { MAKERS[name](c, master, c.currentTime + 0.01, o); } catch { return false; }
  note(name, true);
  return true;
}

/** The plain click, played a moment later so a more specific sound (menu, save, open…) can take its place. */
function tapSoon(name: 'tap' | 'tick') {
  if (pendingTap) clearTimeout(pendingTap);
  pendingTap = setTimeout(() => { pendingTap = null; sfx(name); }, 30);
}

// ------------------------------------------------------------------ clicks everywhere

const CLICKABLE = '[data-sfx], button, a[href], [role="button"], [role="tab"], [role="radio"], [role="menuitem"], summary';
let installed = false;

/**
 * Gives every click a sound. An element can ask for its own with data-sfx="robot" ("nav:3" plays
 * the 4th menu note, "none" means silence); tabs, switches and option buttons have their own, and
 * everything else gets a soft tap.
 */
export function installSoundEffects() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const wake = () => unlockAudio();
  for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchend'] as const) document.addEventListener(ev, wake, { capture: true, passive: true });
  document.addEventListener('click', onClick, true);
  document.addEventListener('change', onChange, true);
  document.addEventListener('pointerover', onHover, { capture: true, passive: true });
  document.addEventListener('pointermove', (e) => { mx = e.clientX; my = e.clientY; }, { capture: true, passive: true });
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget) hovered = null; }, { passive: true }); // left the window
  window.addEventListener('storage', (e) => { if (!e.key || e.key.startsWith('skynza-')) prefsCache = null; }); // changed in another tab
  checkSoundOnOpen(); // before the welcome starts, so its first whoosh isn't missed
}

// ------------------------------------------------------------------ hovering (mouse only)

/** Everything that lifts, glows or tilts when the mouse is over it (see the :hover rules in styles.css). */
const HOVERABLE = [
  '[data-sfx]', 'button', 'a[href]', '[role="button"]', '[role="tab"]', '[role="radio"]', 'summary', 'label.toggle',
  '.card', '.stat', '.wallet', '.goal-card', '.hero', '.cal-d', '.txrow-b', '.table tbody tr', '.legend-row',
  '.link-row', '.iou-row', '.ppl-tile', '.alert-pill', '.pay-opt', '.logo.coin',
].join(', ');
const CARDISH = '.card, .stat, .wallet, .goal-card, .hero, .ppl-tile';
let hovered: Element | null = null;
let lastHover = -1e9;
let mx = -1, my = -1; // where the mouse was last seen

/** Where the element sits among its neighbours, so moving along a list or row plays a scale. */
function siblingIndex(el: Element) {
  let e = el; // a row wrapped in its own box uses the box's place instead
  for (let k = 0; k < 2 && !e.previousElementSibling && !e.nextElementSibling && e.parentElement; k++) e = e.parentElement;
  let i = 0;
  for (let s = e.previousElementSibling; s && i < 60; s = s.previousElementSibling) i++;
  return i;
}

/** The soft sound an element makes when the mouse moves onto it. */
function hoverSound(el: Element): [Sfx, Opt] {
  const spec = el.getAttribute('data-sfx') ?? '';
  if (spec.startsWith('nav:')) return ['hoverNav', { i: Number(spec.slice(4)) || 0 }];
  if (spec === 'robot') return ['robotPeek', {}];
  if (el.matches('.logo.coin')) return ['coin', {}];
  if (el.matches('.cal-d')) return ['hoverKey', { i: siblingIndex(el) % 7 }];
  return [el.matches(CARDISH) ? 'hoverCard' : 'hover', { i: siblingIndex(el) }];
}

function onHover(e: PointerEvent) {
  if (e.pointerType !== 'mouse' || e.buttons) return; // phones have no hover; no sounds while dragging
  const el = (e.target as Element | null)?.closest?.(HOVERABLE) ?? null;
  const prev = hovered;
  hovered = el;
  // The page moved under a mouse that stayed still (scrolling, a new page or a closed window): no sound.
  const still = e.clientX === mx && e.clientY === my;
  mx = e.clientX; my = e.clientY;
  if (still || !el || el === prev || (prev && el.contains(prev))) return; // or still inside the same card, row or button
  if ((el as HTMLButtonElement).disabled || el.closest('[data-hover="none"]')) return;
  const p = soundPrefs();
  if (!p.sfx || !p.fx || !audioAllowed()) return;
  const t = now();
  if (t - lastHover < 35) return; // a fast sweep stays a melody, not a buzz
  lastHover = t;
  const [name, o] = hoverSound(el);
  sfx(name, o);
}

/** A page's menu note when the page changes without a menu click (a link, Skynza, the back button). */
export function pageSound(i: number) {
  if (i < 0 || now() - (lastAt.get('nav') ?? -1e9) < 600) return false; // the menu click already played it
  return sfx('nav', { i });
}

/** Sounds for a page's entrance effects: calendar days rolling in and progress bars filling up. */
export function pageEnterSounds() {
  if (typeof document === 'undefined' || document.body.classList.contains('sky-welcoming')) return;
  const page = document.querySelector('.page-anim');
  if (!page) return;
  if (page.querySelector('.cal-d')) setTimeout(() => sfx('ripple'), 60);
  if (page.querySelector('.prog-f, .barlist-b span, .split span')) setTimeout(() => sfx('fill'), 150);
}

/** Money counting up on screen (one sound for all the numbers that start together). */
export function countSound() {
  if (typeof document === 'undefined' || document.body.classList.contains('sky-welcoming')) return;
  sfx('count');
}

function onClick(e: MouseEvent) {
  unlockAudio();
  primeSpeech();
  const el = (e.target as Element | null)?.closest?.(CLICKABLE);
  if (!el || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return;
  const spec = el.closest('[data-sfx]')?.getAttribute('data-sfx');
  if (spec === 'none') return;
  if (spec) {
    const [name, arg] = spec.split(':');
    if (name in MAKERS) sfx(name as Sfx, { i: Number(arg) || 0 });
    return;
  }
  const role = el.getAttribute('role');
  if (role === 'tab') sfx('tab');
  else tapSoon(role === 'radio' ? 'tick' : 'tap');
}

function onChange(e: Event) {
  const t = e.target as Element | null;
  if (!t || t.closest?.('[data-sfx="none"]')) return;
  if (t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio')) sfx(t.checked ? 'toggleOn' : 'toggleOff');
  else if (t instanceof HTMLSelectElement) sfx('tick');
}

// ------------------------------------------------------------------ Skynza's voice

type VoiceLike = Pick<SpeechSynthesisVoice, 'lang' | 'name'>;

/** The friendliest English voice: Indian English first, then a female or natural-sounding one. */
export function pickVoice<V extends VoiceLike>(list: V[]): V | undefined {
  const score = (v: VoiceLike) =>
    (/^en[-_]?IN/i.test(v.lang) ? 8 : /^en/i.test(v.lang) ? 4 : 0)
    + (/female|heera|zira|samantha|veena|neerja|aria|jenny|swara|kajal/i.test(v.name) ? 2 : 0)
    + (/google|natural|online/i.test(v.name) ? 1 : 0);
  const best = [...list].sort((a, b) => score(b) - score(a))[0];
  return best && score(best) >= 4 ? best : undefined;
}

/** Chat text → something pleasant to hear: no markdown, emoji or bullets, and "₹500" read as "500 rupees". */
export function speechText(t: string) {
  return t
    .replace(/\*+/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/₹\s?(\d[\d,]*(?:\.\d+)?)/g, '$1 rupees')
    .replace(/₹/g, 'rupees ')
    .replace(/[•·]/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Initials are spelt out ("SK" → "S K"), so every voice says "ess kay" rather than guessing a word. */
export function spokenName(name: string) {
  return name.trim().split(/\s+/).filter(Boolean).map((w) => (/^\p{Lu}{2,4}$/u.test(w) ? Array.from(w).join(' ') : w)).join(' ');
}

/** What Skynza says out loud when the app opens: "Good morning, S K!" */
export function greetingSpeech(d: Date, name: string) {
  const n = spokenName(name);
  return `${timeGreeting(d)}${n ? `, ${n}` : ''}!`;
}

let voicesWait: Promise<SpeechSynthesisVoice[]> | null = null;
function voices(): Promise<SpeechSynthesisVoice[]> {
  const s = window.speechSynthesis;
  const ready = s.getVoices();
  if (ready.length) return Promise.resolve(ready);
  voicesWait ??= new Promise((res) => {
    const done = () => { s.removeEventListener?.('voiceschanged', done); res(s.getVoices()); };
    s.addEventListener?.('voiceschanged', done);
    setTimeout(done, 800); // some browsers never fire the event
  });
  return voicesWait;
}

export interface SayOpts { pitch?: number; rate?: number }

/** Skynza's own voice: a little higher, like a friendly robot. */
export const BUDDY_VOICE: SayOpts = { pitch: 1.3, rate: 1 };

function utterance(text: string, o: SayOpts, list: SpeechSynthesisVoice[]) {
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice(list);
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-IN';
  u.pitch = o.pitch ?? 1.1;
  u.rate = o.rate ?? 1;
  u.volume = Math.min(1, 0.25 + soundPrefs().volume);
  return u;
}

/** Speak with the browser's voice. Returns false when the page may not make sound yet or speech isn't available. */
export async function say(text: string, o: SayOpts = BUDDY_VOICE): Promise<boolean> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return false;
  if (!audioAllowed()) { note(`say: ${text}`, false); return false; }
  const s = window.speechSynthesis;
  try {
    const list = await voices();
    if (s.speaking || s.pending) { s.cancel(); await new Promise((r) => setTimeout(r, 80)); }
    s.speak(utterance(text, o, list));
    note(`say: ${text}`, true);
    return true;
  } catch { return false; }
}

/**
 * Like say(), but also tries before the first tap: some browsers allow that (it depends on their
 * autoplay settings), others answer "not allowed". Resolves true only once the voice has really started.
 */
export async function trySay(text: string, o: SayOpts = BUDDY_VOICE): Promise<boolean> {
  if (audioAllowed()) return say(text, o);
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return false;
  const s = window.speechSynthesis;
  try {
    const u = utterance(text, o, await voices());
    return await new Promise<boolean>((res) => {
      const end = (ok: boolean) => {
        clearTimeout(t);
        u.onstart = null;
        u.onerror = null;
        if (!ok) s.cancel(); // so it can't start late, after the first tap has already said it
        note(`say: ${text}`, ok);
        res(ok);
      };
      const t = setTimeout(() => end(false), 3000); // never started
      u.onstart = () => end(true);
      u.onerror = () => end(false);
      s.speak(u);
    });
  } catch { return false; }
}

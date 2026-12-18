import { timeGreeting } from '../src/lib/assistant';
import { greetingSpeech, pickVoice, setSoundPrefs, sfx, SFX_NAMES, soundPrefs, speechText, spokenName, trySay, unlockAudio, whenSoundAllowed } from '../src/lib/sound';

const at = (h: number, m = 0) => new Date(2026, 11, 14, h, m);

describe('timeGreeting', () => {
  it('says good morning, afternoon, evening or night', () => {
    expect(timeGreeting(at(5))).toBe('Good morning');
    expect(timeGreeting(at(11, 59))).toBe('Good morning');
    expect(timeGreeting(at(12))).toBe('Good afternoon');
    expect(timeGreeting(at(16, 59))).toBe('Good afternoon');
    expect(timeGreeting(at(17))).toBe('Good evening');
    expect(timeGreeting(at(20, 59))).toBe('Good evening');
    expect(timeGreeting(at(21))).toBe('Good night');
    expect(timeGreeting(at(0, 30))).toBe('Good night');
    expect(timeGreeting(at(4, 59))).toBe('Good night');
  });
});

describe('spoken greeting', () => {
  it('spells out initials so every voice says "ess kay"', () => {
    expect(spokenName('SK')).toBe('S K');
    expect(spokenName(' AB  Rao ')).toBe('A B Rao');
    expect(spokenName('Priya')).toBe('Priya');
    expect(spokenName('Sk')).toBe('Sk');
    expect(spokenName('')).toBe('');
  });
  it('builds the hello Skynza says when the app opens', () => {
    expect(greetingSpeech(at(8), 'SK')).toBe('Good morning, S K!');
    expect(greetingSpeech(at(14), 'SK')).toBe('Good afternoon, S K!');
    expect(greetingSpeech(at(19), 'SK')).toBe('Good evening, S K!');
    expect(greetingSpeech(at(23), 'SK')).toBe('Good night, S K!');
    expect(greetingSpeech(at(23), '')).toBe('Good night!');
  });
  it('reads chat text cleanly', () => {
    expect(speechText('You have **₹1,200** left 🎉')).toBe('You have 1,200 rupees left');
    expect(speechText('Cash ₹ 50 • Bank ₹2,407.02')).toBe('Cash 50 rupees , Bank 2,407.02 rupees');
  });
});

describe('voice choice', () => {
  it('prefers Indian English, then any English, never another language', () => {
    const v = [{ lang: 'en-US', name: 'Google US English' }, { lang: 'en-IN', name: 'Microsoft Heera - English (India)' }, { lang: 'hi-IN', name: 'Google हिन्दी' }];
    expect(pickVoice(v)?.lang).toBe('en-IN');
    expect(pickVoice(v.slice(0, 1))?.name).toBe('Google US English');
    expect(pickVoice([{ lang: 'hi-IN', name: 'Google हिन्दी' }])).toBeUndefined();
    expect(pickVoice([])).toBeUndefined();
  });
});

describe('sound settings', () => {
  it('starts on at 80% and keeps the volume between 0 and 100%', () => {
    expect(soundPrefs()).toEqual({ sfx: true, fx: true, greet: true, volume: 0.8 });
    setSoundPrefs({ volume: 2 });
    expect(soundPrefs().volume).toBe(1);
    setSoundPrefs({ volume: -1, sfx: false, fx: false, greet: false });
    expect(soundPrefs()).toEqual({ sfx: false, fx: false, greet: false, volume: 0 });
    setSoundPrefs({ volume: 0.8, sfx: true, fx: true, greet: true });
    expect(soundPrefs()).toEqual({ sfx: true, fx: true, greet: true, volume: 0.8 });
  });
  it('stays silent when there is no page to play on', () => {
    expect(sfx('robot')).toBe(false);
    expect(SFX_NAMES).toEqual(expect.arrayContaining(['robot', 'nav', 'success', 'error', 'whoosh', 'land', 'dive', 'hover', 'hoverNav', 'hoverCard', 'hoverKey', 'robotPeek', 'count', 'fill', 'ripple', 'nudge', 'prev', 'next']));
  });
});

describe('the hello before the first tap', () => {
  // A pretend page: its voice either starts or answers "not-allowed", like Chrome before any tap.
  class Utterance { onstart: (() => void) | null = null; onerror: ((e: { error: string }) => void) | null = null; voice: unknown = null; lang = ''; pitch = 1; rate = 1; volume = 1; constructor(public text: string) {} }
  const voice = (mode: 'starts' | 'blocked') => ({
    speaking: false, pending: false, cancelled: 0, said: [] as string[],
    getVoices: () => [{ lang: 'en-IN', name: 'Test voice' }],
    cancel() { this.cancelled += 1; },
    speak(u: Utterance) { this.said.push(u.text); setTimeout(() => (mode === 'starts' ? u.onstart?.() : u.onerror?.({ error: 'not-allowed' })), 0); },
  });
  const g = globalThis as { window?: unknown; SpeechSynthesisUtterance?: unknown };
  beforeAll(() => { g.SpeechSynthesisUtterance = Utterance; });
  afterAll(() => { delete g.window; delete g.SpeechSynthesisUtterance; });

  it('tries to speak right away and says whether the voice really started', async () => {
    const blocked = voice('blocked');
    g.window = { speechSynthesis: blocked };
    expect(await trySay('Good morning, S K!')).toBe(false);
    expect(blocked.said).toEqual(['Good morning, S K!']);
    expect(blocked.cancelled).toBe(1); // so it can't start late and be said twice
    g.window = { speechSynthesis: voice('starts') };
    expect(await trySay('Good morning, S K!')).toBe(true);
  });

  describe('as the app opens', () => {
    // A pretend audio engine: "running" when the browser allows sound before any tap (Chrome with
    // Sound set to Allow for the site), "suspended" when it keeps the page quiet until a tap.
    class Engine {
      static start = 'running';
      static made: Engine[] = [];
      state = Engine.start;
      currentTime = 0;
      destination = {};
      private ons: (() => void)[] = [];
      constructor() { Engine.made.push(this); }
      addEventListener(_: string, f: () => void) { this.ons.push(f); }
      removeEventListener(_: string, f: () => void) { this.ons = this.ons.filter((x) => x !== f); }
      resume() { return Promise.resolve(); }
      runs() { this.state = 'running'; [...this.ons].forEach((f) => f()); } // the engine starts
      createGain() { return { gain: { value: 1 }, connect: <T,>(x: T) => x }; }
      createDynamicsCompressor() { const v = () => ({ value: 0 }); return { threshold: v(), knee: v(), ratio: v(), attack: v(), release: v(), connect: <T,>(x: T) => x }; }
    }
    type Log = { what: string; played: boolean }[];
    const log = () => ((g.window as { __skynzaSfx?: Log }).__skynzaSfx ?? []).map((e) => `${e.what}: ${e.played}`);
    const fresh = async (start: 'running' | 'suspended') => {
      vi.resetModules(); // a newly opened page: no tap yet
      Engine.start = start;
      Engine.made = [];
      g.window = { AudioContext: Engine, dispatchEvent: () => true };
      return import('../src/lib/sound');
    };

    it('plays straight away when the browser allows sound before any tap', async () => {
      const s = await fresh('running');
      let n = 0;
      s.whenSoundAllowed(() => { n += 1; }); // asked for before the check: held
      expect(n).toBe(0);
      s.checkSoundOnOpen();
      expect(n).toBe(1);
      expect(s.audioAllowed()).toBe(true);
      expect(log()).toEqual(['sound allowed before any tap: true']);
    });

    it('notices an engine that starts a moment later by itself', async () => {
      const s = await fresh('suspended');
      s.checkSoundOnOpen();
      let n = 0;
      s.whenSoundAllowed(() => { n += 1; });
      expect(s.audioAllowed()).toBe(false);
      Engine.made[0].runs();
      expect(n).toBe(1);
      expect(s.audioAllowed()).toBe(true);
    });

    it('stays quiet until the first tap when the browser blocks sound', async () => {
      const s = await fresh('suspended');
      s.checkSoundOnOpen();
      expect(Engine.made).toHaveLength(1);
      let n = 0;
      s.whenSoundAllowed(() => { n += 1; });
      expect(s.audioAllowed()).toBe(false);
      expect(s.sfx('whoosh')).toBe(false); // nothing piles up to play all at once later
      expect(log()).toEqual(['whoosh: false']);
      s.unlockAudio(); // the first tap, click or key press
      expect(n).toBe(1);
      expect(s.audioAllowed()).toBe(true);
      Engine.made[0].runs(); // started by the tap, not by itself
      expect(log()).toEqual(['whoosh: false']);
      expect(Engine.made).toHaveLength(1); // the same engine, woken up
    });

    it('does not start anything when every sound is off', async () => {
      const s = await fresh('running');
      s.setSoundPrefs({ sfx: false, greet: false });
      s.checkSoundOnOpen();
      expect(Engine.made).toHaveLength(0);
      expect(s.audioAllowed()).toBe(false);
      s.setSoundPrefs({ sfx: true, greet: true });
    });
  });

  it('holds a sound until the first tap, then plays it once', () => {
    g.window = {};
    let n = 0;
    const cancel = whenSoundAllowed(() => { n += 10; });
    whenSoundAllowed(() => { n += 1; });
    cancel();
    expect(n).toBe(0); // no tap yet
    unlockAudio(); // the first tap, click or key press
    expect(n).toBe(1); // played once; the cancelled one never plays
    unlockAudio();
    expect(n).toBe(1);
    whenSoundAllowed(() => { n += 1; }); // already allowed: plays straight away
    expect(n).toBe(2);
  });
});

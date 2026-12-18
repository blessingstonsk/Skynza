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

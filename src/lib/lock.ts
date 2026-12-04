/**
 * Skynza login (app lock).
 *
 * The password never leaves the device and is never stored. We keep only a salted
 * PBKDF2-SHA256 hash in the Settings tab of your Google Sheet. Values are stored as
 * 'h:<hex>' so Google Sheets never re-interprets them as numbers or formulas.
 */

const enc = new TextEncoder();
const toHex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));
const unwrap = (s: string) => (s.startsWith('h:') ? s.slice(2) : s);

export const MIN_PASSWORD = 4;

export function passwordProblem(pw: string): string | null {
  if (pw.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (pw.length > 128) return 'That password is too long.';
  return null;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return toHex(bits);
}

export async function createLock(password: string, iterations = 210000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, iterations);
  return { lockHash: `h:${hash}`, lockSalt: `h:${toHex(salt)}`, lockIterations: iterations };
}

/** Constant-time comparison of two hex strings. */
function sameHex(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function checkPassword(password: string, s: { lockHash: string; lockSalt: string; lockIterations: number }) {
  if (!s.lockHash || !s.lockSalt) return false;
  const hash = await derive(password, fromHex(unwrap(s.lockSalt)), s.lockIterations || 210000);
  return sameHex(hash, unwrap(s.lockHash));
}

// ---- unlocked session (per browser tab), expires after inactivity -------------------

const KEY = 'skynza-unlocked-until';
// In-memory copy: browsers may block storage inside the GitHub Pages frame; then we still
// keep the session for this page instead of re-locking every few seconds.
let memUntil = 0;
export function sessionValid(): boolean {
  let stored = 0;
  try { stored = Number(sessionStorage.getItem(KEY) || 0); } catch { /* blocked */ }
  // sessionStorage wins when it works (lets "Log out" and expiry apply across reloads).
  const until = stored || memUntil;
  return until > Date.now();
}
export function touchSession(minutes: number) {
  memUntil = Date.now() + Math.max(1, minutes) * 60000;
  try { sessionStorage.setItem(KEY, String(memUntil)); } catch { /* storage blocked: memory only */ }
}
export function endSession() {
  memUntil = 0;
  try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
}

// ---- brute-force throttle: 5 wrong tries → wait 30s (grows each time) -----------------

const FAIL = 'skynza-lock-fails';
export function failState(): { count: number; until: number } {
  try { return JSON.parse(localStorage.getItem(FAIL) || '') as { count: number; until: number }; } catch { return { count: 0, until: 0 }; }
}
export function recordFail() {
  const s = failState();
  const count = s.count + 1;
  const until = count % 5 === 0 ? Date.now() + 30000 * (count / 5) : s.until;
  try { localStorage.setItem(FAIL, JSON.stringify({ count, until })); } catch { /* ignore */ }
  return { count, until };
}
export function clearFails() {
  try { localStorage.removeItem(FAIL); } catch { /* ignore */ }
}

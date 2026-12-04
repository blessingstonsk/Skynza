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

// ---- unlocked session: memory only, so EVERY page load asks for the password -------

let memUntil = 0;
export const sessionValid = () => memUntil > Date.now();
export function touchSession(minutes: number) { memUntil = Date.now() + Math.max(1, minutes) * 60000; }
export function endSession() { memUntil = 0; }

// ---- "Remember this device" ----------------------------------------------------------
// The device keeps a random 256-bit key in its own storage; the sheet keeps only a SHA-256
// fingerprint of it. Changing the password or "Forget all devices" empties the list.

const DEVICE = 'skynza-device-key';
async function sha256Hex(s: string) { return toHex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
const deviceList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

function deviceKey(): string | null {
  try { return localStorage.getItem(DEVICE); } catch { return null; }
}

/** Is this browser one of the remembered devices? */
export async function isRememberedDevice(lockDevices: string): Promise<boolean> {
  const k = deviceKey();
  if (!k || !lockDevices) return false;
  return deviceList(lockDevices).includes(`h:${await sha256Hex(k)}`);
}

/** Remember this browser; returns the new lockDevices value to save (null if storage is blocked). */
export async function rememberDevice(lockDevices: string): Promise<string | null> {
  const k = toHex(crypto.getRandomValues(new Uint8Array(32)));
  try { localStorage.setItem(DEVICE, k); } catch { return null; }
  if (deviceKey() !== k) return null;
  return [...deviceList(lockDevices), `h:${await sha256Hex(k)}`].slice(-20).join(',');
}

/** Forget this browser; returns the new lockDevices value to save. */
export async function forgetDevice(lockDevices: string): Promise<string> {
  const k = deviceKey();
  try { localStorage.removeItem(DEVICE); } catch { /* ignore */ }
  if (!k) return lockDevices;
  const mine = `h:${await sha256Hex(k)}`;
  return deviceList(lockDevices).filter((x) => x !== mine).join(',');
}

export const rememberedCount = (lockDevices: string) => deviceList(lockDevices).length;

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

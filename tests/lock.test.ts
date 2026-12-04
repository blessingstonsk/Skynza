import { checkPassword, createLock, endSession, forgetDevice, isRememberedDevice, passwordProblem, rememberDevice, rememberedCount, sessionValid, touchSession } from '../src/lib/lock';

// Minimal browser storage stand-in for Node.
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

describe('remember this device', () => {
  beforeEach(() => mem.clear());
  it('is not remembered by default, so the password is asked', async () => {
    expect(await isRememberedDevice('')).toBe(false);
    expect(await isRememberedDevice('h:abc')).toBe(false);
  });
  it('remembers this device and only stores a fingerprint in the sheet', async () => {
    const list = (await rememberDevice(''))!;
    const key = mem.get('skynza-device-key')!;
    expect(list).toMatch(/^h:[0-9a-f]{64}$/);
    expect(list).not.toContain(key); // the sheet never holds the device key itself
    expect(await isRememberedDevice(list)).toBe(true);
    expect(rememberedCount(list)).toBe(1);
  });
  it('forget / password change revokes it', async () => {
    const list = (await rememberDevice('h:other'))!;
    expect(rememberedCount(list)).toBe(2);
    expect(await isRememberedDevice('')).toBe(false); // "Forget all devices" / password change empties the list
    const after = await forgetDevice(list); // logging out on this device
    expect(after).toBe('h:other');
    expect(await isRememberedDevice(list)).toBe(false); // key removed from this browser
  });
  it('a fresh page load has no unlocked session', () => {
    endSession();
    expect(sessionValid()).toBe(false);
    touchSession(5);
    expect(sessionValid()).toBe(true);
    endSession();
    expect(sessionValid()).toBe(false);
  });
});

describe('Skynza login', () => {
  it('accepts the right password and rejects wrong ones', async () => {
    const lock = await createLock('mypin2026', 1000); // low iterations just to keep the test fast
    expect(lock.lockHash.startsWith('h:')).toBe(true);
    expect(lock.lockHash).not.toContain('mypin2026'); // never stored as plain text
    expect(await checkPassword('mypin2026', lock)).toBe(true);
    expect(await checkPassword('mypin2025', lock)).toBe(false);
    expect(await checkPassword('', lock)).toBe(false);
  });
  it('uses a new random salt each time', async () => {
    const a = await createLock('same', 1000);
    const b = await createLock('same', 1000);
    expect(a.lockSalt).not.toBe(b.lockSalt);
    expect(a.lockHash).not.toBe(b.lockHash);
  });
  it('rejects when no password is set', async () => {
    expect(await checkPassword('x', { lockHash: '', lockSalt: '', lockIterations: 1000 })).toBe(false);
  });
  it('validates length', () => {
    expect(passwordProblem('123')).toBeTruthy();
    expect(passwordProblem('1234')).toBeNull();
  });
});

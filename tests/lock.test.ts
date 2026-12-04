import { checkPassword, createLock, passwordProblem } from '../src/lib/lock';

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

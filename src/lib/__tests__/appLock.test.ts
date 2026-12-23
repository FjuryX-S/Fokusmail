import {describe, expect, it} from 'vitest';
import {
  hashAppLockPin,
  isPinFormatValid,
  shouldRelockAfterBackground,
  verifyAppLockPin,
} from '../appLock';

describe('appLock', () => {
  it('validates PIN format strictly', () => {
    expect(isPinFormatValid('1234')).toBe(true);
    expect(isPinFormatValid('12345678')).toBe(true);
    expect(isPinFormatValid('123')).toBe(false);
    expect(isPinFormatValid('12ab')).toBe(false);
  });

  it('hashes and verifies PINs using salted PBKDF2-SHA256', async () => {
    const {salt, hash} = await hashAppLockPin('4829');
    expect(hash).not.toContain('4829');
    expect(await verifyAppLockPin('4829', salt, hash)).toBe(true);
    expect(await verifyAppLockPin('4828', salt, hash)).toBe(false);
  });

  it('computes background re-lock timeout accurately', () => {
    const now = 1_000_000;
    expect(shouldRelockAfterBackground(null, 1, now)).toBe(false);
    expect(shouldRelockAfterBackground(now - 1000, 0, now)).toBe(true);
    expect(shouldRelockAfterBackground(now - 30_000, 1, now)).toBe(false);
    expect(shouldRelockAfterBackground(now - 61_000, 1, now)).toBe(true);
  });
});

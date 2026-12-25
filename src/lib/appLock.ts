/**
 * Lokale App-Sperre (PIN-Schutz).
 *
 * Speichert niemals Klartext-PINs: Jede 4–8-stellige PIN wird mit zufälligem 16-Byte-Salt per
 * `PBKDF2-SHA256` (120.000 Iterationen) gehasht und zeitkonstant (`timingSafeEqual`) geprüft.
 * Steuert außerdem das automatische erneute Sperren nach Hintergrundzeit.
 */
const PBKDF2_ITERATIONS = 120_000;

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function isPinFormatValid(pin: string): boolean {
  return /^\d{4,8}$/.test(pin.trim());
}

/** Hashes a 4-8 digit PIN with random salt using PBKDF2-SHA256 (never stores plaintext PIN). */
export async function hashAppLockPin(pin: string): Promise<{salt: string; hash: string}> {
  if (!isPinFormatValid(pin)) {
    throw new Error('Die PIN muss aus 4 bis 8 Ziffern bestehen.');
  }
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(pin.trim()), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return {
    salt: bytesToBase64(saltBytes),
    hash: bytesToBase64(new Uint8Array(derived)),
  };
}

/** Verifies a PIN against a stored PBKDF2 salt & hash using constant-time comparison. */
export async function verifyAppLockPin(
  pin: string,
  storedSalt: string,
  storedHash: string
): Promise<boolean> {
  if (!pin || !storedSalt || !storedHash) return false;
  try {
    const saltBytes = base64ToBytes(storedSalt);
    const expectedBytes = base64ToBytes(storedHash);
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(pin.trim()), 'PBKDF2', false, [
      'deriveBits',
    ]);
    const derived = new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: saltBytes.buffer.slice(
            saltBytes.byteOffset,
            saltBytes.byteOffset + saltBytes.byteLength
          ) as ArrayBuffer,
          iterations: PBKDF2_ITERATIONS,
          hash: 'SHA-256',
        },
        baseKey,
        256
      )
    );
    return timingSafeEqual(derived, expectedBytes);
  } catch {
    return false;
  }
}

/** Checks whether the app should re-lock after returning from background. */
export function shouldRelockAfterBackground(
  hiddenAtMs: number | null,
  autoLockMinutes: number,
  nowMs = Date.now()
): boolean {
  if (!hiddenAtMs) return false;
  if (autoLockMinutes <= 0) return true;
  return nowMs - hiddenAtMs >= autoLockMinutes * 60_000;
}

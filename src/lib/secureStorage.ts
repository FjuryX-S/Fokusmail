/**
 * Client-side encrypted storage using Web Crypto API (AES-256-GCM).
 * A non-extractable CryptoKey is stored inside IndexedDB so raw key bytes
 * cannot be exported by scripts. Only encrypted ciphertext + random 96-bit IV
 * is written to localStorage.
 */

const DB_NAME = 'fokuspost_vault';
const STORE_NAME = 'keys';
const KEY_ID = 'device_aes_gcm_256';
const ENC_PREFIX = 'fokuspost_enc_';

interface EncryptedPayload {
  v: 1;
  iv: string; // base64
  ct: string; // base64
}

let cachedKeyPromise: Promise<CryptoKey | null> | null = null;

function isWebCryptoAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.crypto?.subtle &&
    typeof indexedDB !== 'undefined'
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getOrCreateDeviceKey(): Promise<CryptoKey | null> {
  if (!isWebCryptoAvailable()) return null;
  if (!cachedKeyPromise) {
    cachedKeyPromise = (async () => {
      try {
        const db = await openKeyDb();
        const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(KEY_ID);
          req.onsuccess = () => resolve(req.result as CryptoKey | undefined);
          req.onerror = () => reject(req.error);
        });

        if (existing) {
          db.close();
          return existing;
        }

        // Non-extractable 256-bit AES-GCM key: cannot be exported as raw bytes
        const freshKey = await window.crypto.subtle.generateKey(
          {name: 'AES-GCM', length: 256},
          false,
          ['encrypt', 'decrypt']
        );

        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const req = tx.objectStore(STORE_NAME).put(freshKey, KEY_ID);
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
        });
        db.close();
        return freshKey;
      } catch {
        return null;
      }
    })();
  }
  return cachedKeyPromise;
}

export async function saveEncrypted<T>(logicalKey: string, value: T): Promise<void> {
  const storageKey = `${ENC_PREFIX}${logicalKey}`;
  const key = await getOrCreateDeviceKey();
  if (!key) {
    // Do not write sensitive plaintext if Web Crypto is unavailable
    return;
  }

  try {
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(value));
    const cipherBuf = await window.crypto.subtle.encrypt(
      {name: 'AES-GCM', iv},
      key,
      encoded
    );
    const payload: EncryptedPayload = {
      v: 1,
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(cipherBuf)),
    };
    localStorage.setItem(storageKey, JSON.stringify(payload));
  } catch {
    /* ignore storage quota failures */
  }
}

export async function loadEncrypted<T>(
  logicalKey: string,
  legacyPlaintextKey?: string
): Promise<T | null> {
  const storageKey = `${ENC_PREFIX}${logicalKey}`;
  const key = await getOrCreateDeviceKey();
  if (!key) return null;

  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const payload = JSON.parse(raw) as EncryptedPayload;
      if (payload?.v === 1 && payload.iv && payload.ct) {
        const iv = base64ToBytes(payload.iv);
        const ct = base64ToBytes(payload.ct);
        const plainBuf = await window.crypto.subtle.decrypt(
          {name: 'AES-GCM', iv: iv.buffer as ArrayBuffer},
          key,
          ct.buffer as ArrayBuffer
        );
        return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
      }
    }

    // One-time migration from legacy plaintext key -> encrypt and immediately delete plaintext
    if (legacyPlaintextKey) {
      const legacyRaw = localStorage.getItem(legacyPlaintextKey);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as T;
        await saveEncrypted(logicalKey, parsed);
        localStorage.removeItem(legacyPlaintextKey);
        return parsed;
      }
    }
  } catch {
    // Corrupted ciphertext or key mismatch: fail closed safely
    localStorage.removeItem(storageKey);
  }
  return null;
}

export async function wipeAllSecureData(): Promise<void> {
  cachedKeyPromise = null;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('fokuspost_')) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    /* ignore */
  }

  try {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  } catch {
    /* ignore */
  }
}

export function isEncryptionSupported(): boolean {
  return isWebCryptoAvailable();
}

export interface EncryptedBackupEnvelope {
  format: 'fokusmail-backup' | 'fokuspost-backup';
  version: 1;
  createdAt: string;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ct: string;
}

const BACKUP_ITERATIONS = 310_000;

async function deriveBackupKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: BACKUP_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt']
  );
}

export async function exportEncryptedBackup(
  data: unknown,
  password: string
): Promise<EncryptedBackupEnvelope> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Verschlüsselung wird in diesem Browser nicht unterstützt.');
  }
  if (password.length < 8) {
    throw new Error('Das Backup-Passwort muss mindestens 8 Zeichen lang sein.');
  }
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt);
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const ctBuf = await window.crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, encoded);

  return {
    format: 'fokusmail-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    kdf: 'PBKDF2-SHA256',
    iterations: BACKUP_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  };
}

export async function importEncryptedBackup<T>(
  rawJson: string,
  password: string
): Promise<T> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Verschlüsselung wird in diesem Browser nicht unterstützt.');
  }
  if (rawJson.length > 15_000_000) {
    throw new Error('Backup-Datei überschreitet die maximale Größe.');
  }
  const parsed = JSON.parse(rawJson) as Partial<EncryptedBackupEnvelope>;
  if (
    (parsed.format !== 'fokusmail-backup' && parsed.format !== 'fokuspost-backup') ||
    parsed.version !== 1 ||
    !parsed.salt ||
    !parsed.iv ||
    !parsed.ct
  ) {
    throw new Error('Ungültige FokusMail-Backup-Datei.');
  }
  if (
    typeof parsed.iterations === 'number' &&
    (!Number.isInteger(parsed.iterations) || parsed.iterations < 100_000 || parsed.iterations > 1_000_000)
  ) {
    throw new Error('Ungültige Verschlüsselungsparameter in der Backup-Datei.');
  }
  const salt = base64ToBytes(parsed.salt);
  const iv = base64ToBytes(parsed.iv);
  const ct = base64ToBytes(parsed.ct);
  if (salt.byteLength !== 16 || iv.byteLength !== 12 || ct.byteLength < 16) {
    throw new Error('Beschädigte FokusMail-Backup-Datei.');
  }
  const key = await deriveBackupKey(password, salt);

  try {
    const plainBuf = await window.crypto.subtle.decrypt(
      {name: 'AES-GCM', iv: iv.buffer as ArrayBuffer},
      key,
      ct.buffer as ArrayBuffer
    );
    return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
  } catch {
    throw new Error('Falsches Passwort oder beschädigte Backup-Datei.');
  }
}

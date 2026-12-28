/**
 * Client-side encrypted storage using Web Crypto API (AES-256-GCM).
 * A non-extractable CryptoKey is stored inside IndexedDB so raw key bytes
 * cannot be exported by scripts. Only encrypted ciphertext + random 96-bit IV
 * is written to localStorage.
 */

const DB_NAME = 'fokusmail_vault';
const DB_VERSION = 2;
const STORE_NAME = 'keys';
const HTML_STORE_NAME = 'html_bodies';
const KEY_ID = 'device_aes_gcm_256';
const ENC_PREFIX = 'fokusmail_enc_';
const htmlMemoryCache = new Map<string, string>();

interface EncryptedPayload {
  v: 1;
  iv: string; // base64
  ct: string; // base64
}

let cachedKeyPromise: Promise<CryptoKey | null> | null = null;

function isBackupCryptoAvailable(): boolean {
  return typeof window !== 'undefined' && !!window.crypto?.subtle;
}

function isWebCryptoAvailable(): boolean {
  return isBackupCryptoAvailable() && typeof indexedDB !== 'undefined';
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.byteLength));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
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
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(HTML_STORE_NAME)) {
        db.createObjectStore(HTML_STORE_NAME);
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

export async function saveEncryptedHtmlBatch(
  entries: Array<{id: string; html: string}>
): Promise<void> {
  if (entries.length === 0) return;
  for (const e of entries) {
    htmlMemoryCache.set(e.id, e.html);
  }
  const key = await getOrCreateDeviceKey();
  if (!key) return;
  try {
    const enc = new TextEncoder();
    const encrypted: Array<{id: string; record: EncryptedPayload}> = [];
    for (const e of entries) {
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const cipherBuf = await window.crypto.subtle.encrypt(
        {name: 'AES-GCM', iv},
        key,
        enc.encode(e.html)
      );
      encrypted.push({
        id: e.id,
        record: {
          v: 1,
          iv: bytesToBase64(iv),
          ct: bytesToBase64(new Uint8Array(cipherBuf)),
        },
      });
    }
    const db = await openKeyDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(HTML_STORE_NAME, 'readwrite');
      const store = tx.objectStore(HTML_STORE_NAME);
      for (const item of encrypted) {
        store.put(item.record, item.id);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    /* ignore IndexedDB write failure */
  }
}

export async function loadEncryptedHtml(msgId: string): Promise<string | null> {
  const mem = htmlMemoryCache.get(msgId);
  if (mem !== undefined) return mem;
  const key = await getOrCreateDeviceKey();
  if (!key) return null;
  try {
    const db = await openKeyDb();
    const payload = await new Promise<EncryptedPayload | undefined>((resolve) => {
      const tx = db.transaction(HTML_STORE_NAME, 'readonly');
      const req = tx.objectStore(HTML_STORE_NAME).get(msgId);
      req.onsuccess = () => {
        db.close();
        resolve(req.result as EncryptedPayload | undefined);
      };
      req.onerror = () => {
        db.close();
        resolve(undefined);
      };
    });
    if (payload?.v === 1 && payload.iv && payload.ct) {
      const iv = base64ToBytes(payload.iv);
      const ct = base64ToBytes(payload.ct);
      const plainBuf = await window.crypto.subtle.decrypt(
        {name: 'AES-GCM', iv: iv.buffer as ArrayBuffer},
        key,
        ct.buffer as ArrayBuffer
      );
      const html = new TextDecoder().decode(plainBuf);
      // Bound memory cache to last 60 opened HTML mails
      if (htmlMemoryCache.size > 60) {
        const firstKey = htmlMemoryCache.keys().next().value;
        if (firstKey) htmlMemoryCache.delete(firstKey);
      }
      htmlMemoryCache.set(msgId, html);
      return html;
    }
  } catch {
    return null;
  }
  return null;
}

export async function deleteEncryptedHtmlBatch(msgIds: string[]): Promise<void> {
  if (msgIds.length === 0) return;
  for (const id of msgIds) htmlMemoryCache.delete(id);
  if (!isWebCryptoAvailable()) return;
  try {
    const db = await openKeyDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(HTML_STORE_NAME, 'readwrite');
      const store = tx.objectStore(HTML_STORE_NAME);
      for (const id of msgIds) store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    /* ignore */
  }
}

const LEGACY_DB_NAME = 'fokuspost_vault';
const LEGACY_PREFIX = 'fokuspost_';

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * One-time migration from the former "fokuspost_" naming to "fokusmail_".
 * Copies the (non-extractable) device key and cached HTML bodies into the new
 * IndexedDB, then renames the localStorage keys. Existing ciphertext stays
 * decryptable. Runs only if legacy localStorage keys exist; safe to call repeatedly.
 */
export async function migrateLegacyFokuspostData(): Promise<void> {
  try {
    if (typeof localStorage === 'undefined') return;
    const legacyKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LEGACY_PREFIX)) legacyKeys.push(k);
    }
    if (legacyKeys.length === 0) return;

    if (isWebCryptoAvailable()) {
      const oldDb = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(LEGACY_DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
          if (!db.objectStoreNames.contains(HTML_STORE_NAME)) db.createObjectStore(HTML_STORE_NAME);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const newDb = await openKeyDb();
      try {
        const oldKey = await idbRequest(
          oldDb.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(KEY_ID)
        );
        const newKey = await idbRequest(
          newDb.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(KEY_ID)
        );
        if (oldKey && !newKey) {
          await idbRequest(
            newDb.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(oldKey, KEY_ID)
          );
        }
        const oldHtml = oldDb.transaction(HTML_STORE_NAME, 'readonly').objectStore(HTML_STORE_NAME);
        const htmlKeys = await idbRequest(oldHtml.getAllKeys());
        const htmlValues = await idbRequest(oldHtml.getAll());
        if (htmlKeys.length > 0) {
          const store = newDb.transaction(HTML_STORE_NAME, 'readwrite').objectStore(HTML_STORE_NAME);
          htmlKeys.forEach((k, i) => store.put(htmlValues[i], k));
        }
      } finally {
        oldDb.close();
        newDb.close();
      }
      cachedKeyPromise = null;
    }

    for (const oldKey of legacyKeys) {
      const newKey = 'fokusmail_' + oldKey.slice(LEGACY_PREFIX.length);
      const value = localStorage.getItem(oldKey);
      if (value !== null && localStorage.getItem(newKey) === null) {
        localStorage.setItem(newKey, value);
      }
      localStorage.removeItem(oldKey);
    }

    if (isWebCryptoAvailable()) {
      indexedDB.deleteDatabase(LEGACY_DB_NAME);
    }
  } catch {
    /* migration is best-effort; legacy data stays untouched on failure */
  }
}

export async function wipeAllSecureData(): Promise<void> {
  cachedKeyPromise = null;
  htmlMemoryCache.clear();
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('fokusmail_')) {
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

async function deriveBackupKey(
  password: string,
  salt: Uint8Array,
  iterations = BACKUP_ITERATIONS
): Promise<CryptoKey> {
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
      iterations,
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
  if (!isBackupCryptoAvailable()) {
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
  const envelope: EncryptedBackupEnvelope = {
    format: 'fokusmail-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    kdf: 'PBKDF2-SHA256',
    iterations: BACKUP_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  };
  if (new TextEncoder().encode(JSON.stringify(envelope)).byteLength > 15_000_000) {
    throw new Error('Backup-Datei überschreitet die maximale Größe von 15 MB.');
  }
  return envelope;
}

export async function importEncryptedBackup<T>(
  rawJson: string,
  password: string
): Promise<T> {
  if (!isBackupCryptoAvailable()) {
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
  const iterations = typeof parsed.iterations === 'number' ? parsed.iterations : BACKUP_ITERATIONS;
  const key = await deriveBackupKey(password, salt, iterations);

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

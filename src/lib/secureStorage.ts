/**
 * Client-side encrypted storage using Web Crypto API (AES-256-GCM).
 * A non-extractable CryptoKey is stored inside IndexedDB so raw key bytes
 * cannot be exported by scripts. Only encrypted ciphertext + random 96-bit IV
 * is written to localStorage.
 */

import type {MailMessage} from '../types/mail';
import {BoundedHtmlCache, partitionMailCache, restoreMailCache, sameBucket, type MailCacheManifest} from './mailCachePartitions';
import {isAndroidPlatform,isAndroidNativeVault,encryptWithAndroidKeystore,decryptWithAndroidKeystore,requestNativeDeviceUnlock,deleteAndroidVaultKey} from './imapClient';

const DB_NAME = 'fokusmail_vault';
// v5 repairs databases accidentally created without stores by the v4 Android startup path.
// v6 adds a dedicated ciphertext store for growing mail and sync data.
const DB_VERSION = 6;
const STORE_NAME = 'keys';
const HTML_STORE_NAME = 'html_bodies';
const DATA_STORE_NAME = 'encrypted_data';
const KEY_ID = 'device_aes_gcm_256';
const ENC_PREFIX = 'fokusmail_enc_';
const ANDROID_VAULT_PREF = 'fokusmail_android_keystore_enabled';
export function isAndroidKeystoreEnabled(): boolean {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(ANDROID_VAULT_PREF) === 'true'; } catch { return false; }
}
const htmlMemoryCache = new BoundedHtmlCache();

interface EncryptedPayload {v:1|2;iv:string;ct:string;}
let androidAuth:Promise<void>|null=null;
async function withAndroidAuth<T>(fn:()=>Promise<T>):Promise<T>{
 try{return await fn();}catch(e){if(!(e instanceof Error)||e.message!=='AUTH_REQUIRED')throw e;
  if(!androidAuth)androidAuth=requestNativeDeviceUnlock('FokusMail-Vault entsperren','Mit Fingerabdruck oder Geräte-PIN bestätigen').then(r=>{if(!r.ok)throw new Error(r.unsupported?'DEVICE_AUTH_UNAVAILABLE':'AUTH_CANCELLED');}).finally(()=>{androidAuth=null;});
  await androidAuth;return fn();}
}
async function decryptWeb<T>(p:EncryptedPayload):Promise<T>{
 const key=await getOrCreateDeviceKey();if(!key)throw new Error('KEY_MISSING');const iv=base64ToBytes(p.iv),ct=base64ToBytes(p.ct);
 const plain=await window.crypto.subtle.decrypt({name:'AES-GCM',iv:iv.buffer as ArrayBuffer},key,ct.buffer as ArrayBuffer);
 return JSON.parse(new TextDecoder().decode(plain)) as T;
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

function openVaultDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    let blocked = false;
    req.onblocked = () => {
      blocked = true;
      reject(new Error('Der lokale Speicher ist durch eine andere App-Instanz blockiert. Bitte starte FokusMail neu.'));
    };
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(HTML_STORE_NAME)) {
        db.createObjectStore(HTML_STORE_NAME);
      }
      if (!db.objectStoreNames.contains(DATA_STORE_NAME)) {
        db.createObjectStore(DATA_STORE_NAME);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      if (blocked || !db.objectStoreNames.contains(STORE_NAME) || !db.objectStoreNames.contains(HTML_STORE_NAME) || !db.objectStoreNames.contains(DATA_STORE_NAME)) {
        db.close();
        reject(new Error('Die lokale Datenbankstruktur ist unvollständig.'));
        return;
      }
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
}

function openKeyDb(): Promise<IDBDatabase> {
  return openVaultDb(DB_NAME);
}

async function getOrCreateDeviceKey(): Promise<CryptoKey | null> {
  if (!isWebCryptoAvailable()) return null;
  if (!cachedKeyPromise) {
    cachedKeyPromise = (async () => {
      let db: IDBDatabase | undefined;
      try {
        db = await openKeyDb();
        const keyDb = db;
        const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
          const tx = keyDb.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(KEY_ID);
          req.onsuccess = () => resolve(req.result as CryptoKey | undefined);
          req.onerror = () => reject(req.error);
        });

        if (existing) return existing;

        // Non-extractable 256-bit AES-GCM key: cannot be exported as raw bytes
        const freshKey = await window.crypto.subtle.generateKey(
          {name: 'AES-GCM', length: 256},
          false,
          ['encrypt', 'decrypt']
        );

        await new Promise<void>((resolve, reject) => {
          const tx = keyDb.transaction(STORE_NAME, 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error ?? new Error('Schlüsselspeicherung abgebrochen.'));
          tx.objectStore(STORE_NAME).put(freshKey, KEY_ID);
        });
        return freshKey;
      } catch {
        return null;
      } finally {
        db?.close();
      }
    })();
  }
  const pending = cachedKeyPromise;
  const key = await pending;
  if (!key && cachedKeyPromise === pending) cachedKeyPromise = null;
  return key;
}

// The full message cache, sync baselines and outbox can grow beyond WebView's
// localStorage quota. Keep their encrypted envelopes in IndexedDB; small
// settings and credentials retain their existing storage format.
const LARGE_RECORD_KEYS = new Set([
  'messages_v2', 'server_sync_v1', 'outbox_v1', 'senders_v2', 'suggestions_v2', 'active_compose_v1',
]);
function isLargeRecord(storageKey: string): boolean {
  const logical = storageKey.slice(ENC_PREFIX.length);
  return LARGE_RECORD_KEYS.has(logical) || logical === 'messages_manifest_v1' || /^messages_chunk_v1:\d+$/.test(logical);
}
async function readCiphertext(storageKey: string): Promise<string | null> {
  if (isLargeRecord(storageKey)) {
    const db = await openKeyDb();
    try {
      const value = await idbRequest(db.transaction(DATA_STORE_NAME, 'readonly').objectStore(DATA_STORE_NAME).get(storageKey));
      if (typeof value === 'string') return value;
    } finally { db.close(); }
  }
  return localStorage.getItem(storageKey);
}
async function writeCiphertext(storageKey: string, value: string): Promise<void> {
  if (!isLargeRecord(storageKey)) {
    localStorage.setItem(storageKey, value);
    return;
  }
  const db = await openKeyDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DATA_STORE_NAME, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-Schreibfehler.'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB-Schreibvorgang abgebrochen.'));
      tx.objectStore(DATA_STORE_NAME).put(value, storageKey);
    });
  } finally { db.close(); }
  // Remove legacy ciphertext only after the new copy is committed.
  try { localStorage.removeItem(storageKey); } catch { /* IndexedDB is authoritative */ }
}
async function encryptedStorageKeys(): Promise<string[]> {
  const keys = new Set<string>();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(ENC_PREFIX)) keys.add(k);
  }
  const db = await openKeyDb();
  try {
    const stored = await idbRequest(db.transaction(DATA_STORE_NAME, 'readonly').objectStore(DATA_STORE_NAME).getAllKeys());
    for (const k of stored) {
      if (typeof k === 'string' && k.startsWith(ENC_PREFIX)) keys.add(k);
    }
  } finally { db.close(); }
  return [...keys];
}
// Serialize saves to the same logical key so a slower older encryption cannot
// overwrite a newer snapshot after asynchronous crypto/IndexedDB operations.
const pendingWrites = new Map<string, Promise<void>>();
export function saveEncrypted<T>(logicalKey: string, value: T): Promise<void> {
  return queueEncryptedWrite(logicalKey, () => saveEncryptedRecord(logicalKey, value));
}
function queueEncryptedWrite(logicalKey: string, save: () => Promise<void>): Promise<void> {
  const previous = pendingWrites.get(logicalKey) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(save);
  pendingWrites.set(logicalKey, next);
  void next.finally(() => {
    if (pendingWrites.get(logicalKey) === next) pendingWrites.delete(logicalKey);
  }).catch(() => undefined);
  return next;
}

async function saveEncryptedRecord<T>(logicalKey:string,value:T):Promise<void>{
 const storageKey=`${ENC_PREFIX}${logicalKey}`;
 if(isAndroidNativeVault()){const p=await withAndroidAuth(()=>encryptWithAndroidKeystore(logicalKey,JSON.stringify(value)));await writeCiphertext(storageKey,JSON.stringify(p));return;}
 const key=await getOrCreateDeviceKey();if(!key)throw new Error('Der verschlüsselte Speicher ist nicht verfügbar; Daten wurden nicht gespeichert.');
 try{const iv=window.crypto.getRandomValues(new Uint8Array(12));const ct=await window.crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(value)));
 await writeCiphertext(storageKey,JSON.stringify({v:1,iv:bytesToBase64(iv),ct:bytesToBase64(new Uint8Array(ct))}));}catch{throw new Error('Verschlüsselte Daten konnten nicht gespeichert werden.');}
}

export async function loadEncrypted<T>(logicalKey:string,legacyPlaintextKey?:string):Promise<T|null>{
 const storageKey=`${ENC_PREFIX}${logicalKey}`;let raw:string|null;
 try{raw=await readCiphertext(storageKey);}catch{throw new Error('Lokale verschlüsselte Daten konnten nicht gelesen werden.');}
 if(raw!==null){try{const p=JSON.parse(raw) as EncryptedPayload;if((p.v!==1&&p.v!==2)||typeof p.iv!=='string'||typeof p.ct!=='string')throw new Error('FORMAT');
  if(p.v===2){if(!isAndroidNativeVault())throw new Error('KEY_MISSING');return JSON.parse(await withAndroidAuth(()=>decryptWithAndroidKeystore(logicalKey,p.iv,p.ct))) as T;}
  const value=await decryptWeb<T>(p);if(isAndroidNativeVault()){const migrated=await withAndroidAuth(()=>encryptWithAndroidKeystore(logicalKey,JSON.stringify(value)));
   const check=await withAndroidAuth(()=>decryptWithAndroidKeystore(logicalKey,migrated.iv,migrated.ct));if(check!==JSON.stringify(value))throw new Error('KEY_INVALIDATED');await writeCiphertext(storageKey,JSON.stringify(migrated));}
  if(isLargeRecord(storageKey)&&localStorage.getItem(storageKey)!==null&&!isAndroidNativeVault()) await writeCiphertext(storageKey,raw);
  return value;
 }catch(e){if(e instanceof Error&&['AUTH_CANCELLED','DEVICE_AUTH_UNAVAILABLE','KEY_MISSING','KEY_INVALIDATED'].includes(e.message))throw e;
  throw new Error('Verschlüsselte Daten konnten nicht entschlüsselt werden. Der Originaldatensatz wurde unverändert erhalten; der Start wurde zum Schutz vor Überschreiben abgebrochen.');}}
 if(!legacyPlaintextKey)return null;const legacy=localStorage.getItem(legacyPlaintextKey);if(!legacy)return null;const value=JSON.parse(legacy) as T;await saveEncrypted(logicalKey,value);localStorage.removeItem(legacyPlaintextKey);return value;
}

const MAIL_MANIFEST = 'messages_manifest_v1';
const MAIL_LEGACY = 'messages_v2';
const chunkKey = (bucket: number) => 'messages_chunk_v1:' + bucket;
let mailPartitionState: {manifest: MailCacheManifest; buckets: Map<number, MailMessage[]>} | null = null;

/** Read the new encrypted snapshot; the old monolithic record is a migration source only. */
export async function loadEncryptedMessages(legacyPlaintextKey?: string): Promise<MailMessage[] | null> {
  const manifest = await loadEncrypted<MailCacheManifest>(MAIL_MANIFEST);
  if (!manifest) {
    mailPartitionState = null;
    return loadEncrypted<MailMessage[]>(MAIL_LEGACY, legacyPlaintextKey);
  }
  if (manifest.version !== 1 || !Array.isArray(manifest.ids) || !Array.isArray(manifest.buckets) ||
      manifest.buckets.length > 128 || manifest.buckets.some(b => !Number.isInteger(b) || b < 0 || b >= 128)) {
    throw new Error('Ungültiges Nachrichtenverzeichnis.');
  }
  const buckets = new Map<number, MailMessage[]>();
  // Bound decryption/bridge concurrency to avoid peak memory during startup.
  for (let offset = 0; offset < manifest.buckets.length; offset += 8) {
    const group = manifest.buckets.slice(offset, offset + 8);
    const entries = await Promise.all(group.map(async b => [b, await loadEncrypted<MailMessage[]>(chunkKey(b))] as const));
    for (const [b, items] of entries) {
      if (!Array.isArray(items)) throw new Error('Verschlüsselter Nachrichtenblock fehlt.');
      buckets.set(b, items);
    }
  }
  const messages = restoreMailCache(manifest, buckets);
  mailPartitionState = {manifest, buckets};
  return messages;
}

async function encryptedRecord(logicalKey: string, value: unknown): Promise<string> {
  const plain = JSON.stringify(value);
  const payload = isAndroidNativeVault()
    ? await withAndroidAuth(() => encryptWithAndroidKeystore(logicalKey, plain))
    : await encryptWebPayload(plain);
  return JSON.stringify(payload);
}

/**
 * Atomically publish changed encrypted partitions and their ordered-ID manifest.
 * No plaintext is written. On failure IndexedDB retains the previous snapshot,
 * including the legacy record on the first migration.
 */
export function saveEncryptedMessages(messages: MailMessage[]): Promise<void> {
  return queueEncryptedWrite(MAIL_MANIFEST, async () => {
    const previous = mailPartitionState;
    const buckets = partitionMailCache(messages);
    const manifest: MailCacheManifest = {version: 1, ids: messages.map(m => m.id), buckets: [...buckets.keys()].sort((a,b) => a-b)};
    const writes: Array<[string, string]> = [];
    const deletes: string[] = [];
    for (const [bucket, items] of buckets) {
      if (!sameBucket(previous?.buckets.get(bucket), items)) {
        writes.push([chunkKey(bucket), await encryptedRecord(chunkKey(bucket), items)]);
      }
    }
    for (const bucket of previous?.buckets.keys() ?? []) {
      if (!buckets.has(bucket)) deletes.push(chunkKey(bucket));
    }
    if (!previous || !sameBucket(previous.manifest.ids, manifest.ids) || !sameBucket(previous.manifest.buckets, manifest.buckets)) {
      writes.push([MAIL_MANIFEST, await encryptedRecord(MAIL_MANIFEST, manifest)]);
    }
    if (!previous) deletes.push(MAIL_LEGACY);
    if (writes.length || deletes.length) {
      const db = await openKeyDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(DATA_STORE_NAME, 'readwrite');
          const store = tx.objectStore(DATA_STORE_NAME);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Nachrichtenspeicherung fehlgeschlagen.'));
          tx.onabort = () => reject(tx.error ?? new Error('Nachrichtenspeicherung abgebrochen.'));
          for (const [key, encrypted] of writes) store.put(encrypted, ENC_PREFIX + key);
          for (const key of deletes) store.delete(ENC_PREFIX + key);
        });
      } finally {db.close();}
    }
    if (!previous) {
      try {localStorage.removeItem(ENC_PREFIX + MAIL_LEGACY);} catch { /* manifest is authoritative */ }
    }
    mailPartitionState = {manifest, buckets};
  });
}

async function encryptHtmlEntries(entries:Array<{id:string;html:string}>):Promise<Array<{id:string;record:EncryptedPayload}>>{
 const out:Array<{id:string;record:EncryptedPayload}>=[];
 for(const entry of entries){if(isAndroidNativeVault()){out.push({id:entry.id,record:await withAndroidAuth(()=>encryptWithAndroidKeystore(`html:${entry.id}`,entry.html))});continue;}
 const key=await getOrCreateDeviceKey();if(!key)throw new Error('Der verschlüsselte HTML-Speicher ist nicht verfügbar.');const iv=window.crypto.getRandomValues(new Uint8Array(12));
 const ct=await window.crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(entry.html));out.push({id:entry.id,record:{v:1,iv:bytesToBase64(iv),ct:bytesToBase64(new Uint8Array(ct))}});}
 return out;
}

function writeHtmlEntries(
  encrypted: Array<{id: string; record: EncryptedPayload}>,
  replaceAll: boolean
): Promise<void> {
  return openKeyDb().then((db) => new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(HTML_STORE_NAME, 'readwrite');
      const store = tx.objectStore(HTML_STORE_NAME);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error ?? new Error('IndexedDB-Schreibfehler.')); };
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error('IndexedDB-Transaktion abgebrochen.')); };
      if (replaceAll) store.clear();
      for (const item of encrypted) store.put(item.record, item.id);
    } catch (error) {
      db.close();
      reject(error);
    }
  }));
}

export async function saveEncryptedHtmlBatch(
  entries: Array<{id: string; html: string}>
): Promise<void> {
  if (entries.length === 0) return;
  const encrypted = await encryptHtmlEntries(entries);
  await writeHtmlEntries(encrypted, false);
  for (const entry of entries) htmlMemoryCache.set(entry.id, entry.html);
}

/** Atomically replace all HTML records; aborted transactions preserve the previous store. */
export async function replaceEncryptedHtmlBatch(
  entries: Array<{id: string; html: string}>
): Promise<void> {
  const encrypted = await encryptHtmlEntries(entries);
  await writeHtmlEntries(encrypted, true);
  htmlMemoryCache.clear();
  for (const entry of entries) htmlMemoryCache.set(entry.id, entry.html);
}

export async function loadEncryptedHtml(msgId:string):Promise<string|null>{
 const mem=htmlMemoryCache.get(msgId);if(mem!==undefined)return mem;const db=await openKeyDb();
 const p=await new Promise<EncryptedPayload|undefined>((resolve,reject)=>{const tx=db.transaction(HTML_STORE_NAME,'readonly'),r=tx.objectStore(HTML_STORE_NAME).get(msgId);r.onsuccess=()=>{db.close();resolve(r.result as EncryptedPayload|undefined);};r.onerror=()=>{db.close();reject(r.error);};});
 if(!p)return null;try{let html:string;if(p.v===2){if(!isAndroidNativeVault())throw new Error('KEY_MISSING');html=await withAndroidAuth(()=>decryptWithAndroidKeystore(`html:${msgId}`,p.iv,p.ct));}
 else{const key=await getOrCreateDeviceKey();if(!key)throw new Error('KEY_MISSING');const iv=base64ToBytes(p.iv),ct=base64ToBytes(p.ct);const plain=await window.crypto.subtle.decrypt({name:'AES-GCM',iv:iv.buffer as ArrayBuffer},key,ct.buffer as ArrayBuffer);html=new TextDecoder().decode(plain);
 if(isAndroidNativeVault()){const next=await withAndroidAuth(()=>encryptWithAndroidKeystore(`html:${msgId}`,html));await writeHtmlEntries([{id:msgId,record:next}],false);}}
 htmlMemoryCache.set(msgId,html);return html;
 }catch(e){if(e instanceof Error&&['AUTH_CANCELLED','DEVICE_AUTH_UNAVAILABLE','KEY_MISSING','KEY_INVALIDATED'].includes(e.message))throw e;throw new Error('HTML-Nachricht konnte nicht entschlüsselt werden; Original bleibt erhalten.');}
}

export async function deleteEncryptedHtmlBatch(msgIds: string[]): Promise<void> {
  if (msgIds.length === 0) return;
  if (!isWebCryptoAvailable()) throw new Error('IndexedDB ist nicht verfügbar.');
  const db = await openKeyDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(HTML_STORE_NAME, 'readwrite');
    const store = tx.objectStore(HTML_STORE_NAME);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('IndexedDB-Löschfehler.')); };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error('IndexedDB-Löschvorgang abgebrochen.')); };
    for (const id of msgIds) store.delete(id);
  });
  for (const id of msgIds) htmlMemoryCache.delete(id);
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
      const oldDb = await openVaultDb(LEGACY_DB_NAME);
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


async function encryptWebPayload(plain: string): Promise<EncryptedPayload> {
 const key=await getOrCreateDeviceKey();if(!key)throw new Error('WebCrypto-Schlüssel nicht verfügbar.');
 const iv=window.crypto.getRandomValues(new Uint8Array(12));
 const ct=await window.crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(plain));
 return {v:1,iv:bytesToBase64(iv),ct:bytesToBase64(new Uint8Array(ct))};
}

export async function setAndroidKeystoreEnabled(enabled: boolean): Promise<void> {
 // Called only from the Android settings UI; the preference is published after conversion succeeds.
 const keys=await encryptedStorageKeys();
 const oldRecords=new Map<string,string>();
 for(const k of keys){const raw=await readCiphertext(k);if(raw!==null)oldRecords.set(k,raw);}
 const db=await openKeyDb();
 const htmlSnapshot=await new Promise<{keys:IDBValidKey[];values:EncryptedPayload[]}>((resolve,reject)=>{
  const tx=db.transaction(HTML_STORE_NAME,'readonly'),s=tx.objectStore(HTML_STORE_NAME),kr=s.getAllKeys(),vr=s.getAll();
  tx.oncomplete=()=>{db.close();resolve({keys:kr.result,values:vr.result as EncryptedPayload[]});};
  tx.onerror=()=>{db.close();reject(tx.error);};tx.onabort=()=>{db.close();reject(tx.error);};
 });
 const converted:Array<{id:string;record:EncryptedPayload}>=[];
 const changed:Array<{storageKey:string;record:EncryptedPayload}>=[];
 try {
  for(const storageKey of keys){
   const raw=oldRecords.get(storageKey);if(!raw)continue;
   const p=JSON.parse(raw) as EncryptedPayload;
   const logical=storageKey.slice(ENC_PREFIX.length);
   if(enabled && p.v===1){
    const value=await decryptWeb<unknown>(p);
    const next=await withAndroidAuth(()=>encryptWithAndroidKeystore(logical,JSON.stringify(value)));
    const check=await withAndroidAuth(()=>decryptWithAndroidKeystore(logical,next.iv,next.ct));
    if(check!==JSON.stringify(value))throw new Error('Keystore-Migration: Integritätsprüfung fehlgeschlagen.');
    changed.push({storageKey,record:next});
   } else if(!enabled && p.v===2){
    const plain=await withAndroidAuth(()=>decryptWithAndroidKeystore(logical,p.iv,p.ct));
    const next=await encryptWebPayload(plain);
    const check=await decryptWeb<unknown>(next);
    if(JSON.stringify(check)!==JSON.stringify(JSON.parse(plain)))throw new Error('WebCrypto-Rückmigration: Integritätsprüfung fehlgeschlagen.');
    changed.push({storageKey,record:next});
   } else if(p.v!==1 && p.v!==2) throw new Error('Nicht unterstützte Vault-Version.');
  }
  for(let i=0;i<htmlSnapshot.keys.length;i++){
   const id=String(htmlSnapshot.keys[i]),p=htmlSnapshot.values[i];
   if(enabled && p?.v===1){
    const key=await getOrCreateDeviceKey();if(!key)throw new Error('Alter WebCrypto-Schlüssel fehlt.');
    const iv=base64ToBytes(p.iv),ct=base64ToBytes(p.ct);
    const plain=await window.crypto.subtle.decrypt({name:'AES-GCM',iv:iv.buffer as ArrayBuffer},key,ct.buffer as ArrayBuffer);
    const html=new TextDecoder().decode(plain);
    const next=await withAndroidAuth(()=>encryptWithAndroidKeystore('html:'+id,html));
    const check=await withAndroidAuth(()=>decryptWithAndroidKeystore('html:'+id,next.iv,next.ct));
    if(check!==html)throw new Error('HTML-Keystore-Migration fehlgeschlagen.');
    converted.push({id,record:next});
   } else if(!enabled && p?.v===2){
    const html=await withAndroidAuth(()=>decryptWithAndroidKeystore('html:'+id,p.iv,p.ct));
    const next=await encryptWebPayload(html);
    const key=await getOrCreateDeviceKey();if(!key)throw new Error('WebCrypto-Schlüssel fehlt.');
    const check=await decryptWeb<string>(next);
    if(check!==html)throw new Error('HTML-WebCrypto-Rückmigration fehlgeschlagen.');
    converted.push({id,record:next});
   } else if(p && p.v!==1 && p.v!==2) throw new Error('Ungültiger HTML-Vault-Datensatz.');
  }
  for(const item of changed)await writeCiphertext(item.storageKey,JSON.stringify(item.record));
  await writeHtmlEntries(converted,false);
  // Publish the mode only after every converted record has been verified and written.
  localStorage.setItem(ANDROID_VAULT_PREF,enabled?'true':'false');
  if(!enabled) {
   // Key deletion is intentionally best-effort: no ciphertext depends on it after verified rollback.
   try { await deleteAndroidVaultKey(); } catch { /* orphaned non-exportable key is harmless */ }
  }
 } catch(error) {
  for(const [key,value] of oldRecords){try{await writeCiphertext(key,value);}catch{/* preserve original error */}}
  try { await writeHtmlEntries(htmlSnapshot.keys.map((id,i)=>({id:String(id),record:htmlSnapshot.values[i]})),true); } catch {/* original error wins */}
  throw error;
 }
}

async function preservePreviouslyEnabledAndroidVault(): Promise<void> {
  // Always initialize the schema through the same upgrade-aware opener.
  // Never create a database with a bare indexedDB.open() on Android.
  const db = await openKeyDb();
  try {
    if (localStorage.getItem(ANDROID_VAULT_PREF) !== null) return;
    for (const key of await encryptedStorageKeys()) {
      const raw = await readCiphertext(key);
      if (!raw) continue;
      let payload: EncryptedPayload;
      try { payload = JSON.parse(raw) as EncryptedPayload; } catch { continue; }
      if (payload?.v === 2) {
        localStorage.setItem(ANDROID_VAULT_PREF, 'true');
        return;
      }
    }
    const records = await idbRequest(
      db.transaction(HTML_STORE_NAME, 'readonly').objectStore(HTML_STORE_NAME).getAll()
    ) as EncryptedPayload[];
    if (records.some(p => p?.v === 2)) {
      localStorage.setItem(ANDROID_VAULT_PREF, 'true');
    }
  } finally {
    db.close();
  }
}

export async function migrateAndroidVault():Promise<void>{
 if(!isAndroidPlatform())return;
 await preservePreviouslyEnabledAndroidVault();
 if(!isAndroidKeystoreEnabled())return;const keys=await encryptedStorageKeys();
 for(const storageKey of keys){const raw=await readCiphertext(storageKey);if(!raw)continue;const p=JSON.parse(raw) as EncryptedPayload;if(p.v===2)continue;if(p.v!==1)throw new Error('Nicht unterstützte Vault-Version.');
  const logical=storageKey.slice(ENC_PREFIX.length),value=await decryptWeb<unknown>(p),next=await withAndroidAuth(()=>encryptWithAndroidKeystore(logical,JSON.stringify(value)));
  const check=await withAndroidAuth(()=>decryptWithAndroidKeystore(logical,next.iv,next.ct));if(check!==JSON.stringify(value))throw new Error('Vault-Migration: Integritätsprüfung fehlgeschlagen.');await writeCiphertext(storageKey,JSON.stringify(next));}
 const db=await openKeyDb();const snap=await new Promise<{keys:IDBValidKey[];values:EncryptedPayload[]}>((resolve,reject)=>{const tx=db.transaction(HTML_STORE_NAME,'readonly'),s=tx.objectStore(HTML_STORE_NAME),kr=s.getAllKeys(),vr=s.getAll();tx.oncomplete=()=>{db.close();resolve({keys:kr.result,values:vr.result as EncryptedPayload[]});};tx.onerror=()=>{db.close();reject(tx.error);};tx.onabort=()=>{db.close();reject(tx.error);};});
 const converted:Array<{id:string;record:EncryptedPayload}>=[];for(let i=0;i<snap.keys.length;i++){const id=String(snap.keys[i]),p=snap.values[i];if(p?.v===2)continue;if(p?.v!==1)throw new Error('Ungültiger HTML-Vault-Datensatz.');
  const key=await getOrCreateDeviceKey();if(!key)throw new Error('Alter Web-Crypto-Schlüssel fehlt.');const iv=base64ToBytes(p.iv),ct=base64ToBytes(p.ct),plain=await window.crypto.subtle.decrypt({name:'AES-GCM',iv:iv.buffer as ArrayBuffer},key,ct.buffer as ArrayBuffer),html=new TextDecoder().decode(plain);
  const next=await withAndroidAuth(()=>encryptWithAndroidKeystore(`html:${id}`,html)),check=await withAndroidAuth(()=>decryptWithAndroidKeystore(`html:${id}`,next.iv,next.ct));if(check!==html)throw new Error('HTML-Migration: Integritätsprüfung fehlgeschlagen.');converted.push({id,record:next});}
 if(converted.length)await writeHtmlEntries(converted,false);
}

export async function wipeAllSecureData(): Promise<void> {
  await Promise.allSettled([...pendingWrites.values()]);
  cachedKeyPromise = null;
  mailPartitionState = null;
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
  await deleteAndroidVaultKey().catch(() => undefined);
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
  if (parsed.kdf !== undefined && parsed.kdf !== 'PBKDF2-SHA256') {
    throw new Error('Nicht unterstütztes Schlüsselableitungsverfahren im Backup.');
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

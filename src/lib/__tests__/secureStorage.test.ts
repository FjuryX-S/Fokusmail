import {beforeEach, describe, expect, it, vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import type {MailMessage} from '../../types/mail';
import {mailCacheBucket} from '../mailCachePartitions';

// Lightweight in-memory IndexedDB & localStorage fake backed by real Web Crypto (AES-256-GCM / PBKDF2)
function createFakeIndexedDB() {
  const databases = new Map<string, Map<string, Map<IDBValidKey, unknown>>>();
  const versions = new Map<string, number>();

  function makeReq<T>(run: () => T) {
    const req: {
      result?: T;
      error?: unknown;
      onsuccess: ((e: unknown) => void) | null;
      onerror: ((e: unknown) => void) | null;
    } = {onsuccess: null, onerror: null};
    queueMicrotask(() => {
      try {
        req.result = run();
        req.onsuccess?.({target: req});
      } catch (err) {
        req.error = err;
        req.onerror?.({target: req});
      }
    });
    return req;
  }

  function ensureDb(name: string) {
    let db = databases.get(name);
    if (!db) {
      db = new Map();
      databases.set(name, db);
    }
    return db;
  }

  return {
    databases,
    versions,
    open(name: string, version = versions.get(name) ?? 1) {
      const req: {
        result?: unknown;
        error?: unknown;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
      } = {onupgradeneeded: null, onsuccess: null, onerror: null};

      queueMicrotask(() => {
        const previousVersion = versions.get(name) ?? 0;
        if (version < previousVersion) {
          req.error = new DOMException('Version too low', 'VersionError');
          req.onerror?.();
          return;
        }
        const storeMap = ensureDb(name);
        const dbObj = {
          objectStoreNames: {
            contains: (s: string) => storeMap.has(s),
          },
          createObjectStore: (s: string) => {
            if (!storeMap.has(s)) storeMap.set(s, new Map());
          },
          close: () => undefined,
          transaction: (storeName: string) => {
            if (!storeMap.has(storeName)) throw new DOMException('Object store not found', 'NotFoundError');
            const map = storeMap.get(storeName)!;
            const tx: {oncomplete: (() => void) | null; onerror: (() => void) | null; objectStore: () => unknown} = {
              oncomplete: null,
              onerror: null,
              objectStore: () => ({
                get: (key: IDBValidKey) => makeReq(() => map.get(key)),
                put: (value: unknown, key: IDBValidKey) =>
                  makeReq(() => {
                    map.set(key, value);
                    queueMicrotask(() => tx.oncomplete?.());
                    return key;
                  }),
                delete: (key: IDBValidKey) =>
                  makeReq(() => {
                    map.delete(key);
                    queueMicrotask(() => tx.oncomplete?.());
                  }),
                clear: () =>
                  makeReq(() => {
                    map.clear();
                    queueMicrotask(() => tx.oncomplete?.());
                  }),
                getAllKeys: () => makeReq(() => Array.from(map.keys())),
                getAll: () => makeReq(() => {
                  queueMicrotask(() => tx.oncomplete?.());
                  return Array.from(map.values());
                }),
              }),
            };
            return tx;
          },
        };
        req.result = dbObj;
        if (version > previousVersion) {
          versions.set(name, version);
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
    deleteDatabase(name: string) {
      const req: {
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {onsuccess: null, onerror: null, onblocked: null};
      queueMicrotask(() => {
        databases.delete(name);
        versions.delete(name);
        req.onsuccess?.();
      });
      return req;
    },
  };
}

function createFakeLocalStorage() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
}

async function loadFreshModule() {
  vi.resetModules();
  return import('../secureStorage');
}

describe('secureStorage', () => {
  let fakeIdb: ReturnType<typeof createFakeIndexedDB>;
  let fakeLs: ReturnType<typeof createFakeLocalStorage>;

  beforeEach(() => {
    fakeIdb = createFakeIndexedDB();
    fakeLs = createFakeLocalStorage();
    Object.defineProperty(globalThis, 'window', {
      value: {crypto: webcrypto},
      configurable: true,
    });
    Object.defineProperty(globalThis, 'indexedDB', {
      value: fakeIdb,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeLs,
      configurable: true,
    });
  });

  it('reports encryption supported when Web Crypto and IndexedDB exist', async () => {
    const mod = await loadFreshModule();
    expect(mod.isEncryptionSupported()).toBe(true);
  });

  it('initializes the Android vault before the first account credential is saved', async () => {
    const mod = await loadFreshModule();
    const client = await import('../imapClient');
    const android = vi.spyOn(client, 'isAndroidPlatform').mockReturnValue(true);
    try {
      await mod.migrateAndroidVault();
      expect(fakeIdb.databases.get('fokusmail_vault')?.has('keys')).toBe(true);
      expect(fakeIdb.databases.get('fokusmail_vault')?.has('html_bodies')).toBe(true);
      expect(fakeLs.getItem('fokusmail_android_keystore_enabled')).toBeNull();
      expect(await client.saveAccountCredentials('acc-1', 'user@example.de', 'app-password')).toBe(true);
      expect(await client.loadAccountCredentials('acc-1')).toMatchObject({username: 'user@example.de', password: 'app-password'});
      expect(Array.from(fakeLs.store.values()).join(' ')).not.toContain('app-password');
    } finally { android.mockRestore(); }
  });

  it('repairs an empty v4 database without deleting existing stores', async () => {
    fakeIdb.databases.set('fokusmail_vault', new Map());
    fakeIdb.versions.set('fokusmail_vault', 4);
    const mod = await loadFreshModule();
    await mod.saveEncrypted('accounts', [{id: 'acc-1'}]);
    expect(fakeIdb.versions.get('fokusmail_vault')).toBe(6);
    expect(fakeIdb.databases.get('fokusmail_vault')?.has('html_bodies')).toBe(true);
    const reloaded = await loadFreshModule();
    expect(await reloaded.loadEncrypted('accounts')).toEqual([{id: 'acc-1'}]);
  });

  it('preserves the existing encryption key and ciphertext when repairing a v4 database', async () => {
    const old = await loadFreshModule();
    await old.saveEncrypted('accounts', [{id: 'existing'}]);
    const db = fakeIdb.databases.get('fokusmail_vault')!;
    const originalKey = db.get('keys')?.get('device_aes_gcm_256');
    const ciphertext = fakeLs.getItem('fokusmail_enc_accounts');
    db.delete('html_bodies');
    fakeIdb.versions.set('fokusmail_vault', 4);
    const repaired = await loadFreshModule();
    expect(await repaired.loadEncrypted('accounts')).toEqual([{id: 'existing'}]);
    expect(db.get('keys')?.get('device_aes_gcm_256')).toBe(originalKey);
    expect(fakeLs.getItem('fokusmail_enc_accounts')).toBe(ciphertext);
    expect(db.has('html_bodies')).toBe(true);
  });

  it('waits for legacy Android HTML records before deciding the vault preference', async () => {
    fakeIdb.databases.set('fokusmail_vault', new Map([
      ['html_bodies', new Map([['legacy', {v: 2, iv: 'iv', ct: 'ct'}]])],
    ]));
    fakeIdb.versions.set('fokusmail_vault', 4);
    const mod = await loadFreshModule();
    const client = await import('../imapClient');
    const android = vi.spyOn(client, 'isAndroidPlatform').mockReturnValue(true);
    try {
      await mod.migrateAndroidVault();
      expect(mod.isAndroidKeystoreEnabled()).toBe(true);
      expect(fakeIdb.databases.get('fokusmail_vault')?.get('html_bodies')?.get('legacy')).toEqual({v: 2, iv: 'iv', ct: 'ct'});
    } finally { android.mockRestore(); }
  });

  it('retries a transient database open failure instead of caching a missing key', async () => {
    const mod = await loadFreshModule();
    const open = vi.spyOn(fakeIdb, 'open').mockImplementationOnce(() => { throw new Error('temporarily unavailable'); });
    try {
      await expect(mod.saveEncrypted('accounts', [])).rejects.toThrow(/nicht verfügbar/);
      await mod.saveEncrypted('accounts', [{id: 'retry'}]);
      expect(await mod.loadEncrypted('accounts')).toEqual([{id: 'retry'}]);
    } finally { open.mockRestore(); }
  });

  it('encrypts values with AES-256-GCM and never stores plaintext in localStorage', async () => {
    const mod = await loadFreshModule();
    const secret = {token: 'super-geheim', count: 42};
    await mod.saveEncrypted('accounts', secret);

    const raw = fakeLs.getItem('fokusmail_enc_accounts');
    expect(raw).not.toBeNull();
    expect(raw).not.toContain('super-geheim');
    const envelope = JSON.parse(raw!);
    expect(envelope.v).toBe(1);
    expect(typeof envelope.iv).toBe('string');
    expect(typeof envelope.ct).toBe('string');

    const loaded = await mod.loadEncrypted<typeof secret>('accounts');
    expect(loaded).toEqual(secret);
  });

  it('stores growing mail data outside localStorage and preserves the latest encrypted snapshot', async () => {
    const mod = await loadFreshModule();
    const localSet = vi.spyOn(fakeLs, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    try {
      await Promise.all([
        mod.saveEncrypted('messages_v2', [{body: 'old'}]),
        mod.saveEncrypted('messages_v2', [{body: 'new confidential mail'}]),
        mod.saveEncrypted('server_sync_v1', {baseline: {a: 1}}),
      ]);
      const records = fakeIdb.databases.get('fokusmail_vault')?.get('encrypted_data');
      expect(records?.get('fokusmail_enc_messages_v2')).not.toContain('new confidential mail');
      expect(fakeLs.getItem('fokusmail_enc_messages_v2')).toBeNull();
      const fresh = await loadFreshModule();
      expect(await fresh.loadEncrypted('messages_v2')).toEqual([{body: 'new confidential mail'}]);
      expect(await fresh.loadEncrypted('server_sync_v1')).toEqual({baseline: {a: 1}});
    } finally { localSet.mockRestore(); }
  });

  it('migrates an existing encrypted mail cache without discarding the old key', async () => {
    const mod = await loadFreshModule();
    await mod.saveEncrypted('legacy_cache', [{body: 'existing mail'}]);
    const raw = fakeLs.getItem('fokusmail_enc_legacy_cache')!;
    fakeLs.setItem('fokusmail_enc_messages_v2', raw);
    const fresh = await loadFreshModule();
    expect(await fresh.loadEncrypted('messages_v2')).toEqual([{body: 'existing mail'}]);
    expect(fakeLs.getItem('fokusmail_enc_messages_v2')).toBeNull();
    expect(fakeIdb.databases.get('fokusmail_vault')?.get('encrypted_data')?.get('fokusmail_enc_messages_v2')).toBe(raw);
    expect(await fresh.loadEncrypted('messages_v2')).toEqual([{body: 'existing mail'}]);
  });

  it('migrates the old cache, rewrites only changed buckets, and survives reload', async () => {
    const mod = await loadFreshModule();
    const make = (id: string): MailMessage => ({
      id, accountId: 'acc', folder: 'inbox', category: 'relevant', smartCategory: 'relevant',
      fromName: 'Test', fromEmail: 'test@example.org', toEmail: 'me@example.org',
      subject: id, preview: 'Vertraulich', body: 'Vertraulich', receivedAt: '2027-01-02T00:00:00Z',
      categoryScore: 90, categoryReason: 'Test', categorySource: 'smart', isRead: false,
      isStarred: false, attachments: [],
    });
    const first = make('a');
    let nextId = 'b';
    while (mailCacheBucket(nextId) === mailCacheBucket(first.id)) nextId += 'b';
    const second = make(nextId);
    await mod.saveEncrypted('messages_v2', [first, second]);
    const old = await mod.loadEncryptedMessages();
    expect(old).toEqual([first, second]);
    await mod.saveEncryptedMessages(old!);
    const store = fakeIdb.databases.get('fokusmail_vault')!.get('encrypted_data')!;
    const firstKey = 'fokusmail_enc_messages_chunk_v1:' + mailCacheBucket(first.id);
    const secondKey = 'fokusmail_enc_messages_chunk_v1:' + mailCacheBucket(second.id);
    const manifestKey = 'fokusmail_enc_messages_manifest_v1';
    const secondCipher = store.get(secondKey);
    const firstCipher = store.get(firstKey);
    const manifestCipher = store.get(manifestKey);
    expect(store.has('fokusmail_enc_messages_v2')).toBe(false);
    expect(JSON.stringify([...store.values()])).not.toContain('Vertraulich');
    await mod.saveEncryptedMessages([{...old![0], isRead: true}, old![1]]);
    expect(store.get(firstKey)).not.toBe(firstCipher);
    expect(store.get(secondKey)).toBe(secondCipher);
    expect(store.get(manifestKey)).toBe(manifestCipher);
    const fresh = await loadFreshModule();
    const restored = await fresh.loadEncryptedMessages();
    expect(restored).toEqual([{...first, isRead: true}, second]);
    await fresh.saveEncryptedMessages([restored![1]]);
    expect(store.has(firstKey)).toBe(false);
    expect(await (await loadFreshModule()).loadEncryptedMessages()).toEqual([second]);
    store.delete(secondKey);
    await expect((await loadFreshModule()).loadEncryptedMessages()).rejects.toThrow(/fehlt/);
  });

  it('migrates a legacy plaintext key into encrypted storage and deletes plaintext', async () => {
    const mod = await loadFreshModule();
    fakeLs.setItem('legacy_key', JSON.stringify({hello: 'welt'}));

    const loaded = await mod.loadEncrypted<{hello: string}>('settings', 'legacy_key');
    expect(loaded).toEqual({hello: 'welt'});
    expect(fakeLs.getItem('legacy_key')).toBeNull();
    expect(fakeLs.getItem('fokusmail_enc_settings')).not.toBeNull();
  });

  it('preserves corrupted ciphertext after a failed decrypt', async () => {
    const mod = await loadFreshModule();
    fakeLs.setItem('fokusmail_enc_broken', JSON.stringify({v: 1, iv: 'AAAA', ct: 'BBBB'}));

    await expect(mod.loadEncrypted('broken')).rejects.toThrow(/Originaldatensatz wurde unverändert erhalten/);
    expect(fakeLs.getItem('fokusmail_enc_broken')).toBe(JSON.stringify({v: 1, iv: 'AAAA', ct: 'BBBB'}));
  });


  it('keeps legacy plaintext when encrypted migration cannot be persisted', async () => {
    const mod = await loadFreshModule();
    fakeLs.setItem('legacy_key', JSON.stringify({hello: 'welt'}));
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    await expect(mod.loadEncrypted('settings', 'legacy_key')).rejects.toThrow(/nicht gespeichert/);
    expect(fakeLs.getItem('legacy_key')).toBe(JSON.stringify({hello: 'welt'}));
  });

  it('stores, reads from IndexedDB after cache wipe, and deletes encrypted HTML bodies', async () => {
    const mod = await loadFreshModule();
    await mod.saveEncryptedHtmlBatch([
      {id: 'm1', html: '<h1>Bestellung 1</h1>'},
      {id: 'm2', html: '<p>Bestellung 2</p>'},
    ]);

    expect(await mod.loadEncryptedHtml('m1')).toBe('<h1>Bestellung 1</h1>');

    // Fresh module instance clears htmlMemoryCache and reads straight from IndexedDB
    const mod2 = await loadFreshModule();
    expect(await mod2.loadEncryptedHtml('m2')).toBe('<p>Bestellung 2</p>');

    await mod2.deleteEncryptedHtmlBatch(['m1']);
    expect(await mod2.loadEncryptedHtml('m1')).toBeNull();
    expect(await mod2.loadEncryptedHtml('m2')).toBe('<p>Bestellung 2</p>');
  });


  it('reports encrypted storage write failures instead of silently succeeding', async () => {
    const mod = await loadFreshModule();
    vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    await expect(mod.saveEncrypted('accounts', {secret: true})).rejects.toThrow(/nicht gespeichert/);
  });

  it('atomically replaces all HTML bodies during restore', async () => {
    const mod = await loadFreshModule();
    await mod.saveEncryptedHtmlBatch([{id: 'old', html: '<p>alt</p>'}]);
    await mod.replaceEncryptedHtmlBatch([{id: 'new', html: '<p>neu</p>'}]);
    const fresh = await loadFreshModule();
    expect(await fresh.loadEncryptedHtml('old')).toBeNull();
    expect(await fresh.loadEncryptedHtml('new')).toBe('<p>neu</p>');
  });

  it('migrates legacy fokuspost_* localStorage keys and removes the old prefix', async () => {
    const mod = await loadFreshModule();
    fakeLs.setItem('fokuspost_enc_demo', JSON.stringify({v: 1, iv: 'abc', ct: 'def'}));

    await mod.migrateLegacyFokuspostData();
    expect(fakeLs.getItem('fokuspost_enc_demo')).toBeNull();
    expect(fakeLs.getItem('fokusmail_enc_demo')).toBe(JSON.stringify({v: 1, iv: 'abc', ct: 'def'}));
  });

  it('wipes all fokusmail_* localStorage keys and deletes the vault database', async () => {
    const mod = await loadFreshModule();
    await mod.saveEncrypted('profile', {name: 'Anna'});
    fakeLs.setItem('unrelated_key', 'keep');

    await mod.wipeAllSecureData();
    expect(fakeLs.getItem('fokusmail_enc_profile')).toBeNull();
    expect(fakeLs.getItem('unrelated_key')).toBe('keep');
    expect(fakeIdb.databases.has('fokusmail_vault')).toBe(false);
  });

  it('does not write plaintext or throw when Web Crypto is unavailable', async () => {
    Object.defineProperty(globalThis, 'window', {value: {}, configurable: true});
    const mod = await loadFreshModule();
    expect(mod.isEncryptionSupported()).toBe(false);
    await expect(mod.saveEncrypted('accounts', {pw: 'geheim'})).rejects.toThrow(/nicht verfügbar/);
    expect(fakeLs.length).toBe(0);
    expect(await mod.loadEncrypted('accounts')).toBeNull();
    await expect(mod.exportEncryptedBackup({}, '12345678')).rejects.toThrow();
    await expect(mod.importEncryptedBackup('{}', '12345678')).rejects.toThrow();
  });

  it('exports and imports encrypted backup envelopes (including legacy fokuspost-backup)', async () => {
    const mod = await loadFreshModule();
    const payload = {
      accounts: [{email: 'test@example.de'}],
      rules: [],
      outbox: [{id: 'outbox-1', status: 'uncertain', attempts: 1}],
      htmlBodies: [{id: 'imap-acc1-INBOX-42', html: '<p>gesicherter Inhalt</p>'}],
    };
    const envelope = await mod.exportEncryptedBackup(payload, 'StarkesPasswort1!');

    expect(envelope.format).toBe('fokusmail-backup');
    expect(envelope.kdf).toBe('PBKDF2-SHA256');
    expect(envelope.iterations).toBe(310_000);

    const restored = await mod.importEncryptedBackup<typeof payload>(
      JSON.stringify(envelope),
      'StarkesPasswort1!'
    );
    expect(restored).toEqual(payload);

    // Backwards compatibility with legacy backup format marker
    const legacy = {...envelope, format: 'fokuspost-backup' as const};
    expect(await mod.importEncryptedBackup(JSON.stringify(legacy), 'StarkesPasswort1!')).toEqual(payload);

    // Wrong password must fail
    await expect(
      mod.importEncryptedBackup(JSON.stringify(envelope), 'FalschesPasswort!')
    ).rejects.toThrow(/Falsches Passwort/);
  });

  it('rejects unsupported backup KDF metadata but accepts legacy envelopes without the KDF field', async () => {
    const mod = await loadFreshModule();
    const envelope = await mod.exportEncryptedBackup({ok: true}, 'StarkesPasswort1!');
    const unsupported = {...envelope, kdf: 'scrypt' as never};
    await expect(
      mod.importEncryptedBackup(JSON.stringify(unsupported), 'StarkesPasswort1!')
    ).rejects.toThrow(/Schlüsselableitungsverfahren/);

    const legacy = {...envelope, kdf: undefined};
    expect(
      await mod.importEncryptedBackup(JSON.stringify(legacy), 'StarkesPasswort1!')
    ).toEqual({ok: true});
  });

  it('rejects short passwords, invalid backup metadata, oversized files, and bad iterations', async () => {
    const mod = await loadFreshModule();
    await expect(mod.exportEncryptedBackup({}, 'kurz')).rejects.toThrow(/mindestens 8/);
    await expect(mod.importEncryptedBackup('x'.repeat(15_000_001), '12345678')).rejects.toThrow(/Größe/);
    await expect(
      mod.importEncryptedBackup(JSON.stringify({format: 'anderes', version: 1}), '12345678')
    ).rejects.toThrow(/Ungültige/);
    await expect(
      mod.importEncryptedBackup(
        JSON.stringify({
          format: 'fokusmail-backup',
          version: 1,
          iterations: 500,
          salt: 'AAAA',
          iv: 'BBBB',
          ct: 'CCCC',
        }),
        '12345678'
      )
    ).rejects.toThrow(/Verschlüsselungsparameter/);
    await expect(
      mod.importEncryptedBackup(
        JSON.stringify({
          format: 'fokusmail-backup',
          version: 1,
          salt: btoa('short'),
          iv: btoa('short'),
          ct: btoa('short'),
        }),
        '12345678'
      )
    ).rejects.toThrow(/Beschädigte/);
  });
});

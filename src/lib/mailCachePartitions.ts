/** Stable encrypted-cache partitions. Only changed partitions need rewriting. */
export const MAIL_CACHE_PARTITIONS = 128;
export interface MailCacheManifest {
  version: 1;
  ids: string[];
  buckets: number[];
}
export function mailCacheBucket(id: string): number {
  // FNV-1a, followed by mixing to spread sequential IMAP UIDs.
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return ((hash ^ (hash >>> 16)) >>> 0) % MAIL_CACHE_PARTITIONS;
}
export function partitionMailCache<T extends {id: string}>(items: readonly T[]): Map<number, T[]> {
  const result = new Map<number, T[]>();
  const seen = new Set<string>();
  for (const item of items) {
    if (typeof item.id !== 'string' || !item.id || seen.has(item.id)) throw new Error('Ungültige oder doppelte Nachrichten-ID im lokalen Speicher.');
    seen.add(item.id);
    const key = mailCacheBucket(item.id);
    const bucket = result.get(key);
    if (bucket) bucket.push(item); else result.set(key, [item]);
  }
  return result;
}
export function sameBucket<T>(old: readonly T[] | undefined, next: readonly T[]): boolean {
  return old !== undefined && old.length === next.length && old.every((item, index) => item === next[index]);
}
export function restoreMailCache<T extends {id: string}>(manifest: MailCacheManifest, buckets: Map<number, T[]>): T[] {
  if (manifest.version !== 1 || !Array.isArray(manifest.ids) || !Array.isArray(manifest.buckets)) throw new Error('Ungültiges Nachrichtenverzeichnis.');
  if (new Set(manifest.buckets).size !== manifest.buckets.length || manifest.buckets.length !== buckets.size) throw new Error('Unvollständiger Nachrichtenspeicher.');
  const byId = new Map<string, T>();
  for (const key of manifest.buckets) {
    if (!Number.isInteger(key) || key < 0 || key >= MAIL_CACHE_PARTITIONS) throw new Error('Ungültiger Nachrichtenblock.');
    const items = buckets.get(key);
    if (!Array.isArray(items)) throw new Error('Nachrichtenblock fehlt.');
    for (const item of items) {
      if (typeof item?.id !== 'string' || mailCacheBucket(item.id) !== key || byId.has(item.id)) throw new Error('Ungültiger Nachrichtenblock.');
      byId.set(item.id, item);
    }
  }
  if (byId.size !== manifest.ids.length || new Set(manifest.ids).size !== manifest.ids.length) throw new Error('Unvollständiger Nachrichtenbestand.');
  return manifest.ids.map(id => {
    const item = byId.get(id);
    if (!item) throw new Error('Nachricht fehlt im lokalen Speicher.');
    return item;
  });
}

/** LRU for decoded HTML. Eviction never deletes the persistent encrypted copy. */
export class BoundedHtmlCache {
  private entries = new Map<string, string>();
  private bytes = 0;
  constructor(private readonly maxBytes = 8 * 1024 * 1024, private readonly maxEntries = 48) {}
  get(id: string): string | undefined {
    const value = this.entries.get(id);
    if (value !== undefined) {this.entries.delete(id); this.entries.set(id, value);}
    return value;
  }
  set(id: string, value: string): void {
    this.delete(id);
    const size = value.length * 2;
    if (size > this.maxBytes || this.maxEntries < 1) return;
    this.entries.set(id, value);
    this.bytes += size;
    while (this.bytes > this.maxBytes || this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.delete(oldest.value);
    }
  }
  delete(id: string): void {
    const old = this.entries.get(id);
    if (old !== undefined) {this.bytes -= old.length * 2; this.entries.delete(id);}
  }
  clear(): void {this.entries.clear(); this.bytes = 0;}
}

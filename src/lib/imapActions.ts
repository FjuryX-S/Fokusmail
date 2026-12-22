/**
 * Write-back of local changes to the IMAP server.
 *
 * Pure helpers shared by the web server (server.ts), the client and the tests.
 * The native Android plugin implements the same command sequence in Java.
 */

export const SAFE_IMAP_KEYWORD_REGEX = /^\$?[A-Za-z0-9._-]{1,64}$/;

/** Sanitizes an untrusted array of IMAP keywords, keeping only safe RFC 3501 atom tokens. */
export function sanitizeKeywordList(raw: unknown, maxCount = 12): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!SAFE_IMAP_KEYWORD_REGEX.test(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxCount) break;
  }
  return out;
}

export const MAX_SYNC_FLAG_UIDS = 500;

/** Sanitizes an untrusted array of IMAP UIDs, keeping only strictly numeric 1-10 digit tokens. */
export function sanitizeUidList(raw: unknown, maxCount = MAX_SYNC_FLAG_UIDS): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!/^\d{1,10}$/.test(trimmed)) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxCount) break;
  }
  return out;
}

export const MAX_OUTGOING_ATTACHMENTS = 10;
export const MAX_SINGLE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const SAFE_MIME_TYPE_REGEX = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/i;

export interface OutgoingAttachmentPayload {
  name: string;
  mimeType: string;
  contentBase64: string;
}

/** Sanitizes a user search string for safe IMAP UID SEARCH queries (no control chars/injection). */
export function sanitizeSearchQuery(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\r\n\0-\x1f\x7f"\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 2 || cleaned.length > 120) return null;
  return cleaned;
}

/** Validates untrusted outgoing attachments for SMTP multipart/mixed sending. */
export function sanitizeOutgoingAttachments(raw: unknown): OutgoingAttachmentPayload[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  if (raw.length === 0) return [];
  if (raw.length > MAX_OUTGOING_ATTACHMENTS) return null;

  const out: OutgoingAttachmentPayload[] = [];
  let totalBytes = 0;

  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const o = item as Record<string, unknown>;
    if (typeof o.name !== 'string' || typeof o.contentBase64 !== 'string') return null;
    const baseName = o.name.split(/[\\/]/).pop() ?? '';
    const safeName = baseName.replace(/[\r\n\0-\x1f\x7f"<>|:*?]/g, '_').trim();
    if (!safeName || safeName.length > 140) return null;

    const rawMime = typeof o.mimeType === 'string' ? o.mimeType.trim().toLowerCase() : '';
    const safeMime = SAFE_MIME_TYPE_REGEX.test(rawMime) ? rawMime : 'application/octet-stream';

    const cleanB64 = o.contentBase64.replace(/\s+/g, '');
    if (!cleanB64 || !/^[A-Za-z0-9+/=]+$/.test(cleanB64)) return null;
    const approxBytes = Math.floor((cleanB64.length * 3) / 4);
    if (approxBytes > MAX_SINGLE_ATTACHMENT_BYTES) return null;
    totalBytes += approxBytes;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) return null;

    out.push({name: safeName, mimeType: safeMime, contentBase64: cleanB64});
  }
  return out;
}

export type ServerAction =
  | {
      op: 'flags';
      uid: string;
      seen?: boolean;
      flagged?: boolean;
      addKeywords?: string[];
      removeKeywords?: string[];
    }
  | {op: 'move'; uid: string; dest: string}
  | {op: 'delete'; uid: string};

export interface ServerActionResult {
  uid: string;
  ok: boolean;
  /** Present after a move when the server reported the new UID (COPYUID). */
  newUid?: string;
  /** 'NOT_FOUND' = message no longer exists there (do not retry). */
  code?: 'OK' | 'NOT_FOUND' | 'FAILED';
}

export const MAX_ACTIONS_PER_REQUEST = 200;
const CONTROL_CHARS = /[\r\n\0\x01-\x1f\x7f]/;

export function isValidMailboxPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    !CONTROL_CHARS.test(value)
  );
}

/** Validates untrusted input; returns null if anything is malformed. */
export function sanitizeActions(raw: unknown): ServerAction[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ACTIONS_PER_REQUEST) {
    return null;
  }
  const out: ServerAction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const a = item as Record<string, unknown>;
    if (typeof a.uid !== 'string' || !/^\d{1,10}$/.test(a.uid)) return null;
    if (a.op === 'flags') {
      const seen = typeof a.seen === 'boolean' ? a.seen : undefined;
      const flagged = typeof a.flagged === 'boolean' ? a.flagged : undefined;
      const addKeywords = sanitizeKeywordList(a.addKeywords);
      const removeKeywords = sanitizeKeywordList(a.removeKeywords);
      if (
        seen === undefined &&
        flagged === undefined &&
        addKeywords.length === 0 &&
        removeKeywords.length === 0
      ) {
        return null;
      }
      out.push({
        op: 'flags',
        uid: a.uid,
        ...(seen !== undefined ? {seen} : {}),
        ...(flagged !== undefined ? {flagged} : {}),
        ...(addKeywords.length > 0 ? {addKeywords} : {}),
        ...(removeKeywords.length > 0 ? {removeKeywords} : {}),
      });
    } else if (a.op === 'move') {
      if (!isValidMailboxPath(a.dest)) return null;
      out.push({op: 'move', uid: a.uid, dest: a.dest});
    } else if (a.op === 'delete') {
      out.push({op: 'delete', uid: a.uid});
    } else {
      return null;
    }
  }
  return out;
}

export function quoteImap(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export interface ImapCaps {
  move: boolean;
  uidplus: boolean;
}

export function parseCapabilities(line: string): ImapCaps {
  const upper = line.toUpperCase();
  return {
    move: /\bMOVE\b/.test(upper),
    uidplus: /\bUIDPLUS\b/.test(upper),
  };
}

/** Commands (without tag) that perform one action in the already selected mailbox. */
export function buildActionCommands(action: ServerAction, caps: ImapCaps): string[] {
  switch (action.op) {
    case 'flags': {
      const cmds: string[] = [];
      if (action.seen !== undefined) {
        cmds.push(`UID STORE ${action.uid} ${action.seen ? '+' : '-'}FLAGS.SILENT (\\Seen)`);
      }
      if (action.flagged !== undefined) {
        cmds.push(`UID STORE ${action.uid} ${action.flagged ? '+' : '-'}FLAGS.SILENT (\\Flagged)`);
      }
      const addKw = sanitizeKeywordList(action.addKeywords);
      if (addKw.length > 0) {
        cmds.push(`UID STORE ${action.uid} +FLAGS.SILENT (${addKw.join(' ')})`);
      }
      const removeKw = sanitizeKeywordList(action.removeKeywords);
      if (removeKw.length > 0) {
        cmds.push(`UID STORE ${action.uid} -FLAGS.SILENT (${removeKw.join(' ')})`);
      }
      return cmds;
    }
    case 'move': {
      if (caps.move) return [`UID MOVE ${action.uid} ${quoteImap(action.dest)}`];
      const cmds = [
        `UID COPY ${action.uid} ${quoteImap(action.dest)}`,
        `UID STORE ${action.uid} +FLAGS.SILENT (\\Deleted)`,
      ];
      // Without UIDPLUS a plain EXPUNGE would also remove other users' \\Deleted mails -> skip it.
      if (caps.uidplus) cmds.push(`UID EXPUNGE ${action.uid}`);
      return cmds;
    }
    case 'delete': {
      const cmds = [`UID STORE ${action.uid} +FLAGS.SILENT (\\Deleted)`];
      // Without UIDPLUS a plain EXPUNGE would also remove other users' \\Deleted mails -> skip it.
      if (caps.uidplus) cmds.push(`UID EXPUNGE ${action.uid}`);
      return cmds;
    }
    default:
      return [];
  }
}

/** Extracts the new UID from `[COPYUID <validity> <src> <dst>]` (single-message case). */
export function parseCopyUid(line: string): string | undefined {
  const m = /\[COPYUID\s+\d+\s+\d+\s+(\d+)\]/i.exec(line);
  return m ? m[1] : undefined;
}

/** True for server answers that mean "this message does not exist (any more)". */
export function looksLikeNotFound(line: string): boolean {
  return /\b(NONEXISTENT|no such message|not found|invalid messageset|no matching messages)\b/i.test(line);
}

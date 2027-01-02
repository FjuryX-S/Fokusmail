/**
 * Zentraler Mail-Transportadapter und MIME-Parser für FokusMail.
 *
 * Routet IMAP-/SMTP-Operationen zur Laufzeit automatisch über das native Capacitor-Plugin
 * (`FokusMailNativePlugin.java` auf Android) oder über die lokalen HTTP-Endpunkte (`server.ts`
 * im Web und unter Linux Desktop). Enthält außerdem die vollständige Dekodierung von
 * RFC-2047-Headern, Multipart-Körpern, Base64, Quoted-Printable und Zeichenkodierungen.
 */
import {Capacitor, registerPlugin} from '@capacitor/core';
import {isEncryptionSupported, loadEncrypted, saveEncrypted} from './secureStorage';
import type {ListedMailbox} from './mailboxes';
import {
  normalizeMessageId,
  parseListUnsubscribeHeader,
  parseReferencesHeader,
} from './mailStandards';

const CREDS_VAULT_KEY = 'creds_v1';

interface FokusMailNativeRawItem {
  uid: string;
  isRead: boolean;
  isStarred?: boolean;
  keywords?: string[];
  rawHeaders: string;
  rawBody: string;
  truncated?: boolean;
  rawSizeBytes?: number;
}

interface FokusMailNativeFolder {
  path: string;
  delimiter?: string | null;
  attributes?: string[];
}

interface FokusMailNativeResult {
  ok: boolean;
  code: string;
  message: string;
  folders?: FokusMailNativeFolder[];
  uidValidity?: string;
  inboxTotal?: number;
  inboxUnseen?: number;
  totalUids?: number;
  hasMore?: boolean;
  nextOffset?: number;
  items?: FokusMailNativeRawItem[];
}

interface FokusMailNativeAPI {
  verifyImap(options: {
    host: string;
    port: number;
    username: string;
    password: string;
  }): Promise<FokusMailNativeResult>;
  verifySmtp(options: {
    host: string;
    port: number;
    username: string;
    password: string;
  }): Promise<FokusMailNativeResult>;
  listFolders(options: {
    host: string;
    port: number;
    username: string;
    password: string;
  }): Promise<FokusMailNativeResult>;
  createFolder(options: {
    host: string;
    port: number;
    username: string;
    password: string;
    mailbox: string;
  }): Promise<FokusMailNativeResult & {alreadyExists?: boolean}>;
  applyActions(options: {
    host: string;
    port: number;
    username: string;
    password: string;
    mailbox: string;
    actions: ServerAction[];
  }): Promise<FokusMailNativeResult & {results?: unknown}>;
  syncFlags(options: {
    host: string;
    port: number;
    username: string;
    password: string;
    mailbox: string;
    uids: string[];
  }): Promise<FokusMailNativeResult & {complete?: boolean; states?: unknown}>;
  fetchInbox(options: {
    host: string;
    port: number;
    username: string;
    password: string;
    limit?: number;
    offset?: number;
    mailbox?: string;
    bodyBytes?: number;
    excludeUids?: string[];
    afterUid?: number;
    expectedUidValidity?: string;
  }): Promise<FokusMailNativeResult>;
  sendMail(options: {
    host: string;
    port: number;
    username: string;
    password: string;
    fromEmail: string;
    fromName: string;
    toEmail: string;
    cc?: string;
    bcc?: string;
    replyTo?: string;
    inReplyTo?: string;
    references?: string[];
    autoSubmitted?: boolean;
    subject: string;
    body: string;
    bodyHtml?: string;
    attachments?: Array<{name: string; mimeType: string; contentBase64: string}>;
  }): Promise<FokusMailNativeResult>;
  fetchMessage(options: {
    host: string;
    port: number;
    username: string;
    password: string;
    mailbox: string;
    uid: string;
  }): Promise<FokusMailNativeResult & {item?: FokusMailNativeRawItem}>;
  searchMailbox(options: {
    host: string;
    port: number;
    username: string;
    password: string;
    mailbox: string;
    query: string;
    limit?: number;
  }): Promise<FokusMailNativeResult & {totalMatches?: number}>;
  configureBackgroundSync(options: {
    enabled: boolean;
    intervalMinutes: number;
    showPreview?: boolean;
    notificationScope?: 'all' | 'relevant' | 'priority_only' | 'off';
    classificationPolicy?: string;
    quietHoursEnabled?: boolean;
    quietHoursStart?: string;
    quietHoursEnd?: string;
    accounts: Array<{
      id: string;
      displayName: string;
      host: string;
      port: number;
      username: string;
      password: string;
      keywordMode?: 'fokusmail' | 'thunderbird' | 'off';
    }>;
  }): Promise<FokusMailNativeResult>;
  consumeNotificationTarget(): Promise<{accountId?: string; uid?: string}>;
  consumeIncomingIntent(): Promise<{
    type?: 'mailto' | 'share' | '';
    url?: string;
    subject?: string;
    body?: string;
    attachments?: Array<{name: string; mimeType: string; sizeBytes: number; contentBase64: string}>;
  }>;
  requestDeviceUnlock(options: {title?: string; subtitle?: string}): Promise<{ok: boolean; unsupported?: boolean}>;
  encryptVaultRecord(options: {logicalKey:string;plaintext:string}): Promise<{ok:boolean;code?:string;v?:number;iv?:string;ct?:string}>;
  decryptVaultRecord(options: {logicalKey:string;iv:string;ct:string}): Promise<{ok:boolean;code?:string;plaintext?:string}>;
  deleteVaultKey(): Promise<void>;
  setSystemBarTheme(options: {isDark: boolean}): Promise<void>;
  getSystemPermissionsStatus(): Promise<{
    notifications: 'granted' | 'denied' | 'default';
    ignoringBatteryOptimizations: boolean;
    apiLevel: number;
  }>;
  openNotificationSettings(): Promise<void>;
  openBatterySettings(): Promise<void>;
}

import type {ServerAction, ServerActionResult} from './imapActions';

const FokusMailNative = registerPlugin<FokusMailNativeAPI>('FokusMailNative');

export async function setNativeSystemBarTheme(isDark: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await FokusMailNative.setSystemBarTheme({isDark});
  } catch {
    // Ignore on older builds without native helper
  }
}

export async function getNativeSystemPermissionsStatus(): Promise<{
  notifications: 'granted' | 'denied' | 'default';
  ignoringBatteryOptimizations: boolean;
  apiLevel: number;
} | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    return await FokusMailNative.getSystemPermissionsStatus();
  } catch {
    return null;
  }
}

export async function openNativeNotificationSettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await FokusMailNative.openNotificationSettings();
  } catch {
    // Ignore on older builds without native helper
  }
}

export async function openNativeBatterySettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await FokusMailNative.openBatterySettings();
  } catch {
    // Ignore on older builds without native helper
  }
}

export interface StoredAccountCredential {
  username: string;
  password: string;
  updatedAt: string;
}

type CredentialsMap = Record<string, StoredAccountCredential>;

export interface ImapVerifyRequest {
  imapHost: string;
  imapPort: number;
  username: string;
  password: string;
}

export interface ImapVerifyResponse {
  ok: boolean;
  status: 'verified' | 'auth_failed' | 'server_error' | 'offline_no_server';
  message: string;
  inboxTotal?: number;
  inboxUnseen?: number;
}

export interface SmtpVerifyRequest {
  smtpHost: string;
  smtpPort: number;
  username: string;
  password: string;
}

export interface ParsedMailAttachment {
  partIndex: number;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sizeLabel: string;
  contentBase64?: string;
}

export interface ParsedIncomingMail {
  uid: string;
  fromName: string;
  fromEmail: string;
  toEmail: string;
  cc?: string;
  subject: string;
  body: string;
  bodyHtml?: string;
  receivedAt: string;
  isRead: boolean;
  isStarred?: boolean;
  keywords?: string[];
  hasUnsubscribeHeader: boolean;
  listUnsubscribeUrl?: string;
  listUnsubscribeMailto?: string;
  listUnsubscribePost?: boolean;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  rawHeaders?: string;
  hasExternalImages: boolean;
  attachments?: ParsedMailAttachment[];
  bodyTruncated?: boolean;
  rawSizeBytes?: number;
}

export interface FetchInboxResponse {
  ok: boolean;
  status: 'ok' | 'auth_failed' | 'server_error' | 'offline_no_server';
  message: string;
  inboxTotal?: number;
  uidValidity?: string;
  totalUids?: number;
  hasMore?: boolean;
  nextOffset?: number;
  messages: ParsedIncomingMail[];
}

export interface SendMailAttachment {
  name: string;
  mimeType: string;
  contentBase64: string;
}

export interface SendMailRequest {
  smtpHost: string;
  smtpPort: number;
  username: string;
  password: string;
  fromEmail: string;
  fromName: string;
  toEmail: string;
  cc?: string;
  bcc?: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string[];
  autoSubmitted?: boolean;
  subject: string;
  body: string;
  bodyHtml?: string;
  attachments?: SendMailAttachment[];
}

export interface SendMailResponse {
  ok: boolean;
  status: 'sent' | 'auth_failed' | 'server_error' | 'offline_no_server' | 'delivery_unknown';
  message: string;
}

function mapNativeStatus(code?: string): 'auth_failed' | 'server_error' {
  return code === 'AUTH_FAILED' ? 'auth_failed' : 'server_error';
}

function mapNativeSendStatus(code?: string): 'auth_failed' | 'server_error' | 'delivery_unknown' {
  if (code === 'DELIVERY_UNKNOWN') return 'delivery_unknown';
  return mapNativeStatus(code);
}

function decodeBase64Bytes(b64: string, charset: string): string {
  try {
    const clean = b64.replace(/\s+/g, '').replace(/[^a-zA-Z0-9+/=]/g, '');
    const usableLen = clean.length - (clean.length % 4);
    if (usableLen === 0) return '';
    const binary = atob(clean.slice(0, usableLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const label = normalizeCharset(charset);
    return new TextDecoder(label, {fatal: false}).decode(bytes);
  } catch {
    return b64;
  }
}

function decodeQuotedPrintableBytes(qp: string, charset: string): string {
  const unfolded = qp.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i += 1) {
    const ch = unfolded[i];
    if (ch === '=' && i + 2 < unfolded.length) {
      const hex = unfolded.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    bytes.push(unfolded.charCodeAt(i) & 0xff);
  }
  try {
    return new TextDecoder(normalizeCharset(charset), {fatal: false}).decode(
      new Uint8Array(bytes)
    );
  } catch {
    return unfolded;
  }
}

function normalizeCharset(charset: string): string {
  const c = charset.trim().toLowerCase();
  if (c === 'utf8' || c === 'utf-8') return 'utf-8';
  if (c === 'iso-8859-1' || c === 'latin1' || c === 'latin-1') return 'iso-8859-1';
  if (c === 'iso-8859-15' || c === 'latin9') return 'iso-8859-15';
  if (c === 'windows-1252' || c === 'cp1252') return 'windows-1252';
  return 'utf-8';
}

/**
 * Decodes RFC 2047 encoded header words (e.g. =?UTF-8?Q?...?= / =?UTF-8?B?...?=).
 */
export function decodeMimeWords(input: string): string {
  if (!input) return '';
  // Collapse whitespace between adjacent encoded-words per RFC 2047 §6.2
  const collapsed = input.replace(/(\?=)\s+(=\?)/g, '$1$2');
  return collapsed.replace(
    /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g,
    (_match, charset: string, enc: string, text: string) => {
      if (enc.toUpperCase() === 'B') {
        return decodeBase64Bytes(text, charset);
      }
      return decodeQuotedPrintableBytes(text.replace(/_/g, ' '), charset);
    }
  );
}

const HTML_NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  euro: '€',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  bdquo: '„',
  laquo: '«',
  raquo: '»',
  bull: '•',
  middot: '·',
};

/**
 * Safely converts an HTML mail part to plain text without ever injecting raw HTML.
 */
function stripHtmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => HTML_NAMED_ENTITIES[name] ?? full)
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#(\d+);/g, (_m, n: string) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function parseAddressHeader(raw: string): {name: string; email: string} {
  const decoded = decodeMimeWords(raw).trim();
  const angle = /^(.*?)\s*<([^<>]+)>$/.exec(decoded);
  if (angle) {
    const email = angle[2].trim();
    const name = angle[1].replace(/^["']|["']$/g, '').trim() || email.split('@')[0];
    return {name, email};
  }
  const cleanEmail = decoded.replace(/^["']|["']$/g, '').trim();
  return {
    name: cleanEmail.includes('@') ? cleanEmail.split('@')[0] : cleanEmail || 'Unbekannt',
    email: cleanEmail,
  };
}

function unfoldHeaders(rawHeaders: string): Map<string, string> {
  const map = new Map<string, string>();
  const unfolded = rawHeaders.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (!map.has(key)) map.set(key, value);
  }
  return map;
}

function parseContentTypeHeader(raw: string): {
  mimeType: string;
  boundary?: string;
  charset: string;
} {
  if (!raw) return {mimeType: 'text/plain', charset: 'utf-8'};
  const mimeMatch = /^\s*([a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+)/i.exec(raw);
  const mimeType = mimeMatch ? mimeMatch[1].toLowerCase() : 'text/plain';
  const boundaryMatch = /boundary\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s\r\n]+))/i.exec(raw);
  const boundary = boundaryMatch
    ? (boundaryMatch[1] || boundaryMatch[2] || boundaryMatch[3] || '').trim()
    : undefined;
  const charsetMatch = /charset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s\r\n]+))/i.exec(raw);
  const charset = charsetMatch
    ? (charsetMatch[1] || charsetMatch[2] || charsetMatch[3] || 'utf-8').trim()
    : 'utf-8';
  return {mimeType, boundary, charset};
}

function decodePartBody(raw: string, transferEncoding: string, charset: string): string {
  const enc = transferEncoding.trim().toLowerCase();
  if (enc.includes('base64')) {
    return decodeBase64Bytes(raw, charset);
  }
  if (enc.includes('quoted-printable')) {
    return decodeQuotedPrintableBytes(raw, charset);
  }
  return raw;
}

function stripDangerousTagsForStorage(html: string): string {
  let s = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?>/gi, '')
    .replace(/<applet[\s\S]*?<\/applet>/gi, '')
    // Remove Outlook-only XML/CSS conditional blocks so they don't eat into body budget
    .replace(/<!--\[if\s+(?:gte\s+|lte\s+|lt\s+|gt\s+)?mso[^\]]*\][\s\S]*?<!\[endif\]-->/gi, '');

  // Guard against truncated/unclosed <style> or <!-- comments swallowing the entire email (O(n))
  const lower = s.toLowerCase();
  const lastStyleClose = lower.lastIndexOf('</style>');
  const styleTailOffset = lastStyleClose === -1 ? 0 : lastStyleClose + 8;
  const openStyleRel = s.slice(styleTailOffset).search(/<style(?=[\s>])/i);
  if (openStyleRel !== -1) {
    s = s.slice(0, styleTailOffset + openStyleRel);
  }
  const lastCommentClose = s.lastIndexOf('-->');
  const openCommentIdx = s.indexOf('<!--', lastCommentClose === -1 ? 0 : lastCommentClose + 3);
  if (openCommentIdx !== -1) {
    s = s.slice(0, openCommentIdx);
  }
  return s.trim();
}

const ALLOWED_INLINE_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
]);

function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function extractHeaderParam(raw: string | undefined, paramName: string): string | undefined {
  if (!raw) return undefined;
  // Support both filename="foo.pdf" and RFC 5987 filename*=UTF-8''foo%20bar.pdf
  const extRe = new RegExp(`${paramName}\\*\\s*=\\s*([^;\\r\\n]+)`, 'i');
  const extMatch = extRe.exec(raw);
  if (extMatch) {
    const val = extMatch[1].trim().replace(/^["']|["']$/g, '');
    const encParts = val.split("''");
    if (encParts.length === 2) {
      try {
        return decodeURIComponent(encParts[1]).trim();
      } catch {
        return encParts[1].trim();
      }
    }
  }
  const simpleRe = new RegExp(`${paramName}\\s*=\\s*(?:"([^"]+)"|'([^']+)'|([^;\\s\\r\\n]+))`, 'i');
  const m = simpleRe.exec(raw);
  const found = m ? (m[1] || m[2] || m[3] || '').trim() : '';
  return found ? decodeMimeWords(found).trim() : undefined;
}

function encodeUtf8ToBase64(text: string): string {
  try {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  } catch {
    return '';
  }
}

function parseAddressListEmails(raw: string): string {
  if (!raw.trim()) return '';
  const decoded = decodeMimeWords(raw);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of decoded.split(',')) {
    const addr = parseAddressHeader(part).email.trim();
    if (!addr || !addr.includes('@')) continue;
    const lower = addr.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(addr);
  }
  return out.join(', ');
}

interface MimeAccumulator {
  plain: string;
  html: string;
  inlineImages: Map<string, string>;
  attachments: ParsedMailAttachment[];
  includeAttachmentData: boolean;
}

function collectMimeParts(
  headers: Map<string, string>,
  rawBody: string,
  acc: MimeAccumulator,
  depth: number
): void {
  if (!rawBody || depth > 6) return;

  const ctRaw = headers.get('content-type') || '';
  const ct = parseContentTypeHeader(ctRaw);
  const cte = headers.get('content-transfer-encoding') || '';
  const dispRaw = headers.get('content-disposition') || '';
  const disposition = dispRaw.toLowerCase();

  // Explicit multipart with boundary (from header or fallback scan inside rawBody)
  const boundary =
    ct.boundary ||
    (depth === 0
      ? /boundary\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s\r\n]+))/i
          .exec(rawBody.slice(0, 1200))
          ?.slice(1)
          .find(Boolean)
      : undefined);

  if (ct.mimeType.startsWith('multipart/') || boundary) {
    if (boundary) {
      const delimiter = `--${boundary}`;
      const segments = rawBody.split(delimiter);
      const maxSegments = Math.min(segments.length, 150);
      for (let i = 1; i < maxSegments; i += 1) {
        const seg = segments[i];
        if (seg.startsWith('--')) break; // Epilogue
        const trimmedStart = seg.replace(/^\r?\n/, '');
        const sepIdx = trimmedStart.search(/\r?\n\r?\n/);
        if (sepIdx === -1) continue;
        const partHeadersRaw = trimmedStart.slice(0, sepIdx);
        const partBody = trimmedStart.slice(sepIdx).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
        if (!partBody) continue;
        const partHeaders = unfoldHeaders(partHeadersRaw);
        collectMimeParts(partHeaders, partBody, acc, depth + 1);
      }
      return;
    }
  }

  const filename =
    extractHeaderParam(dispRaw, 'filename') || extractHeaderParam(ctRaw, 'name');
  const isAttachmentDisposition = disposition.startsWith('attachment');
  const isInlineCidImage =
    ALLOWED_INLINE_IMAGE_TYPES.has(ct.mimeType) &&
    headers.has('content-id') &&
    !isAttachmentDisposition;

  const isInlineCalendar = ct.mimeType === 'text/calendar' || /\.ics$/i.test(filename || '');

  // Record explicit attachments, inline calendar invites, or named non-body parts
  if (
    isAttachmentDisposition ||
    isInlineCalendar ||
    (filename && !isInlineCidImage && ct.mimeType !== 'text/html')
  ) {
    const cleanName = (filename || `anhang-${acc.attachments.length + 1}`)
      .split(/[\\/]/)
      .pop()
      ?.replace(/[\r\n\0-\x1f\x7f]/g, '_')
      .trim() || `anhang-${acc.attachments.length + 1}`;
    const encLower = cte.trim().toLowerCase();
    let contentBase64: string | undefined;
    let sizeBytes = 0;

    if (encLower.includes('base64')) {
      const cleanB64 = rawBody.replace(/\s+/g, '').replace(/[^A-Za-z0-9+/=]/g, '');
      sizeBytes = Math.max(0, Math.floor((cleanB64.length * 3) / 4));
      if ((acc.includeAttachmentData || isInlineCalendar) && cleanB64.length > 0 && cleanB64.length <= 5_600_000) {
        contentBase64 = cleanB64;
      }
    } else if (encLower.includes('quoted-printable')) {
      const decoded = decodeQuotedPrintableBytes(rawBody, ct.charset);
      sizeBytes = new TextEncoder().encode(decoded).length;
      if ((acc.includeAttachmentData || isInlineCalendar) && sizeBytes <= 4_200_000) {
        contentBase64 = encodeUtf8ToBase64(decoded);
      }
    } else {
      sizeBytes = new TextEncoder().encode(rawBody).length;
      if ((acc.includeAttachmentData || isInlineCalendar) && sizeBytes <= 4_200_000) {
        contentBase64 = encodeUtf8ToBase64(rawBody);
      }
    }

    if (acc.attachments.length < 25) {
      acc.attachments.push({
        partIndex: acc.attachments.length,
        name: cleanName,
        mimeType: ct.mimeType || 'application/octet-stream',
        sizeBytes,
        sizeLabel: formatAttachmentSize(sizeBytes),
        ...(contentBase64 ? {contentBase64} : {}),
      });
    }
    return;
  }

  // Inline cid: images (safe raster images up to ~450 KB)
  if (ALLOWED_INLINE_IMAGE_TYPES.has(ct.mimeType) && cte.toLowerCase().includes('base64')) {
    const cidRaw = (headers.get('content-id') || '').trim().replace(/^<|>$/g, '');
    const cleanB64 = rawBody.replace(/\s+/g, '');
    if (
      cidRaw &&
      cleanB64.length > 0 &&
      cleanB64.length <= 600_000 &&
      /^[a-z0-9+/=]+$/i.test(cleanB64)
    ) {
      const normType = ct.mimeType === 'image/jpg' ? 'image/jpeg' : ct.mimeType;
      acc.inlineImages.set(cidRaw.toLowerCase(), `data:${normType};base64,${cleanB64}`);
    }
    return;
  }

  if (ct.mimeType === 'text/html') {
    const decoded = decodePartBody(rawBody, cte, ct.charset).trim();
    if (decoded && decoded.length > acc.html.length) {
      acc.html = decoded;
    }
    return;
  }

  if (ct.mimeType === 'text/plain' || !headers.has('content-type')) {
    let decoded = decodePartBody(rawBody, cte, ct.charset).trim();
    // Heuristic fallback if a server omitted Content-Transfer-Encoding or Content-Type
    if (!cte && /(?:=[0-9A-F]{2}){2,}|=\r?\n/i.test(decoded)) {
      decoded = decodeQuotedPrintableBytes(decoded, ct.charset).trim();
    }
    if (/<(?:!doctype\s+html|html|body|table|div\s+style|p\s+style)\b/i.test(decoded)) {
      if (decoded.length > acc.html.length) {
        acc.html = decoded;
      }
    } else if (decoded && decoded.length > acc.plain.length) {
      acc.plain = decoded;
    }
  }
}

export function extractMimeContent(
  topHeaders: Map<string, string>,
  rawBody: string,
  options?: {maxRawChars?: number; includeAttachmentData?: boolean; maxTextChars?: number}
): {
  text: string;
  html?: string;
  hasExternalImages: boolean;
  attachments: ParsedMailAttachment[];
} {
  if (!rawBody) return {text: '', hasExternalImages: false, attachments: []};
  const maxRaw = options?.maxRawChars ?? 320_000;
  const bounded = rawBody.length > maxRaw ? rawBody.slice(0, maxRaw) : rawBody;

  const acc: MimeAccumulator = {
    plain: '',
    html: '',
    inlineImages: new Map<string, string>(),
    attachments: [],
    includeAttachmentData: Boolean(options?.includeAttachmentData),
  };

  collectMimeParts(topHeaders, bounded, acc, 0);

  let htmlOut = acc.html ? stripDangerousTagsForStorage(acc.html) : '';

  // Resolve inline cid: references inside HTML safely
  if (htmlOut && acc.inlineImages.size > 0) {
    htmlOut = htmlOut.replace(
      /src=(["'])cid:([^"']+)\1/gi,
      (full, quote: string, cid: string) => {
        const dataUri = acc.inlineImages.get(cid.trim().toLowerCase());
        return dataUri ? `src=${quote}${dataUri}${quote}` : full;
      }
    );
  }

  const hasExternalImages =
    /<img[^>]+src=["']?https?:\/\//i.test(htmlOut || bounded) ||
    /url\(\s*["']?https?:\/\//i.test(htmlOut);

  const textOut = (acc.plain || (htmlOut ? stripHtmlToText(htmlOut) : '')).trim();
  const safeHtmlOut = htmlOut ? htmlOut.slice(0, options?.includeAttachmentData ? 600_000 : 220_000) : undefined;
  const maxText = options?.maxTextChars ?? 12_000;

  return {
    text: textOut.slice(0, maxText),
    html: safeHtmlOut,
    hasExternalImages,
    attachments: acc.attachments,
  };
}

function parseRawFetchedMessage(
  item: FokusMailNativeRawItem,
  options?: {full?: boolean}
): ParsedIncomingMail {
  const headers = unfoldHeaders(item.rawHeaders || '');
  const from = parseAddressHeader(headers.get('from') || '');
  const toList = parseAddressListEmails(headers.get('to') || '');
  const toSingle = parseAddressHeader(headers.get('to') || '');
  const ccList = parseAddressListEmails(headers.get('cc') || '');
  const subject = decodeMimeWords(headers.get('subject') || '').trim() || '(Ohne Betreff)';
  const dateHeader = headers.get('date') || '';
  const parsedDate = Date.parse(dateHeader);
  const receivedAt = Number.isFinite(parsedDate)
    ? new Date(parsedDate).toISOString()
    : new Date().toISOString();
  const hasUnsubscribeHeader = headers.has('list-unsubscribe');
  const unsub = parseListUnsubscribeHeader(
    headers.get('list-unsubscribe'),
    headers.get('list-unsubscribe-post')
  );
  const messageId = normalizeMessageId(headers.get('message-id'));
  const inReplyTo = normalizeMessageId(headers.get('in-reply-to'));
  const references = parseReferencesHeader(headers.get('references'));
  const boundedRawHeaders = (item.rawHeaders || '').trim().slice(0, 8192) || undefined;
  const rawBody = item.rawBody || '';
  const {text, html, hasExternalImages, attachments} = extractMimeContent(headers, rawBody, {
    maxRawChars: options?.full ? 4_500_000 : 320_000,
    includeAttachmentData: Boolean(options?.full),
    maxTextChars: options?.full ? 120_000 : 12_000,
  });
  const bodyTruncated = Boolean(
    !options?.full && (item.truncated || rawBody.length >= 250_000)
  );

  return {
    uid: item.uid,
    fromName: from.name,
    fromEmail: from.email,
    toEmail: toList || toSingle.email,
    cc: ccList || undefined,
    subject,
    body: text || '(Kein darstellbarer Textinhalt)',
    bodyHtml: html,
    receivedAt,
    isRead: Boolean(item.isRead),
    ...(item.isStarred ? {isStarred: true} : {}),
    ...(Array.isArray(item.keywords) && item.keywords.length > 0 ? {keywords: item.keywords} : {}),
    hasUnsubscribeHeader,
    ...(unsub.httpsUrl ? {listUnsubscribeUrl: unsub.httpsUrl} : {}),
    ...(unsub.mailtoUrl ? {listUnsubscribeMailto: unsub.mailtoUrl} : {}),
    ...(unsub.oneClickPost ? {listUnsubscribePost: true} : {}),
    ...(messageId ? {messageId} : {}),
    ...(inReplyTo ? {inReplyTo} : {}),
    ...(references.length > 0 ? {references} : {}),
    ...(boundedRawHeaders ? {rawHeaders: boundedRawHeaders} : {}),
    hasExternalImages,
    ...(attachments.length > 0 ? {attachments} : {}),
    ...(bodyTruncated ? {bodyTruncated: true} : {}),
    ...(typeof item.rawSizeBytes === 'number' ? {rawSizeBytes: item.rawSizeBytes} : {}),
  };
}

/**
 * Verifies IMAP SSL/TLS login (port 993):
 * - On Android APK: direct device-to-mailserver TLS socket via FokusMailNative (zero relay).
 * - On Web / Live Build: same-origin stateless Express TLS proxy (/api/imap/verify).
 */
export async function verifyImapLogin(
  req: ImapVerifyRequest
): Promise<ImapVerifyResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.verifyImap({
        host: req.imapHost,
        port: req.imapPort,
        username: req.username,
        password: req.password,
      });
      if (res.ok) {
        return {
          ok: true,
          status: 'verified',
          message: res.message || 'Direkte TLS-IMAP-Anmeldung erfolgreich bestätigt.',
          inboxTotal: typeof res.inboxTotal === 'number' ? res.inboxTotal : undefined,
          inboxUnseen: typeof res.inboxUnseen === 'number' ? res.inboxUnseen : undefined,
        };
      }
      return {
        ok: false,
        status: mapNativeStatus(res.code),
        message: res.message || 'IMAP-Anmeldung fehlgeschlagen.',
      };
    } catch {
      return {
        ok: false,
        status: 'server_error',
        message: 'Natives Android-TLS-Modul konnte nicht ausgeführt werden.',
      };
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 14_000);

  try {
    const res = await fetch('/api/imap/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'FokusMail',
      },
      body: JSON.stringify({
        imapHost: req.imapHost,
        imapPort: req.imapPort,
        username: req.username,
        password: req.password,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: 'offline_no_server',
        message:
          'Kein IMAP-Prüfserver unter dieser Adresse erreichbar. Du kannst die Zugangsdaten verschlüsselt lokal speichern.',
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
      inboxTotal?: number;
      inboxUnseen?: number;
    };

    if (res.ok && data.ok) {
      return {
        ok: true,
        status: 'verified',
        message: data.message || 'TLS-Login erfolgreich bestätigt.',
        inboxTotal: typeof data.inboxTotal === 'number' ? data.inboxTotal : undefined,
        inboxUnseen: typeof data.inboxUnseen === 'number' ? data.inboxUnseen : undefined,
      };
    }

    if (res.status === 401 || data.code === 'AUTH_FAILED') {
      return {
        ok: false,
        status: 'auth_failed',
        message:
          data.message ||
          'Anmeldung fehlgeschlagen. Bitte prüfe Benutzername und Passwort (bzw. App-Passwort).',
      };
    }

    return {
      ok: false,
      status: 'server_error',
      message:
        data.message ||
        'Der IMAP-Server konnte nicht sicher erreicht werden. Prüfe Hostnamen, Port (993) und TLS.',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 'server_error',
        message: 'Zeitüberschreitung beim Verbindungsaufbau zum IMAP-Server.',
      };
    }
    return {
      ok: false,
      status: 'offline_no_server',
      message: 'Keine Verbindung zum Prüfserver möglich.',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Verifies SMTP TLS login (465 SSL/TLS or 587 mandatory STARTTLS before AUTH PLAIN).
 */
export async function verifySmtpLogin(
  req: SmtpVerifyRequest
): Promise<ImapVerifyResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.verifySmtp({
        host: req.smtpHost,
        port: req.smtpPort,
        username: req.username,
        password: req.password,
      });
      if (res.ok) {
        return {
          ok: true,
          status: 'verified',
          message: res.message || 'Direkte TLS-SMTP-Anmeldung erfolgreich bestätigt.',
        };
      }
      return {
        ok: false,
        status: mapNativeStatus(res.code),
        message: res.message || 'SMTP-Anmeldung fehlgeschlagen.',
      };
    } catch {
      return {
        ok: false,
        status: 'server_error',
        message: 'Natives Android-TLS-Modul konnte nicht ausgeführt werden.',
      };
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 14_000);

  try {
    const res = await fetch('/api/smtp/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'FokusMail',
      },
      body: JSON.stringify({
        smtpHost: req.smtpHost,
        smtpPort: req.smtpPort,
        username: req.username,
        password: req.password,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: 'offline_no_server',
        message: 'Kein SMTP-Prüfserver unter dieser Adresse erreichbar.',
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
    };

    if (res.ok && data.ok) {
      return {
        ok: true,
        status: 'verified',
        message: data.message || 'TLS-SMTP-Login erfolgreich bestätigt.',
      };
    }

    if (res.status === 401 || data.code === 'AUTH_FAILED') {
      return {
        ok: false,
        status: 'auth_failed',
        message:
          data.message ||
          'SMTP-Anmeldung fehlgeschlagen. Bitte prüfe Benutzername und Passwort.',
      };
    }

    return {
      ok: false,
      status: 'server_error',
      message:
        data.message ||
        'Der SMTP-Server konnte nicht sicher erreicht werden. Prüfe Hostnamen und Port (465/587).',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 'server_error',
        message: 'Zeitüberschreitung beim Verbindungsaufbau zum SMTP-Server.',
      };
    }
    return {
      ok: false,
      status: 'offline_no_server',
      message: 'Keine Verbindung zum Prüfserver möglich.',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Fetches recent INBOX messages non-destructively (BODY.PEEK) over TLS 1.2+.
 */
export async function fetchRealInbox(
  req: ImapVerifyRequest & {
    limit?: number;
    offset?: number;
    mailbox?: string;
    bodyBytes?: number;
    excludeUids?: string[];
    afterUid?: number;
    expectedUidValidity?: string;
  }
): Promise<FetchInboxResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const nativePayload: {
        host: string;
        port: number;
        username: string;
        password: string;
        limit: number;
        offset: number;
        mailbox: string;
        bodyBytes?: number;
        excludeUids?: string[];
        afterUid?: number;
        expectedUidValidity?: string;
      } = {
        host: req.imapHost,
        port: req.imapPort,
        username: req.username,
        password: req.password,
        limit: req.limit ?? 50,
        offset: req.offset ?? 0,
        mailbox: req.mailbox || 'INBOX',
      };
      if (typeof req.bodyBytes === 'number' && req.bodyBytes > 0) {
        nativePayload.bodyBytes = req.bodyBytes;
      }
      if (req.excludeUids && req.excludeUids.length > 0) {
        nativePayload.excludeUids = req.excludeUids;
      }
      if (req.afterUid !== undefined && req.expectedUidValidity) {
        nativePayload.afterUid = req.afterUid;
        nativePayload.expectedUidValidity = req.expectedUidValidity;
      }
      const res = await FokusMailNative.fetchInbox(nativePayload);
      if (res.ok) {
        const rawItems = Array.isArray(res.items) ? res.items : [];
        return {
          ok: true,
          status: 'ok',
          message: res.message || 'Posteingang abgerufen.',
          inboxTotal: typeof res.inboxTotal === 'number' ? res.inboxTotal : undefined,
          uidValidity: typeof res.uidValidity === 'string' ? res.uidValidity : undefined,
          totalUids: typeof res.totalUids === 'number' ? res.totalUids : undefined,
          hasMore: Boolean(res.hasMore),
          nextOffset: typeof res.nextOffset === 'number' ? res.nextOffset : undefined,
          messages: rawItems.map((item) => parseRawFetchedMessage(item)),
        };
      }
      return {
        ok: false,
        status: mapNativeStatus(res.code),
        message: res.message || 'Abruf vom IMAP-Server fehlgeschlagen.',
        messages: [],
      };
    } catch {
      return {
        ok: false,
        status: 'server_error',
        message: 'Fehler beim direkten Android-IMAP-Abruf.',
        messages: [],
      };
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 30_000);

  try {
    const webPayload: Record<string, unknown> = {
      imapHost: req.imapHost,
      imapPort: req.imapPort,
      username: req.username,
      password: req.password,
      limit: req.limit ?? 50,
      offset: req.offset ?? 0,
      mailbox: req.mailbox || 'INBOX',
    };
    if (typeof req.bodyBytes === 'number' && req.bodyBytes > 0) {
      webPayload.bodyBytes = req.bodyBytes;
    }
    if (req.excludeUids && req.excludeUids.length > 0) {
      webPayload.excludeUids = req.excludeUids;
    }
    const res = await fetch('/api/imap/fetch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'FokusMail',
      },
      body: JSON.stringify(webPayload),
      signal: controller.signal,
      cache: 'no-store',
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: 'offline_no_server',
        message: 'Kein Mail-Sync-Server unter dieser Adresse erreichbar.',
        messages: [],
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
      inboxTotal?: number;
       uidValidity?: string;
      totalUids?: number;
      hasMore?: boolean;
      nextOffset?: number;
      items?: FokusMailNativeRawItem[];
    };

    if (res.ok && data.ok) {
      const rawItems = Array.isArray(data.items) ? data.items : [];
      return {
        ok: true,
        status: 'ok',
        message: data.message || 'Posteingang abgerufen.',
        inboxTotal: typeof data.inboxTotal === 'number' ? data.inboxTotal : undefined,
         uidValidity: typeof data.uidValidity === 'string' ? data.uidValidity : undefined,
        totalUids: typeof data.totalUids === 'number' ? data.totalUids : undefined,
        hasMore: Boolean(data.hasMore),
        nextOffset: typeof data.nextOffset === 'number' ? data.nextOffset : undefined,
        messages: rawItems.map((item) => parseRawFetchedMessage(item)),
      };
    }

    return {
      ok: false,
      status: res.status === 401 || data.code === 'AUTH_FAILED' ? 'auth_failed' : 'server_error',
      message: data.message || 'Posteingang konnte nicht abgerufen werden.',
      messages: [],
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 'server_error',
        message: 'Zeitüberschreitung beim Abruf vom IMAP-Server.',
        messages: [],
      };
    }
    return {
      ok: false,
      status: 'offline_no_server',
      message: 'Keine Verbindung zum Synchronisierungsserver möglich.',
      messages: [],
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface ListMailboxesResponse {
  ok: boolean;
  status: 'ok' | 'auth_failed' | 'server_error' | 'offline_no_server';
  message: string;
  mailboxes: ListedMailbox[];
}

function normalizeListedMailboxes(raw: unknown): ListedMailbox[] {
  if (!Array.isArray(raw)) return [];
  const out: ListedMailbox[] = [];
  for (const entry of raw as Array<Partial<FokusMailNativeFolder>>) {
    if (!entry || typeof entry.path !== 'string' || !entry.path.trim()) continue;
    out.push({
      path: entry.path,
      delimiter: typeof entry.delimiter === 'string' && entry.delimiter ? entry.delimiter : null,
      attributes: Array.isArray(entry.attributes)
        ? entry.attributes.filter((a): a is string => typeof a === 'string')
        : [],
    });
  }
  return out;
}

/**
 * Lists all mailboxes (folders) of the account including their SPECIAL-USE flags
 * (sent, drafts, trash, ...) so the user can choose which ones to synchronize.
 */
export async function listMailboxes(req: ImapVerifyRequest): Promise<ListMailboxesResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.listFolders({
        host: req.imapHost,
        port: req.imapPort,
        username: req.username,
        password: req.password,
      });
      if (res.ok) {
        return {
          ok: true,
          status: 'ok',
          message: res.message || 'Ordner abgerufen.',
          mailboxes: normalizeListedMailboxes(res.folders),
        };
      }
      return {
        ok: false,
        status: mapNativeStatus(res.code),
        message: res.message || 'Ordnerliste konnte nicht abgerufen werden.',
        mailboxes: [],
      };
    } catch {
      return {
        ok: false,
        status: 'server_error',
        message: 'Fehler beim Abruf der Ordnerliste.',
        mailboxes: [],
      };
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20_000);

  try {
    const res = await fetch('/api/imap/folders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'FokusMail',
      },
      body: JSON.stringify({
        imapHost: req.imapHost,
        imapPort: req.imapPort,
        username: req.username,
        password: req.password,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: 'offline_no_server',
        message: 'Kein Mail-Sync-Server unter dieser Adresse erreichbar.',
        mailboxes: [],
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
      folders?: unknown;
    };

    if (res.ok && data.ok) {
      return {
        ok: true,
        status: 'ok',
        message: data.message || 'Ordner abgerufen.',
        mailboxes: normalizeListedMailboxes(data.folders),
      };
    }

    return {
      ok: false,
      status: res.status === 401 || data.code === 'AUTH_FAILED' ? 'auth_failed' : 'server_error',
      message: data.message || 'Ordnerliste konnte nicht abgerufen werden.',
      mailboxes: [],
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 'server_error',
        message: 'Zeitüberschreitung beim Abruf der Ordnerliste.',
        mailboxes: [],
      };
    }
    return {
      ok: false,
      status: 'offline_no_server',
      message: 'Keine Verbindung zum Synchronisierungsserver möglich.',
      mailboxes: [],
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Sends a real UTF-8 RFC 5322 email over TLS 1.2+ SMTP (port 465 or STARTTLS 587).
 */
export async function sendRealMail(req: SendMailRequest): Promise<SendMailResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.sendMail({
        host: req.smtpHost,
        port: req.smtpPort,
        username: req.username,
        password: req.password,
        fromEmail: req.fromEmail,
        fromName: req.fromName,
        toEmail: req.toEmail,
        cc: req.cc,
        ...(req.bcc ? {bcc: req.bcc} : {}),
        ...(req.replyTo ? {replyTo: req.replyTo} : {}),
        ...(req.inReplyTo ? {inReplyTo: req.inReplyTo} : {}),
        ...(req.references && req.references.length > 0 ? {references: req.references} : {}),
        ...(req.autoSubmitted ? {autoSubmitted: true} : {}),
        subject: req.subject,
        body: req.body,
        ...(req.bodyHtml ? {bodyHtml: req.bodyHtml} : {}),
        ...(req.attachments && req.attachments.length > 0 ? {attachments: req.attachments} : {}),
      });
      if (res.ok) {
        return {
          ok: true,
          status: 'sent',
          message: res.message || 'E-Mail erfolgreich versendet.',
        };
      }
      return {
        ok: false,
        status: mapNativeSendStatus(res.code),
        message: res.message || 'E-Mail konnte nicht versendet werden.',
      };
    } catch {
      return {
        ok: false,
        status: 'server_error',
        message: 'Fehler beim direkten Android-SMTP-Versand.',
      };
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 55_000);

  try {
    const res = await fetch('/api/smtp/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'FokusMail',
      },
      body: JSON.stringify(req),
      signal: controller.signal,
      cache: 'no-store',
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: 'offline_no_server',
        message: 'Kein SMTP-Versandserver erreichbar.',
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
    };

    if (res.ok && data.ok) {
      return {
        ok: true,
        status: 'sent',
        message: data.message || 'E-Mail verschlüsselt über SMTP versendet.',
      };
    }

    return {
      ok: false,
      status: data.code === 'DELIVERY_UNKNOWN' ? 'delivery_unknown' : res.status === 401 || data.code === 'AUTH_FAILED' ? 'auth_failed' : 'server_error',
      message: data.message || 'E-Mail konnte nicht versendet werden.',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 'server_error',
        message: 'Zeitüberschreitung beim E-Mail-Versand.',
      };
    }
    return {
      ok: false,
      status: 'offline_no_server',
      message: 'Keine Verbindung zum Versandserver möglich.',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Persists credentials exclusively inside the non-extractable AES-256-GCM vault.
 */
export async function saveAccountCredentials(
  accountId: string,
  username: string,
  password: string
): Promise<boolean> {
  if (!isEncryptionSupported()) {
    return false;
  }
  const existing = (await loadEncrypted<CredentialsMap>(CREDS_VAULT_KEY)) || {};
  const next: CredentialsMap = {
    ...existing,
    [accountId]: {
      username,
      password,
      updatedAt: new Date().toISOString(),
    },
  };
  await saveEncrypted(CREDS_VAULT_KEY, next);
  return true;
}

export async function loadAccountCredentials(
  accountId: string
): Promise<StoredAccountCredential | null> {
  const existing = await loadEncrypted<CredentialsMap>(CREDS_VAULT_KEY);
  return existing?.[accountId] || null;
}

export async function deleteAccountCredentials(accountId: string): Promise<void> {
  const existing = await loadEncrypted<CredentialsMap>(CREDS_VAULT_KEY);
  if (!existing || !(accountId in existing)) return;
  const next = {...existing};
  delete next[accountId];
  await saveEncrypted(CREDS_VAULT_KEY, next);
}

export interface ApplyActionsResponse {
  ok: boolean;
  status: string;
  message: string;
  results: ServerActionResult[];
}

function normalizeActionResults(raw: unknown): ServerActionResult[] {
  if (!Array.isArray(raw)) return [];
  const out: ServerActionResult[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.uid !== 'string' && typeof r.uid !== 'number') continue;
    const code = r.code === 'NOT_FOUND' ? 'NOT_FOUND' : r.ok === true ? 'OK' : 'FAILED';
    out.push({
      uid: String(r.uid),
      ok: r.ok === true,
      newUid: typeof r.newUid === 'string' || typeof r.newUid === 'number' ? String(r.newUid) : undefined,
      code,
    });
  }
  return out;
}

/**
 * Writes local changes (read, star, move, delete) of ONE mailbox back to the
 * IMAP server. Per-message results tell which actions succeeded.
 */
export async function applyServerActions(
  req: ImapVerifyRequest & {mailbox: string; actions: ServerAction[]}
): Promise<ApplyActionsResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.applyActions({
        host: req.imapHost,
        port: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
        actions: req.actions,
      });
      if (res.ok) {
        return {ok: true, status: 'ok', message: res.message || '', results: normalizeActionResults(res.results)};
      }
      return {ok: false, status: mapNativeStatus(res.code), message: res.message || 'Änderung nicht übertragen.', results: []};
    } catch {
      return {ok: false, status: 'server_error', message: 'Änderung nicht übertragen.', results: []};
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 70_000);
  try {
    const res = await fetch('/api/imap/actions', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Requested-With': 'FokusMail'},
      body: JSON.stringify({
        imapHost: req.imapHost,
        imapPort: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
        actions: req.actions,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, status: 'offline_no_server', message: 'Kein Mail-Sync-Server erreichbar.', results: []};
    }
    const data = (await res.json()) as {ok?: boolean; code?: string; message?: string; results?: unknown};
    if (res.ok && data.ok) {
      return {ok: true, status: 'ok', message: data.message || '', results: normalizeActionResults(data.results)};
    }
    return {ok: false, status: 'server_error', message: data.message || 'Änderung nicht übertragen.', results: []};
  } catch {
    return {ok: false, status: 'offline_no_server', message: 'Änderung nicht übertragen.', results: []};
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface SyncMailboxFlagsItem {
  uid: string;
  isRead: boolean;
  isStarred: boolean;
  keywords: string[];
}

export interface SyncMailboxFlagsResponse {
  ok: boolean;
  status: 'ok' | 'auth_failed' | 'server_error' | 'offline_no_server';
  complete: boolean;
  message: string;
  uidValidity?: string;
  states: SyncMailboxFlagsItem[];
}

function normalizeFlagStates(raw: unknown): SyncMailboxFlagsItem[] {
  if (!Array.isArray(raw)) return [];
  const out: SyncMailboxFlagsItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    if (typeof o.uid !== 'string' || !/^\d{1,10}$/.test(o.uid)) continue;
    const keywords = Array.isArray(o.keywords)
      ? o.keywords.filter((k): k is string => typeof k === 'string' && /^\$?[A-Za-z0-9._-]{1,64}$/.test(k))
      : [];
    out.push({
      uid: o.uid,
      isRead: Boolean(o.isRead),
      isStarred: Boolean(o.isStarred),
      keywords,
    });
  }
  return out;
}

/**
 * Queries current read/star/keyword flags and UID existence for cached mails in ONE mailbox
 * using read-only IMAP EXAMINE + UID FETCH (UID FLAGS). Zero bodies transferred.
 */
export async function syncMailboxFlags(
  req: ImapVerifyRequest & {mailbox: string; uids: string[]}
): Promise<SyncMailboxFlagsResponse> {
  if (req.uids.length === 0) {
    return {ok: true, status: 'ok', complete: true, message: '', states: []};
  }
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.syncFlags({
        host: req.imapHost,
        port: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
        uids: req.uids,
      });
      if (res.ok) {
        return {
          ok: true,
          status: 'ok',
          complete: Boolean(res.complete),
          message: res.message || '',
           uidValidity: typeof res.uidValidity === 'string' ? res.uidValidity : undefined,
          states: normalizeFlagStates(res.states),
        };
      }
      return {
        ok: false,
        status: mapNativeStatus(res.code),
        complete: false,
        message: res.message || 'Status-Abgleich fehlgeschlagen.',
        states: [],
      };
    } catch {
      return {ok: false, status: 'server_error', complete: false, message: 'Status-Abgleich fehlgeschlagen.', states: []};
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch('/api/imap/sync-flags', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Requested-With': 'FokusMail'},
      body: JSON.stringify({
        imapHost: req.imapHost,
        imapPort: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
        uids: req.uids,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, status: 'offline_no_server', complete: false, message: 'Kein Mail-Sync-Server erreichbar.', states: []};
    }
    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
      complete?: boolean;
       uidValidity?: string;
      states?: unknown;
    };
    if (res.ok && data.ok) {
      return {
        ok: true,
        status: 'ok',
        complete: Boolean(data.complete),
        message: data.message || '',
         uidValidity: typeof data.uidValidity === 'string' ? data.uidValidity : undefined,
        states: normalizeFlagStates(data.states),
      };
    }
    return {
      ok: false,
      status: res.status === 401 ? 'auth_failed' : 'server_error',
      complete: false,
      message: data.message || 'Status-Abgleich fehlgeschlagen.',
      states: [],
    };
  } catch {
    return {ok: false, status: 'offline_no_server', complete: false, message: 'Status-Abgleich fehlgeschlagen.', states: []};
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface CreateMailboxResponse {
  ok: boolean;
  status: 'ok' | 'auth_failed' | 'server_error' | 'offline_no_server';
  alreadyExists?: boolean;
  message: string;
}

/**
 * Creates and subscribes a folder (e.g. "Sonstiges") on the IMAP server.
 * Treats an already existing folder gracefully as success.
 */
export async function createMailbox(
  req: ImapVerifyRequest & {mailbox: string}
): Promise<CreateMailboxResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.createFolder({
        host: req.imapHost,
        port: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
      });
      if (res.ok) {
        return {
          ok: true,
          status: 'ok',
          alreadyExists: Boolean(res.alreadyExists),
          message: res.message || 'Ordner angelegt.',
        };
      }
      return {
        ok: false,
        status: mapNativeStatus(res.code),
        message: res.message || 'Ordner konnte nicht angelegt werden.',
      };
    } catch {
      return {ok: false, status: 'server_error', message: 'Ordner konnte nicht angelegt werden.'};
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 22_000);
  try {
    const res = await fetch('/api/imap/create-folder', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Requested-With': 'FokusMail'},
      body: JSON.stringify({
        imapHost: req.imapHost,
        imapPort: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, status: 'offline_no_server', message: 'Kein Mail-Sync-Server erreichbar.'};
    }
    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      alreadyExists?: boolean;
      message?: string;
    };
    if (res.ok && data.ok) {
      return {
        ok: true,
        status: 'ok',
        alreadyExists: Boolean(data.alreadyExists),
        message: data.message || 'Ordner angelegt.',
      };
    }
    return {
      ok: false,
      status: res.status === 401 ? 'auth_failed' : 'server_error',
      message: data.message || 'Ordner konnte nicht angelegt werden.',
    };
  } catch {
    return {ok: false, status: 'offline_no_server', message: 'Ordner konnte nicht angelegt werden.'};
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface FetchFullMessageResponse {
  ok: boolean;
  status: 'ok' | 'auth_failed' | 'server_error' | 'offline_no_server';
  message: string;
  mail?: ParsedIncomingMail;
}

/**
 * Loads one complete email (up to 4 MB) including full body, HTML, and decoded attachment bytes
 * for downloading attachments or expanding truncated messages.
 */
export async function fetchFullMessage(
  req: ImapVerifyRequest & {mailbox: string; uid: string}
): Promise<FetchFullMessageResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.fetchMessage({
        host: req.imapHost,
        port: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
        uid: req.uid,
      });
      if (res.ok && res.item) {
        return {
          ok: true,
          status: 'ok',
          message: res.message || 'Nachricht vollständig geladen.',
          mail: parseRawFetchedMessage(res.item, {full: true}),
        };
      }
      return {
        ok: false,
        status: mapNativeStatus(res.code),
        message: res.message || 'Nachricht konnte nicht vollständig geladen werden.',
      };
    } catch {
      return {
        ok: false,
        status: 'server_error',
        message: 'Fehler beim vollständigen Laden der Nachricht.',
      };
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 35_000);
  try {
    const res = await fetch('/api/imap/fetch-message', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Requested-With': 'FokusMail'},
      body: JSON.stringify({
        imapHost: req.imapHost,
        imapPort: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
        uid: req.uid,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, status: 'offline_no_server', message: 'Kein Mail-Sync-Server erreichbar.'};
    }
    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
      item?: FokusMailNativeRawItem;
    };
    if (res.ok && data.ok && data.item) {
      return {
        ok: true,
        status: 'ok',
        message: data.message || 'Nachricht vollständig geladen.',
        mail: parseRawFetchedMessage(data.item, {full: true}),
      };
    }
    return {
      ok: false,
      status: res.status === 401 ? 'auth_failed' : 'server_error',
      message: data.message || 'Nachricht konnte nicht vollständig geladen werden.',
    };
  } catch {
    return {ok: false, status: 'offline_no_server', message: 'Vollständiges Laden fehlgeschlagen.'};
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface ServerSearchResponse {
  ok: boolean;
  status: 'ok' | 'auth_failed' | 'server_error' | 'offline_no_server';
  message: string;
  totalMatches?: number;
  messages: ParsedIncomingMail[];
}

/** Searches one IMAP mailbox on the server (From, Subject, Body) using read-only EXAMINE. */
export async function searchServerMailbox(
  req: ImapVerifyRequest & {mailbox: string; query: string; limit?: number}
): Promise<ServerSearchResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.searchMailbox({
        host: req.imapHost,
        port: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
        query: req.query,
        limit: req.limit ?? 30,
      });
      if (res.ok) {
        const rawItems = Array.isArray(res.items) ? res.items : [];
        return {
          ok: true,
          status: 'ok',
          message: res.message || '',
          totalMatches: typeof res.totalMatches === 'number' ? res.totalMatches : rawItems.length,
          messages: rawItems.map((it) => parseRawFetchedMessage(it)),
        };
      }
      return {
        ok: false,
        status: mapNativeStatus(res.code),
        message: res.message || 'Server-Suche fehlgeschlagen.',
        messages: [],
      };
    } catch {
      return {ok: false, status: 'server_error', message: 'Server-Suche fehlgeschlagen.', messages: []};
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch('/api/imap/search', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Requested-With': 'FokusMail'},
      body: JSON.stringify({
        imapHost: req.imapHost,
        imapPort: req.imapPort,
        username: req.username,
        password: req.password,
        mailbox: req.mailbox,
        query: req.query,
        limit: req.limit ?? 30,
      }),
      signal: controller.signal,
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, status: 'offline_no_server', message: 'Kein Mail-Sync-Server erreichbar.', messages: []};
    }
    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
      totalMatches?: number;
      items?: FokusMailNativeRawItem[];
    };
    if (res.ok && data.ok) {
      const rawItems = Array.isArray(data.items) ? data.items : [];
      return {
        ok: true,
        status: 'ok',
        message: data.message || '',
        totalMatches: typeof data.totalMatches === 'number' ? data.totalMatches : rawItems.length,
        messages: rawItems.map((it) => parseRawFetchedMessage(it)),
      };
    }
    return {
      ok: false,
      status: res.status === 401 ? 'auth_failed' : 'server_error',
      message: data.message || 'Server-Suche fehlgeschlagen.',
      messages: [],
    };
  } catch {
    return {ok: false, status: 'offline_no_server', message: 'Server-Suche fehlgeschlagen.', messages: []};
  } finally {
    window.clearTimeout(timeout);
  }
}

/** Returns (once) the mail whose Android notification the user tapped. */
export async function consumeNotificationTarget(): Promise<{accountId: string; uid: string} | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await FokusMailNative.consumeNotificationTarget();
    return res.accountId && res.uid ? {accountId: res.accountId, uid: res.uid} : null;
  } catch {
    return null;
  }
}

/** Configures Android JobScheduler background inbox checks with Keystore-encrypted credentials. */
export async function configureBackgroundSync(options: {
  enabled: boolean;
  intervalMinutes: number;
  showPreview?: boolean;
    notificationScope?: 'all' | 'relevant' | 'priority_only' | 'off';
    classificationPolicy?: string;
    quietHoursEnabled?: boolean;
    quietHoursStart?: string;
    quietHoursEnd?: string;
  accounts: Array<{
    id: string;
    displayName: string;
    host: string;
    port: number;
    username: string;
    password: string;
      keywordMode?: 'fokusmail' | 'thunderbird' | 'off';
  }>;
}): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const res = await FokusMailNative.configureBackgroundSync(options);
    return Boolean(res.ok);
  } catch {
    return false;
  }
}

export interface AppendMessageRequest {
  imapHost: string;
  imapPort: number;
  username: string;
  password: string;
  mailbox: string;
  fromEmail: string;
  fromName: string;
  toEmail: string;
  cc?: string;
  subject: string;
  body: string;
  bodyHtml?: string;
  inReplyTo?: string;
  references?: string[];
  flags?: string[];
  attachments?: SendMailAttachment[];
}

/** Appends a draft or sent message directly into an IMAP mailbox (e.g. Drafts / Sent). */
export async function appendServerMessage(
  req: AppendMessageRequest
): Promise<{ok: boolean; uid?: string; message: string}> {
  if (Capacitor.isNativePlatform()) {
    return {ok: false, message: 'Server-Entwurfssync auf Web/Desktop aktiv.'};
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 45_000);
  try {
    const res = await fetch('/api/imap/append', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'FokusMail',
      },
      body: JSON.stringify(req),
      signal: controller.signal,
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {ok: false, message: 'Kein IMAP-Server erreichbar.'};
    }
    const data = (await res.json()) as {ok?: boolean; uid?: string; message?: string};
    return {
      ok: Boolean(res.ok && data.ok),
      uid: data.uid,
      message: data.message || (res.ok ? 'Gespeichert.' : 'Speichern fehlgeschlagen.'),
    };
  } catch {
    return {ok: false, message: 'Netzwerkfehler beim Speichern auf dem Server.'};
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface IncomingIntentPayload {
  type: 'mailto' | 'share';
  url?: string;
  subject?: string;
  body?: string;
  attachments?: Array<{name: string; mimeType: string; sizeBytes: number; contentBase64: string}>;
}

/** Returns (once) an incoming Android mailto: or ACTION_SEND share intent. */
export async function consumeIncomingIntent(): Promise<IncomingIntentPayload | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await FokusMailNative.consumeIncomingIntent();
    if (res.type === 'mailto' || res.type === 'share') {
      return {
        type: res.type,
        url: res.url,
        subject: res.subject,
        body: res.body,
        attachments: res.attachments,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** Triggers Android device biometric/PIN/pattern unlock dialog when available. */
export async function requestNativeDeviceUnlock(
  title = 'FokusMail entsperren',
  subtitle = 'Bitte bestätige deine Identität'
): Promise<{ok: boolean; unsupported?: boolean}> {
  if (!Capacitor.isNativePlatform()) return {ok: false, unsupported: true};
  try {
    return await FokusMailNative.requestDeviceUnlock({title, subtitle});
  } catch {
    return {ok: false, unsupported: true};
  }
}


export function isAndroidPlatform():boolean{return Capacitor.isNativePlatform()&&Capacitor.getPlatform()==='android';}
export function isAndroidNativeVault():boolean{try{return isAndroidPlatform()&&window.localStorage.getItem('fokusmail_android_keystore_enabled')==='true';}catch{return false;}}
export async function encryptWithAndroidKeystore(logicalKey:string,plaintext:string){
 const r=await FokusMailNative.encryptVaultRecord({logicalKey,plaintext});if(!r.ok)throw new Error(r.code||'VAULT_ENCRYPT_FAILED');
 if(r.v!==2||!r.iv||!r.ct)throw new Error('Ungültige Android-Keystore-Antwort.');return {v:2 as const,iv:r.iv,ct:r.ct};
}
export async function decryptWithAndroidKeystore(logicalKey:string,iv:string,ct:string):Promise<string>{
 const r=await FokusMailNative.decryptVaultRecord({logicalKey,iv,ct});if(!r.ok)throw new Error(r.code||'VAULT_DECRYPT_FAILED');
 if(typeof r.plaintext!=='string')throw new Error('Ungültige Android-Keystore-Antwort.');return r.plaintext;
}
export async function deleteAndroidVaultKey():Promise<void>{if(isAndroidNativeVault())await FokusMailNative.deleteVaultKey();}

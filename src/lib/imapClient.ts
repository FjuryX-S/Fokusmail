import {Capacitor, registerPlugin} from '@capacitor/core';
import {isEncryptionSupported, loadEncrypted, saveEncrypted} from './secureStorage';

const CREDS_VAULT_KEY = 'creds_v1';

interface FokusMailNativeRawItem {
  uid: string;
  isRead: boolean;
  rawHeaders: string;
  rawBody: string;
}

interface FokusMailNativeResult {
  ok: boolean;
  code: string;
  message: string;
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
  fetchInbox(options: {
    host: string;
    port: number;
    username: string;
    password: string;
    limit?: number;
    offset?: number;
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
    subject: string;
    body: string;
  }): Promise<FokusMailNativeResult>;
}

const FokusMailNative = registerPlugin<FokusMailNativeAPI>('FokusMailNative');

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

export interface ParsedIncomingMail {
  uid: string;
  fromName: string;
  fromEmail: string;
  toEmail: string;
  cc?: string;
  subject: string;
  body: string;
  receivedAt: string;
  isRead: boolean;
  hasUnsubscribeHeader: boolean;
  hasExternalImages: boolean;
}

export interface FetchInboxResponse {
  ok: boolean;
  status: 'ok' | 'auth_failed' | 'server_error' | 'offline_no_server';
  message: string;
  inboxTotal?: number;
  totalUids?: number;
  hasMore?: boolean;
  nextOffset?: number;
  messages: ParsedIncomingMail[];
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
  subject: string;
  body: string;
}

export interface SendMailResponse {
  ok: boolean;
  status: 'sent' | 'auth_failed' | 'server_error' | 'offline_no_server';
  message: string;
}

function mapNativeStatus(code?: string): 'auth_failed' | 'server_error' {
  return code === 'AUTH_FAILED' ? 'auth_failed' : 'server_error';
}

function decodeBase64Bytes(b64: string, charset: string): string {
  try {
    const clean = b64.replace(/\s+/g, '');
    const binary = atob(clean);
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

/**
 * Safely converts an HTML mail part to plain text without ever injecting raw HTML.
 */
function stripHtmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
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

function extractReadableBody(rawBody: string): {text: string; hasExternalImages: boolean} {
  if (!rawBody) return {text: '', hasExternalImages: false};
  const bounded = rawBody.length > 64_000 ? rawBody.slice(0, 64_000) : rawBody;
  const hasExternalImages = /<img[^>]+src=["']https?:\/\//i.test(bounded);

  // Best-effort extraction from multipart MIME payloads
  const boundaryMatch = /boundary=["']?([^"';\r\n]+)["']?/i.exec(bounded);
  if (boundaryMatch) {
    const boundary = boundaryMatch[1];
    const parts = bounded.split(`--${boundary}`);
    let plainCandidate = '';
    let htmlCandidate = '';

    for (const part of parts) {
      const sepIdx = part.search(/\r?\n\r?\n/);
      if (sepIdx === -1) continue;
      const partHeaders = part.slice(0, sepIdx);
      let partContent = part.slice(sepIdx).replace(/^\r?\n\r?\n/, '').trim();
      if (!partContent || partContent === '--') continue;

      const isPlain = /content-type:\s*text\/plain/i.test(partHeaders);
      const isHtml = /content-type:\s*text\/html/i.test(partHeaders);
      if (!isPlain && !isHtml) continue;

      const charsetMatch = /charset=["']?([^"';\r\n]+)["']?/i.exec(partHeaders);
      const charset = charsetMatch ? charsetMatch[1] : 'utf-8';
      const isQp = /content-transfer-encoding:\s*quoted-printable/i.test(partHeaders);
      const isB64 = /content-transfer-encoding:\s*base64/i.test(partHeaders);

      if (isB64) {
        partContent = decodeBase64Bytes(partContent, charset);
      } else if (isQp) {
        partContent = decodeQuotedPrintableBytes(partContent, charset);
      }

      if (isPlain && !plainCandidate) plainCandidate = partContent.trim();
      if (isHtml && !htmlCandidate) htmlCandidate = partContent.trim();
    }

    if (plainCandidate) return {text: plainCandidate.slice(0, 8_000), hasExternalImages};
    if (htmlCandidate) return {text: stripHtmlToText(htmlCandidate).slice(0, 8_000), hasExternalImages};
  }

  let body = bounded.trim();
  if (/=\r?\n|=[0-9A-F]{2}/.test(body)) {
    body = decodeQuotedPrintableBytes(body, 'utf-8');
  }
  if (/<(html|body|div|table|p|br)\b/i.test(body)) {
    return {text: stripHtmlToText(body).slice(0, 8_000), hasExternalImages};
  }
  return {text: body.slice(0, 8_000), hasExternalImages};
}

function parseRawFetchedMessage(item: FokusMailNativeRawItem): ParsedIncomingMail {
  const headers = unfoldHeaders(item.rawHeaders || '');
  const from = parseAddressHeader(headers.get('from') || '');
  const to = parseAddressHeader(headers.get('to') || '');
  const ccRaw = headers.get('cc');
  const cc = ccRaw ? parseAddressHeader(ccRaw).email : undefined;
  const subject = decodeMimeWords(headers.get('subject') || '').trim() || '(Ohne Betreff)';
  const dateHeader = headers.get('date') || '';
  const parsedDate = Date.parse(dateHeader);
  const receivedAt = Number.isFinite(parsedDate)
    ? new Date(parsedDate).toISOString()
    : new Date().toISOString();
  const hasUnsubscribeHeader = headers.has('list-unsubscribe');
  const {text, hasExternalImages} = extractReadableBody(item.rawBody || '');

  return {
    uid: item.uid,
    fromName: from.name,
    fromEmail: from.email,
    toEmail: to.email,
    cc: cc || undefined,
    subject,
    body: text || '(Kein darstellbarer Textinhalt)',
    receivedAt,
    isRead: Boolean(item.isRead),
    hasUnsubscribeHeader,
    hasExternalImages,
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
  req: ImapVerifyRequest & {limit?: number; offset?: number}
): Promise<FetchInboxResponse> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await FokusMailNative.fetchInbox({
        host: req.imapHost,
        port: req.imapPort,
        username: req.username,
        password: req.password,
        limit: req.limit ?? 50,
        offset: req.offset ?? 0,
      });
      if (res.ok) {
        const rawItems = Array.isArray(res.items) ? res.items : [];
        return {
          ok: true,
          status: 'ok',
          message: res.message || 'Posteingang abgerufen.',
          inboxTotal: typeof res.inboxTotal === 'number' ? res.inboxTotal : undefined,
          totalUids: typeof res.totalUids === 'number' ? res.totalUids : undefined,
          hasMore: Boolean(res.hasMore),
          nextOffset: typeof res.nextOffset === 'number' ? res.nextOffset : undefined,
          messages: rawItems.map(parseRawFetchedMessage),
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
    const res = await fetch('/api/imap/fetch', {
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
        limit: req.limit ?? 50,
        offset: req.offset ?? 0,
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
        messages: [],
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      code?: string;
      message?: string;
      inboxTotal?: number;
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
        totalUids: typeof data.totalUids === 'number' ? data.totalUids : undefined,
        hasMore: Boolean(data.hasMore),
        nextOffset: typeof data.nextOffset === 'number' ? data.nextOffset : undefined,
        messages: rawItems.map(parseRawFetchedMessage),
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
        subject: req.subject,
        body: req.body,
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
        status: mapNativeStatus(res.code),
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
  const timeout = window.setTimeout(() => controller.abort(), 20_000);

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
      status: res.status === 401 || data.code === 'AUTH_FAILED' ? 'auth_failed' : 'server_error',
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

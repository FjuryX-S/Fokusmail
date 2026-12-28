/**
 * Lokales Express-5-Backend und direkter TLS-IMAP/SMTP-Client für FokusMail.
 *
 * Aufgaben:
 * - Bietet unter `/api/*` abgesicherte Endpunkte für Konto-Verifikation, Ordnerverwaltung,
 *   Nachrichtenabruf, Suche, Batch-Aktionen, Flag-Sync, APPEND und SMTP-Versand.
 * - Erzwingt verschlüsselte Mail-Ports (IMAP 993, SMTP 465/587), TLS 1.2+ mit Zertifikatsprüfung,
 *   DNS-basierten SSRF-Schutz gegen private/reservierte IP-Bereiche sowie IP-Rate-Limiting.
 * - Unterstützt im Desktop-Modus (`startServer({ desktopToken })`) die Bindung auf `127.0.0.1`
 *   mit obligatorischem Sitzungs-Token (`X-FokusMail-Desktop-Token`).
 * - Liefert im Web-Modus im Entwicklungsbetrieb Vite-Middleware und in Produktion `dist/` aus.
 *
 * Schnittstellenübersicht: siehe `docs/API.md` und `docs/SECURITY.md`.
 */
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import {fileURLToPath} from 'node:url';
import express, {type NextFunction, type Request, type Response} from 'express';
import {parseImapListLine, type ListedFolder} from './src/lib/imapList.ts';
import {sanitizeActions, sanitizeUidList, sanitizeSearchQuery, sanitizeOutgoingAttachments, isValidMailboxPath, parseCapabilities, buildActionCommands, parseCopyUid, looksLikeNotFound, type OutgoingAttachmentPayload, type ServerAction, type ServerActionResult} from './src/lib/imapActions.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PORT = Number(process.env.PORT) || 3000;
const DEFAULT_HOST = process.env.HOST || '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';
let activeDesktopToken = process.env.FOKUSMAIL_DESKTOP_TOKEN || '';

const HOSTNAME_REGEX =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
const CONTROL_CHAR_REGEX = /[\r\n\0\x01-\x1f\x7f]/;
const CONTROL_CHAR_GLOBAL_REGEX = /[\r\n\0\x01-\x1f\x7f]/g;

// Strictly permit only encrypted mail ports to prevent port scanning or plaintext auth.
const ALLOWED_IMAP_TLS_PORTS = new Set([993]);
const ALLOWED_SMTP_TLS_PORTS = new Set([465, 587]);

// Lightweight per-IP rate limiter (max 8 requests / 60s, hard-capped map size)
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 8;
// Mail sync pages through several folders in batches, so it gets its own, larger budget
const FETCH_RATE_MAX_REQUESTS = 120;
const MAX_RATE_BUCKETS = 2_000;
const rateBuckets = new Map<string, {count: number; resetAt: number}>();

function isRateLimited(ip: string, scope = 'default', maxRequests = RATE_MAX_REQUESTS): boolean {
  const bucketKey = `${scope}:${ip}`;
  const now = Date.now();
  const entry = rateBuckets.get(bucketKey);
  if (!entry || now >= entry.resetAt) {
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      for (const [k, v] of rateBuckets) {
        if (now >= v.resetAt) rateBuckets.delete(k);
      }
      if (rateBuckets.size >= MAX_RATE_BUCKETS) {
        const oldestKey = rateBuckets.keys().next().value;
        if (oldestKey !== undefined) rateBuckets.delete(oldestKey);
      }
    }
    rateBuckets.set(bucketKey, {count: 1, resetAt: now + RATE_WINDOW_MS});
    return false;
  }
  entry.count += 1;
  return entry.count > maxRequests;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateOrReservedIpv4(ip);
  if (ver === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    // IPv4-mapped IPv6 addresses (dotted-quad ::ffff:127.0.0.1, expanded 0:0:0:0:0:ffff:..., or hex ::ffff:7f00:1)
    const mappedPrefix = lower.startsWith('::ffff:')
      ? lower.slice(7)
      : lower.startsWith('0:0:0:0:0:ffff:')
        ? lower.slice(15)
        : null;
    if (mappedPrefix !== null) {
      if (net.isIP(mappedPrefix) === 4) return isPrivateOrReservedIpv4(mappedPrefix);
      const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mappedPrefix);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        const dotted = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateOrReservedIpv4(dotted);
      }
      return true;
    }
    // Deprecated IPv4-compatible IPv6 (::127.0.0.1)
    const compatMatch = /^::(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (compatMatch && net.isIP(compatMatch[1]) === 4) {
      return isPrivateOrReservedIpv4(compatMatch[1]);
    }
    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8),
    // NAT64 (64:ff9b::/96), 6to4 (2002::/16), documentation (2001:db8::/32), discard-only (100::/64)
    if (
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('ff') ||
      lower.startsWith('64:ff9b:') ||
      lower.startsWith('2002:') ||
      lower.startsWith('2001:db8:') ||
      lower.startsWith('2001:0db8:') ||
      lower.startsWith('100::') ||
      lower.startsWith('0100:')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

function isBlockedHostname(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    !HOSTNAME_REGEX.test(lower)
  );
}

function escapeImapQuoted(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function isDesktopAuthorized(req: Request): boolean {
  if (!activeDesktopToken) return true;
  const provided = req.headers['x-fokusmail-desktop-token'];
  if (typeof provided !== 'string') return false;
  const expectedBuf = Buffer.from(activeDesktopToken, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function isSameOrigin(req: Request): boolean {
  if (!isDesktopAuthorized(req)) return false;
  const origin = req.headers.origin;
  if (!origin) {
    // Require custom header when Origin is absent
    return req.headers['x-requested-with'] === 'FokusMail';
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const host = String(req.headers.host || '').trim().toLowerCase();
    if (originHost === host) return true;
    if (!activeDesktopToken) {
      const forwardedHost = String(req.headers['x-forwarded-host'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      return forwardedHost !== '' && originHost === forwardedHost;
    }
    return false;
  } catch {
    return false;
  }
}

interface ImapCheckOutcome {
  ok: boolean;
  code: 'OK' | 'AUTH_FAILED' | 'CONNECT_FAILED' | 'DELIVERY_UNKNOWN';
  message: string;
  inboxTotal?: number;
  inboxUnseen?: number;
}

export interface RawFetchedMail {
  uid: string;
  isRead: boolean;
  isStarred?: boolean;
  keywords?: string[];
  rawHeaders: string;
  rawBody: string;
  truncated?: boolean;
  rawSizeBytes?: number;
}

const SYSTEM_IMAP_FLAGS = new Set([
  '\\seen',
  '\\answered',
  '\\flagged',
  '\\deleted',
  '\\draft',
  '\\recent',
]);
const SAFE_IMAP_KEYWORD = /^\$?[A-Za-z0-9._-]{1,64}$/;

function parseFetchFlags(line: string): {isRead: boolean; isStarred: boolean; keywords: string[]} {
  const match = /\bFLAGS\s*\(([^)]*)\)/i.exec(line);
  if (!match) return {isRead: false, isStarred: false, keywords: []};
  let isRead = false;
  let isStarred = false;
  const keywords: string[] = [];
  const seen = new Set<string>();
  for (const token of match[1].trim().split(/\s+/).filter(Boolean)) {
    const lower = token.toLowerCase();
    if (lower === '\\seen') isRead = true;
    else if (lower === '\\flagged') isStarred = true;
    else if (
      !SYSTEM_IMAP_FLAGS.has(lower) &&
      !token.startsWith('\\') &&
      SAFE_IMAP_KEYWORD.test(token) &&
      !seen.has(lower)
    ) {
      seen.add(lower);
      keywords.push(token);
    }
  }
  return {isRead, isStarred, keywords};
}

interface ImapFetchOutcome {
  ok: boolean;
  code: 'OK' | 'AUTH_FAILED' | 'CONNECT_FAILED';
  message: string;
  inboxTotal?: number;
  uidValidity?: string;
  totalUids?: number;
  hasMore?: boolean;
  nextOffset?: number;
  items: RawFetchedMail[];
}

const EMAIL_REGEX = /^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]{2,}$/;

function isAsciiString(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) > 127) return false;
  }
  return true;
}

function encodeMimeHeader(value: string): string {
  const clean = value.replace(/[\r\n\0]/g, '').trim();
  if (isAsciiString(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function wrapBase64Lines(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const lines: string[] = [];
  for (let i = 0; i < clean.length; i += 76) {
    lines.push(clean.slice(i, i + 76));
  }
  return lines.join('\r\n');
}

const SAFE_RFC_MSGID_RE = /^<?([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+)>?$/;

function sanitizeRfcMessageId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.replace(/[\r\n\0]/g, '').trim();
  const m = SAFE_RFC_MSGID_RE.exec(trimmed);
  if (!m) return undefined;
  return `<${m[1].slice(0, 220)}>`;
}

function sanitizeRfcReferences(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const id = sanitizeRfcMessageId(item);
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
      if (out.length >= 20) break;
    }
  }
  return out;
}

function buildRfc5322Message(params: {
  fromEmail: string;
  fromName: string;
  toEmail: string;
  cc: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string[];
  autoSubmitted?: boolean;
  subject: string;
  body: string;
  bodyHtml?: string;
  attachments?: OutgoingAttachmentPayload[];
  forAppend?: boolean;
}): string {
  const domain = params.fromEmail.split('@')[1] || 'fokusmail.local';
  const safeName = params.fromName.replace(/[\r\n\0"]/g, '').trim();
  const fromLine = safeName
    ? isAsciiString(safeName)
      ? `From: "${safeName}" <${params.fromEmail}>`
      : `From: ${encodeMimeHeader(safeName)} <${params.fromEmail}>`
    : `From: <${params.fromEmail}>`;

  const ccFormatted = params.cc
    ? params.cc
        .split(/[;,]+/)
        .map((s) => s.trim())
        .filter((addr) => addr !== '' && EMAIL_REGEX.test(addr) && !CONTROL_CHAR_REGEX.test(addr))
        .map((addr) => `<${addr}>`)
        .join(', ')
    : '';

  const safeInReplyTo = sanitizeRfcMessageId(params.inReplyTo);
  const safeRefs = sanitizeRfcReferences(params.references);

  // Note: Bcc is strictly sent via SMTP RCPT TO and NEVER written into RFC 5322 headers.
  const baseHeaders = [
    fromLine,
    params.toEmail ? `To: <${params.toEmail}>` : '',
    ...(ccFormatted ? [`Cc: ${ccFormatted}`] : []),
    ...(params.replyTo ? [`Reply-To: <${params.replyTo}>`] : []),
    ...(safeInReplyTo ? [`In-Reply-To: ${safeInReplyTo}`] : []),
    ...(safeRefs.length > 0 ? [`References: ${safeRefs.join(' ')}`] : []),
    ...(params.autoSubmitted ? ['Auto-Submitted: auto-replied', 'Precedence: bulk'] : []),
    `Subject: ${encodeMimeHeader(params.subject || '(Ohne Betreff)')}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
  ].filter(Boolean);

  // Normalize line endings and apply SMTP dot-stuffing per RFC 5321 §4.5.2 (only for SMTP DATA)
  const normalizeText = (raw: string) =>
    raw
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((line) => (!params.forAppend && line.startsWith('.') ? `.${line}` : line))
      .join('\r\n');

  const normalizedBody = normalizeText(params.body);
  const hasHtml = typeof params.bodyHtml === 'string' && params.bodyHtml.trim().length > 0;
  const normalizedHtml = hasHtml ? normalizeText(params.bodyHtml!) : '';
  const attachments = params.attachments ?? [];

  const buildBodyBlock = (): {header: string; content: string} => {
    if (!hasHtml) {
      return {
        header: 'Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit',
        content: normalizedBody,
      };
    }
    const altBoundary = `=_FokusMailAlt_${crypto.randomBytes(10).toString('hex')}`;
    const wrappedHtml = `<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;font-size:14px;line-height:1.5;color:#1a2433;">${normalizedHtml}</body></html>`;
    return {
      header: `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      content: [
        `--${altBoundary}`,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: 8bit',
        '',
        normalizedBody,
        `--${altBoundary}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: 8bit',
        '',
        wrappedHtml,
        `--${altBoundary}--`,
      ].join('\r\n'),
    };
  };

  const bodyBlock = buildBodyBlock();

  if (attachments.length === 0) {
    return `${[...baseHeaders, bodyBlock.header].join('\r\n')}\r\n\r\n${bodyBlock.content}`;
  }

  const boundary = `=_FokusMail_${crypto.randomBytes(12).toString('hex')}`;
  const parts: string[] = [
    `--${boundary}\r\n${bodyBlock.header}\r\n\r\n${bodyBlock.content}`,
  ];
  for (const att of attachments) {
    const encodedName = isAsciiString(att.name)
      ? `"${att.name.replace(/"/g, '_')}"`
      : `"${encodeMimeHeader(att.name)}"`;
    const rfc5987 = encodeURIComponent(att.name);
    parts.push(
      `--${boundary}\r\n` +
        `Content-Type: ${att.mimeType}; name=${encodedName}\r\n` +
        `Content-Disposition: attachment; filename=${encodedName}; filename*=UTF-8''${rfc5987}\r\n` +
        `Content-Transfer-Encoding: base64\r\n\r\n` +
        wrapBase64Lines(att.contentBase64)
    );
  }
  return `${[
    ...baseHeaders,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ].join('\r\n')}\r\n\r\n${parts.join('\r\n')}\r\n--${boundary}--`;
}

/**
 * Fetches up to `limit` newest messages from one mailbox (default INBOX) over pinned-IP TLSv1.2+
 * using non-destructive BODY.PEEK so unread status is never changed on the server.
 */
export async function fetchImapOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string,
  limit: number,
  offset: number,
  mailbox = 'INBOX',
  bodyBytes = 262_144,
  excludeUids?: Set<string>,
  testOptions?: {tlsCa?: Buffer; timeoutMs?: number; socketPort?: number}
): Promise<ImapFetchOutcome> {
  return new Promise<ImapFetchOutcome>((resolve) => {
    let settled = false;
    let rawBuf = Buffer.alloc(0);
    let stage: 'greeting' | 'login' | 'select' | 'search' | 'fetching' | 'done' = 'greeting';
    let inboxTotal: number | undefined;
    let uidValidity: string | undefined;
    const allUids: string[] = [];
    let totalUids = 0;
    let candidateCount = 0;
    let endOffset = 0;
    const items: RawFetchedMail[] = [];
    let inItem = false;
    let curUid = '';
    let curIsRead = false;
    let curIsStarred = false;
    let curKeywords: string[] = [];
    let curHeaders = '';
    let curBody = '';
    let waitingLiteralBytes = 0;
    let waitingLiteralTarget: 'headers' | 'body' | 'discard' = 'discard';
    let pendingTarget: 'headers' | 'body' | 'discard' = 'discard';

    const flushCurrentItem = () => {
      if (inItem && curUid) {
        const bodyLenBytes = Buffer.byteLength(curBody, 'utf8');
        const safeCap = Math.max(16_384, Math.min(262_144, bodyBytes));
        items.push({
          uid: curUid,
          isRead: curIsRead,
          isStarred: curIsStarred,
          ...(curKeywords.length > 0 ? {keywords: curKeywords} : {}),
          rawHeaders: curHeaders,
          rawBody: curBody,
          ...(bodyLenBytes >= safeCap - 512 ? {truncated: true} : {}),
        });
      }
      inItem = false;
      curUid = '';
      curIsRead = false;
      curIsStarred = false;
      curKeywords = [];
      curHeaders = '';
      curBody = '';
      pendingTarget = 'discard';
    };

    const finish = (outcome: ImapFetchOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('A999 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const startBatchFetch = () => {
      allUids.reverse();
      totalUids = allUids.length;
      const candidateUids =
        excludeUids && excludeUids.size > 0
          ? allUids.filter((u) => !excludeUids.has(u))
          : allUids;
      candidateCount = candidateUids.length;
      const start = Math.min(offset, candidateUids.length);
      endOffset = Math.min(start + limit, candidateUids.length);
      const pageUids = start < endOffset ? candidateUids.slice(start, endOffset) : [];
      if (pageUids.length === 0) {
        stage = 'done';
        finish({
          ok: true,
          code: 'OK',
          message: 'Posteingang erfolgreich abgerufen.',
          inboxTotal,
          totalUids,
          hasMore: false,
          nextOffset: endOffset,
          items: [],
        });
        return;
      }
      stage = 'fetching';
      const safeBodyBytes = Math.max(16_384, Math.min(262_144, bodyBytes));
      socket.write(
        `F10 UID FETCH ${pageUids.join(',')} (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO CC REPLY-TO SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST CONTENT-TYPE CONTENT-TRANSFER-ENCODING MIME-VERSION)] BODY.PEEK[TEXT]<0.${safeBodyBytes}>)\r\n`
      );
    };

    const socket = tls.connect({
      host: resolvedIp,
      port: testOptions?.socketPort ?? port,
      servername,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      ...(testOptions?.tlsCa ? {ca: testOptions.tlsCa} : {}),
    });

    const timer = setTimeout(() => {
      flushCurrentItem();
      finish({
        ok: items.length > 0,
        code: items.length > 0 ? 'OK' : 'CONNECT_FAILED',
        message:
          items.length > 0
            ? 'Teil des Posteingangs abgerufen.'
            : 'Zeitüberschreitung beim Abruf vom IMAP-Server.',
        inboxTotal,
        totalUids,
        hasMore: endOffset < candidateCount,
        nextOffset: endOffset,
        items,
      });
    }, testOptions?.timeoutMs ?? 25_000);

    const processBuffer = () => {
      while (!settled) {
        if (waitingLiteralBytes > 0) {
          if (rawBuf.length < waitingLiteralBytes) return;
          const literalBuf = rawBuf.subarray(0, waitingLiteralBytes);
          rawBuf = rawBuf.subarray(waitingLiteralBytes);
          waitingLiteralBytes = 0;
          if (inItem && waitingLiteralTarget !== 'discard') {
            let literalChunk: string;
            try {
              literalChunk = new TextDecoder('utf-8', {fatal: true}).decode(literalBuf);
            } catch {
              literalChunk = new TextDecoder('windows-1252').decode(literalBuf);
            }
            if (waitingLiteralTarget === 'headers') {
              curHeaders += literalChunk;
            } else if (waitingLiteralTarget === 'body') {
              curBody += literalChunk;
            }
          }
          waitingLiteralTarget = 'discard';
          continue;
        }

        const nlIdx = rawBuf.indexOf('\r\n');
        if (nlIdx === -1) return;
        const line = rawBuf.subarray(0, nlIdx).toString('utf8');
        rawBuf = rawBuf.subarray(nlIdx + 2);

        if (stage === 'fetching') {
          const upper = line.toUpperCase();
          if (upper.startsWith('F10 OK') || upper.startsWith('F10 NO') || upper.startsWith('F10 BAD')) {
            flushCurrentItem();
            stage = 'done';
            const isOk = upper.startsWith('F10 OK') || items.length > 0;
            finish({
              ok: isOk,
              code: isOk ? 'OK' : 'CONNECT_FAILED',
              message: isOk
                ? 'Posteingang erfolgreich abgerufen.'
                : 'Nachrichten konnten vom IMAP-Server nicht abgerufen werden.',
              inboxTotal,
              uidValidity,
              totalUids,
              hasMore: endOffset < candidateCount,
              nextOffset: endOffset,
              items,
            });
            return;
          }
          if (/^\*\s+\d+\s+FETCH\s*\(/i.test(line)) {
            flushCurrentItem();
            inItem = true;
          }
          if (inItem) {
            const uidMatch = /\bUID\s+(\d+)\b/i.exec(line);
            if (uidMatch) curUid = uidMatch[1];
            if (/\bFLAGS\s*\(/i.test(line)) {
              const parsedFlags = parseFetchFlags(line);
              if (parsedFlags.isRead) curIsRead = true;
              if (parsedFlags.isStarred) curIsStarred = true;
              if (parsedFlags.keywords.length > 0) curKeywords = parsedFlags.keywords;
            }
          }
        }

        const litMatch = /\{(\d+)\}$/.exec(line);
        if (litMatch) {
          const byteLen = Number(litMatch[1]);
          if (Number.isInteger(byteLen) && byteLen > 0) {
            if (byteLen > 50_000_000) {
              flushCurrentItem();
              finish({
                ok: items.length > 0,
                code: items.length > 0 ? 'OK' : 'CONNECT_FAILED',
                message: 'Nachricht überschreitet das Größenlimit.',
                inboxTotal,
                totalUids,
                hasMore: endOffset < candidateCount,
                nextOffset: endOffset,
                items,
              });
              return;
            }
            if (byteLen <= 524_288) {
              const upper = line.toUpperCase();
              if (upper.includes('BODY[HEADER')) {
                waitingLiteralTarget = 'headers';
              } else if (upper.includes('BODY[TEXT]')) {
                waitingLiteralTarget = 'body';
              } else {
                waitingLiteralTarget = pendingTarget;
              }
            } else {
              waitingLiteralTarget = 'discard';
            }
            pendingTarget = 'discard';
            waitingLiteralBytes = byteLen;
            continue;
          }
        }

        if (stage === 'greeting') {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            stage = 'login';
            socket.write(`A1 LOGIN ${escapeImapQuoted(username)} ${escapeImapQuoted(password)}\r\n`);
          } else if (/^\*\s+BYE\b/i.test(line)) {
            finish({
              ok: false,
              code: 'CONNECT_FAILED',
              message: 'Der IMAP-Server hat die Verbindung abgelehnt.',
              items: [],
            });
            return;
          }
        } else if (stage === 'login') {
          if (/^A1\s+OK\b/i.test(line)) {
            stage = 'select';
            socket.write(`A2 SELECT ${escapeImapQuoted(mailbox)}\r\n`);
          } else if (/^A1\s+(NO|BAD)\b/i.test(line)) {
            finish({
              ok: false,
              code: 'AUTH_FAILED',
              message: 'Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten.',
              items: [],
            });
            return;
          }
        } else if (stage === 'select') {
          const existsMatch = /^\*\s+(\d+)\s+EXISTS\b/i.exec(line);
          if (existsMatch) inboxTotal = Number(existsMatch[1]);
          const validityMatch = /\[UIDVALIDITY\s+(\d+)\]/i.exec(line);
          if (validityMatch) uidValidity = validityMatch[1];
          if (/^A2\s+OK\b/i.test(line)) {
            stage = 'search';
            socket.write('A3 UID SEARCH ALL\r\n');
          } else if (/^A2\s+(NO|BAD)\b/i.test(line)) {
            finish({
              ok: false,
              code: 'CONNECT_FAILED',
              message:
                mailbox.toUpperCase() === 'INBOX'
                  ? 'Der Posteingang (INBOX) konnte nicht geöffnet werden.'
                  : 'Der Ordner konnte nicht geöffnet werden.',
              items: [],
            });
            return;
          }
        } else if (stage === 'search') {
          if (/^\*\s+SEARCH\b/i.test(line)) {
            const nums = line.slice(8).match(/\b\d+\b/g) || [];
            allUids.push(...nums);
          } else if (/^A3\s+(OK|NO|BAD)\b/i.test(line)) {
            startBatchFetch();
          }
        } else if (stage === 'fetching') {
          const upper = line.toUpperCase();
          if (upper.includes('BODY[HEADER')) pendingTarget = 'headers';
          if (upper.includes('BODY[TEXT]')) pendingTarget = 'body';
        }
      }
    };

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (rawBuf.length + chunk.length > 20_000_000) {
        flushCurrentItem();
        finish({
          ok: items.length > 0,
          code: items.length > 0 ? 'OK' : 'CONNECT_FAILED',
          message: 'Antwortgröße des IMAP-Servers überschritten.',
          inboxTotal,
          totalUids,
          hasMore: endOffset < candidateCount,
          nextOffset: endOffset,
          items,
        });
        return;
      }
      rawBuf = Buffer.concat([rawBuf, chunk]);
      processBuffer();
    });

    socket.on('error', () => {
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Verbindung zum IMAP-Server fehlgeschlagen.',
        items,
      });
    });

    socket.on('end', () => {
      if (!settled) {
        finish({
          ok: items.length > 0,
          code: items.length > 0 ? 'OK' : 'CONNECT_FAILED',
          message:
            items.length > 0
              ? 'Posteingang teilweise abgerufen.'
              : 'Der IMAP-Server hat die Verbindung unerwartet beendet.',
          inboxTotal,
          items,
        });
      }
    });
  });
}

interface ImapFoldersOutcome {
  ok: boolean;
  code: 'OK' | 'AUTH_FAILED' | 'CONNECT_FAILED';
  message: string;
  folders: ListedFolder[];
}

/**
 * Lists all mailboxes (IMAP LIST "" "*") over pinned-IP TLSv1.2+. Read-only.
 */
async function listImapFoldersOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string
): Promise<ImapFoldersOutcome> {
  return new Promise<ImapFoldersOutcome>((resolve) => {
    let settled = false;
    let buffer = '';
    let stage: 'greeting' | 'login' | 'list' = 'greeting';
    const folders: ListedFolder[] = [];

    const finish = (outcome: ImapFoldersOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('A99 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const socket = tls.connect({
      host: resolvedIp,
      port: testOptions?.socketPort ?? port,
      servername,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      ...(testOptions?.tlsCa ? {ca: testOptions.tlsCa} : {}),
    });

    const timer = setTimeout(() => {
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Zeitüberschreitung beim Abruf der Ordnerliste.',
        folders: [],
      });
    }, testOptions?.timeoutMs ?? 20_000);

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > 2_000_000) {
        finish({ok: false, code: 'CONNECT_FAILED', message: 'Antwortgröße des IMAP-Servers überschritten.', folders: []});
        return;
      }
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);

        if (stage === 'greeting') {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            stage = 'login';
            socket.write(`A1 LOGIN ${escapeImapQuoted(username)} ${escapeImapQuoted(password)}\r\n`);
          } else if (/^\*\s+BYE\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Der IMAP-Server hat die Verbindung abgelehnt.', folders: []});
            return;
          }
        } else if (stage === 'login') {
          if (/^A1\s+OK\b/i.test(line)) {
            stage = 'list';
            socket.write('A2 LIST "" "*"\r\n');
          } else if (/^A1\s+(NO|BAD)\b/i.test(line)) {
            finish({
              ok: false,
              code: 'AUTH_FAILED',
              message: 'Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten.',
              folders: [],
            });
            return;
          }
        } else if (stage === 'list') {
          const folder = parseImapListLine(line);
          if (folder) {
            folders.push(folder);
          } else if (/^A2\s+OK\b/i.test(line)) {
            finish({ok: true, code: 'OK', message: 'Ordner abgerufen.', folders});
            return;
          } else if (/^A2\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Die Ordnerliste konnte nicht abgerufen werden.', folders: []});
            return;
          }
        }
      }
    });

    socket.on('error', () => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Verbindung zum IMAP-Server fehlgeschlagen.', folders: []});
    });

    socket.on('end', () => {
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Der IMAP-Server hat die Verbindung unerwartet beendet.',
        folders: [],
      });
    });
  });
}

interface ImapCreateFolderOutcome {
  ok: boolean;
  code: 'OK' | 'AUTH_FAILED' | 'CONNECT_FAILED';
  message: string;
  alreadyExists?: boolean;
}

/**
 * Creates and subscribes an IMAP mailbox over pinned-IP TLSv1.2+.
 * Treats ALREADYEXISTS gracefully as success so the button is idempotent.
 */
async function createImapFolderOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string,
  mailbox: string
): Promise<ImapCreateFolderOutcome> {
  return new Promise<ImapCreateFolderOutcome>((resolve) => {
    let settled = false;
    let buffer = '';
    let stage: 'greeting' | 'login' | 'create' | 'subscribe' = 'greeting';
    let alreadyExists = false;

    const finish = (outcome: ImapCreateFolderOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('A99 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const socket = tls.connect({
      host: resolvedIp,
      port,
      servername,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    });

    const timer = setTimeout(() => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Zeitüberschreitung beim Anlegen des Ordners.'});
    }, 20_000);

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > 256_000) {
        finish({ok: false, code: 'CONNECT_FAILED', message: 'Unerwartete Antwortgröße des IMAP-Servers.'});
        return;
      }
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);

        if (stage === 'greeting') {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            stage = 'login';
            socket.write(`A1 LOGIN ${escapeImapQuoted(username)} ${escapeImapQuoted(password)}\r\n`);
          } else if (/^\*\s+BYE\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Der IMAP-Server hat die Verbindung abgelehnt.'});
            return;
          }
        } else if (stage === 'login') {
          if (/^A1\s+OK\b/i.test(line)) {
            stage = 'create';
            socket.write(`A2 CREATE ${escapeImapQuoted(mailbox)}\r\n`);
          } else if (/^A1\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'AUTH_FAILED', message: 'Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten.'});
            return;
          }
        } else if (stage === 'create') {
          if (/^A2\s+OK\b/i.test(line)) {
            stage = 'subscribe';
            socket.write(`A3 SUBSCRIBE ${escapeImapQuoted(mailbox)}\r\n`);
          } else if (/^A2\s+NO\b/i.test(line) && /ALREADYEXISTS|already exists/i.test(line)) {
            alreadyExists = true;
            stage = 'subscribe';
            socket.write(`A3 SUBSCRIBE ${escapeImapQuoted(mailbox)}\r\n`);
          } else if (/^A2\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Der Ordner konnte auf dem Server nicht angelegt werden.'});
            return;
          }
        } else if (stage === 'subscribe') {
          if (/^A3\s+(OK|NO|BAD)\b/i.test(line)) {
            finish({
              ok: true,
              code: 'OK',
              alreadyExists,
              message: alreadyExists ? 'Ordner existiert bereits und wurde abonniert.' : 'Ordner wurde auf dem Server angelegt und abonniert.',
            });
            return;
          }
        }
      }
    });

    socket.on('error', () => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Verbindung zum IMAP-Server fehlgeschlagen.'});
    });

    socket.on('end', () => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Der IMAP-Server hat die Verbindung unerwartet beendet.'});
    });
  });
}

interface ImapSyncFlagItem {
  uid: string;
  isRead: boolean;
  isStarred: boolean;
  keywords: string[];
}

export interface ImapSyncFlagsOutcome {
  ok: boolean;
  code: string;
  message: string;
  complete: boolean;
  uidValidity?: string;
  states: ImapSyncFlagItem[];
}

/**
 * Fetches only UID + FLAGS for an explicit list of cached UIDs using read-only EXAMINE.
 * Minimal bandwidth (~30 bytes per mail) and never alters server state.
 */
export async function syncImapFlagsOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string,
  mailbox: string,
  uids: string[],
  testOptions?: {tlsCa?: Buffer; timeoutMs?: number; socketPort?: number}
): Promise<ImapSyncFlagsOutcome> {
  return new Promise<ImapSyncFlagsOutcome>((resolve) => {
    let settled = false;
    let buffer = '';
    let stage: 'greeting' | 'login' | 'examine' | 'fetch' = 'greeting';
    const states: ImapSyncFlagItem[] = [];
    let uidValidity: string | undefined;
    const requested = new Set(uids);
    const seen = new Set<string>();
    const uidSet = uids.join(',');

    const finish = (outcome: ImapSyncFlagsOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('A99 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const socket = tls.connect({
      host: resolvedIp,
      port: testOptions?.socketPort ?? port,
      servername,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      ...(testOptions?.tlsCa ? {ca: testOptions.tlsCa} : {}),
    });

    const timer = setTimeout(() => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Zeitüberschreitung beim Flag-Abgleich.', complete: false, states: []});
    }, testOptions?.timeoutMs ?? 20_000);

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > 1_000_000) {
        finish({ok: false, code: 'CONNECT_FAILED', message: 'Unerwartete Antwortgröße des IMAP-Servers.', complete: false, states: []});
        return;
      }
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);

        if (stage === 'greeting') {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            stage = 'login';
            socket.write(`A1 LOGIN ${escapeImapQuoted(username)} ${escapeImapQuoted(password)}\r\n`);
          } else if (/^\*\s+BYE\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Der IMAP-Server hat die Verbindung abgelehnt.', complete: false, states: []});
            return;
          }
        } else if (stage === 'login') {
          if (/^A1\s+OK\b/i.test(line)) {
            stage = 'examine';
            socket.write(`A2 EXAMINE ${escapeImapQuoted(mailbox)}\r\n`);
          } else if (/^A1\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'AUTH_FAILED', message: 'Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten.', complete: false, states: []});
            return;
          }
        } else if (stage === 'examine') {
          const validityMatch = /\[UIDVALIDITY\s+(\d+)\]/i.exec(line);
          if (validityMatch) uidValidity = validityMatch[1];
          if (/^A2\s+OK\b/i.test(line)) {
            if (uids.length === 0) {
              finish({ok: true, code: 'OK', message: 'Status abgeglichen.', complete: true, uidValidity, states: []});
              return;
            }
            stage = 'fetch';
            socket.write(`A3 UID FETCH ${uidSet} (UID FLAGS)\r\n`);
          } else if (/^A2\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'MAILBOX_NOT_FOUND', message: 'Ordner auf dem Server nicht gefunden.', complete: false, states: []});
            return;
          }
        } else if (stage === 'fetch') {
          if (/^\*\s+\d+\s+FETCH\b/i.test(line)) {
            const uidMatch = /\bUID\s+(\d+)\b/i.exec(line);
            if (uidMatch && requested.has(uidMatch[1]) && !seen.has(uidMatch[1])) {
              seen.add(uidMatch[1]);
              const parsed = parseFetchFlags(line);
              states.push({
                uid: uidMatch[1],
                isRead: parsed.isRead,
                isStarred: parsed.isStarred,
                keywords: parsed.keywords,
              });
            }
          } else if (/^A3\s+OK\b/i.test(line)) {
            finish({ok: true, code: 'OK', message: 'Status abgeglichen.', complete: true, uidValidity, states});
            return;
          } else if (/^A3\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Flag-Abgleich vom Server abgelehnt.', complete: false, states: []});
            return;
          }
        }
      }
    });

    socket.on('error', () => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Verbindung zum IMAP-Server fehlgeschlagen.', complete: false, states: []});
    });

    socket.on('end', () => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Der IMAP-Server hat die Verbindung unerwartet beendet.', complete: false, states: []});
    });
  });
}

export interface ImapActionsOutcome {
  ok: boolean;
  code: string;
  message: string;
  results: ServerActionResult[];
}

/**
 * Fetches ONE complete message (up to 4 MB) read-only for expanding truncated mails
 * and downloading real MIME attachments.
 */
async function fetchSingleImapMessageOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string,
  mailbox: string,
  uid: string
): Promise<{ok: boolean; code: string; message: string; item?: RawFetchedMail}> {
  const MAX_FULL_BODY_BYTES = 4_194_304;
  return new Promise((resolve) => {
    let settled = false;
    let rawBuf = Buffer.alloc(0);
    let stage: 'greeting' | 'login' | 'examine' | 'fetch' = 'greeting';
    let curHeaders = '';
    let curBody = '';
    let curIsRead = false;
    let curIsStarred = false;
    let curKeywords: string[] = [];
    let curSize: number | undefined;
    let inItem = false;
    let waitingLiteralBytes = 0;
    let waitingLiteralTarget: 'headers' | 'body' | 'discard' = 'discard';
    let pendingTarget: 'headers' | 'body' | 'discard' = 'discard';

    const finish = (outcome: {ok: boolean; code: string; message: string; item?: RawFetchedMail}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('Z99 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const socket = tls.connect({
      host: resolvedIp,
      port,
      servername,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    });

    const timer = setTimeout(() => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Zeitüberschreitung beim vollständigen Laden.'});
    }, 30_000);

    const processBuffer = () => {
      while (!settled) {
        if (waitingLiteralBytes > 0) {
          if (rawBuf.length < waitingLiteralBytes) return;
          const literalBuf = rawBuf.subarray(0, waitingLiteralBytes);
          rawBuf = rawBuf.subarray(waitingLiteralBytes);
          waitingLiteralBytes = 0;
          if (waitingLiteralTarget !== 'discard') {
            let literalChunk: string;
            try {
              literalChunk = new TextDecoder('utf-8', {fatal: true}).decode(literalBuf);
            } catch {
              literalChunk = new TextDecoder('windows-1252').decode(literalBuf);
            }
            if (waitingLiteralTarget === 'headers') curHeaders += literalChunk;
            else if (waitingLiteralTarget === 'body') curBody += literalChunk;
          }
          waitingLiteralTarget = 'discard';
          continue;
        }
        const nlIdx = rawBuf.indexOf('\r\n');
        if (nlIdx === -1) return;
        const line = rawBuf.subarray(0, nlIdx).toString('utf8');
        rawBuf = rawBuf.subarray(nlIdx + 2);

        if (stage === 'fetch') {
          if (/^M4\s+OK\b/i.test(line)) {
            if (!inItem) {
              finish({ok: false, code: 'NOT_FOUND', message: 'Nachricht wurde auf dem Server nicht gefunden.'});
            } else {
              finish({
                ok: true,
                code: 'OK',
                message: 'Nachricht vollständig geladen.',
                item: {
                  uid,
                  isRead: curIsRead,
                  isStarred: curIsStarred,
                  ...(curKeywords.length > 0 ? {keywords: curKeywords} : {}),
                  rawHeaders: curHeaders,
                  rawBody: curBody,
                  ...(curSize !== undefined ? {rawSizeBytes: curSize} : {}),
                },
              });
            }
            return;
          }
          if (/^M4\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Nachricht konnte nicht geladen werden.'});
            return;
          }
          if (/^\*\s+\d+\s+FETCH\s*\(/i.test(line)) inItem = true;
          if (inItem) {
            if (/\bFLAGS\s*\(/i.test(line)) {
              const pf = parseFetchFlags(line);
              if (pf.isRead) curIsRead = true;
              if (pf.isStarred) curIsStarred = true;
              if (pf.keywords.length > 0) curKeywords = pf.keywords;
            }
            const sizeMatch = /\bRFC822\.SIZE\s+(\d+)\b/i.exec(line);
            if (sizeMatch) curSize = Number(sizeMatch[1]);
          }
        }

        const litMatch = /\{(\d+)\}$/.exec(line);
        if (litMatch) {
          const byteLen = Number(litMatch[1]);
          if (Number.isInteger(byteLen) && byteLen > 0) {
            if (byteLen > 50_000_000) {
              finish({ok: false, code: 'CONNECT_FAILED', message: 'Nachricht überschreitet das Größenlimit.'});
              return;
            }
            if (byteLen <= MAX_FULL_BODY_BYTES + 262_144) {
              const upper = line.toUpperCase();
              if (upper.includes('BODY[HEADER')) waitingLiteralTarget = 'headers';
              else if (upper.includes('BODY[TEXT]')) waitingLiteralTarget = 'body';
              else waitingLiteralTarget = pendingTarget;
            } else {
              waitingLiteralTarget = 'discard';
            }
            pendingTarget = 'discard';
            waitingLiteralBytes = byteLen;
            continue;
          }
        }

        if (stage === 'greeting') {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            stage = 'login';
            socket.write(`M1 LOGIN ${escapeImapQuoted(username)} ${escapeImapQuoted(password)}\r\n`);
          } else if (/^\*\s+BYE\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'IMAP-Server hat die Verbindung abgelehnt.'});
            return;
          }
        } else if (stage === 'login') {
          if (/^M1\s+OK\b/i.test(line)) {
            stage = 'examine';
            socket.write(`M2 EXAMINE ${escapeImapQuoted(mailbox)}\r\n`);
          } else if (/^M1\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'AUTH_FAILED', message: 'Anmeldung abgelehnt.'});
            return;
          }
        } else if (stage === 'examine') {
          if (/^M2\s+OK\b/i.test(line)) {
            stage = 'fetch';
            socket.write(
              `M4 UID FETCH ${uid} (UID FLAGS RFC822.SIZE BODY.PEEK[HEADER] BODY.PEEK[TEXT]<0.${MAX_FULL_BODY_BYTES}>)\r\n`
            );
          } else if (/^M2\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Ordner konnte nicht geöffnet werden.'});
            return;
          }
        } else if (stage === 'fetch') {
          const upper = line.toUpperCase();
          if (upper.includes('BODY[HEADER')) pendingTarget = 'headers';
          if (upper.includes('BODY[TEXT]')) pendingTarget = 'body';
        }
      }
    };

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (rawBuf.length + chunk.length > 6_000_000) {
        finish({ok: false, code: 'CONNECT_FAILED', message: 'Nachricht überschreitet das Größenlimit.'});
        return;
      }
      rawBuf = Buffer.concat([rawBuf, chunk]);
      processBuffer();
    });
    socket.on('error', () => finish({ok: false, code: 'CONNECT_FAILED', message: 'Verbindung fehlgeschlagen.'}));
    socket.on('end', () => finish({ok: false, code: 'CONNECT_FAILED', message: 'Verbindung unerwartet beendet.'}));
  });
}

/**
 * Performs read-only server-side IMAP UID SEARCH (FROM / SUBJECT / BODY) and fetches summaries
 * for up to `limit` newest matches.
 */
async function searchImapOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string,
  mailbox: string,
  query: string,
  limit = 30
): Promise<{ok: boolean; code: string; message: string; totalMatches: number; items: RawFetchedMail[]}> {
  const safeLimit = Math.max(1, Math.min(50, limit));
  return new Promise((resolve) => {
    let settled = false;
    let rawBuf = Buffer.alloc(0);
    let stage: 'greeting' | 'login' | 'examine' | 'search_utf8' | 'search_ascii' | 'fetching' = 'greeting';
    const allUids: string[] = [];
    const items: RawFetchedMail[] = [];
    let inItem = false;
    let curUid = '';
    let curIsRead = false;
    let curIsStarred = false;
    let curKeywords: string[] = [];
    let curHeaders = '';
    let curBody = '';
    let waitingLiteralBytes = 0;
    let waitingLiteralTarget: 'headers' | 'body' | 'discard' = 'discard';
    let pendingTarget: 'headers' | 'body' | 'discard' = 'discard';

    const flushCurrentItem = () => {
      if (inItem && curUid) {
        items.push({
          uid: curUid,
          isRead: curIsRead,
          isStarred: curIsStarred,
          ...(curKeywords.length > 0 ? {keywords: curKeywords} : {}),
          rawHeaders: curHeaders,
          rawBody: curBody,
          ...(Buffer.byteLength(curBody, 'utf8') >= 130_000 ? {truncated: true} : {}),
        });
      }
      inItem = false;
      curUid = '';
      curIsRead = false;
      curIsStarred = false;
      curKeywords = [];
      curHeaders = '';
      curBody = '';
      pendingTarget = 'discard';
    };

    const finish = (outcome: {ok: boolean; code: string; message: string; totalMatches: number; items: RawFetchedMail[]}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('Z99 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const startFetchMatches = () => {
      const uniqueDesc = [...new Set(allUids)].sort((a, b) => Number(b) - Number(a));
      const picked = uniqueDesc.slice(0, safeLimit);
      if (picked.length === 0) {
        finish({ok: true, code: 'OK', message: 'Keine Treffer auf dem Server.', totalMatches: 0, items: []});
        return;
      }
      stage = 'fetching';
      socket.write(
        `Q5 UID FETCH ${picked.join(',')} (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO CC REPLY-TO SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST CONTENT-TYPE CONTENT-TRANSFER-ENCODING MIME-VERSION)] BODY.PEEK[TEXT]<0.131072>)\r\n`
      );
    };

    const qQuoted = escapeImapQuoted(query);
    const socket = tls.connect({
      host: resolvedIp,
      port,
      servername,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    });
    const timer = setTimeout(() => {
      flushCurrentItem();
      finish({ok: items.length > 0, code: items.length > 0 ? 'OK' : 'CONNECT_FAILED', message: 'Zeitüberschreitung bei der Server-Suche.', totalMatches: new Set(allUids).size, items});
    }, 25_000);

    const processBuffer = () => {
      while (!settled) {
        if (waitingLiteralBytes > 0) {
          if (rawBuf.length < waitingLiteralBytes) return;
          const literalBuf = rawBuf.subarray(0, waitingLiteralBytes);
          rawBuf = rawBuf.subarray(waitingLiteralBytes);
          waitingLiteralBytes = 0;
          if (inItem && waitingLiteralTarget !== 'discard') {
            let literalChunk: string;
            try {
              literalChunk = new TextDecoder('utf-8', {fatal: true}).decode(literalBuf);
            } catch {
              literalChunk = new TextDecoder('windows-1252').decode(literalBuf);
            }
            if (waitingLiteralTarget === 'headers') curHeaders += literalChunk;
            else if (waitingLiteralTarget === 'body') curBody += literalChunk;
          }
          waitingLiteralTarget = 'discard';
          continue;
        }
        const nlIdx = rawBuf.indexOf('\r\n');
        if (nlIdx === -1) return;
        const line = rawBuf.subarray(0, nlIdx).toString('utf8');
        rawBuf = rawBuf.subarray(nlIdx + 2);

        if (stage === 'fetching') {
          if (/^Q5\s+(OK|NO|BAD)\b/i.test(line)) {
            flushCurrentItem();
            const isOk = /^Q5\s+OK\b/i.test(line) || items.length > 0;
            finish({
              ok: isOk,
              code: isOk ? 'OK' : 'CONNECT_FAILED',
              message: isOk ? `${items.length} Treffer gefunden.` : 'Suche auf dem Server fehlgeschlagen.',
              totalMatches: new Set(allUids).size,
              items,
            });
            return;
          }
          if (/^\*\s+\d+\s+FETCH\s*\(/i.test(line)) {
            flushCurrentItem();
            inItem = true;
          }
          if (inItem) {
            const uidMatch = /\bUID\s+(\d+)\b/i.exec(line);
            if (uidMatch) curUid = uidMatch[1];
            if (/\bFLAGS\s*\(/i.test(line)) {
              const pf = parseFetchFlags(line);
              if (pf.isRead) curIsRead = true;
              if (pf.isStarred) curIsStarred = true;
              if (pf.keywords.length > 0) curKeywords = pf.keywords;
            }
          }
        }

        const litMatch = /\{(\d+)\}$/.exec(line);
        if (litMatch) {
          const byteLen = Number(litMatch[1]);
          if (Number.isInteger(byteLen) && byteLen > 0) {
            if (byteLen > 50_000_000) {
              flushCurrentItem();
              finish({
                ok: items.length > 0,
                code: items.length > 0 ? 'OK' : 'CONNECT_FAILED',
                message: 'Trefferliste begrenzt.',
                totalMatches: new Set(allUids).size,
                items,
              });
              return;
            }
            if (byteLen <= 524_288) {
              const upper = line.toUpperCase();
              if (upper.includes('BODY[HEADER')) waitingLiteralTarget = 'headers';
              else if (upper.includes('BODY[TEXT]')) waitingLiteralTarget = 'body';
              else waitingLiteralTarget = pendingTarget;
            } else {
              waitingLiteralTarget = 'discard';
            }
            pendingTarget = 'discard';
            waitingLiteralBytes = byteLen;
            continue;
          }
        }

        if (stage === 'greeting') {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            stage = 'login';
            socket.write(`Q1 LOGIN ${escapeImapQuoted(username)} ${escapeImapQuoted(password)}\r\n`);
          } else if (/^\*\s+BYE\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'IMAP-Server hat abgelehnt.', totalMatches: 0, items: []});
            return;
          }
        } else if (stage === 'login') {
          if (/^Q1\s+OK\b/i.test(line)) {
            stage = 'examine';
            socket.write(`Q2 EXAMINE ${escapeImapQuoted(mailbox)}\r\n`);
          } else if (/^Q1\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'AUTH_FAILED', message: 'Anmeldung abgelehnt.', totalMatches: 0, items: []});
            return;
          }
        } else if (stage === 'examine') {
          if (/^Q2\s+OK\b/i.test(line)) {
            stage = 'search_utf8';
            socket.write(`Q3 UID SEARCH CHARSET UTF-8 OR OR FROM ${qQuoted} SUBJECT ${qQuoted} BODY ${qQuoted}\r\n`);
          } else if (/^Q2\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Ordner nicht gefunden.', totalMatches: 0, items: []});
            return;
          }
        } else if (stage === 'search_utf8') {
          if (/^\*\s+SEARCH\b/i.test(line)) {
            allUids.push(...(line.slice(8).match(/\b\d+\b/g) || []));
          } else if (/^Q3\s+OK\b/i.test(line)) {
            startFetchMatches();
          } else if (/^Q3\s+(NO|BAD)\b/i.test(line)) {
            allUids.length = 0;
            stage = 'search_ascii';
            socket.write(`Q4 UID SEARCH OR FROM ${qQuoted} SUBJECT ${qQuoted}\r\n`);
          }
        } else if (stage === 'search_ascii') {
          if (/^\*\s+SEARCH\b/i.test(line)) {
            allUids.push(...(line.slice(8).match(/\b\d+\b/g) || []));
          } else if (/^Q4\s+(OK|NO|BAD)\b/i.test(line)) {
            startFetchMatches();
          }
        } else if (stage === 'fetching') {
          const upper = line.toUpperCase();
          if (upper.includes('BODY[HEADER')) pendingTarget = 'headers';
          if (upper.includes('BODY[TEXT]')) pendingTarget = 'body';
        }
      }
    };

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (rawBuf.length + chunk.length > 15_000_000) {
        flushCurrentItem();
        finish({
          ok: items.length > 0,
          code: items.length > 0 ? 'OK' : 'CONNECT_FAILED',
          message: 'Trefferliste begrenzt.',
          totalMatches: new Set(allUids).size,
          items,
        });
        return;
      }
      rawBuf = Buffer.concat([rawBuf, chunk]);
      processBuffer();
    });
    socket.on('error', () => finish({ok: false, code: 'CONNECT_FAILED', message: 'Verbindung fehlgeschlagen.', totalMatches: 0, items: []}));
    socket.on('end', () => finish({ok: false, code: 'CONNECT_FAILED', message: 'Verbindung beendet.', totalMatches: 0, items: []}));
  });
}

/**
 * Applies flag changes / moves / deletes to one mailbox. One TLS connection,
 * commands are sent strictly one after another (tag -> tagged answer).
 */
export async function applyImapActionsOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string,
  mailbox: string,
  actions: ServerAction[],
  testOptions?: {tlsCa?: Buffer; timeoutMs?: number; socketPort?: number}
): Promise<ImapActionsOutcome> {
  return new Promise<ImapActionsOutcome>((resolve) => {
    let settled = false;
    let buffer = '';
    let tagCounter = 0;
    let pending: {tag: string; lines: string[]; done: (ok: boolean, lines: string[]) => void} | null = null;
    const results: ServerActionResult[] = [];

    const socket = tls.connect({
      host: resolvedIp,
      port: testOptions?.socketPort ?? port,
      servername,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      ...(testOptions?.tlsCa ? {ca: testOptions.tlsCa} : {}),
    });

    const finish = (outcome: ImapActionsOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('Z99 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const fail = (code: string, message: string) => finish({ok: false, code, message, results});

    const timer = setTimeout(
      () => fail('CONNECT_FAILED', 'Zeitüberschreitung beim Ändern auf dem Server.'),
      testOptions?.timeoutMs ?? 60_000
    );

    const send = (command: string): Promise<{ok: boolean; lines: string[]}> =>
      new Promise((res) => {
        tagCounter += 1;
        const tag = `B${tagCounter}`;
        pending = {tag, lines: [], done: (ok, lines) => res({ok, lines})};
        socket.write(`${tag} ${command}\r\n`);
      });

    const onLine = (line: string) => {
      if (!pending) return;
      const tagged = new RegExp(`^${pending.tag}\\s+(OK|NO|BAD)\\b`, 'i').exec(line);
      if (tagged) {
        const p = pending;
        pending = null;
        p.done(tagged[1].toUpperCase() === 'OK', [...p.lines, line]);
      } else {
        pending.lines.push(line);
      }
    };

    const run = async () => {
      const login = await send(`LOGIN ${escapeImapQuoted(username)} ${escapeImapQuoted(password)}`);
      if (!login.ok) {
        fail('AUTH_FAILED', 'Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten.');
        return;
      }
      const capResp = await send('CAPABILITY');
      const caps = parseCapabilities([...capResp.lines, ...login.lines].join(' '));
      const sel = await send(`SELECT ${escapeImapQuoted(mailbox)}`);
      if (!sel.ok) {
        fail('MAILBOX_FAILED', 'Der Ordner konnte nicht geöffnet werden.');
        return;
      }
      for (const action of actions) {
        let ok = true;
        let newUid: string | undefined;
        let notFound = false;
        for (const cmd of buildActionCommands(action, caps)) {
          const r = await send(cmd);
          for (const l of r.lines) {
            const u = parseCopyUid(l);
            if (u) newUid = u;
            if (looksLikeNotFound(l)) notFound = true;
          }
          if (!r.ok) {
            ok = false;
            break;
          }
        }
        results.push({uid: action.uid, ok, newUid, code: ok ? 'OK' : notFound ? 'NOT_FOUND' : 'FAILED'});
      }
      finish({ok: true, code: 'OK', message: 'Änderungen übertragen.', results});
    };

    let greeted = false;
    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > 4_000_000) {
        fail('CONNECT_FAILED', 'Antwortgröße des IMAP-Servers überschritten.');
        return;
      }
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (!greeted) {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            greeted = true;
            void run().catch(() => fail('CONNECT_FAILED', 'Fehler beim Ändern auf dem Server.'));
          } else if (/^\*\s+BYE\b/i.test(line)) {
            fail('CONNECT_FAILED', 'Der IMAP-Server hat die Verbindung abgelehnt.');
            return;
          }
          continue;
        }
        onLine(line);
      }
    });
    socket.on('error', () => fail('CONNECT_FAILED', 'Verbindung zum IMAP-Server fehlgeschlagen.'));
    socket.on('end', () => fail('CONNECT_FAILED', 'Der IMAP-Server hat die Verbindung unerwartet beendet.'));
  });
}

/**
 * Sends a single UTF-8 RFC 5322 email over pinned-IP TLSv1.2+ SMTP
 * (implicit SSL/TLS on 465 or mandatory STARTTLS on 587 BEFORE AUTH PLAIN).
 */
async function appendImapMessageOverTls(params: {
  resolvedIp: string;
  servername: string;
  port: number;
  username: string;
  password: string;
  mailbox: string;
  flags: string[];
  rawMessage: string;
}): Promise<{ok: boolean; code: string; message: string; uid?: string}> {
  const payload = Buffer.from(params.rawMessage, 'utf8');
  const ALLOWED_FLAGS = new Set(['\\Draft', '\\Seen', '\\Flagged', '\\Answered']);
  const safeFlags = params.flags.filter((f) => ALLOWED_FLAGS.has(f));
  const flagList = safeFlags.length > 0 ? ` (${safeFlags.join(' ')})` : '';

  return new Promise((resolve) => {
    let settled = false;
    let buffer = '';
    let stage: 'greeting' | 'login' | 'append_wait' | 'append_done' = 'greeting';

    const finish = (outcome: {ok: boolean; code: string; message: string; uid?: string}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('A99 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const socket = tls.connect({
      host: params.resolvedIp,
      port: params.port,
      servername: params.servername,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    });

    const timer = setTimeout(() => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Zeitüberschreitung beim Speichern auf dem Server.'});
    }, 25_000);

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > 256_000) {
        finish({ok: false, code: 'CONNECT_FAILED', message: 'Unerwartete Antwortgröße des IMAP-Servers.'});
        return;
      }
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);

        if (stage === 'greeting') {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            stage = 'login';
            socket.write(`A1 LOGIN ${escapeImapQuoted(params.username)} ${escapeImapQuoted(params.password)}\r\n`);
          } else if (/^\*\s+BYE\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Der IMAP-Server hat die Verbindung abgelehnt.'});
            return;
          }
        } else if (stage === 'login') {
          if (/^A1\s+OK\b/i.test(line)) {
            stage = 'append_wait';
            socket.write(`A2 APPEND ${escapeImapQuoted(params.mailbox)}${flagList} {${payload.length}}\r\n`);
          } else if (/^A1\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'AUTH_FAILED', message: 'Anmeldung abgelehnt.'});
            return;
          }
        } else if (stage === 'append_wait') {
          if (line.startsWith('+')) {
            stage = 'append_done';
            socket.write(payload);
            socket.write('\r\n');
          } else if (/^A2\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Der Server hat das Speichern abgelehnt.'});
            return;
          }
        } else if (stage === 'append_done') {
          if (/^A2\s+OK\b/i.test(line)) {
            const uidMatch = /\[APPENDUID\s+\d+\s+(\d+)\]/i.exec(line);
            finish({
              ok: true,
              code: 'OK',
              message: 'Nachricht auf dem Server gespeichert.',
              ...(uidMatch ? {uid: uidMatch[1]} : {}),
            });
            return;
          }
          if (/^A2\s+(NO|BAD)\b/i.test(line)) {
            finish({ok: false, code: 'CONNECT_FAILED', message: 'Speichern im Server-Ordner fehlgeschlagen.'});
            return;
          }
        }
      }
    });

    socket.on('error', () => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Verbindung zum IMAP-Server fehlgeschlagen.'});
    });

    socket.on('end', () => {
      finish({ok: false, code: 'CONNECT_FAILED', message: 'Der IMAP-Server hat die Verbindung unerwartet beendet.'});
    });
  });
}

export async function sendSmtpOverTls(params: {
  resolvedIp: string;
  servername: string;
  port: number;
  username: string;
  password: string;
  fromEmail: string;
  fromName: string;
  toEmail: string;
  cc: string;
  bcc?: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string[];
  autoSubmitted?: boolean;
  subject: string;
  body: string;
  bodyHtml?: string;
  attachments?: OutgoingAttachmentPayload[];
  /** Test-only trust anchor and deadline for deterministic local TLS integration tests. */
  tlsCa?: Buffer;
  timeoutMs?: number;
  socketPort?: number;
}): Promise<ImapCheckOutcome> {
  return new Promise<ImapCheckOutcome>((resolve) => {
    let settled = false;
    let buffer = '';
    let tlsUpgraded = params.port === 465;
    let dataTerminatorFlushed = false;
    let stage:
      | 'greeting'
      | 'ehlo_plain'
      | 'starttls'
      | 'ehlo_tls'
      | 'auth'
      | 'mail_from'
      | 'rcpt_queue'
      | 'data_cmd'
      | 'data_body' = 'greeting';
    const seenRcpt = new Set<string>();
    const rcptQueue: string[] = [];
    for (const candidate of [
      params.toEmail,
      ...params.cc.split(/[;,]+/).map((s) => s.trim()).filter(Boolean),
      ...(params.bcc ? params.bcc.split(/[;,]+/).map((s) => s.trim()).filter(Boolean) : []),
    ]) {
      const lower = candidate.toLowerCase();
      if (!seenRcpt.has(lower)) {
        seenRcpt.add(lower);
        rcptQueue.push(candidate);
      }
    }
    let activeSocket: net.Socket | tls.TLSSocket;

    const finish = (outcome: ImapCheckOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (activeSocket && !activeSocket.destroyed) {
          activeSocket.write('QUIT\r\n');
          activeSocket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (activeSocket && !activeSocket.destroyed) activeSocket.destroy();
      }, 150);
      resolve(outcome);
    };

    const handleTlsError = (err: NodeJS.ErrnoException) => {
      if (stage === 'data_body' && dataTerminatorFlushed) {
        finish({ok: false, code: 'DELIVERY_UNKNOWN', message: 'Zustellung unklar: Die Verbindung brach nach Übermittlung der Nachricht ab. Bitte prüfe den Empfänger, bevor du erneut sendest.'});
        return;
      }
      if (
        err.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
        err.code === 'CERT_HAS_EXPIRED' ||
        err.code === 'ERR_TLS_CERT_ALTNAME_INVALID'
      ) {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'TLS-Zertifikat des SMTP-Servers ist ungültig oder nicht vertrauenswürdig.',
        });
        return;
      }
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Verbindung zum SMTP-Server fehlgeschlagen. Prüfe Hostnamen und Port (465/587).',
      });
    };

    const attachDataHandler = (sock: net.Socket | tls.TLSSocket) => {
      sock.on('data', (chunk: Buffer) => {
        if (settled) return;
        buffer += chunk.toString('utf8');
        if (buffer.length > 64_000) {
          finish({
            ok: false,
            code: 'CONNECT_FAILED',
            message: 'Unerwartete Antwortgröße vom SMTP-Server.',
          });
          return;
        }

        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\r\n')) !== -1) {
          const line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 2);
          if (/^\d{3}-/.test(line)) continue;
          const codeMatch = /^(\d{3})\s/.exec(line);
          if (!codeMatch) continue;
          const code = Number(codeMatch[1]);

          if (stage === 'greeting') {
            if (code !== 220) {
              finish({ok: false, code: 'CONNECT_FAILED', message: 'SMTP-Server hat die Verbindung abgelehnt.'});
              return;
            }
            stage = params.port === 587 && !tlsUpgraded ? 'ehlo_plain' : 'ehlo_tls';
            sock.write('EHLO fokusmail.local\r\n');
          } else if (stage === 'ehlo_plain') {
            if (code !== 250) {
              finish({ok: false, code: 'CONNECT_FAILED', message: 'SMTP-EHLO vor STARTTLS fehlgeschlagen.'});
              return;
            }
            stage = 'starttls';
            sock.write('STARTTLS\r\n');
          } else if (stage === 'starttls') {
            if (code !== 220) {
              finish({ok: false, code: 'CONNECT_FAILED', message: 'Der SMTP-Server unterstützt kein verpflichtendes STARTTLS.'});
              return;
            }
            buffer = '';
            const plainSock = activeSocket;
            plainSock.removeAllListeners('data');
            plainSock.removeAllListeners('end');
            const tlsSock = tls.connect({
              socket: plainSock,
              servername: params.servername,
              minVersion: 'TLSv1.2',
              rejectUnauthorized: true,
            });
            activeSocket = tlsSock;
            tlsUpgraded = true;
            stage = 'ehlo_tls';
            attachDataHandler(tlsSock);
            tlsSock.on('error', handleTlsError);
            tlsSock.on('secureConnect', () => {
              tlsSock.write('EHLO fokusmail.local\r\n');
            });
            return;
          } else if (stage === 'ehlo_tls') {
            if (code !== 250 || !tlsUpgraded) {
              finish({ok: false, code: 'CONNECT_FAILED', message: 'SMTP-TLS-Sitzung konnte nicht aufgebaut werden.'});
              return;
            }
            const token = Buffer.from(`\0${params.username}\0${params.password}`, 'utf8').toString('base64');
            stage = 'auth';
            sock.write(`AUTH PLAIN ${token}\r\n`);
          } else if (stage === 'auth') {
            if (code === 235) {
              stage = 'mail_from';
              sock.write(`MAIL FROM:<${params.fromEmail}>\r\n`);
            } else if (code === 535 || code === 534 || code === 530) {
              finish({ok: false, code: 'AUTH_FAILED', message: 'SMTP-Anmeldung abgelehnt. Bitte prüfe Benutzername und Passwort.'});
              return;
            } else {
              finish({ok: false, code: 'CONNECT_FAILED', message: `SMTP-Authentifizierung fehlgeschlagen (Code ${code}).`});
              return;
            }
          } else if (stage === 'mail_from') {
            if (code !== 250) {
              finish({ok: false, code: 'CONNECT_FAILED', message: 'Absenderadresse wurde vom SMTP-Server abgelehnt.'});
              return;
            }
            const firstRcpt = rcptQueue.shift();
            if (!firstRcpt) {
              finish({ok: false, code: 'CONNECT_FAILED', message: 'Keine gültige Empfängeradresse.'});
              return;
            }
            stage = 'rcpt_queue';
            sock.write(`RCPT TO:<${firstRcpt}>\r\n`);
          } else if (stage === 'rcpt_queue') {
            if (code !== 250 && code !== 251) {
              finish({ok: false, code: 'CONNECT_FAILED', message: 'Eine Empfängeradresse wurde vom SMTP-Server abgelehnt.'});
              return;
            }
            const nextRcpt = rcptQueue.shift();
            if (nextRcpt) {
              sock.write(`RCPT TO:<${nextRcpt}>\r\n`);
            } else {
              stage = 'data_cmd';
              sock.write('DATA\r\n');
            }
          } else if (stage === 'data_cmd') {
            if (code !== 354) {
              finish({ok: false, code: 'CONNECT_FAILED', message: 'SMTP-Server hat den Datenversand abgelehnt.'});
              return;
            }
            stage = 'data_body';
            const message = buildRfc5322Message({
              fromEmail: params.fromEmail,
              fromName: params.fromName,
              toEmail: params.toEmail,
              cc: params.cc,
              replyTo: params.replyTo,
              inReplyTo: params.inReplyTo,
              references: params.references,
              autoSubmitted: params.autoSubmitted,
              subject: params.subject,
              body: params.body,
              bodyHtml: params.bodyHtml,
              attachments: params.attachments,
            });
            sock.write(`${message}\r\n.\r\n`, () => {
              dataTerminatorFlushed = true;
            });
          } else if (stage === 'data_body') {
            if (code === 250) {
              finish({ok: true, code: 'OK', message: 'E-Mail verschlüsselt über SMTP versendet.'});
            } else {
              finish({ok: false, code: 'CONNECT_FAILED', message: `Nachricht konnte nicht zugestellt werden (Code ${code}).`});
            }
            return;
          }
        }
      });

      sock.on('end', () => {
        if (!settled) {
          finish(stage === 'data_body' && dataTerminatorFlushed
            ? {ok: false, code: 'DELIVERY_UNKNOWN', message: 'Zustellung unklar: Der SMTP-Server hat nach Übermittlung der Nachricht die Verbindung beendet. Bitte prüfe den Empfänger, bevor du erneut sendest.'}
            : {ok: false, code: 'CONNECT_FAILED', message: 'Der SMTP-Server hat die Verbindung unerwartet beendet.'});
        }
      });
    };

    const timer = setTimeout(() => {
      finish(stage === 'data_body' && dataTerminatorFlushed
        ? {ok: false, code: 'DELIVERY_UNKNOWN', message: 'Zustellung unklar: Zeitüberschreitung nach Übermittlung der Nachricht. Bitte prüfe den Empfänger, bevor du erneut sendest.'}
        : {ok: false, code: 'CONNECT_FAILED', message: 'Zeitüberschreitung beim E-Mail-Versand.'});
    }, params.timeoutMs ?? 45_000);

    if (params.port === 465) {
      activeSocket = tls.connect({
        host: params.resolvedIp,
        port: params.socketPort ?? params.port,
        servername: params.servername,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
        ...(params.tlsCa ? {ca: params.tlsCa} : {}),
      });
    } else {
      activeSocket = net.connect({host: params.resolvedIp, port: params.port});
    }

    activeSocket.on('error', handleTlsError);
    attachDataHandler(activeSocket);
  });
}

/**
 * Performs a stateless, pinned-IP TLS IMAP LOGIN verification, optionally reads
 * INBOX message counts, and immediately sends LOGOUT. Never logs credentials.
 */
async function verifyImapOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string
): Promise<ImapCheckOutcome> {
  return new Promise<ImapCheckOutcome>((resolve) => {
    let settled = false;
    let buffer = '';
    let stage: 'greeting' | 'login' | 'status' | 'logout' = 'greeting';
    let inboxTotal: number | undefined;
    let inboxUnseen: number | undefined;

    const finish = (outcome: ImapCheckOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!socket.destroyed) {
          socket.write('A9 LOGOUT\r\n');
          socket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 150);
      resolve(outcome);
    };

    const socket = tls.connect({
      host: resolvedIp,
      port,
      servername, // strict SNI + cert hostname match against validated DNS name
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    });

    const timer = setTimeout(() => {
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Zeitüberschreitung beim Verbindungsaufbau zum IMAP-Server.',
      });
    }, 8_500);

    socket.on('secureConnect', () => {
      // Wait for IMAP server greeting (* OK ...)
    });

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > 64_000) {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'Unerwartete Antwortgröße vom IMAP-Server.',
        });
        return;
      }

      let nlIdx: number;
      while ((nlIdx = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, nlIdx);
        buffer = buffer.slice(nlIdx + 2);

        if (stage === 'greeting') {
          if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) {
            stage = 'login';
            const cmd = `A1 LOGIN ${escapeImapQuoted(username)} ${escapeImapQuoted(password)}\r\n`;
            socket.write(cmd);
          } else if (/^\*\s+BYE\b/i.test(line)) {
            finish({
              ok: false,
              code: 'CONNECT_FAILED',
              message: 'Der IMAP-Server hat die Verbindung abgelehnt.',
            });
            return;
          }
        } else if (stage === 'login') {
          if (/^A1\s+OK\b/i.test(line)) {
            stage = 'status';
            socket.write('A2 STATUS INBOX (MESSAGES UNSEEN)\r\n');
          } else if (/^A1\s+(NO|BAD)\b/i.test(line)) {
            finish({
              ok: false,
              code: 'AUTH_FAILED',
              message:
                'Anmeldung abgelehnt. Bitte prüfe Benutzername und Passwort (bei 2FA ein App-Passwort verwenden).',
            });
            return;
          }
        } else if (stage === 'status') {
          if (/^\*\s+STATUS\b/i.test(line)) {
            const msgMatch = /MESSAGES\s+(\d+)/i.exec(line);
            const unseenMatch = /UNSEEN\s+(\d+)/i.exec(line);
            if (msgMatch) inboxTotal = Number(msgMatch[1]);
            if (unseenMatch) inboxUnseen = Number(unseenMatch[1]);
          } else if (/^A2\s+(OK|NO|BAD)\b/i.test(line)) {
            stage = 'logout';
            finish({
              ok: true,
              code: 'OK',
              message: 'Verschlüsselte IMAP-Anmeldung (TLS) erfolgreich bestätigt.',
              inboxTotal,
              inboxUnseen,
            });
            return;
          }
        }
      }
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || err.code === 'CERT_HAS_EXPIRED' || err.code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'TLS-Zertifikat des Mailservers ist ungültig oder nicht vertrauenswürdig.',
        });
        return;
      }
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Verbindung zum IMAP-Server fehlgeschlagen. Prüfe Hostnamen und Port 993.',
      });
    });

    socket.on('end', () => {
      if (!settled) {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'Der IMAP-Server hat die Verbindung unerwartet beendet.',
        });
      }
    });
  });
}

/**
 * Performs a stateless, pinned-IP SMTP TLS verification (implicit SSL/TLS on 465
 * or mandatory STARTTLS upgrade on 587 BEFORE any credentials are transmitted).
 * Never logs usernames, passwords, base64 tokens, or raw server output.
 */
async function verifySmtpOverTls(
  resolvedIp: string,
  servername: string,
  port: number,
  username: string,
  password: string
): Promise<ImapCheckOutcome> {
  return new Promise<ImapCheckOutcome>((resolve) => {
    let settled = false;
    let buffer = '';
    let stage: 'greeting' | 'ehlo_plain' | 'starttls' | 'ehlo_tls' | 'auth' =
      port === 587 ? 'greeting' : 'greeting';
    let tlsUpgraded = port === 465;
    let activeSocket: net.Socket | tls.TLSSocket;

    const finish = (outcome: ImapCheckOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (activeSocket && !activeSocket.destroyed) {
          activeSocket.write('QUIT\r\n');
          activeSocket.end();
        }
      } catch {
        // ignore close errors
      }
      setTimeout(() => {
        if (activeSocket && !activeSocket.destroyed) activeSocket.destroy();
      }, 150);
      resolve(outcome);
    };

    const sendAuthPlain = () => {
      if (!tlsUpgraded) {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'SMTP-Anmeldung abgebrochen: TLS-Verschlüsselung nicht aktiv.',
        });
        return;
      }
      const token = Buffer.from(`\0${username}\0${password}`, 'utf8').toString('base64');
      stage = 'auth';
      activeSocket.write(`AUTH PLAIN ${token}\r\n`);
    };

    const attachDataHandler = (sock: net.Socket | tls.TLSSocket) => {
      sock.on('data', (chunk: Buffer) => {
        if (settled) return;
        buffer += chunk.toString('utf8');
        if (buffer.length > 64_000) {
          finish({
            ok: false,
            code: 'CONNECT_FAILED',
            message: 'Unerwartete Antwortgröße vom SMTP-Server.',
          });
          return;
        }

        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\r\n')) !== -1) {
          const line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 2);
          // Skip intermediate multi-line SMTP responses (e.g. "250-...")
          if (/^\d{3}-/.test(line)) continue;
          const codeMatch = /^(\d{3})\s/.exec(line);
          if (!codeMatch) continue;
          const code = Number(codeMatch[1]);

          if (stage === 'greeting') {
            if (code !== 220) {
              finish({
                ok: false,
                code: 'CONNECT_FAILED',
                message: 'Der SMTP-Server hat die Verbindung abgelehnt.',
              });
              return;
            }
            if (port === 587 && !tlsUpgraded) {
              stage = 'ehlo_plain';
              sock.write('EHLO fokusmail.local\r\n');
            } else {
              stage = 'ehlo_tls';
              sock.write('EHLO fokusmail.local\r\n');
            }
          } else if (stage === 'ehlo_plain') {
            if (code !== 250) {
              finish({
                ok: false,
                code: 'CONNECT_FAILED',
                message: 'SMTP-EHLO vor STARTTLS fehlgeschlagen.',
              });
              return;
            }
            stage = 'starttls';
            sock.write('STARTTLS\r\n');
          } else if (stage === 'starttls') {
            if (code !== 220) {
              finish({
                ok: false,
                code: 'CONNECT_FAILED',
                message: 'Der SMTP-Server unterstützt kein verpflichtendes STARTTLS.',
              });
              return;
            }
            buffer = '';
            const plainSock = activeSocket;
            plainSock.removeAllListeners('data');
            plainSock.removeAllListeners('end');
            const tlsSock = tls.connect({
              socket: plainSock,
              servername,
              minVersion: 'TLSv1.2',
              rejectUnauthorized: true,
            });
            activeSocket = tlsSock;
            tlsUpgraded = true;
            stage = 'ehlo_tls';
            attachDataHandler(tlsSock);
            tlsSock.on('error', handleTlsError);
            tlsSock.on('secureConnect', () => {
              tlsSock.write('EHLO fokusmail.local\r\n');
            });
            return;
          } else if (stage === 'ehlo_tls') {
            if (code !== 250) {
              finish({
                ok: false,
                code: 'CONNECT_FAILED',
                message: 'SMTP-EHLO über TLS fehlgeschlagen.',
              });
              return;
            }
            sendAuthPlain();
          } else if (stage === 'auth') {
            if (code === 235) {
              finish({
                ok: true,
                code: 'OK',
                message: 'Verschlüsselte SMTP-Anmeldung (TLS) erfolgreich bestätigt.',
              });
              return;
            }
            if (code === 535 || code === 534 || code === 530) {
              finish({
                ok: false,
                code: 'AUTH_FAILED',
                message:
                  'SMTP-Anmeldung abgelehnt. Bitte prüfe Benutzername und Passwort (bzw. App-Passwort).',
              });
              return;
            }
            finish({
              ok: false,
              code: 'CONNECT_FAILED',
              message: `SMTP-Authentifizierung nicht abgeschlossen (Code ${code}).`,
            });
            return;
          }
        }
      });

      sock.on('end', () => {
        if (!settled) {
          finish({
            ok: false,
            code: 'CONNECT_FAILED',
            message: 'Der SMTP-Server hat die Verbindung unerwartet beendet.',
          });
        }
      });
    };

    const handleTlsError = (err: NodeJS.ErrnoException) => {
      if (
        err.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
        err.code === 'CERT_HAS_EXPIRED' ||
        err.code === 'ERR_TLS_CERT_ALTNAME_INVALID'
      ) {
        finish({
          ok: false,
          code: 'CONNECT_FAILED',
          message: 'TLS-Zertifikat des SMTP-Servers ist ungültig oder nicht vertrauenswürdig.',
        });
        return;
      }
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Verbindung zum SMTP-Server fehlgeschlagen. Prüfe Hostnamen und Port (465/587).',
      });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        code: 'CONNECT_FAILED',
        message: 'Zeitüberschreitung beim Verbindungsaufbau zum SMTP-Server.',
      });
    }, 8_500);

    if (port === 465) {
      activeSocket = tls.connect({
        host: resolvedIp,
        port,
        servername,
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
      });
    } else {
      activeSocket = net.connect({host: resolvedIp, port});
    }

    activeSocket.on('error', handleTlsError);
    attachDataHandler(activeSocket);
  });
}

async function resolvePublicMailHost(
  host: string
): Promise<{ok: true; ip: string} | {ok: false; code: string; message: string}> {
  try {
    const addresses = await dns.lookup(host, {all: true, verbatim: true});
    if (!addresses.length) {
      return {ok: false, code: 'DNS_FAILED', message: 'Der Mailserver konnte nicht per DNS aufgelöst werden.'};
    }
    for (const entry of addresses) {
      if (isPrivateOrReservedIp(entry.address)) {
        return {
          ok: false,
          code: 'BLOCKED_IP',
          message: 'Der angegebene Hostname verweist auf eine nicht erlaubte interne Adresse.',
        };
      }
    }
    return {ok: true, ip: addresses[0].address};
  } catch {
    return {ok: false, code: 'DNS_FAILED', message: 'Der Mailserver konnte nicht per DNS aufgelöst werden.'};
  }
}

export interface StartServerOptions {
  port?: number;
  host?: string;
  distDir?: string;
  desktopToken?: string;
}

export interface StartedServer {
  app: express.Express;
  server: import('node:http').Server;
  port: number;
  host: string;
  close: () => Promise<void>;
}

async function createApp(options?: StartServerOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', options?.desktopToken ? false : 1);

  // Strict security headers on all server responses
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // Allow larger message payloads strictly on routes that accept attachments or UID batches.
  app.use('/api/smtp/send', express.json({limit: '22mb'}));
  app.use('/api/imap/append', express.json({limit: '22mb'}));
  app.use('/api/imap/actions', express.json({limit: '64kb'}));
  app.use('/api/imap/sync-flags', express.json({limit: '64kb'}));
  app.use('/api/imap/fetch', express.json({limit: '32kb'}));
  app.use(express.json({limit: '4kb'}));
  app.use((err: Error, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ok: false, code: 'BAD_JSON', message: 'Ungültiges Anfrageformat.'});
      return;
    }
    if ((err as {type?: string}).type === 'entity.too.large') {
      res.status(413).json({ok: false, code: 'PAYLOAD_TOO_LARGE', message: 'Anfrage ist zu groß.'});
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ok: true});
  });

  app.post('/api/imap/verify', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT',
        message: 'Zu viele Anmeldeversuche. Bitte warte eine Minute.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (
      !imapHost ||
      isBlockedHostname(imapHost) ||
      CONTROL_CHAR_REGEX.test(imapHost)
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_HOST',
        message: 'Ungültiger oder blockierter IMAP-Server-Hostname.',
      });
      return;
    }

    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_PORT',
        message: 'Aus Sicherheitsgründen wird für den Live-Login nur IMAP SSL/TLS über Port 993 unterstützt.',
      });
      return;
    }

    if (
      !username ||
      username.length > 254 ||
      CONTROL_CHAR_REGEX.test(username) ||
      !password ||
      password.length > 256 ||
      CONTROL_CHAR_REGEX.test(password)
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Bitte gib gültige Anmeldedaten ohne Steuerzeichen ein.',
      });
      return;
    }

    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await verifyImapOverTls(dnsResult.ip, imapHost, imapPort, username, password);
    if (result.ok) {
      res.status(200).json({
        ok: true,
        code: 'OK',
        message: result.message,
        inboxTotal: result.inboxTotal,
        inboxUnseen: result.inboxUnseen,
      });
      return;
    }

    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({
      ok: false,
      code: result.code,
      message: result.message,
    });
  });

  app.post('/api/smtp/verify', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT',
        message: 'Zu viele Anmeldeversuche. Bitte warte eine Minute.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const smtpHost = typeof body.smtpHost === 'string' ? body.smtpHost.trim().toLowerCase() : '';
    const smtpPort = Number(body.smtpPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!smtpHost || isBlockedHostname(smtpHost) || CONTROL_CHAR_REGEX.test(smtpHost)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_HOST',
        message: 'Ungültiger oder blockierter SMTP-Server-Hostname.',
      });
      return;
    }

    if (!Number.isInteger(smtpPort) || !ALLOWED_SMTP_TLS_PORTS.has(smtpPort)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_PORT',
        message: 'Aus Sicherheitsgründen werden für SMTP nur Port 465 (SSL/TLS) und Port 587 (STARTTLS) unterstützt.',
      });
      return;
    }

    if (
      !username ||
      username.length > 254 ||
      CONTROL_CHAR_REGEX.test(username) ||
      !password ||
      password.length > 256 ||
      CONTROL_CHAR_REGEX.test(password)
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Bitte gib gültige Anmeldedaten ohne Steuerzeichen ein.',
      });
      return;
    }

    const dnsResult = await resolvePublicMailHost(smtpHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await verifySmtpOverTls(dnsResult.ip, smtpHost, smtpPort, username, password);
    if (result.ok) {
      res.status(200).json({
        ok: true,
        code: 'OK',
        message: result.message,
      });
      return;
    }

    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({
      ok: false,
      code: result.code,
      message: result.message,
    });
  });

  app.post('/api/imap/fetch', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp, 'fetch', FETCH_RATE_MAX_REQUESTS)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT',
        message: 'Zu viele Abrufversuche. Bitte warte eine Minute.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const mailbox = typeof body.mailbox === 'string' && body.mailbox.trim() ? body.mailbox.trim() : 'INBOX';
    const rawLimit = Number(body.limit);
    const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 50;
    const rawOffset = Number(body.offset);
    const offset = Number.isInteger(rawOffset) ? Math.max(0, Math.min(50_000, rawOffset)) : 0;
    const rawBodyBytes = Number(body.bodyBytes);
    const bodyBytes =
      Number.isInteger(rawBodyBytes) && rawBodyBytes > 0
        ? Math.max(16_384, Math.min(262_144, rawBodyBytes))
        : 262_144;
    let excludeUids: Set<string> | undefined;
    if (Array.isArray(body.excludeUids)) {
      excludeUids = new Set<string>();
      for (const entry of body.excludeUids.slice(0, 500)) {
        if (typeof entry === 'string' && /^\d{1,20}$/.test(entry)) {
          excludeUids.add(entry);
        }
      }
      if (excludeUids.size === 0) excludeUids = undefined;
    }

    if (!imapHost || isBlockedHostname(imapHost) || CONTROL_CHAR_REGEX.test(imapHost)) {
      res.status(400).json({ok: false, code: 'INVALID_HOST', message: 'Ungültiger oder blockierter IMAP-Server-Hostname.'});
      return;
    }
    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({ok: false, code: 'INVALID_PORT', message: 'Für den Mailabruf wird nur IMAP SSL/TLS über Port 993 unterstützt.'});
      return;
    }
    if (!username || username.length > 254 || CONTROL_CHAR_REGEX.test(username) || !password || password.length > 256 || CONTROL_CHAR_REGEX.test(password)) {
      res.status(400).json({ok: false, code: 'INVALID_CREDENTIALS', message: 'Ungültige IMAP-Anmeldedaten.'});
      return;
    }

    if (!isValidMailboxPath(mailbox)) {
      res.status(400).json({ok: false, code: 'INVALID_MAILBOX', message: 'Ungültiger Ordnername.'});
      return;
    }

    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await fetchImapOverTls(
      dnsResult.ip,
      imapHost,
      imapPort,
      username,
      password,
      limit,
      offset,
      mailbox,
      bodyBytes,
      excludeUids
    );
    if (result.ok) {
      res.status(200).json({
        ok: true,
        code: 'OK',
        message: result.message,
        inboxTotal: result.inboxTotal,
        uidValidity: result.uidValidity,
        totalUids: result.totalUids,
        hasMore: Boolean(result.hasMore),
        nextOffset: result.nextOffset ?? 0,
        items: result.items,
      });
      return;
    }

    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({ok: false, code: result.code, message: result.message, items: []});
  });

  app.post('/api/imap/folders', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp, 'fetch', FETCH_RATE_MAX_REQUESTS)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT',
        message: 'Zu viele Abrufversuche. Bitte warte eine Minute.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!imapHost || isBlockedHostname(imapHost) || CONTROL_CHAR_REGEX.test(imapHost)) {
      res.status(400).json({ok: false, code: 'INVALID_HOST', message: 'Ungültiger oder blockierter IMAP-Server-Hostname.'});
      return;
    }
    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({ok: false, code: 'INVALID_PORT', message: 'Für den Mailabruf wird nur IMAP SSL/TLS über Port 993 unterstützt.'});
      return;
    }
    if (!username || username.length > 254 || CONTROL_CHAR_REGEX.test(username) || !password || password.length > 256 || CONTROL_CHAR_REGEX.test(password)) {
      res.status(400).json({ok: false, code: 'INVALID_CREDENTIALS', message: 'Ungültige IMAP-Anmeldedaten.'});
      return;
    }

    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await listImapFoldersOverTls(dnsResult.ip, imapHost, imapPort, username, password);
    if (result.ok) {
      res.status(200).json({ok: true, code: 'OK', message: result.message, folders: result.folders});
      return;
    }

    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({ok: false, code: result.code, message: result.message, folders: []});
  });

  app.post('/api/imap/create-folder', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp, 'fetch', FETCH_RATE_MAX_REQUESTS)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT',
        message: 'Zu viele Anfragen. Bitte warte eine Minute.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const mailbox = typeof body.mailbox === 'string' ? body.mailbox.trim() : '';

    if (!imapHost || isBlockedHostname(imapHost) || CONTROL_CHAR_REGEX.test(imapHost)) {
      res.status(400).json({ok: false, code: 'INVALID_HOST', message: 'Ungültiger oder blockierter IMAP-Server-Hostname.'});
      return;
    }
    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({ok: false, code: 'INVALID_PORT', message: 'Es wird nur IMAP SSL/TLS über Port 993 unterstützt.'});
      return;
    }
    if (!username || username.length > 254 || CONTROL_CHAR_REGEX.test(username) || !password || password.length > 256 || CONTROL_CHAR_REGEX.test(password)) {
      res.status(400).json({ok: false, code: 'INVALID_CREDENTIALS', message: 'Ungültige IMAP-Anmeldedaten.'});
      return;
    }
    if (!isValidMailboxPath(mailbox) || mailbox.toUpperCase() === 'INBOX') {
      res.status(400).json({ok: false, code: 'INVALID_MAILBOX', message: 'Bitte gib einen gültigen Ordnernamen ein (z. B. Sonstiges).'});
      return;
    }

    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await createImapFolderOverTls(dnsResult.ip, imapHost, imapPort, username, password, mailbox);
    if (result.ok) {
      res.status(200).json({
        ok: true,
        code: 'OK',
        alreadyExists: Boolean(result.alreadyExists),
        message: result.message,
      });
      return;
    }

    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({ok: false, code: result.code, message: result.message});
  });

  app.post('/api/imap/append', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp, 'fetch', FETCH_RATE_MAX_REQUESTS)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT',
        message: 'Zu viele Anfragen. Bitte warte eine Minute.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const mailbox = typeof body.mailbox === 'string' ? body.mailbox.trim() : '';
    const fromEmail = typeof body.fromEmail === 'string' ? body.fromEmail.trim() : '';
    const fromName = typeof body.fromName === 'string' ? body.fromName.replace(CONTROL_CHAR_GLOBAL_REGEX, '').trim().slice(0, 128) : '';
    const toEmail = typeof body.toEmail === 'string' ? body.toEmail.trim() : '';
    const cc = typeof body.cc === 'string' ? body.cc.trim() : '';
    const subject = typeof body.subject === 'string' ? body.subject.replace(CONTROL_CHAR_GLOBAL_REGEX, '').trim().slice(0, 250) : '';
    const mailBody = typeof body.body === 'string' ? body.body.slice(0, 200_000) : '';
    const bodyHtml = typeof body.bodyHtml === 'string' ? body.bodyHtml.slice(0, 300_000) : undefined;
    const rawFlags = Array.isArray(body.flags) ? body.flags.filter((f): f is string => typeof f === 'string') : [];
    const attachments = sanitizeOutgoingAttachments(body.attachments) ?? [];

    if (!imapHost || isBlockedHostname(imapHost) || CONTROL_CHAR_REGEX.test(imapHost)) {
      res.status(400).json({ok: false, code: 'INVALID_HOST', message: 'Ungültiger oder blockierter IMAP-Server-Hostname.'});
      return;
    }
    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({ok: false, code: 'INVALID_PORT', message: 'Es wird nur IMAP SSL/TLS über Port 993 unterstützt.'});
      return;
    }
    if (!username || username.length > 254 || CONTROL_CHAR_REGEX.test(username) || !password || password.length > 256 || CONTROL_CHAR_REGEX.test(password)) {
      res.status(400).json({ok: false, code: 'INVALID_CREDENTIALS', message: 'Ungültige IMAP-Anmeldedaten.'});
      return;
    }
    if (!isValidMailboxPath(mailbox)) {
      res.status(400).json({ok: false, code: 'INVALID_MAILBOX', message: 'Ungültiger Ordnername.'});
      return;
    }
    if (!EMAIL_REGEX.test(fromEmail) || CONTROL_CHAR_REGEX.test(fromEmail)) {
      res.status(400).json({ok: false, code: 'INVALID_ADDRESS', message: 'Ungültige Absenderadresse.'});
      return;
    }
    if (toEmail && (!EMAIL_REGEX.test(toEmail) || CONTROL_CHAR_REGEX.test(toEmail))) {
      res.status(400).json({ok: false, code: 'INVALID_ADDRESS', message: 'Ungültige Empfängeradresse.'});
      return;
    }
    const ccList = cc
      .split(/[;,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (ccList.some((a) => !EMAIL_REGEX.test(a) || CONTROL_CHAR_REGEX.test(a))) {
      res.status(400).json({ok: false, code: 'INVALID_ADDRESS', message: 'Ungültige Kopie-Adresse (Cc).'});
      return;
    }

    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const rawMessage = buildRfc5322Message({
      fromEmail,
      fromName,
      toEmail,
      cc: ccList.join(', '),
      inReplyTo: sanitizeRfcMessageId(body.inReplyTo),
      references: sanitizeRfcReferences(body.references),
      subject: subject || '(Ohne Betreff)',
      body: mailBody,
      bodyHtml,
      attachments,
      forAppend: true,
    });

    const result = await appendImapMessageOverTls({
      resolvedIp: dnsResult.ip,
      servername: imapHost,
      port: imapPort,
      username,
      password,
      mailbox,
      flags: rawFlags,
      rawMessage,
    });
    if (result.ok) {
      res.status(200).json({ok: true, code: 'OK', message: result.message, ...(result.uid ? {uid: result.uid} : {})});
      return;
    }
    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({ok: false, code: result.code, message: result.message});
  });

  app.post('/api/imap/actions', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp, 'fetch', FETCH_RATE_MAX_REQUESTS)) {
      res.status(429).json({ok: false, code: 'RATE_LIMIT', message: 'Zu viele Anfragen. Bitte warte eine Minute.'});
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const mailbox = typeof body.mailbox === 'string' && body.mailbox.trim() ? body.mailbox.trim() : 'INBOX';
    const actions = sanitizeActions(body.actions);

    if (!imapHost || isBlockedHostname(imapHost) || CONTROL_CHAR_REGEX.test(imapHost)) {
      res.status(400).json({ok: false, code: 'INVALID_HOST', message: 'Ungültiger oder blockierter IMAP-Server-Hostname.'});
      return;
    }
    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({ok: false, code: 'INVALID_PORT', message: 'Es wird nur IMAP SSL/TLS über Port 993 unterstützt.'});
      return;
    }
    if (!username || username.length > 254 || CONTROL_CHAR_REGEX.test(username) || !password || password.length > 256 || CONTROL_CHAR_REGEX.test(password)) {
      res.status(400).json({ok: false, code: 'INVALID_CREDENTIALS', message: 'Ungültige IMAP-Anmeldedaten.'});
      return;
    }
    if (!isValidMailboxPath(mailbox)) {
      res.status(400).json({ok: false, code: 'INVALID_MAILBOX', message: 'Ungültiger Ordnername.'});
      return;
    }
    if (!actions) {
      res.status(400).json({ok: false, code: 'INVALID_ACTIONS', message: 'Ungültige Aktionen.'});
      return;
    }

    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await applyImapActionsOverTls(dnsResult.ip, imapHost, imapPort, username, password, mailbox, actions);
    if (result.ok) {
      res.status(200).json({ok: true, code: 'OK', message: result.message, results: result.results});
      return;
    }
    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({ok: false, code: result.code, message: result.message, results: []});
  });

  app.post('/api/imap/sync-flags', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp, 'fetch', FETCH_RATE_MAX_REQUESTS)) {
      res.status(429).json({ok: false, code: 'RATE_LIMIT', message: 'Zu viele Anfragen. Bitte warte eine Minute.'});
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const mailbox = typeof body.mailbox === 'string' && body.mailbox.trim() ? body.mailbox.trim() : 'INBOX';
    const uids = sanitizeUidList(body.uids);

    if (!imapHost || isBlockedHostname(imapHost) || CONTROL_CHAR_REGEX.test(imapHost)) {
      res.status(400).json({ok: false, code: 'INVALID_HOST', message: 'Ungültiger oder blockierter IMAP-Server-Hostname.'});
      return;
    }
    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({ok: false, code: 'INVALID_PORT', message: 'Es wird nur IMAP SSL/TLS über Port 993 unterstützt.'});
      return;
    }
    if (!username || username.length > 254 || CONTROL_CHAR_REGEX.test(username) || !password || password.length > 256 || CONTROL_CHAR_REGEX.test(password)) {
      res.status(400).json({ok: false, code: 'INVALID_CREDENTIALS', message: 'Ungültige IMAP-Anmeldedaten.'});
      return;
    }
    if (!isValidMailboxPath(mailbox)) {
      res.status(400).json({ok: false, code: 'INVALID_MAILBOX', message: 'Ungültiger Ordnername.'});
      return;
    }
    if (uids.length === 0) {
      res.status(400).json({ok: false, code: 'INVALID_UIDS', message: 'Keine gültigen Nachrichten-UIDs übergeben.'});
      return;
    }

    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await syncImapFlagsOverTls(dnsResult.ip, imapHost, imapPort, username, password, mailbox, uids);
    if (result.ok) {
      res.status(200).json({
        ok: true,
        code: 'OK',
        message: result.message,
        complete: result.complete,
        uidValidity: result.uidValidity,
        states: result.states,
      });
      return;
    }
    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({ok: false, code: result.code, message: result.message, complete: false, states: []});
  });

  app.post('/api/imap/fetch-message', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp, 'fetch', FETCH_RATE_MAX_REQUESTS)) {
      res.status(429).json({ok: false, code: 'RATE_LIMIT', message: 'Zu viele Anfragen. Bitte kurz warten.'});
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const mailbox = typeof body.mailbox === 'string' && body.mailbox.trim() ? body.mailbox.trim() : 'INBOX';
    const uid = typeof body.uid === 'string' ? body.uid.trim() : '';
    if (!imapHost || isBlockedHostname(imapHost) || CONTROL_CHAR_REGEX.test(imapHost)) {
      res.status(400).json({ok: false, code: 'INVALID_HOST', message: 'Ungültiger IMAP-Server.'});
      return;
    }
    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({ok: false, code: 'INVALID_PORT', message: 'Nur Port 993 unterstützt.'});
      return;
    }
    if (!username || username.length > 254 || CONTROL_CHAR_REGEX.test(username) || !password || password.length > 256 || CONTROL_CHAR_REGEX.test(password)) {
      res.status(400).json({ok: false, code: 'INVALID_CREDENTIALS', message: 'Ungültige Anmeldedaten.'});
      return;
    }
    if (!isValidMailboxPath(mailbox) || !/^\d{1,10}$/.test(uid)) {
      res.status(400).json({ok: false, code: 'INVALID_REQUEST', message: 'Ungültiger Ordner oder UID.'});
      return;
    }
    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }
    const result = await fetchSingleImapMessageOverTls(dnsResult.ip, imapHost, imapPort, username, password, mailbox, uid);
    if (result.ok && result.item) {
      res.status(200).json({ok: true, code: 'OK', message: result.message, item: result.item});
      return;
    }
    res.status(result.code === 'AUTH_FAILED' ? 401 : 502).json({ok: false, code: result.code, message: result.message});
  });

  app.post('/api/imap/search', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp, 'fetch', FETCH_RATE_MAX_REQUESTS)) {
      res.status(429).json({ok: false, code: 'RATE_LIMIT', message: 'Zu viele Anfragen. Bitte kurz warten.'});
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const imapHost = typeof body.imapHost === 'string' ? body.imapHost.trim().toLowerCase() : '';
    const imapPort = Number(body.imapPort);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const mailbox = typeof body.mailbox === 'string' && body.mailbox.trim() ? body.mailbox.trim() : 'INBOX';
    const query = sanitizeSearchQuery(body.query);
    const limit = Number.isFinite(Number(body.limit))
      ? Math.max(1, Math.min(50, Math.floor(Number(body.limit))))
      : 30;
    if (!imapHost || isBlockedHostname(imapHost) || CONTROL_CHAR_REGEX.test(imapHost)) {
      res.status(400).json({ok: false, code: 'INVALID_HOST', message: 'Ungültiger IMAP-Server.'});
      return;
    }
    if (!Number.isInteger(imapPort) || !ALLOWED_IMAP_TLS_PORTS.has(imapPort)) {
      res.status(400).json({ok: false, code: 'INVALID_PORT', message: 'Nur Port 993 unterstützt.'});
      return;
    }
    if (!username || username.length > 254 || CONTROL_CHAR_REGEX.test(username) || !password || password.length > 256 || CONTROL_CHAR_REGEX.test(password)) {
      res.status(400).json({ok: false, code: 'INVALID_CREDENTIALS', message: 'Ungültige Anmeldedaten.'});
      return;
    }
    if (!isValidMailboxPath(mailbox) || !query) {
      res.status(400).json({ok: false, code: 'INVALID_QUERY', message: 'Suchbegriff muss 2–120 Zeichen lang sein.'});
      return;
    }
    const dnsResult = await resolvePublicMailHost(imapHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }
    const result = await searchImapOverTls(dnsResult.ip, imapHost, imapPort, username, password, mailbox, query, limit);
    if (result.ok) {
      res.status(200).json(result);
      return;
    }
    res.status(result.code === 'AUTH_FAILED' ? 401 : 502).json(result);
  });

  app.post('/api/smtp/send', async (req: Request, res: Response) => {
    if (!isSameOrigin(req)) {
      res.status(403).json({ok: false, code: 'FORBIDDEN', message: 'Ungültige Anfragequelle.'});
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMIT',
        message: 'Zu viele Sendeversuche. Bitte warte eine Minute.',
      });
      return;
    }

    const reqBody = (req.body || {}) as Record<string, unknown>;
    const smtpHost = typeof reqBody.smtpHost === 'string' ? reqBody.smtpHost.trim().toLowerCase() : '';
    const smtpPort = Number(reqBody.smtpPort);
    const username = typeof reqBody.username === 'string' ? reqBody.username.trim() : '';
    const password = typeof reqBody.password === 'string' ? reqBody.password : '';
    const fromEmail = typeof reqBody.fromEmail === 'string' ? reqBody.fromEmail.trim() : '';
    const fromName = typeof reqBody.fromName === 'string' ? reqBody.fromName.replace(CONTROL_CHAR_GLOBAL_REGEX, '').trim().slice(0, 128) : '';
    const toEmail = typeof reqBody.toEmail === 'string' ? reqBody.toEmail.trim() : '';
    const cc = typeof reqBody.cc === 'string' ? reqBody.cc.trim() : '';
    const bcc = typeof reqBody.bcc === 'string' ? reqBody.bcc.trim() : '';
    const replyTo = typeof reqBody.replyTo === 'string' ? reqBody.replyTo.trim() : '';
    const autoSubmitted = reqBody.autoSubmitted === true;
    const subject = typeof reqBody.subject === 'string' ? reqBody.subject.replace(CONTROL_CHAR_GLOBAL_REGEX, '').trim().slice(0, 250) : '';
    const mailBody = typeof reqBody.body === 'string' ? reqBody.body.slice(0, 500_000) : '';

    if (!smtpHost || isBlockedHostname(smtpHost) || CONTROL_CHAR_REGEX.test(smtpHost)) {
      res.status(400).json({ok: false, code: 'INVALID_HOST', message: 'Ungültiger oder blockierter SMTP-Server-Hostname.'});
      return;
    }
    if (!Number.isInteger(smtpPort) || !ALLOWED_SMTP_TLS_PORTS.has(smtpPort)) {
      res.status(400).json({ok: false, code: 'INVALID_PORT', message: 'Für SMTP werden nur Port 465 (SSL/TLS) und Port 587 (STARTTLS) unterstützt.'});
      return;
    }
    if (!username || username.length > 254 || CONTROL_CHAR_REGEX.test(username) || !password || password.length > 256 || CONTROL_CHAR_REGEX.test(password)) {
      res.status(400).json({ok: false, code: 'INVALID_CREDENTIALS', message: 'Ungültige SMTP-Anmeldedaten.'});
      return;
    }
    if (!EMAIL_REGEX.test(fromEmail) || !EMAIL_REGEX.test(toEmail) || CONTROL_CHAR_REGEX.test(fromEmail) || CONTROL_CHAR_REGEX.test(toEmail)) {
      res.status(400).json({ok: false, code: 'INVALID_ADDRESS', message: 'Ungültige Absender- oder Empfängeradresse.'});
      return;
    }
    const ccList = cc
      .split(/[;,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (ccList.some((a) => !EMAIL_REGEX.test(a) || CONTROL_CHAR_REGEX.test(a))) {
      res.status(400).json({ok: false, code: 'INVALID_ADDRESS', message: 'Ungültige Kopie-Adresse (Cc).'});
      return;
    }
    const bccList = bcc
      .split(/[;,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (bccList.some((a) => !EMAIL_REGEX.test(a) || CONTROL_CHAR_REGEX.test(a))) {
      res.status(400).json({ok: false, code: 'INVALID_ADDRESS', message: 'Ungültige Blindkopie-Adresse (Bcc).'});
      return;
    }
    if (replyTo && (!EMAIL_REGEX.test(replyTo) || CONTROL_CHAR_REGEX.test(replyTo))) {
      res.status(400).json({ok: false, code: 'INVALID_ADDRESS', message: 'Ungültige Antwort-an-Adresse (Reply-To).'});
      return;
    }
    if (!subject) {
      res.status(400).json({ok: false, code: 'INVALID_SUBJECT', message: 'Bitte gib einen Betreff ein.'});
      return;
    }
    const attachments = sanitizeOutgoingAttachments(reqBody.attachments);
    if (attachments === null) {
      res.status(400).json({ok: false, code: 'INVALID_ATTACHMENTS', message: 'Ungültige oder zu große Anhänge.'});
      return;
    }

    const dnsResult = await resolvePublicMailHost(smtpHost);
    if (!dnsResult.ok) {
      res.status(400).json({ok: false, code: dnsResult.code, message: dnsResult.message});
      return;
    }

    const result = await sendSmtpOverTls({
      resolvedIp: dnsResult.ip,
      servername: smtpHost,
      port: smtpPort,
      username,
      password,
      fromEmail,
      fromName,
      toEmail,
      cc: ccList.join(', '),
      bcc: bccList.length > 0 ? bccList.join(', ') : undefined,
      replyTo: replyTo || undefined,
      inReplyTo: sanitizeRfcMessageId(reqBody.inReplyTo),
      references: sanitizeRfcReferences(reqBody.references),
      autoSubmitted,
      subject,
      body: mailBody,
      bodyHtml: typeof reqBody.bodyHtml === 'string' ? reqBody.bodyHtml.slice(0, 300_000) : undefined,
      attachments,
    });

    if (result.ok) {
      res.status(200).json({ok: true, code: 'OK', message: result.message});
      return;
    }

    const httpStatus = result.code === 'AUTH_FAILED' ? 401 : 502;
    res.status(httpStatus).json({ok: false, code: result.code, message: result.message});
  });

  const isProdMode = Boolean(options?.distDir || process.env.FOKUSMAIL_DIST_DIR || IS_PROD);
  if (!isProdMode) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(
      options?.distDir || process.env.FOKUSMAIL_DIST_DIR || path.join(__dirname, 'dist')
    );
    app.all('/api/{*splat}', (_req: Request, res: Response) => {
      res.status(404).json({ok: false, code: 'NOT_FOUND', message: 'Unbekannter API-Endpunkt.'});
    });
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void err;
    if (res.headersSent) return;
    res.status(500).json({ok: false, code: 'INTERNAL_ERROR', message: 'Interner Serverfehler.'});
  });

  return app;
}

export async function startServer(options?: StartServerOptions): Promise<StartedServer> {
  if (typeof options?.desktopToken === 'string') {
    activeDesktopToken = options.desktopToken;
  }
  const host = options?.host || DEFAULT_HOST;
  const port = options?.port !== undefined ? options.port : DEFAULT_PORT;
  const app = await createApp(options);

  const server = await new Promise<import('node:http').Server>((resolve, reject) => {
    const s = app.listen(port, host, () => resolve(s));
    s.once('error', reject);
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  console.log(`FokusMail server running on http://${host === '0.0.0.0' ? 'localhost' : host}:${actualPort}`);

  return {
    app,
    server,
    port: actualPort,
    host,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

const isDirectRun = (() => {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    return path.resolve(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  void startServer();
}

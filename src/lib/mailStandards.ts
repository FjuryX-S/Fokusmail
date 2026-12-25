/**
 * E-Mail-Standardfunktionen: `List-Unsubscribe`-Parsing, RFC-5322-Threading (`Message-ID`/`References`),
 * PGP-Statuserkennung, `.eml`-Export, ausgehende HTML-Bereinigung, HTML-zu-Text und `mailto:`-Parsing.
 */
import DOMPurify from 'dompurify';
import type {Attachment, MailMessage} from '../types/mail';

export interface UnsubscribeInfo {
  httpsUrl?: string;
  mailtoUrl?: string;
  oneClickPost: boolean;
}

const ANGLE_ENTRY_RE = /<([^>\r\n]+)>/g;
const SAFE_MSG_ID_RE = /^<?([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+)>?$/;

/**
 * Parses RFC 2369 `List-Unsubscribe` and RFC 8058 `List-Unsubscribe-Post` headers safely.
 * Only `https:` and `mailto:` targets are accepted; everything else is ignored.
 */
export function parseListUnsubscribeHeader(
  rawHeader?: string | null,
  rawPostHeader?: string | null
): UnsubscribeInfo {
  const result: UnsubscribeInfo = {oneClickPost: false};
  if (!rawHeader || typeof rawHeader !== 'string') return result;

  const entries: string[] = [];
  let match: RegExpExecArray | null;
  ANGLE_ENTRY_RE.lastIndex = 0;
  while ((match = ANGLE_ENTRY_RE.exec(rawHeader)) !== null) {
    entries.push(match[1].trim());
  }
  if (entries.length === 0) {
    for (const piece of rawHeader.split(',')) {
      const cleaned = piece.trim();
      if (cleaned) entries.push(cleaned);
    }
  }

  for (const entry of entries) {
    if (!result.httpsUrl && /^https:\/\//i.test(entry)) {
      try {
        const parsed = new URL(entry);
        if (parsed.protocol === 'https:' && parsed.hostname) {
          result.httpsUrl = parsed.toString();
        }
      } catch {
        // Ignore malformed URL
      }
    } else if (!result.mailtoUrl && /^mailto:/i.test(entry)) {
      const safe = entry.replace(/[\r\n\0]/g, '').slice(0, 500);
      if (/^mailto:[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/i.test(safe)) {
        result.mailtoUrl = safe;
      }
    }
  }

  if (
    rawPostHeader &&
    /List-Unsubscribe\s*=\s*One-Click/i.test(rawPostHeader) &&
    result.httpsUrl
  ) {
    result.oneClickPost = true;
  }

  return result;
}

/** Validates and normalizes a single RFC 5322 Message-ID into `<id@domain>` form. */
export function normalizeMessageId(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.replace(/[\r\n\0]/g, '').trim();
  const match = SAFE_MSG_ID_RE.exec(trimmed);
  if (!match) return undefined;
  const core = match[1].slice(0, 220);
  return `<${core}>`;
}

/** Extracts normalized Message-IDs from an RFC 5322 `References` header. */
export function parseReferencesHeader(raw?: string | null): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  const re = /<([^>\s]+)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null && ids.length < 30) {
    const norm = normalizeMessageId(m[1]);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      ids.push(norm);
    }
  }
  if (ids.length === 0) {
    for (const token of raw.split(/\s+/)) {
      const norm = normalizeMessageId(token);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        ids.push(norm);
        if (ids.length >= 30) break;
      }
    }
  }
  return ids;
}

/** Builds clean `inReplyTo` and `references` values when replying to a message. */
export function buildReplyThreadingHeaders(original: {
  messageId?: string;
  references?: string[];
}): {inReplyTo?: string; references?: string[]} {
  const parentId = normalizeMessageId(original.messageId);
  if (!parentId) return {};
  const refs: string[] = [];
  const seen = new Set<string>();
  for (const r of original.references || []) {
    const norm = normalizeMessageId(r);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      refs.push(norm);
    }
  }
  if (!seen.has(parentId)) {
    refs.push(parentId);
  }
  return {
    inReplyTo: parentId,
    references: refs.slice(-20),
  };
}

export interface PgpStatus {
  isEncrypted: boolean;
  isSigned: boolean;
  reason?: string;
}

/** Detects OpenPGP encrypted or signed messages (inline armor, MIME, or .asc/.gpg attachments). */
export function detectPgpStatus(msg: {
  body?: string;
  rawHeaders?: string;
  attachments?: Attachment[];
}): PgpStatus {
  const headers = msg.rawHeaders || '';
  const body = msg.body || '';
  const attachments = msg.attachments || [];

  const isMimeEncrypted = /application\/pgp-encrypted|multipart\/encrypted/i.test(headers);
  const isInlineEncrypted = body.includes('-----BEGIN PGP MESSAGE-----');
  const hasEncryptedAttachment = attachments.some((a) =>
    /\.(?:pgp|gpg)$/i.test(a.name) || /application\/pgp-encrypted/i.test(a.mimeType)
  );

  const isMimeSigned = /application\/pgp-signature|multipart\/signed.*pgp/i.test(headers);
  const isInlineSigned = body.includes('-----BEGIN PGP SIGNED MESSAGE-----');
  const hasSignatureAttachment = attachments.some(
    (a) => a.name.toLowerCase() === 'signature.asc' || /application\/pgp-signature/i.test(a.mimeType)
  );

  const isEncrypted = isMimeEncrypted || isInlineEncrypted || hasEncryptedAttachment;
  const isSigned = !isEncrypted && (isMimeSigned || isInlineSigned || hasSignatureAttachment);

  if (isEncrypted) {
    return {
      isEncrypted: true,
      isSigned: false,
      reason: 'OpenPGP-verschlüsselte Nachricht erkannt. Zum Entschlüsseln als .eml in Thunderbird oder OpenKeychain öffnen.',
    };
  }
  if (isSigned) {
    return {
      isEncrypted: false,
      isSigned: true,
      reason: 'OpenPGP-Signatur erkannt. Die Signaturprüfung ist extern über die .eml-Datei möglich.',
    };
  }
  return {isEncrypted: false, isSigned: false};
}

function cleanHeaderValue(value: string): string {
  return value.replace(/[\r\n\0]+/g, ' ').trim();
}

/** Builds a standards-compliant RFC 5322 `.eml` file string for exporting/archiving. */
export function buildEmlContent(msg: MailMessage): string {
  const safeFrom = cleanHeaderValue(
    msg.fromName ? `"${msg.fromName.replace(/"/g, '_')}" <${msg.fromEmail}>` : `<${msg.fromEmail}>`
  );
  const lines: string[] = [
    `From: ${safeFrom}`,
    `To: ${cleanHeaderValue(msg.toEmail)}`,
  ];
  if (msg.cc) lines.push(`Cc: ${cleanHeaderValue(msg.cc)}`);
  lines.push(`Subject: ${cleanHeaderValue(msg.subject || '(Ohne Betreff)')}`);
  const d = new Date(msg.receivedAt);
  lines.push(`Date: ${Number.isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString()}`);
  const mid = normalizeMessageId(msg.messageId);
  if (mid) lines.push(`Message-ID: ${mid}`);
  const irt = normalizeMessageId(msg.inReplyTo);
  if (irt) lines.push(`In-Reply-To: ${irt}`);
  if (msg.references && msg.references.length > 0) {
    const safeRefs = msg.references
      .map((r) => normalizeMessageId(r))
      .filter((r): r is string => Boolean(r));
    if (safeRefs.length > 0) lines.push(`References: ${safeRefs.join(' ')}`);
  }
  lines.push('MIME-Version: 1.0');

  const normText = (msg.body || '').replace(/\r?\n/g, '\r\n');
  if (msg.bodyHtml && msg.bodyHtml.trim().length > 0) {
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const boundary = `=_FokusMail_EML_${rand}`;
    lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    lines.push('');
    lines.push(`--${boundary}`);
    lines.push('Content-Type: text/plain; charset=UTF-8');
    lines.push('Content-Transfer-Encoding: 8bit');
    lines.push('');
    lines.push(normText);
    lines.push(`--${boundary}`);
    lines.push('Content-Type: text/html; charset=UTF-8');
    lines.push('Content-Transfer-Encoding: 8bit');
    lines.push('');
    lines.push(msg.bodyHtml.replace(/\r?\n/g, '\r\n'));
    lines.push(`--${boundary}--`);
  } else {
    lines.push('Content-Type: text/plain; charset=UTF-8');
    lines.push('Content-Transfer-Encoding: 8bit');
    lines.push('');
    lines.push(normText);
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** Sanitizes user-authored rich-text HTML strictly before sending or previewing. */
export function sanitizeOutgoingHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  return DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: [
      'p',
      'br',
      'div',
      'b',
      'strong',
      'i',
      'em',
      'u',
      's',
      'ul',
      'ol',
      'li',
      'a',
      'blockquote',
      'code',
      'pre',
      'span',
    ],
    ALLOWED_ATTR: ['href', 'rel', 'target'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:)/i,
    ALLOW_DATA_ATTR: false,
  }).trim();
}

/** Converts simple rich-text HTML into readable plain text for multipart/alternative mail. */
export function htmlToPlainText(rawHtml: string): string {
  if (!rawHtml) return '';
  return rawHtml
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|blockquote|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Parses a `mailto:` URL safely into recipient, subject, cc, bcc, and body fields. */
export function parseMailtoUrl(rawUrl: string): {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
} | null {
  if (!rawUrl || !/^mailto:/i.test(rawUrl.trim())) return null;
  const trimmed = rawUrl.trim();
  const withoutScheme = trimmed.slice(7);
  const qIdx = withoutScheme.indexOf('?');
  const rawTo = qIdx >= 0 ? withoutScheme.slice(0, qIdx) : withoutScheme;
  const rawQuery = qIdx >= 0 ? withoutScheme.slice(qIdx + 1) : '';
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s.replace(/\+/g, ' '));
    } catch {
      return s;
    }
  };
  const params = new URLSearchParams(rawQuery);
  return {
    to: decode(rawTo).replace(/[\r\n\0]/g, '').trim(),
    cc: (params.get('cc') || '').replace(/[\r\n\0]/g, '').trim(),
    bcc: (params.get('bcc') || '').replace(/[\r\n\0]/g, '').trim(),
    subject: (params.get('subject') || '').replace(/[\r\n\0]/g, '').trim(),
    body: params.get('body') || '',
  };
}

/**
 * Serverseitige Kategorie-Synchronisation für *Relevant* und *Sonstiges*:
 * IMAP-Keyword-Modi (`fokusmail`, `thunderbird`, `off`), Flag-Parsing und Zielordner-Auflösung.
 */
import type {
  MailAccount,
  MailCategory,
  MailFolder,
  ServerSortingKeywordMode,
  ServerSortingSettings,
} from '../types/mail';
import {isInboxPath} from './mailboxes';

export const FOKUSMAIL_RELEVANT_KEYWORD = '$fokusmail_relevant';
export const FOKUSMAIL_OTHER_KEYWORD = '$fokusmail_other';
export const THUNDERBIRD_RELEVANT_KEYWORD = '$label1'; // Wichtig (rot)
export const THUNDERBIRD_OTHER_KEYWORD = '$label5'; // Später (violett)

export const DEFAULT_OTHER_FOLDER_PATH = 'Sonstiges';

export const DEFAULT_SERVER_SORTING: ServerSortingSettings = {
  keywordMode: 'fokusmail',
  moveOtherToFolder: false,
  otherFolderPath: DEFAULT_OTHER_FOLDER_PATH,
};

/** RFC 3501 atom-safe keyword validation (strict allowlist prevents IMAP injection). */
export const SAFE_IMAP_KEYWORD_REGEX = /^\$?[A-Za-z0-9._-]{1,64}$/;

const SYSTEM_IMAP_FLAGS = new Set([
  '\\seen',
  '\\answered',
  '\\flagged',
  '\\deleted',
  '\\draft',
  '\\recent',
]);

/** Sanitizes an untrusted array of IMAP keywords, keeping only safe tokens. */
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

/**
 * Parses an IMAP FETCH line containing `FLAGS (...)` into read status, starred
 * status, and any non-system keywords (such as `$fokusmail_other` or `$label1`).
 */
export function parseImapFlags(line: string): {
  isRead: boolean;
  isStarred: boolean;
  keywords: string[];
} {
  const match = /\bFLAGS\s*\(([^)]*)\)/i.exec(line);
  if (!match) {
    return {isRead: false, isStarred: false, keywords: []};
  }
  const tokens = match[1].trim().split(/\s+/).filter(Boolean);
  let isRead = false;
  let isStarred = false;
  const keywords: string[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === '\\seen') {
      isRead = true;
    } else if (lower === '\\flagged') {
      isStarred = true;
    } else if (
      !SYSTEM_IMAP_FLAGS.has(lower) &&
      !token.startsWith('\\') &&
      SAFE_IMAP_KEYWORD_REGEX.test(token) &&
      !seen.has(lower)
    ) {
      seen.add(lower);
      keywords.push(token);
    }
  }
  return {isRead, isStarred, keywords};
}

/** Ask once per connected account; never silently opt existing mail into physical moves. */
export function needsServerSortingPrompt(account: Pick<MailAccount, 'enabled' | 'hasStoredCredentials' | 'authStatus' | 'serverSorting' | 'serverSortingPromptAnswered'>): boolean {
  return account.enabled && Boolean(account.hasStoredCredentials) && account.authStatus === 'verified' &&
    !account.serverSortingPromptAnswered && !account.serverSorting?.moveOtherToFolder;
}

/** Returns normalized server-sorting settings for an account. */
export function getEffectiveServerSorting(
  settings: ServerSortingSettings | undefined
): ServerSortingSettings {
  return {
    keywordMode: settings?.keywordMode ?? DEFAULT_SERVER_SORTING.keywordMode,
    moveOtherToFolder: Boolean(settings?.moveOtherToFolder),
    otherFolderPath: normalizeOtherFolderPath(settings?.otherFolderPath ?? DEFAULT_OTHER_FOLDER_PATH),
  };
}

/** Normalizes a user-provided folder path for "Sonstiges" (e.g. "Sonstiges" or "INBOX/Sonstiges"). */
export function normalizeOtherFolderPath(raw: string): string {
  const clean = raw
    .replace(/[\r\n\0\x01-\x1f\x7f]/g, '')
    .trim()
    .replace(/^[/\\]+|[/\\]+$/g, '');
  if (!clean || clean.length > 120) return DEFAULT_OTHER_FOLDER_PATH;
  return clean;
}

/**
 * Resolves a stored Relevant/Other classification from IMAP keywords returned by
 * the server. Always respects FokusMail keywords and also reads Thunderbird
 * `$label1` / `$label5` tags when `mode === 'thunderbird'`.
 */
export function detectCategoryFromKeywords(
  keywords: string[] | undefined,
  mode: ServerSortingKeywordMode = 'fokusmail'
): MailCategory | null {
  if (!keywords || keywords.length === 0 || mode === 'off') return null;
  const lower = new Set(keywords.map((k) => k.toLowerCase()));

  if (lower.has(FOKUSMAIL_RELEVANT_KEYWORD)) return 'relevant';
  if (lower.has(FOKUSMAIL_OTHER_KEYWORD)) return 'other';

  if (mode === 'thunderbird') {
    if (lower.has(THUNDERBIRD_RELEVANT_KEYWORD)) return 'relevant';
    if (lower.has(THUNDERBIRD_OTHER_KEYWORD)) return 'other';
  }
  return null;
}

/**
 * Builds the minimal add/remove IMAP keyword patch for a Relevant/Other choice.
 * Never removes unrelated Thunderbird tags (`$label2`..`$label4`, `$Forwarded`, etc.).
 */
export function buildCategoryKeywordPatch(
  category: MailCategory,
  settings: ServerSortingSettings | undefined
): {addKeywords: string[]; removeKeywords: string[]} | null {
  const mode = settings?.keywordMode ?? 'off';
  if (mode === 'off') return null;

  if (mode === 'thunderbird') {
    return category === 'relevant'
      ? {
          addKeywords: [THUNDERBIRD_RELEVANT_KEYWORD],
          removeKeywords: [THUNDERBIRD_OTHER_KEYWORD],
        }
      : {
          addKeywords: [THUNDERBIRD_OTHER_KEYWORD],
          removeKeywords: [THUNDERBIRD_RELEVANT_KEYWORD],
        };
  }

  return category === 'relevant'
    ? {
        addKeywords: [FOKUSMAIL_RELEVANT_KEYWORD],
        removeKeywords: [FOKUSMAIL_OTHER_KEYWORD],
      }
    : {
        addKeywords: [FOKUSMAIL_OTHER_KEYWORD],
        removeKeywords: [FOKUSMAIL_RELEVANT_KEYWORD],
      };
}

/** Returns true when `mailboxPath` is the account's configured "Sonstiges" server folder. */
export function matchesOtherFolder(
  mailboxPath: string,
  settings: ServerSortingSettings | undefined
): boolean {
  if (!settings?.moveOtherToFolder) return false;
  const target = normalizeOtherFolderPath(settings.otherFolderPath).toLowerCase();
  const normalized = mailboxPath.trim().toLowerCase();
  if (!normalized || isInboxPath(normalized)) return false;
  return normalized === target;
}

/**
 * Resolves the physical server mailbox path for an inbox message when optional
 * "Sonstiges" folder sorting is enabled. Returns null when no move should happen.
 */
export function resolveCategoryServerDestination(
  category: MailCategory,
  folder: MailFolder,
  account: Pick<MailAccount, 'serverSorting' | 'mailboxes'>
): string | null {
  if (folder !== 'inbox' || !account.serverSorting?.moveOtherToFolder) return null;
  if (category === 'relevant') return 'INBOX';

  const configured = normalizeOtherFolderPath(account.serverSorting.otherFolderPath);
  const existing = (account.mailboxes ?? []).find(
    (m) => m.path.toLowerCase() === configured.toLowerCase()
  );
  return existing ? existing.path : configured;
}

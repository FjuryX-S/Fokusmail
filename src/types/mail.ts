/**
 * Zentrale Domain-Typen für FokusMail.
 *
 * Definiert alle gemeinsam genutzten Datenstrukturen zwischen UI, Geschäftslogik (`src/lib/`),
 * Sync-Planung und den Plattform-Adaptern (Konten, Ordner, Nachrichten, Regeln, Absenderprofile,
 * Einstellungen, Filteransichten und Benachrichtigungen).
 */

/** Legacy Outlook-compatible primary inbox tab */
export type MailCategory = 'relevant' | 'other';

/** Expanded smart categories inspired by Spark Mail + Outlook */
export type SmartCategory =
  | 'relevant'
  | 'priority'
  | 'other'
  | 'newsletter'
  | 'notifications'
  | 'orders'
  | 'events';

export type SmartViewId =
  | 'all'
  | 'unread'
  | 'relevant'
  | 'priority'
  | 'other'
  | 'newsletter'
  | 'notifications'
  | 'orders'
  | 'events'
  | 'attachments'
  | 'needs_reply'
  | 'starred'
  | 'vip'
  | 'snoozed'
  | 'follow_ups';

export type MailFolder =
  | 'inbox'
  | 'starred'
  | 'sent'
  | 'drafts'
  | 'archive'
  | 'trash'
  | 'invoices'
  | 'spam';

export type AppSection = 'mail' | 'rules' | 'accounts' | 'settings';

export type ProviderId =
  | 'gmail'
  | 'outlook'
  | 'icloud'
  | 'gmx'
  | 'webde'
  | 'yahoo'
  | 'tonline'
  | 'posteo'
  | 'custom';

export type ThemeMode = 'light' | 'dark' | 'system';

export type AccentPalette = 'ocean' | 'sage' | 'amber' | 'plum' | 'teal';

export type SortingSensitivity = 'balanced' | 'strict' | 'all_relevant';

export type NotificationScope = 'relevant' | 'priority_only' | 'all' | 'off';

export type SwipeAction =
  | 'archive'
  | 'delete'
  | 'move_category'
  | 'toggle_read'
  | 'flag'
  | 'snooze'
  | 'none';

export type SyncInterval = 'push' | '15m' | '30m' | 'manual';

export type MailListDensity = 'compact' | 'balanced' | 'comfortable';
export type MailPreviewLines = 0 | 1 | 2;

export interface ProviderProfile {
  id: ProviderId;
  name: string;
  shortName: string;
  domains: string[];
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  encryption: 'SSL/TLS' | 'STARTTLS';
  authHint: string;
  accentHex: string;
}

/** Role an IMAP mailbox plays (from RFC 6154 SPECIAL-USE flags or its name). */
export type MailboxRole = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'other';

/** One IMAP mailbox of an account and how FokusMail should handle it. */
export interface SyncMailbox {
  /** Exact server path (modified UTF-7 as sent by the server); used to SELECT the mailbox. */
  path: string;
  /** Human readable name (decoded). */
  name: string;
  role: MailboxRole;
  /** Folder in FokusMail that messages of this mailbox appear in. */
  target: MailFolder;
  enabled: boolean;
  /** Hierarchy delimiter reported by IMAP LIST (e.g. "/" or "."). */
  delimiter?: string;
}

/** How Relevant / Other sorting is persisted on the IMAP server. */
export type ServerSortingKeywordMode = 'off' | 'fokusmail' | 'thunderbird';

export interface ServerSortingSettings {
  /** Store Relevant/Other as IMAP keywords (works on Posteo & Thunderbird). */
  keywordMode: ServerSortingKeywordMode;
  /** Also move "Sonstiges" inbox mails into a dedicated IMAP folder. */
  moveOtherToFolder: boolean;
  /** Server folder path used for "Sonstiges" (e.g. "Sonstiges" or "INBOX/Sonstiges"). */
  otherFolderPath: string;
}

/** Controls how deeply folders are fetched during automatic sync. */
export type MailboxSyncDepth = 'compact' | 'smart' | 'full';

/** Sync cursor / server count metadata stored per IMAP mailbox path. */
export interface MailboxSyncMeta {
  serverTotal: number;
  loadedCount: number;
  hasMoreOnServer: boolean;
  nextOffset: number;
  lastSyncedAt: string;
  /** Highest IMAP UID observed in this mailbox (prevents notifications for older emails). */
  highestUid?: number;
  /** IMAP UID namespace generation; UIDs are invalid when this value changes. */
  uidValidity?: string;
}

/** Out-of-office / vacation auto-reply configuration per account. */
export interface VacationSettings {
  enabled: boolean;
  startDate: string; // YYYY-MM-DD or ''
  endDate: string; // YYYY-MM-DD or ''
  subject: string;
  body: string;
  onlyKnownContacts?: boolean;
  /** Lowercased sender addresses already auto-replied during the current absence. */
  repliedSenders?: string[];
}

export interface MailTemplate {
  id: string;
  title: string;
  body: string;
}

export interface AccountAlias {
  id: string;
  email: string;
  displayName: string;
  signature?: string;
}

export interface AppLockSettings {
  enabled: boolean;
  salt?: string;
  pinHash?: string;
  autoLockMinutes: number;
}

export interface MailAccount {
  id: string;
  displayName: string;
  email: string;
  providerId: ProviderId;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  encryption: 'SSL/TLS' | 'STARTTLS';
  syncInterval: SyncInterval;
  enabled: boolean;
  color: string;
  signature: string;
  replyTo?: string;
  /** Additional sender identities / aliases (e.g. Posteo or custom domain aliases). */
  aliases?: AccountAlias[];
  /** Optional user-supplied OAuth 2.0 public Client ID (PKCE, no secret). */
  oauthClientId?: string;
  vacation?: VacationSettings;
  lastSyncedAt: string;
  username?: string;
  authStatus?: 'verified' | 'saved_local' | 'failed' | 'unverified';
  hasStoredCredentials?: boolean;
  lastVerifiedAt?: string;
  inboxTotal?: number;
  inboxUnseen?: number;
  /** Mailboxes to synchronize. Undefined = only the inbox (previous behavior). */
  mailboxes?: SyncMailbox[];
  mailboxesLoadedAt?: string;
  /** How deeply automatic sync fetches each mailbox (default: 'smart'). */
  syncDepth?: MailboxSyncDepth;
  /** Per-mailbox progress & remaining server count metadata for on-demand loading. */
  mailboxSyncMeta?: Record<string, MailboxSyncMeta>;
  /** Server-side persistence settings for Relevant / Other sorting. */
  serverSorting?: ServerSortingSettings;
  /** Whether the user has answered the initial physical server-folder question. */
  serverSortingPromptAnswered?: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  sizeLabel: string;
  mimeType: string;
  previewText?: string;
  /** Real IMAP MIME part index (0-based among attachments) for lazy downloading. */
  partIndex?: number;
  sizeBytes?: number;
  mailboxPath?: string;
  uid?: string;
  downloadBase64?: string;
}

export interface ThreadMessage {
  id: string;
  fromName: string;
  fromEmail: string;
  toEmail: string;
  sentAt: string;
  body: string;
}

export interface MailMessage {
  id: string;
  accountId: string;
  fromName: string;
  fromEmail: string;
  toEmail: string;
  cc?: string;
  bcc?: string;
  subject: string;
  preview: string;
  body: string;
  /** Optional raw HTML body (always sanitized via DOMPurify inside a sandboxed iframe before rendering) */
  bodyHtml?: string;
  /** True when the encrypted HTML body is persisted in IndexedDB html_bodies store */
  hasHtmlBody?: boolean;
  receivedAt: string; // ISO string
  folder: MailFolder;
  /** Primary tab (backwards compatible) */
  category: MailCategory;
  /** Granular smart category */
  smartCategory?: SmartCategory;
  /** Overall signed relevance score (-100 to 100) */
  categoryScore: number;
  /** 3-axis transparent scoring */
  importance?: number; // 0..100
  urgency?: number; // 0..100
  needsReply?: boolean;
  categoryReason: string;
  categorySource: 'rule' | 'smart' | 'manual';
  /** Optional explanation bullet list */
  scoreFactors?: string[];
  isRead: boolean;
  isStarred: boolean;
  isArchivedBeforeSnooze?: MailFolder;
  /** Pending/assigned server folder of a rule; honoured while the mail stays in `folder`. */
  moveTo?: {path: string; folder: MailFolder};
  snoozedUntil?: string; // ISO string
  followUpAt?: string; // ISO string (for sent emails waiting for reply)
  hasReplied?: boolean;
  labels?: string[];
  /** Custom IMAP keywords fetched from the server (e.g. $fokusmail_other, $label1). */
  serverKeywords?: string[];
  hasUnsubscribeHeader?: boolean;
  /** Parsed RFC 2369 / 8058 unsubscribe metadata. */
  listUnsubscribeUrl?: string;
  listUnsubscribeMailto?: string;
  listUnsubscribePost?: boolean;
  /** RFC 5322 threading headers for true Thunderbird-compatible conversations. */
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  /** Bounded original header block for inspection & OpenPGP detection. */
  rawHeaders?: string;
  hasExternalImages?: boolean;
  isReplyThread?: boolean;
  attachments: Attachment[];
  thread?: ThreadMessage[];
  /** True when the fetched body hit the mobile peek cap and can be loaded in full on demand. */
  bodyTruncated?: boolean;
  /** Approximate raw MIME size reported by the IMAP server (bytes). */
  rawSizeBytes?: number;
}

export type RuleConditionField =
  | 'sender'
  | 'senderName'
  | 'recipient'
  | 'domain'
  | 'subject'
  | 'body'
  | 'keyword'
  | 'header'
  | 'hasAttachment'
  | 'attachmentType'
  | 'isNewsletter'
  | 'listUnsubscribe'
  | 'isVip';

export type RuleConditionOperator =
  | 'contains'
  | 'notContains'
  | 'equals'
  | 'notEquals'
  | 'startsWith'
  | 'endsWith'
  | 'wildcard'
  | 'matchesRegex'
  | 'notMatchesRegex'
  | 'isTrue'
  | 'isFalse';

export interface RuleCondition {
  id: string;
  field: RuleConditionField;
  operator: RuleConditionOperator;
  value: string;
  /** Optional: match case-sensitively (default false / insensitive). */
  caseSensitive?: boolean;
}

export interface RuleActions {
  smartCategory?: SmartCategory;
  targetFolder?: MailFolder;
  /** Server path of an own mailbox folder (e.g. "Amazon") the mail is moved into. */
  serverFolder?: string;
  markRead?: boolean;
  markStarred?: boolean;
  archive?: boolean;
  notify?: boolean;
  label?: string;
}

export interface SortingRule {
  id: string;
  /** Legacy fields kept for backwards compatibility */
  matchType: 'sender' | 'domain' | 'keyword';
  pattern: string;
  targetCategory: MailCategory;
  createdAt: string;
  hitCount: number;
  /** Former local invoice destination was retired; choose a real server folder if desired. */
  legacyInvoiceFolder?: boolean;
  /** Extended rule-engine fields */
  name?: string;
  enabled?: boolean;
  matchMode?: 'all' | 'any';
  conditions?: RuleCondition[];
  actions?: RuleActions;
}

export type SenderDisposition =
  | 'default'
  | 'relevant'
  | 'vip'
  | 'newsletter'
  | 'notifications'
  | 'other'
  | 'archive'
  | 'blocked';

export interface SenderProfile {
  email: string;
  displayName: string;
  disposition: SenderDisposition;
  folderOverride?: MailFolder;
  isVip: boolean;
  isBlocked: boolean;
  repliedCount: number;
  archivedCount: number;
  deletedUnreadCount: number;
  spamCount: number;
  openedCount: number;
  lastInteractionAt: string;
}

export interface LearningSuggestion {
  id: string;
  senderEmail: string;
  senderName: string;
  suggestedAction: 'always_archive' | 'always_newsletter' | 'always_relevant' | 'mark_vip' | 'block_spam';
  reason: string;
  createdAt: string;
  dismissed?: boolean;
}

export interface SearchFilters {
  sender: string;
  recipient: string;
  category: SmartCategory | 'all';
  timeframe: 'all' | 'today' | '7d' | '30d';
  hasAttachment: boolean;
  unreadOnly: boolean;
}

export interface AppSettings {
  themeMode: ThemeMode;
  accent: AccentPalette;
  powerSaver: boolean;
  compactDensity: boolean;
  /** Flexible mail list density mode (compact, balanced, comfortable). */
  listDensity?: MailListDensity;
  /** Number of preview lines rendered in each mail list row (0, 1 or 2). */
  previewLines?: MailPreviewLines;
  showAvatars: boolean;
  showCategoryReason: boolean;
  sortingSensitivity: SortingSensitivity;
  focusedInboxEnabled: boolean;
  alwaysApplyMoveToSender: boolean;
  swipeRight: SwipeAction;
  swipeLeft: SwipeAction;
  notificationScope: NotificationScope;
  notificationPreview: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  soundEnabled: boolean;
  /** Privacy, security & smart view settings */
  blockExternalImages: boolean;
  localAssistantEnabled: boolean;
  followUpDays: number;
  visibleViews: SmartViewId[];
  viewOrder: SmartViewId[];
  /** Version of the default filter selection already applied to these settings. */
  viewsRevision?: number;
  /** Delay in seconds before outgoing messages are sent (0 = immediate). */
  undoSendSeconds?: number;
  /** Reusable quick-insert text templates for composing and replying. */
  templates?: MailTemplate[];
  /** Periodic background inbox check (Android JobScheduler / desktop open-app poll). */
  backgroundSyncEnabled?: boolean;
  /** Interval in minutes for periodic background checks (15, 30 or 60). */
  backgroundSyncMinutes?: 15 | 30 | 60;
  /** Group real emails using Message-ID/In-Reply-To/References and normalized subject. */
  threadConversations?: boolean;
  /** Lowercased sender addresses for which remote images are permanently allowed. */
  trustedImageSenders?: string[];
  /** Local PIN-based app lock (PBKDF2-SHA256 salted hash). */
  appLock?: AppLockSettings;
}

export interface ToastNotice {
  id: string;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'default' | 'success' | 'info' | 'warning';
}

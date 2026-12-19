export type MailCategory = 'relevant' | 'other';

export type MailFolder =
  | 'inbox'
  | 'starred'
  | 'sent'
  | 'drafts'
  | 'archive'
  | 'trash';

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

export type NotificationScope = 'relevant' | 'all' | 'off';

export type SwipeAction = 'archive' | 'delete' | 'move_category' | 'toggle_read' | 'flag' | 'none';

export type SyncInterval = 'push' | '15m' | '30m' | 'manual';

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
  lastSyncedAt: string;
}

export interface Attachment {
  id: string;
  name: string;
  sizeLabel: string;
  mimeType: string;
  previewText?: string;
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
  subject: string;
  preview: string;
  body: string;
  receivedAt: string; // ISO string
  folder: MailFolder;
  category: MailCategory;
  categoryScore: number;
  categoryReason: string;
  categorySource: 'rule' | 'smart' | 'manual';
  isRead: boolean;
  isStarred: boolean;
  hasUnsubscribeHeader?: boolean;
  isReplyThread?: boolean;
  attachments: Attachment[];
  thread?: ThreadMessage[];
}

export interface SortingRule {
  id: string;
  matchType: 'sender' | 'domain' | 'keyword';
  pattern: string;
  targetCategory: MailCategory;
  createdAt: string;
  hitCount: number;
}

export interface AppSettings {
  themeMode: ThemeMode;
  accent: AccentPalette;
  powerSaver: boolean;
  compactDensity: boolean;
  showAvatars: boolean;
  showCategoryReason: boolean;
  sortingSensitivity: SortingSensitivity;
  focusedInboxEnabled: boolean;
  swipeRight: SwipeAction;
  swipeLeft: SwipeAction;
  notificationScope: NotificationScope;
  notificationPreview: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  soundEnabled: boolean;
}

export interface ToastNotice {
  id: string;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'default' | 'success' | 'info' | 'warning';
}

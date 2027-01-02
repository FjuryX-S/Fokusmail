/**
 * Zentrale Anwendungs-Komponente von FokusMail.
 *
 * Orchestriert den verschlüsselten App-Zustand (`fokusmail_vault`), Konten, Nachrichten,
 * Konversations-Threading, Regeln/Lernvorschläge, Offline-Ausgangskorb, Baseline-Sync
 * (`serverSync.ts`), Benachrichtigungen, App-Sperre, Tastenkürzel, Mehrfachauswahl,
 * `backStack`-Integration sowie alle Hauptansichten und Dialoge.
 */
import React, {useCallback, useEffect, useMemo, useRef, useState, useTransition} from 'react';
import {Capacitor} from '@capacitor/core';
import {LocalNotifications} from '@capacitor/local-notifications';
import {StatusBar, Style} from '@capacitor/status-bar';
import {
  Archive,
  ArrowLeftRight,
  CheckCheck,
  FileEdit,
  Filter,
  Folder,
  FolderInput,
  FolderOpen,
  Inbox,
  LayoutList,
  Loader2,
  Menu,
  Moon,
  PenSquare,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Star,
  Sun,
  Trash2,
  Users,
  X,
  ChevronDown,
  Mail,
  StarOff,
} from 'lucide-react';
import {AccountsView} from './components/AccountsView';
import {ComposeDraft, ComposeModal} from './components/ComposeModal';
import {MailRow} from './components/MailRow';
import {useBackLayer} from './hooks/useBackLayer';
import {
  buildMailboxSettings,
  detectMobileDataSaver,
  extractMailboxUids,
  findLocalSentDuplicate,
  getMailboxHierarchy,
  getMailboxSyncBudget,
  getNavCustomMailboxes,
  getSyncMailboxes,
  isInboxPath,
  messageBelongsToMailbox,
  messageIdFor,
  orderMailboxesForSync,
  resolvePullRefreshTarget,
  selectRefreshMailboxes,
  shouldStopMailboxSync,
} from './lib/mailboxes';
import {
  DENSITY_OPTIONS,
  PREVIEW_LINE_OPTIONS,
  buildDensitySettingsPatch,
  resolveListDensity,
  resolvePreviewLines,
} from './lib/mailListView';
import {
  applyServerActions,
  configureBackgroundSync,
  consumeNotificationTarget,
  appendServerMessage,
  consumeIncomingIntent,
  fetchFullMessage,
  listMailboxes as listServerMailboxes,
  searchServerMailbox,
  syncMailboxFlags,
  type ParsedMailAttachment,
} from './lib/imapClient';
import {setDesktopBadgeCount} from './lib/desktop';
import {
  EMPTY_SYNC_STATE,
  addDeleteIntent,
  applyBatchResults,
  destinationPath,
  locateMessage,
  planServerSync,
  reconcileServerFlags,
  resetMailboxUidNamespace,
  registerBaselines,
  shouldAutoSyncOnOpen,
  type SyncState,
} from './lib/serverSync';
import {
  buildReplyComposeDraft,
  extractContacts,
  formatBytesLabel,
  hasReplyAllRecipients,
} from './lib/mailCompose';
import {getRelatedThreadMessages, groupMessagesIntoThreads} from './lib/threads';
import {
  DEFAULT_SERVER_SORTING,
  detectCategoryFromKeywords,
  getEffectiveServerSorting,
  matchesOtherFolder,
  needsServerSortingPrompt,
} from './lib/serverSorting';
import {newFolderPath, serverFolderFor} from './lib/serverFolders';
import {simplifyStoredViews, viewsWithContent, REMOVED_VIEWS} from './lib/filterViews';
import {migrateLegacyInvoiceFolders, normalizeLegacyRules} from './lib/legacyFolders';
import {createMailbox} from './lib/imapClient';
import type {CreateFolderResult} from './components/NewFolderForm';
import {
  applyBulkAction,
  applyBulkMove,
  restoreMessages,
  type BulkAction,
  type MoveDialogTarget,
} from './lib/bulkActions';
import {countMovedMessages, deriveSenderRules} from './lib/learnedFilters';
import {shouldRelockAfterBackground} from './lib/appLock';
import {buildReplyThreadingHeaders, parseMailtoUrl} from './lib/mailStandards';
import {
  createOutboxItem,
  getDueOutboxItems,
  isTransientSendError,
  recoverInterruptedOutboxItems,
  type OutboxItem,
} from './lib/outbox';
import {AppLockOverlay} from './components/AppLockOverlay';
import {KeyboardShortcutsModal} from './components/KeyboardShortcutsModal';
import {MoveToFolderModal} from './components/MoveToFolderModal';
import {OfflineIndicator} from './components/OfflineIndicator';
import {PermissionsModal} from './components/PermissionsModal';
import {ServerSortingPrompt} from './components/ServerSortingPrompt';
import {PWAInstallButton} from './components/PWAInstallButton';
import {ReadingPane} from './components/ReadingPane';
import {RulesView} from './components/RulesView';
import {SettingsView} from './components/SettingsView';
import {
  applyRulesToMessages,
  classifyMessage,
  SMART_CATEGORY_LABELS,
} from './lib/categorizer';
import {getDateGroupLabel} from './lib/format';
import {
  deleteAccountCredentials,
  fetchRealInbox,
  loadAccountCredentials,
  saveAccountCredentials,
  sendRealMail,
  setNativeSystemBarTheme,
} from './lib/imapClient';
import {
  applyDispositionToProfile,
  detectPendingFollowUps,
  generateLearningSuggestions,
  upsertSenderProfile,
} from './lib/learning';
import {
  BrowserNotificationState,
  dispatchPushNotification,
  dispatchIncomingMailNotification,
  notificationMessageId,
  getNotificationPermission,
  IncomingNotificationCandidate,
  parseMailboxUid,
  selectIncomingForNotification,
  shouldNotifyForCategory,
} from './lib/notifications';
import {
  appendSignature,
  buildVacationReply,
  shouldSendVacationReply,
} from './lib/mailFeatures';
import {
  checkSystemPermissions,
  dismissPermissionPrompt,
  hasDismissedPermissionPrompt,
  openSystemBatterySettings,
  openSystemNotificationSettings,
  requestAppNotificationPermission,
  SystemPermissionsStatus,
} from './lib/permissions';
import {
  ALL_SMART_VIEWS,
  DEFAULT_SETTINGS,
  DEFAULT_VIEW_ORDER,
  INITIAL_ACCOUNTS,
  INITIAL_MESSAGES,
  INITIAL_RULES,
  INITIAL_SENDERS,
  SIMULATED_INCOMING_POOL,
} from './lib/sampleData';
import {
  exportEncryptedBackup,
  importEncryptedBackup,
  replaceEncryptedHtmlBatch,
  loadEncrypted,
  loadEncryptedMessages,
  saveEncryptedMessages,
  loadEncryptedHtml,
  saveEncrypted,
  saveEncryptedHtmlBatch,
  wipeAllSecureData,
  migrateLegacyFokuspostData,
  migrateAndroidVault,
} from './lib/secureStorage';
import {collectBackupHtmlBodies, normalizeBackupHtmlBodies, normalizeBackupOutbox, type BackupHtmlBody} from './lib/backup';
import {
  AppSection,
  AppSettings,
  Attachment,
  LearningSuggestion,
  MailAccount,
  MailCategory,
  MailFolder,
  MailMessage,
  SearchFilters,
  SenderDisposition,
  SenderProfile,
  SyncMailbox,
  SmartCategory,
  SmartViewId,
  SortingRule,
  ToastNotice,
} from './types/mail';

const STORAGE_KEYS = {
  accounts: 'accounts_v2',
  messages: 'messages_v2',
  rules: 'rules_v2',
  settings: 'settings_v2',
  senders: 'senders_v2',
  suggestions: 'suggestions_v2',
  serverSync: 'server_sync_v1',
  outbox: 'outbox_v1',
  activeCompose: 'active_compose_v1',
};

const LEGACY_KEYS = {
  accounts: 'fokusmail_accounts_v1',
  messages: 'fokusmail_messages_v1',
  rules: 'fokusmail_rules_v1',
  settings: 'fokusmail_settings_v1',
};

const EMPTY_SEARCH_FILTERS: SearchFilters = {
  sender: '',
  recipient: '',
  category: 'all',
  timeframe: 'all',
  hasAttachment: false,
  unreadOnly: false,
};

const THEME_META_COLORS = {
  light: {
    ocean: '#1A5F9E',
    sage: '#2F6D4F',
    amber: '#9A5216',
    plum: '#5E489C',
    teal: '#0F6B74',
  },
  dark: '#0F141B',
};

const FOLDER_ITEMS: Array<{
  id: MailFolder;
  label: string;
  Icon: React.FC<{className?: string}>;
}> = [
  {id: 'inbox', label: 'Posteingang', Icon: Inbox},
  {id: 'starred', label: 'Markiert', Icon: Star},
  {id: 'sent', label: 'Gesendet', Icon: Send},
  {id: 'drafts', label: 'Entwürfe', Icon: FileEdit},
  {id: 'archive', label: 'Archiv', Icon: Archive},
  {id: 'spam', label: 'Spam', Icon: ShieldAlert},
  {id: 'trash', label: 'Papierkorb', Icon: Trash2},
];

const VIEW_LABELS = new Map<SmartViewId, string>(
  ALL_SMART_VIEWS.map((v) => [v.id, v.label])
);

const PRIMARY_TAB_VIEWS = new Set<SmartViewId>(['relevant', 'other']);

interface BackupPayload {
  accounts?: MailAccount[];
  messages?: MailMessage[];
  rules?: SortingRule[];
  settings?: Partial<AppSettings>;
  senderProfiles?: SenderProfile[];
  suggestions?: LearningSuggestion[];
  outbox?: OutboxItem[];
  htmlBodies?: BackupHtmlBody[];
}

const IS_BUILT_APP = import.meta.env.PROD || Capacitor.isNativePlatform();
/** Minimum time the start animation stays on screen. */
const BOOT_MIN_VISIBLE_MS = 2500;
const DEFAULT_ACCOUNTS: MailAccount[] = IS_BUILT_APP ? [] : INITIAL_ACCOUNTS;
const DEFAULT_MESSAGES: MailMessage[] = IS_BUILT_APP ? [] : INITIAL_MESSAGES;
const DEFAULT_RULES: SortingRule[] = IS_BUILT_APP ? [] : INITIAL_RULES;
const DEFAULT_SENDERS: SenderProfile[] = IS_BUILT_APP ? [] : INITIAL_SENDERS;
const PULL_REFRESH_THRESHOLD = 62;
const PULL_MAX_DISTANCE = 92;

const msgTimestampCache = new WeakMap<MailMessage, number>();
function getMsgTimestamp(m: MailMessage): number {
  const cached = msgTimestampCache.get(m);
  if (cached !== undefined) return cached;
  const parsed = Date.parse(m.receivedAt);
  const ts = Number.isFinite(parsed) ? parsed : 0;
  msgTimestampCache.set(m, ts);
  return ts;
}

export default function App() {
  const [vaultReady, setVaultReady] = useState(false);
  const [bootFailed, setBootFailed] = useState(false);
  const [accounts, setAccounts] = useState<MailAccount[]>(DEFAULT_ACCOUNTS);
  const [messages, setMessages] = useState<MailMessage[]>(DEFAULT_MESSAGES);
  const [rules, setRules] = useState<SortingRule[]>(DEFAULT_RULES);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [senderProfiles, setSenderProfiles] = useState<SenderProfile[]>(DEFAULT_SENDERS);
  const [suggestions, setSuggestions] = useState<LearningSuggestion[]>([]);

  const [section, setSection] = useState<AppSection>('mail');
  const [navSection, setNavSection] = useState<AppSection>('mail');
  const [activeFolder, setActiveFolder] = useState<MailFolder>('inbox');
  const [navFolder, setNavFolder] = useState<MailFolder>('inbox');
  const [activeMailbox, setActiveMailbox] = useState<{accountId: string; path: string} | null>(null);
  const [loadingMailboxList, setLoadingMailboxList] = useState(false);
  const [activeView, setActiveView] = useState<SmartViewId>('relevant');
  const [navView, setNavView] = useState<SmartViewId>('relevant');
  const [, startNavTransition] = useTransition();
  const [activeAccountId, setActiveAccountId] = useState<string>('all');
  const [quickFilter, setQuickFilter] = useState<'all' | 'unread' | 'starred'>('all');
  const [viewFilterOpen, setViewFilterOpen] = useState(false);
  const [viewModeOpen, setViewModeOpen] = useState(false);
  useBackLayer(viewModeOpen, () => setViewModeOpen(false));
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFilters, setSearchFilters] = useState<SearchFilters>(EMPTY_SEARCH_FILTERS);
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [selectedMailId, setSelectedMailId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [dragOverFolder, setDragOverFolder] = useState<MailFolder | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isLoadingFull, setIsLoadingFull] = useState(false);
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<string | null>(null);
  const [serverSearchBusy, setServerSearchBusy] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    loaded: number;
    total?: number;
    accountName?: string;
    mailboxName?: string;
  } | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(50);
  const [selectedHtmlBody, setSelectedHtmlBody] = useState<{
    id: string;
    html: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationState>(() => getNotificationPermission());
  const [systemPermissions, setSystemPermissions] = useState<SystemPermissionsStatus>(() => ({
    isNativeAndroid: Capacitor.isNativePlatform(),
    notifications: getNotificationPermission(),
    ignoringBatteryOptimizations: null,
    apiLevel: null,
  }));
  const [permissionsChecked, setPermissionsChecked] = useState(false);
  const [permissionsModalOpen, setPermissionsModalOpen] = useState(false);

  const [composeOpen, setComposeOpen] = useState(false);
  const [composeSession, setComposeSession] = useState({
    revision: 0,
    draft: {accountId: accounts[0]?.id || 'acc-gmail', to: '', cc: '', subject: '', body: ''} as ComposeDraft,
  });
  const composeDraft = composeSession.draft;
  const setComposeDraft = useCallback((draft: ComposeDraft) => {
    setComposeSession((prev) => ({revision: prev.revision + 1, draft}));
  }, []);
  const composeSnapshotRef = useRef<ComposeDraft | null>(null);
  const composeSaveTimerRef = useRef<number | null>(null);
  const composeWasOpenRef = useRef(false);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [appLocked, setAppLocked] = useState(false);
  const serverSortingPromptAccount = vaultReady && permissionsChecked && !permissionsModalOpen &&
    !appLocked && !composeOpen &&
    (systemPermissions.notifications !== 'default' || hasDismissedPermissionPrompt())
      ? accounts.find(needsServerSortingPrompt)
      : undefined;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [moveDialogIds, setMoveDialogIds] = useState<string[] | null>(null);
  const [pendingBulkDeleteIds, setPendingBulkDeleteIds] = useState<string[] | null>(null);
  const outboxRef = useRef<OutboxItem[]>([]);
  const outboxFlushRef = useRef(false);
  const outboxSendingIdsRef = useRef<Set<string>>(new Set());
  const hiddenAtRef = useRef<number | null>(null);

  const simIndexRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const messagesSaveTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const syncInFlightRef = useRef(false);
  const lastAutoSyncAtRef = useRef(0);
  const autoSyncStartedRef = useRef(false);
  const syncAccountsRef = useRef<
    ((
      targetAccounts: MailAccount[],
      options?: {
        forceFull?: boolean;
        refreshOnly?: boolean;
        includeOtherFolder?: boolean;
        folderOnly?: MailFolder;
        mailboxPath?: string;
        loadMore?: boolean;
        label?: string;
        silent?: boolean;
      }
    ) => Promise<void>) | null
  >(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const pendingSendTimerRef = useRef<number | null>(null);
  const serverSyncRef = useRef<SyncState>(EMPTY_SYNC_STATE);
  const serverFlushRunningRef = useRef(false);
  const serverMailboxCacheRef = useRef<Map<string, SyncMailbox[]>>(new Map());
  const messagesRef = useRef<MailMessage[]>([]);
  const accountsRef = useRef<MailAccount[]>([]);
  const mailListRef = useRef<HTMLDivElement | null>(null);
  const pullStartYRef = useRef<number | null>(null);
  const pullStartXRef = useRef<number | null>(null);
  const pullLockedRef = useRef<'vertical' | 'horizontal' | null>(null);
  const pullVibratedRef = useRef(false);
  const pullDistanceRef = useRef(0);
  const pullWrapRef = useRef<HTMLDivElement | null>(null);
  const pullPillRef = useRef<HTMLDivElement | null>(null);
  const pullIconRef = useRef<SVGSVGElement | null>(null);
  const pullLabelRef = useRef<HTMLSpanElement | null>(null);

  // Decrypt vault on boot (automatically migrates & removes any old plaintext localStorage keys)
  useEffect(() => {
    let active = true;
    void migrateLegacyFokuspostData().then(() => migrateAndroidVault()).then(() => Promise.all([
      loadEncrypted<MailAccount[]>(STORAGE_KEYS.accounts, LEGACY_KEYS.accounts),
      loadEncryptedMessages(LEGACY_KEYS.messages),
      loadEncrypted<SortingRule[]>(STORAGE_KEYS.rules, LEGACY_KEYS.rules),
      loadEncrypted<Partial<AppSettings>>(STORAGE_KEYS.settings, LEGACY_KEYS.settings),
      loadEncrypted<SenderProfile[]>(STORAGE_KEYS.senders),
      loadEncrypted<LearningSuggestion[]>(STORAGE_KEYS.suggestions),
      loadEncrypted<SyncState>(STORAGE_KEYS.serverSync),
      loadEncrypted<OutboxItem[]>(STORAGE_KEYS.outbox),
      loadEncrypted<ComposeDraft>(STORAGE_KEYS.activeCompose),
    ]).then(async ([savedAcc, savedMsg, savedRules, savedSettings, savedSenders, savedSuggestions, savedServerSync, savedOutbox, savedCompose]) => {
      if (!active) return;
      if (
        savedServerSync &&
        typeof savedServerSync === 'object' &&
        savedServerSync.baseline &&
        Array.isArray(savedServerSync.deleteIntents)
      ) {
        serverSyncRef.current = savedServerSync;
      }
      const migrated = migrateLegacyInvoiceFolders(savedAcc ?? DEFAULT_ACCOUNTS, savedMsg ?? DEFAULT_MESSAGES, savedRules ?? DEFAULT_RULES, serverSyncRef.current);
      // Commit the corrected sync baseline before the migrated message cache can be saved.
      // Otherwise an interrupted startup could interpret a display-only migration as an IMAP move.
      if ((savedMsg ?? DEFAULT_MESSAGES).some((m) => m.folder === 'invoices' || m.moveTo?.folder === 'invoices')) {
        await saveEncrypted(STORAGE_KEYS.serverSync, migrated.state);
        if (!active) return;
      }
      serverSyncRef.current = migrated.state;
      const loadedAcc = migrated.accounts;
      const loadedSettings: AppSettings = savedSettings
        ? {
            ...DEFAULT_SETTINGS,
            ...savedSettings,
            viewOrder:
              savedSettings.viewOrder && savedSettings.viewOrder.length > 0
                ? savedSettings.viewOrder.filter((v) => !REMOVED_VIEWS.includes(v))
                : DEFAULT_SETTINGS.viewOrder,
            ...simplifyStoredViews(
              savedSettings.visibleViews && savedSettings.visibleViews.length > 0
                ? savedSettings.visibleViews
                : DEFAULT_SETTINGS.visibleViews,
              savedSettings.viewsRevision
            ),
          }
        : DEFAULT_SETTINGS;
      const loadedRules = migrated.rules;
      const loadedSenders = savedSenders ?? DEFAULT_SENDERS;
      const loadedMsgs = migrated.messages;
      const evaluated = applyRulesToMessages(
        loadedMsgs,
        loadedRules,
        loadedSettings.sortingSensitivity,
        loadedSenders
      );

      const legacyHtmlEntries: Array<{id: string; html: string}> = [];
      const lightMsgs = evaluated.messages.map((m) => {
        if (m.bodyHtml) {
          legacyHtmlEntries.push({id: m.id, html: m.bodyHtml});
          const {bodyHtml: _omit, ...rest} = m;
          return {...rest, hasHtmlBody: true};
        }
        return m;
      });
      if (legacyHtmlEntries.length > 0) {
        await saveEncryptedHtmlBatch(legacyHtmlEntries);
      }

      setAccounts(loadedAcc);
      setSettings(loadedSettings);
      setSenderProfiles(loadedSenders);
      setRules(evaluated.rules);
      setMessages(lightMsgs);
      if (savedSuggestions) setSuggestions(savedSuggestions);
      if (Array.isArray(savedOutbox)) setOutbox(recoverInterruptedOutboxItems(savedOutbox));
      if (
        loadedSettings.appLock?.enabled &&
        loadedSettings.appLock.salt &&
        loadedSettings.appLock.pinHash
      ) {
        setAppLocked(true);
      }
      if (savedCompose && loadedAcc.some((account) => account.id === savedCompose.accountId)) {
        setComposeDraft(savedCompose);
        setComposeOpen(true);
      }
      setVaultReady(true);
    })).catch(() => {
      // Never continue with an empty state here: it would overwrite the stored data.
      if (active) setBootFailed(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // The loading animation lives in index.html (visible from the first frame); remove it when ready.
  useEffect(() => {
    const boot = document.getElementById('boot');
    if (!boot) return;
    if (bootFailed) {
      boot.classList.add('boot-failed');
      document.getElementById('boot-retry')?.addEventListener('click', () => window.location.reload());
    } else if (vaultReady) {
      // Keep the animation visible long enough to be seen; counted from the start of the page.
      let removeTimer: number | undefined;
      const fadeTimer = window.setTimeout(
        () => {
          boot.classList.add('boot-out');
          removeTimer = window.setTimeout(() => boot.remove(), 300);
        },
        Math.max(0, BOOT_MIN_VISIBLE_MS - performance.now())
      );
      return () => {
        window.clearTimeout(fadeTimer);
        window.clearTimeout(removeTimer);
      };
    }
  }, [vaultReady, bootFailed]);

  // Persist using AES-256-GCM encrypted storage (only after vault initialization)
  useEffect(() => {
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.accounts, accounts).catch(() => {
      showToast({title: 'Kontodaten konnten nicht sicher gespeichert werden'});
    });
  }, [vaultReady, accounts]);

  useEffect(() => {
    outboxRef.current = outbox;
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.outbox, outbox).catch(() => {
      showToast({title: 'Postausgang konnte nicht sicher gespeichert werden'});
    });
  }, [vaultReady, outbox]);

  // Re-lock app automatically when returning from background after configured timeout
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      const lock = settings.appLock;
      if (lock?.enabled && (systemPermissions.isNativeAndroid || (lock.salt && lock.pinHash))) {
        if (shouldRelockAfterBackground(hiddenAtRef.current, lock.autoLockMinutes ?? 1)) {
          setAppLocked(true);
        }
      }
      hiddenAtRef.current = null;
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [settings.appLock]);

  // Debounce & slim messages persistence so clicking/reading/syncing never stalls the UI thread
  useEffect(() => {
    if (!vaultReady) return;
    if (messagesSaveTimerRef.current) {
      window.clearTimeout(messagesSaveTimerRef.current);
    }
    messagesSaveTimerRef.current = window.setTimeout(() => {
      const light = messages.map((m) => {
        if (!m.bodyHtml) return m;
        const {bodyHtml: _omit, ...rest} = m;
        return {...rest, hasHtmlBody: true};
      });
      void saveEncryptedMessages(light).catch(() => { showToast({title: 'Lokale Daten konnten nicht sicher gespeichert werden'}); });
    }, 700);
    return () => {
      if (messagesSaveTimerRef.current) {
        window.clearTimeout(messagesSaveTimerRef.current);
      }
    };
  }, [vaultReady, messages]);

  // ---- Write-back of local changes to the IMAP server (read, star, move, delete) ----
  const persistServerSync = useCallback((next: SyncState) => {
    serverSyncRef.current = next;
    void saveEncrypted(STORAGE_KEYS.serverSync, next).catch(() => { showToast({title: 'Lokale Daten konnten nicht sicher gespeichert werden'}); });
  }, []);

  const flushServerSync = useCallback(async () => {
    if (serverFlushRunningRef.current || syncInFlightRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    serverFlushRunningRef.current = true;
    try {
      const accs = accountsRef.current.map((a) => ({
        ...a,
        serverSorting: a.serverSorting ?? DEFAULT_SERVER_SORTING,
      }));
      const needListing = new Set<string>();
      const resolve = (acc: MailAccount, folder: MailFolder): string | null | undefined => {
        if (folder === 'inbox') return 'INBOX';
        const boxes = acc.mailboxes ?? serverMailboxCacheRef.current.get(acc.id);
        if (!boxes) {
          needListing.add(acc.id);
          return undefined;
        }
        return destinationPath(folder, boxes);
      };

      let plan = planServerSync(messagesRef.current, accs, serverSyncRef.current, resolve);
      if (needListing.size > 0) {
        for (const accId of needListing) {
          const acc = accs.find((a) => a.id === accId);
          if (!acc) continue;
          const creds = await loadAccountCredentials(acc.id);
          if (!creds) continue;
          const listed = await listServerMailboxes({
            imapHost: acc.imapHost,
            imapPort: acc.imapPort,
            username: creds.username,
            password: creds.password,
          });
          if (listed.ok) {
            serverMailboxCacheRef.current.set(acc.id, buildMailboxSettings(listed.mailboxes));
          }
        }
        needListing.clear();
        plan = planServerSync(messagesRef.current, accs, serverSyncRef.current, resolve);
      }
      persistServerSync(plan.state);

      for (const batch of plan.batches) {
        const acc = accs.find((a) => a.id === batch.accountId);
        if (!acc) continue;
        const creds = await loadAccountCredentials(acc.id);
        if (!creds) continue;
        for (let i = 0; i < batch.items.length; i += 200) {
          const part = {...batch, items: batch.items.slice(i, i + 200)};
          const res = await applyServerActions({
            imapHost: acc.imapHost,
            imapPort: acc.imapPort,
            username: creds.username,
            password: creds.password,
            mailbox: batch.path,
            actions: part.items.map((it) => it.action),
          });
          if (!res.ok) break;
          const existing = new Set(messagesRef.current.map((m) => m.id));
          const outcome = applyBatchResults(
            serverSyncRef.current,
            part,
            res.results,
            accountsRef.current,
            existing
          );
          persistServerSync(outcome.state);
          const rekeyed = outcome.rekeyed;
          const removed = new Set(outcome.removeIds);
          if (Object.keys(rekeyed).length > 0 || removed.size > 0) {
            for (const [oldId, newId] of Object.entries(rekeyed)) {
              void loadEncryptedHtml(oldId).then((html) => {
                if (html) void saveEncryptedHtmlBatch([{id: newId, html}]).catch(() => {
                  showToast({title: 'HTML-Nachricht konnte nicht sicher gespeichert werden'});
                });
              });
            }
            setMessages((prev) =>
              prev
                .filter((m) => !removed.has(m.id))
                .map((m) => (rekeyed[m.id] ? {...m, id: rekeyed[m.id]} : m))
            );
            setSelectedMailId((cur) => (cur && rekeyed[cur] ? rekeyed[cur] : cur));
          }
        }
      }
    } catch {
      // Network problems: the baseline keeps the differences, the next run retries.
    } finally {
      serverFlushRunningRef.current = false;
    }
  }, [persistServerSync]);

  useEffect(() => {
    messagesRef.current = messages;
    accountsRef.current = accounts;
  }, [messages, accounts]);

  // New IMAP messages are "known on the server" as they arrive (rule moves at arrival stay local).
  useEffect(() => {
    if (!vaultReady) return;
    const next = registerBaselines(messages, accounts, serverSyncRef.current);
    if (next !== serverSyncRef.current) persistServerSync(next);
  }, [vaultReady, messages, accounts, persistServerSync]);

  // Send pending changes shortly after the last change (leaves room for "Undo") and when back online.
  useEffect(() => {
    if (!vaultReady || isSyncing) return;
    const timer = window.setTimeout(() => void flushServerSync(), 5000);
    return () => window.clearTimeout(timer);
  }, [vaultReady, messages, accounts, isSyncing, flushServerSync]);

  useEffect(() => {
    const onOnline = () => void flushServerSync();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushServerSync]);

  useEffect(() => {
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.rules, rules).catch(() => { showToast({title: 'Lokale Daten konnten nicht sicher gespeichert werden'}); });
  }, [vaultReady, rules]);

  useEffect(() => {
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.settings, settings).catch(() => { showToast({title: 'Lokale Daten konnten nicht sicher gespeichert werden'}); });
  }, [vaultReady, settings]);

  useEffect(() => {
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.senders, senderProfiles).catch(() => { showToast({title: 'Lokale Daten konnten nicht sicher gespeichert werden'}); });
  }, [vaultReady, senderProfiles]);

  useEffect(() => {
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.suggestions, suggestions).catch(() => { showToast({title: 'Lokale Daten konnten nicht sicher gespeichert werden'}); });
  }, [vaultReady, suggestions]);

  // Apply Dark Mode, Material You Accent, and Power Saver Mode
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const isDark =
        settings.themeMode === 'dark' ||
        (settings.themeMode === 'system' && media.matches);
      root.classList.toggle('dark', isDark);
      root.setAttribute('data-accent', settings.accent);
      root.classList.toggle('power-saver', settings.powerSaver);

      const meta = document.querySelector('meta[name="theme-color"]');
      const barColor = isDark
        ? THEME_META_COLORS.dark
        : THEME_META_COLORS.light[settings.accent];
      if (meta) {
        meta.setAttribute('content', barColor);
      }

      if (Capacitor.isNativePlatform()) {
        void setNativeSystemBarTheme(isDark);
        void StatusBar.setStyle({
          style: isDark ? Style.Dark : Style.Light,
        }).catch(() => {});
        void StatusBar.setBackgroundColor({
          color: isDark ? '#0F141B' : '#FFFFFF',
        }).catch(() => {});
      }
    };

    applyTheme();
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [settings.themeMode, settings.accent, settings.powerSaver]);

  const refreshSystemPermissions = useCallback(async () => {
    const next = await checkSystemPermissions();
    setSystemPermissions(next);
    setNotificationPermission(next.notifications);
    setPermissionsChecked(true);
    return next;
  }, []);

  // Resolve real native Android/Web permission state on boot & whenever returning to foreground
  useEffect(() => {
    void refreshSystemPermissions();
    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        void refreshSystemPermissions();
      }
    };
    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', handleResume);
    return () => {
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [refreshSystemPermissions]);

  // Prompt once for permission or the previously disabled notification preview
  useEffect(() => {
    if (!vaultReady || !permissionsChecked) return;
    if (!hasDismissedPermissionPrompt() && (systemPermissions.notifications === 'default' ||
        (systemPermissions.isNativeAndroid && systemPermissions.notifications === 'granted' && !settings.notificationPreview))) {
      const timer = window.setTimeout(() => {
        setPermissionsModalOpen(true);
      }, 650);
      return () => window.clearTimeout(timer);
    }
  }, [vaultReady, permissionsChecked, systemPermissions.notifications, systemPermissions.isNativeAndroid, settings.notificationPreview]);

  const showToast = useCallback((notice: Omit<ToastNotice, 'id'>) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({...notice, id: String(Date.now())});
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4600);
  }, []);

  // Keep the open editor separate from the mail cache and persist it encrypted.
  const flushComposeSnapshot = useCallback(() => {
    if (composeSaveTimerRef.current !== null) {
      window.clearTimeout(composeSaveTimerRef.current);
      composeSaveTimerRef.current = null;
    }
    void saveEncrypted(STORAGE_KEYS.activeCompose, composeSnapshotRef.current).catch(() => {
      showToast({title: 'Aktueller Entwurf konnte nicht sicher gespeichert werden', tone: 'warning'});
    });
  }, [showToast]);

  const handleComposeChange = useCallback((draft: ComposeDraft) => {
    composeSnapshotRef.current = draft;
    if (composeSaveTimerRef.current !== null) window.clearTimeout(composeSaveTimerRef.current);
    composeSaveTimerRef.current = window.setTimeout(flushComposeSnapshot, 350);
  }, [flushComposeSnapshot]);

  useEffect(() => {
    if (!vaultReady) return;
    if (composeOpen) {
      composeWasOpenRef.current = true;
      const onHidden = () => {
        if (document.visibilityState === 'hidden') flushComposeSnapshot();
      };
      document.addEventListener('visibilitychange', onHidden);
      window.addEventListener('pagehide', flushComposeSnapshot);
      return () => {
        document.removeEventListener('visibilitychange', onHidden);
        window.removeEventListener('pagehide', flushComposeSnapshot);
      };
    }
    if (composeWasOpenRef.current) {
      composeWasOpenRef.current = false;
      composeSnapshotRef.current = null;
      flushComposeSnapshot();
    }
  }, [vaultReady, composeOpen, flushComposeSnapshot]);

  // Automatically resurface due snoozed messages
  useEffect(() => {
    if (!vaultReady) return;
    const checkSnoozes = () => {
      const nowMs = Date.now();
      let wokeCount = 0;
      setMessages((prev) => {
        let changed = false;
        const next = prev.map((m) => {
          if (m.snoozedUntil && new Date(m.snoozedUntil).getTime() <= nowMs) {
            changed = true;
            wokeCount += 1;
            return {
              ...m,
              folder: 'inbox' as MailFolder,
              snoozedUntil: undefined,
              isRead: false,
            };
          }
          return m;
        });
        return changed ? next : prev;
      });
      if (wokeCount > 0) {
        showToast({
          title:
            wokeCount === 1
              ? '1 Wiedervorlage ist fällig'
              : `${wokeCount} Wiedervorlagen sind fällig`,
          description: 'Zurück im Posteingang',
        });
      }
    };

    checkSnoozes();
    const timer = window.setInterval(checkSnoozes, 30_000);
    return () => window.clearInterval(timer);
  }, [vaultReady, showToast]);

  const reapplyRules = useCallback(
    (
      nextMsgs: MailMessage[],
      nextRules: SortingRule[],
      sensitivity: AppSettings['sortingSensitivity'],
      nextSenders: SenderProfile[],
      applyFolderActions = false
    ) => {
      const res = applyRulesToMessages(nextMsgs, nextRules, sensitivity, nextSenders, {
        applyFolderActions,
        accounts: accountsRef.current,
      });
      setMessages((prev) => prev.length === res.messages.length && prev.every((m, i) => m === res.messages[i]) ? prev : res.messages);
      setRules((prev) => prev.length === res.rules.length && prev.every((r, i) => r === res.rules[i]) ? prev : res.rules);
    },
    []
  );

  const recordBehaviorAndSuggest = useCallback(
    (
      email: string,
      displayName: string,
      mutate: (p: SenderProfile) => SenderProfile
    ) => {
      setSenderProfiles((prevProfiles) => {
        const updated = upsertSenderProfile(prevProfiles, email, displayName, mutate);
        setSuggestions((prevSugs) =>
          generateLearningSuggestions(updated, rules, prevSugs)
        );
        return updated;
      });
    },
    [rules]
  );

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => {
        const next = {...prev, ...patch};
        if (
          patch.sortingSensitivity &&
          patch.sortingSensitivity !== prev.sortingSensitivity
        ) {
          reapplyRules(messages, rules, patch.sortingSensitivity, senderProfiles);
        }
        return next;
      });
    },
    [messages, rules, senderProfiles, reapplyRules]
  );

  const toggleDarkQuick = () => {
    const isCurrentlyDark = document.documentElement.classList.contains('dark');
    updateSettings({themeMode: isCurrentlyDark ? 'light' : 'dark'});
  };

  // Lookups
  const accountMap = useMemo(() => {
    const map = new Map<string, MailAccount>();
    for (const a of accounts) map.set(a.id, a);
    return map;
  }, [accounts]);

  const senderMap = useMemo(() => {
    const map = new Map<string, SenderProfile>();
    for (const s of senderProfiles) map.set(s.email.toLowerCase(), s);
    return map;
  }, [senderProfiles]);

  const pendingFollowUpIds = useMemo(() => {
    const list = detectPendingFollowUps(messages, settings.followUpDays);
    return new Set(list.map((m) => m.id));
  }, [messages, settings.followUpDays]);

  const hasActiveFilters = useMemo(() => {
    return (
      searchFilters.sender.trim() !== '' ||
      searchFilters.recipient.trim() !== '' ||
      searchFilters.category !== 'all' ||
      searchFilters.timeframe !== 'all' ||
      searchFilters.hasAttachment ||
      searchFilters.unreadOnly
    );
  }, [searchFilters]);

  // Folder & smart view counts (single pass for zero-jank updates)
  const counts = useMemo(() => {
    const viewCounts: Record<SmartViewId, number> = {
      all: 0,
      unread: 0,
      relevant: 0,
      priority: 0,
      other: 0,
      newsletter: 0,
      notifications: 0,
      orders: 0,
      events: 0,
      attachments: 0,
      needs_reply: 0,
      starred: 0,
      vip: 0,
      snoozed: 0,
      follow_ups: 0,
    };
    let inboxUnread = 0;
    let relevantTotal = 0;
    let otherTotal = 0;
    let drafts = 0;
    let spam = 0;

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (activeAccountId !== 'all' && m.accountId !== activeAccountId) continue;

      if (m.isStarred && m.folder !== 'trash') viewCounts.starred += 1;
      if (m.snoozedUntil) viewCounts.snoozed += 1;
      if (pendingFollowUpIds.has(m.id)) viewCounts.follow_ups += 1;

      if (m.folder === 'drafts') drafts += 1;
      else if (m.folder === 'spam') spam += 1;

      if (m.folder === 'inbox' && !m.snoozedUntil) {
        viewCounts.all += 1;
        if (!m.isRead) {
          viewCounts.unread += 1;
          inboxUnread += 1;
        }
        if (m.category === 'relevant') {
          relevantTotal += 1;
          if (!m.isRead) viewCounts.relevant += 1;
        } else if (m.category === 'other') {
          otherTotal += 1;
          if (!m.isRead) viewCounts.other += 1;
        }
        if (m.smartCategory === 'priority') viewCounts.priority += 1;
        else if (m.smartCategory === 'newsletter') viewCounts.newsletter += 1;
        else if (m.smartCategory === 'notifications') viewCounts.notifications += 1;
        else if (m.smartCategory === 'orders') viewCounts.orders += 1;
        else if (m.smartCategory === 'events') viewCounts.events += 1;

        if (m.attachments.length > 0) viewCounts.attachments += 1;
        if (m.needsReply && !m.hasReplied) viewCounts.needs_reply += 1;
        if (senderMap.get(m.fromEmail.toLowerCase())?.isVip) viewCounts.vip += 1;
      }
    }

    return {
      inboxUnread,
      relevantTotal,
      otherTotal,
      starred: viewCounts.starred,
      drafts,
      spam,
      viewCounts,
    };
  }, [messages, activeAccountId, senderMap, pendingFollowUpIds]);

  useEffect(() => {
    void setDesktopBadgeCount(counts.inboxUnread);
  }, [counts.inboxUnread]);

  const orderedSecondaryViews = useMemo(() => {
    const order =
      settings.viewOrder && settings.viewOrder.length > 0
        ? settings.viewOrder
        : DEFAULT_VIEW_ORDER;
    const merged: SmartViewId[] = [...order];
    for (const v of DEFAULT_VIEW_ORDER) {
      if (!merged.includes(v)) merged.push(v);
    }
    return merged.filter(
      (id) =>
        !REMOVED_VIEWS.includes(id) && settings.visibleViews.includes(id) &&
        !(settings.focusedInboxEnabled && PRIMARY_TAB_VIEWS.has(id))
    );
  }, [settings.viewOrder, settings.visibleViews, settings.focusedInboxEnabled]);

  // Filtered messages
  const visibleMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const senderQ = searchFilters.sender.trim().toLowerCase();
    const recipientQ = searchFilters.recipient.trim().toLowerCase();
    const nowMs = Date.now();
    const useSearchMode = Boolean(q || hasActiveFilters);

    return messages
      .filter((m) => {
        if (activeAccountId !== 'all' && m.accountId !== activeAccountId) return false;

        if (!useSearchMode) {
          if (activeMailbox) {
            if (m.accountId !== activeMailbox.accountId) return false;
            if (m.moveTo) {
              if (m.moveTo.path !== activeMailbox.path) return false;
            } else {
              if (!messageBelongsToMailbox(m.id, activeMailbox.accountId, activeMailbox.path)) {
                return false;
              }
              if (m.folder === 'trash' || m.folder === 'spam') return false;
            }
          } else if (activeFolder === 'inbox') {
            if (activeView === 'snoozed') {
              if (!m.snoozedUntil) return false;
            } else if (activeView === 'follow_ups') {
              if (!pendingFollowUpIds.has(m.id)) return false;
            } else if (activeView === 'starred') {
              if (!m.isStarred || m.folder === 'trash') return false;
            } else {
              if (m.folder !== 'inbox' || m.snoozedUntil || m.moveTo) return false;
              switch (activeView) {
                case 'relevant':
                  if (settings.focusedInboxEnabled && m.category !== 'relevant') return false;
                  break;
                case 'other':
                  if (settings.focusedInboxEnabled && m.category !== 'other') return false;
                  break;
                case 'unread':
                  if (m.isRead) return false;
                  break;
                case 'priority':
                case 'newsletter':
                case 'notifications':
                case 'orders':
                case 'events':
                  if (m.smartCategory !== activeView) return false;
                  break;
                case 'attachments':
                  if (m.attachments.length === 0) return false;
                  break;
                case 'needs_reply':
                  if (!m.needsReply || m.hasReplied) return false;
                  break;
                case 'vip':
                  if (!senderMap.get(m.fromEmail.toLowerCase())?.isVip) return false;
                  break;
                case 'all':
                default:
                  break;
              }
            }
          } else if (activeFolder === 'starred') {
            if (!m.isStarred || m.folder === 'trash') return false;
          } else if (m.folder !== activeFolder) {
            return false;
          }

          if (quickFilter === 'unread' && m.isRead) return false;
          if (quickFilter === 'starred' && !m.isStarred) return false;
          return true;
        }

        // Combined search across folders (excluding trash unless currently in trash)
        if (activeFolder !== 'trash' && m.folder === 'trash') return false;
        if (q) {
          const hay = `${m.fromName} ${m.fromEmail} ${m.toEmail} ${m.subject} ${m.preview} ${m.body}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (senderQ && !`${m.fromName} ${m.fromEmail}`.toLowerCase().includes(senderQ)) {
          return false;
        }
        if (recipientQ && !`${m.toEmail} ${m.cc || ''}`.toLowerCase().includes(recipientQ)) {
          return false;
        }
        if (searchFilters.category !== 'all' && m.smartCategory !== searchFilters.category) {
          return false;
        }
        if (searchFilters.hasAttachment && m.attachments.length === 0) return false;
        if (searchFilters.unreadOnly && m.isRead) return false;
        if (searchFilters.timeframe !== 'all') {
          const ageMs = nowMs - new Date(m.receivedAt).getTime();
          if (searchFilters.timeframe === 'today' && ageMs > 86_400_000) return false;
          if (searchFilters.timeframe === '7d' && ageMs > 7 * 86_400_000) return false;
          if (searchFilters.timeframe === '30d' && ageMs > 30 * 86_400_000) return false;
        }
        return true;
      })
      .sort((a, b) => getMsgTimestamp(b) - getMsgTimestamp(a));
  }, [
    messages,
    activeAccountId,
    activeFolder,
    activeMailbox,
    activeView,
    settings.focusedInboxEnabled,
    quickFilter,
    searchQuery,
    searchFilters,
    hasActiveFilters,
    pendingFollowUpIds,
    senderMap,
  ]);

  // Reset progressive list window when switching folder/view/account/search
  useEffect(() => {
    setVisibleLimit(50);
  }, [activeFolder, activeMailbox, activeView, activeAccountId, quickFilter, searchQuery, hasActiveFilters]);

  // Grouped by day (progressively windowed for 60 FPS Android WebView scrolling)
  const {orderedThreadMessages, threadMetaById} = useMemo(() => {
    const meta = new Map<string, {count: number; unreadCount: number}>();
    let orderedList: MailMessage[] = visibleMessages;
    if (settings.threadConversations !== false) {
      const threads = groupMessagesIntoThreads(visibleMessages);
      orderedList = threads.map((g) => {
        if (g.totalCount > 1) {
          meta.set(g.latest.id, {count: g.totalCount, unreadCount: g.unreadCount});
        }
        return g.latest;
      });
    }
    return {orderedThreadMessages: orderedList, threadMetaById: meta};
  }, [visibleMessages, settings.threadConversations]);
  const threadDisplayCount = orderedThreadMessages.length;
  const groupedMessages = useMemo(() => {
    const groups: Array<{label: string; items: MailMessage[]}> = [];
    const slice = orderedThreadMessages.slice(0, visibleLimit);
    for (const msg of slice) {
      const label = getDateGroupLabel(msg.receivedAt);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(msg);
      } else {
        groups.push({label, items: [msg]});
      }
    }
    return groups;
  }, [orderedThreadMessages, visibleLimit]);

  const contacts = useMemo(
    () => extractContacts(messages, accounts),
    [messages, accounts]
  );

  const rawSelectedMessage = useMemo(
    () => messages.find((m) => m.id === selectedMailId) || null,
    [messages, selectedMailId]
  );

  const selectedThreadMessages = useMemo(
    () =>
      rawSelectedMessage && settings.threadConversations !== false
        ? getRelatedThreadMessages(rawSelectedMessage, messages)
        : [],
    [rawSelectedMessage, messages, settings.threadConversations]
  );

  const canReplyAll = useMemo(() => {
    if (!rawSelectedMessage) return false;
    const acc = accountMap.get(rawSelectedMessage.accountId);
    return hasReplyAllRecipients(rawSelectedMessage, acc?.email || '');
  }, [rawSelectedMessage, accountMap]);

  // Lazy-load encrypted HTML body from IndexedDB (0ms cache hit after first open)
  useEffect(() => {
    if (!rawSelectedMessage || rawSelectedMessage.bodyHtml || !rawSelectedMessage.hasHtmlBody) {
      return;
    }
    let active = true;
    const msgId = rawSelectedMessage.id;
    void loadEncryptedHtml(msgId).then((html) => {
      if (active && html) {
        setSelectedHtmlBody({id: msgId, html});
      }
    });
    return () => {
      active = false;
    };
  }, [rawSelectedMessage]);

  const selectedMessage = useMemo(() => {
    if (!rawSelectedMessage) return null;
    if (rawSelectedMessage.bodyHtml) return rawSelectedMessage;
    if (selectedHtmlBody && selectedHtmlBody.id === rawSelectedMessage.id) {
      return {...rawSelectedMessage, bodyHtml: selectedHtmlBody.html};
    }
    return rawSelectedMessage;
  }, [rawSelectedMessage, selectedHtmlBody]);

  // Actions
  const handleSelectMail = useCallback(
    (msg: MailMessage) => {
      if (msg.folder === 'drafts') {
        setComposeDraft({
          accountId: msg.accountId,
          to: msg.toEmail,
          cc: msg.cc || '',
          subject: msg.subject,
          body: msg.body,
          draftId: msg.id,
        });
        setComposeOpen(true);
        return;
      }
      setSelectedMailId(msg.id);
      if (!msg.isRead) {
        setMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? {...m, isRead: true} : m))
        );
      }
      if (msg.folder === 'inbox') {
        setSenderProfiles((prev) =>
          upsertSenderProfile(prev, msg.fromEmail, msg.fromName, (p) => ({
            ...p,
            openedCount: p.openedCount + 1,
          }))
        );
      }
    },
    []
  );

  // Both native background and Capacitor foreground notifications carry an exact mail ID.
  const [notificationTargetId, setNotificationTargetId] = useState<string | null>(null);
  const notificationSyncAttemptRef = useRef<string | null>(null);
  useEffect(() => {
    if (!vaultReady || !Capacitor.isNativePlatform()) return;
    let cancelled = false;
    const selectTarget = (id: string) => {
      if (cancelled) return;
      notificationSyncAttemptRef.current = null;
      setNotificationTargetId(id);
    };
    const check = async () => {
      const target = await consumeNotificationTarget();
      if (target) selectTarget(messageIdFor(target.accountId, 'INBOX', target.uid));
    };
    const listener = LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
      const id = notificationMessageId(event.notification.extra);
      if (id) selectTarget(id);
    });
    void listener.catch(() => undefined);
    void check();
    window.addEventListener('focus', check);
    window.addEventListener('fokusmail-notification-target', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', check);
      window.removeEventListener('fokusmail-notification-target', check);
      document.removeEventListener('visibilitychange', check);
      void listener.then((handle) => handle.remove()).catch(() => undefined);
    };
  }, [vaultReady]);

  useEffect(() => {
    if (!notificationTargetId || appLocked) return;
    const msg = messages.find((m) => m.id === notificationTargetId);
    if (!msg) {
      // If another sync is running, wait for its completion before starting our own.
      if (isSyncing || syncInFlightRef.current ||
          notificationSyncAttemptRef.current === notificationTargetId) return;
      notificationSyncAttemptRef.current = notificationTargetId;
      void syncAccountsRef.current?.(accountsRef.current, {
        folderOnly: 'inbox',
        label: 'Posteingang',
        silent: true,
      });
      return;
    }
    setNotificationTargetId(null);
    setNavSection('mail');
    setSection('mail');
    setMobileDrawerOpen(false);
    setActiveMailbox(null);
    setActiveAccountId(msg.accountId);
    setNavFolder(msg.folder);
    setActiveFolder(msg.folder);
    setNavView(msg.category);
    setActiveView(msg.category);
    setQuickFilter('all');
    setSearchQuery('');
    setSearchFilters(EMPTY_SEARCH_FILTERS);
    handleSelectMail(msg);
  }, [notificationTargetId, messages, handleSelectMail, appLocked, isSyncing]);

  const handleToggleCheck = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleStar = useCallback((id: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? {...m, isStarred: !m.isStarred} : m))
    );
  }, []);

  const handleToggleRead = useCallback((id: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? {...m, isRead: !m.isRead} : m))
    );
  }, []);

  const handleMoveToFolder = useCallback(
    (id: string, folder: MailFolder, labelOverride?: string) => {
      const prevMsg = messages.find((m) => m.id === id);
      if (!prevMsg) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === id
            ? {...m, folder, moveTo: undefined, snoozedUntil: undefined}
            : m
        )
      );
      if (selectedMailId === id && (activeMailbox || activeFolder !== folder)) {
        setSelectedMailId(null);
      }
      if (folder === 'spam') {
        recordBehaviorAndSuggest(prevMsg.fromEmail, prevMsg.fromName, (p) => ({
          ...p,
          spamCount: p.spamCount + 1,
        }));
      }
      const targetName =
        labelOverride || FOLDER_ITEMS.find((f) => f.id === folder)?.label || folder;
      showToast({
        title: `In „${targetName}“ verschoben`,
        actionLabel: 'Rückgängig',
        onAction: () => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === id
                ? {
                    ...m,
                    folder: prevMsg.folder,
                    moveTo: prevMsg.moveTo,
                    snoozedUntil: prevMsg.snoozedUntil,
                  }
                : m
            )
          );
          setToast(null);
        },
      });
    },
    [messages, selectedMailId, activeFolder, activeMailbox, recordBehaviorAndSuggest, showToast]
  );

  const handleArchive = useCallback(
    (id: string) => {
      const prevMsg = messages.find((m) => m.id === id);
      if (!prevMsg) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === id ? {...m, folder: 'archive', moveTo: undefined, snoozedUntil: undefined} : m
        )
      );
      if (selectedMailId === id) setSelectedMailId(null);
      recordBehaviorAndSuggest(prevMsg.fromEmail, prevMsg.fromName, (p) => ({
        ...p,
        archivedCount: p.archivedCount + 1,
      }));
      showToast({
        title: 'Nachricht archiviert',
        actionLabel: 'Rückgängig',
        onAction: () => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === id ? {...m, folder: prevMsg.folder, moveTo: prevMsg.moveTo} : m
            )
          );
          setToast(null);
        },
      });
    },
    [messages, selectedMailId, recordBehaviorAndSuggest, showToast]
  );

  const handleDelete = useCallback(
    (id: string) => {
      const prevMsg = messages.find((m) => m.id === id);
      if (!prevMsg) return;
      if (prevMsg.folder === 'trash') {
        serverSyncRef.current = addDeleteIntent(serverSyncRef.current, id);
        void saveEncrypted(STORAGE_KEYS.serverSync, serverSyncRef.current).catch(() => { showToast({title: 'Lokale Daten konnten nicht sicher gespeichert werden'}); });
        setMessages((prev) => prev.filter((m) => m.id !== id));
        if (selectedMailId === id) setSelectedMailId(null);
        showToast({title: 'Endgültig gelöscht'});
        return;
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === id ? {...m, folder: 'trash', moveTo: undefined, snoozedUntil: undefined} : m
        )
      );
      if (selectedMailId === id) setSelectedMailId(null);
      if (!prevMsg.isRead && prevMsg.folder === 'inbox') {
        recordBehaviorAndSuggest(prevMsg.fromEmail, prevMsg.fromName, (p) => ({
          ...p,
          deletedUnreadCount: p.deletedUnreadCount + 1,
        }));
      }
      showToast({
        title: 'In Papierkorb verschoben',
        actionLabel: 'Rückgängig',
        onAction: () => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === id ? {...m, folder: prevMsg.folder, moveTo: prevMsg.moveTo} : m
            )
          );
          setToast(null);
        },
      });
    },
    [messages, selectedMailId, recordBehaviorAndSuggest, showToast]
  );

  const handleRestore = useCallback(
    (id: string) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === id ? {...m, folder: 'inbox', moveTo: undefined, snoozedUntil: undefined} : m
        )
      );
      showToast({title: 'Zurück im Posteingang'});
    },
    [showToast]
  );

  const handleSnooze = useCallback(
    (id: string, isoUntil: string) => {
      const prevMsg = messages.find((m) => m.id === id);
      if (!prevMsg) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === id
            ? {
                ...m,
                snoozedUntil: isoUntil,
                isArchivedBeforeSnooze: prevMsg.folder,
              }
            : m
        )
      );
      if (selectedMailId === id) setSelectedMailId(null);
      const when = new Date(isoUntil).toLocaleString('de-DE', {
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      showToast({
        title: `Zurückgestellt bis ${when}`,
        actionLabel: 'Rückgängig',
        onAction: () => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === id
                ? {...m, snoozedUntil: prevMsg.snoozedUntil, folder: prevMsg.folder}
                : m
            )
          );
          setToast(null);
        },
      });
    },
    [messages, selectedMailId, showToast]
  );

  const handleScheduleFollowUp = useCallback(
    (id: string, isoUntil: string) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === id ? {...m, followUpAt: isoUntil} : m))
      );
      const when = new Date(isoUntil).toLocaleString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      showToast({
        title: `Follow-up geplant (${when})`,
        description: 'Erscheint automatisch in der Ansicht „Follow-ups“.',
      });
    },
    [showToast]
  );

  const handleSetSenderDisposition = useCallback(
    (email: string, displayName: string, disposition: SenderDisposition) => {
      const nextSenders = applyDispositionToProfile(
        senderProfiles,
        email,
        displayName,
        disposition
      );
      setSenderProfiles(nextSenders);

      // Move existing inbox messages if blocked or auto-archived
      const lower = email.toLowerCase();
      let updatedMsgs = messages;
      if (disposition === 'blocked') {
        updatedMsgs = messages.map((m) =>
          m.fromEmail.toLowerCase() === lower && m.folder !== 'trash'
            ? {...m, folder: 'spam' as MailFolder}
            : m
        );
      } else if (disposition === 'archive') {
        updatedMsgs = messages.map((m) =>
          m.fromEmail.toLowerCase() === lower && m.folder === 'inbox'
            ? {...m, folder: 'archive' as MailFolder}
            : m
        );
      }

      reapplyRules(
        updatedMsgs,
        rules,
        settings.sortingSensitivity,
        nextSenders,
        disposition === 'archive' || disposition === 'blocked'
      );

      setSuggestions((prev) =>
        prev.filter((s) => s.senderEmail.toLowerCase() !== lower)
      );

      const labelMap: Record<SenderDisposition, string> = {
        default: 'Standard-Sortierung',
        vip: 'VIP-Absender',
        relevant: 'Immer Relevant',
        newsletter: 'Immer Newsletter',
        notifications: 'Immer Benachrichtigung',
        other: 'Immer Sonstiges',
        archive: 'Automatisch archivieren',
        blocked: 'Blockiert (Spam)',
      };
      showToast({
        title: `${displayName || email}: ${labelMap[disposition]}`,
        description: 'Dauerhaft gespeichert und angewendet.',
      });
    },
    [senderProfiles, messages, rules, settings.sortingSensitivity, reapplyRules, showToast]
  );

  const handleMoveCategory = useCallback(
    (id: string, target: MailCategory, alwaysForSender?: boolean) => {
      const targetMsg = messages.find((m) => m.id === id);
      if (!targetMsg) return;

      const applyToSender = alwaysForSender ?? settings.alwaysApplyMoveToSender;

      if (applyToSender) {
        const sender = targetMsg.fromEmail.toLowerCase();
        const ruleId = `rule-${Date.now()}`;
        const newRule: SortingRule = {
          id: ruleId,
          name: `Absender: ${targetMsg.fromName || sender}`,
          enabled: true,
          matchMode: 'all',
          matchType: 'sender',
          pattern: sender,
          targetCategory: target,
          conditions: [
            {id: `c-${Date.now()}`, field: 'sender', operator: 'equals', value: sender},
          ],
          actions: {
            smartCategory: target,
          },
          createdAt: new Date().toISOString(),
          hitCount: 0,
        };
        const previousRules = rules;
        const nextRules = [
          newRule,
          ...rules.filter(
            (r) => !(r.matchType === 'sender' && r.pattern.toLowerCase() === sender)
          ),
        ];
        reapplyRules(messages, nextRules, settings.sortingSensitivity, senderProfiles);
        if (selectedMailId === id) setSelectedMailId(null);
        showToast({
          title: `Immer in ${target === 'relevant' ? 'Relevant' : 'Sonstiges'} für ${targetMsg.fromName || targetMsg.fromEmail}`,
          description: 'Auf alle Mails dieses Absenders angewendet.',
          actionLabel: 'Nur diese Mail',
          onAction: () => {
            const singleMoved = messages.map((m) =>
              m.id === id
                ? {
                    ...m,
                    category: target,
                    smartCategory: target,
                    categorySource: 'manual' as const,
                    categoryReason: 'Manuell verschoben',
                  }
                : m
            );
            reapplyRules(
              singleMoved,
              previousRules,
              settings.sortingSensitivity,
              senderProfiles
            );
          },
        });
        return;
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === id
            ? {
                ...m,
                category: target,
                smartCategory: target,
                categorySource: 'manual',
                categoryReason: 'Manuell verschoben',
              }
            : m
        )
      );
      if (
        selectedMailId === id &&
        activeFolder === 'inbox' &&
        settings.focusedInboxEnabled &&
        (activeView === 'relevant' || activeView === 'other')
      ) {
        setSelectedMailId(null);
      }
      showToast({
        title: `Nach ${target === 'relevant' ? 'Relevant' : 'Sonstiges'} verschoben`,
        actionLabel: 'Immer so',
        onAction: () => {
          handleMoveCategory(id, target, true);
        },
      });
    },
    [
      messages,
      rules,
      settings.sortingSensitivity,
      settings.focusedInboxEnabled,
      settings.alwaysApplyMoveToSender,
      senderProfiles,
      selectedMailId,
      activeFolder,
      activeView,
      reapplyRules,
      showToast,
    ]
  );

  const handleMarkAllRead = () => {
    const ids = new Set(visibleMessages.map((m) => m.id));
    if (ids.size === 0) return;
    setMessages((prev) =>
      prev.map((m) => (ids.has(m.id) ? {...m, isRead: true} : m))
    );
    showToast({title: `${ids.size} Nachrichten als gelesen markiert`});
  };

  // Bulk actions for multi-select
  const clearSelection = () => setSelectedIds(new Set());

  const handleBulkAction = (action: BulkAction) => {
    if (selectedIds.size === 0) return;
    const ids = selectedIds;
    const before = messages.filter((m) => ids.has(m.id));
    setMessages((prev) => applyBulkAction(prev, ids, action));
    const leavesList = ['archive', 'delete', 'spam', 'inbox'].includes(action);
    if (selectedMailId && ids.has(selectedMailId) && leavesList) setSelectedMailId(null);
    clearSelection();
    showToast({
      title: `${before.length} Nachrichten aktualisiert`,
      actionLabel: 'Rückgängig',
      onAction: () => {
        setMessages((prev) => restoreMessages(prev, before));
        setToast(null);
      },
    });
  };

  /** Opens confirmation dialog for permanent deletion (only offered inside the trash). */
  const handleBulkDeleteForever = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setPendingBulkDeleteIds(ids);
  };

  const confirmBulkDeleteForever = () => {
    if (!pendingBulkDeleteIds || pendingBulkDeleteIds.length === 0) return;
    const ids = new Set(pendingBulkDeleteIds);
    for (const id of ids) serverSyncRef.current = addDeleteIntent(serverSyncRef.current, id);
    void saveEncrypted(STORAGE_KEYS.serverSync, serverSyncRef.current).catch(() => { showToast({title: 'Lokale Daten konnten nicht sicher gespeichert werden'}); });
    setMessages((prev) => prev.filter((m) => !ids.has(m.id)));
    if (selectedMailId && ids.has(selectedMailId)) setSelectedMailId(null);
    clearSelection();
    setPendingBulkDeleteIds(null);
    showToast({title: `${ids.size} ${ids.size === 1 ? 'Nachricht' : 'Nachrichten'} endgültig gelöscht`});
  };

  const handleMoveMessagesToTarget = useCallback(
    (idsList: string[], target: MoveDialogTarget) => {
      if (idsList.length === 0) return;
      const idSet = new Set(idsList);
      const before = messages.filter((m) => idSet.has(m.id));
      if (before.length === 0) return;
      setMessages((prev) => applyBulkMove(prev, idSet, target));
      if (selectedMailId && idSet.has(selectedMailId)) {
        const stillInMailbox =
          activeMailbox &&
          target.kind === 'mailbox' &&
          target.path === activeMailbox.path;
        const stillInFolder =
          !activeMailbox &&
          target.kind === 'folder' &&
          target.folder === activeFolder;
        if (!stillInMailbox && !stillInFolder) {
          setSelectedMailId(null);
        }
      }
      if (target.kind === 'folder' && target.folder === 'spam') {
        for (const msg of before) {
          recordBehaviorAndSuggest(msg.fromEmail, msg.fromName, (p) => ({
            ...p,
            spamCount: p.spamCount + 1,
          }));
        }
      }
      clearSelection();
      showToast({
        title:
          before.length === 1
            ? `In „${target.label}“ verschoben`
            : `${before.length} Nachrichten nach „${target.label}“ verschoben`,
        actionLabel: 'Rückgängig',
        onAction: () => {
          setMessages((prev) => restoreMessages(prev, before));
          setToast(null);
        },
      });
    },
    [messages, selectedMailId, activeFolder, activeMailbox, recordBehaviorAndSuggest, showToast]
  );

  const openMoveDialogForIds = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setMoveDialogIds(ids);
  }, []);

  const moveDialogMeta = useMemo(() => {
    if (!moveDialogIds || moveDialogIds.length === 0) return null;
    const idSet = new Set(moveDialogIds);
    const items = messages.filter((m) => idSet.has(m.id));
    if (items.length === 0) return null;
    const accountIds = new Set(items.map((m) => m.accountId));
    const singleAccountId = accountIds.size === 1 ? items[0].accountId : null;
    const customMailboxes = singleAccountId
      ? getNavCustomMailboxes(accountMap.get(singleAccountId)?.mailboxes)
      : [];
    const single = items.length === 1 ? items[0] : null;
    return {
      ids: items.map((m) => m.id),
      title: single
        ? single.subject || single.fromEmail
        : `${items.length} Nachrichten ausgewählt`,
      currentFolder: single?.folder,
      currentMailboxPath: single?.moveTo?.path ?? activeMailbox?.path,
      currentCategory: single?.category,
      customMailboxes,
      multiAccountSelected: accountIds.size > 1,
    };
  }, [moveDialogIds, messages, accountMap, activeMailbox]);

  const openCompose = useCallback(
    (draft?: Partial<ComposeDraft>) => {
      if (accounts.length === 0) {
        setSection('accounts');
        showToast({
          title: 'Zuerst ein Konto hinzufügen',
          description: 'Verbinde ein E-Mail-Konto, um Nachrichten zu schreiben.',
        });
        return;
      }
      const fallbackAcc =
        activeAccountId !== 'all' ? activeAccountId : accounts[0].id;
      setComposeDraft({
        accountId: draft?.accountId || fallbackAcc,
        aliasId: draft?.aliasId,
        fromEmailOverride: draft?.fromEmailOverride,
        fromNameOverride: draft?.fromNameOverride,
        to: draft?.to || '',
        cc: draft?.cc || '',
        bcc: draft?.bcc || undefined,
        subject: draft?.subject || '',
        body: draft?.body || '',
        bodyHtml: draft?.bodyHtml,
        quotedText: draft?.quotedText,
        inReplyTo: draft?.inReplyTo,
        references: draft?.references,
        scheduledFor: draft?.scheduledFor,
        includeSignature: draft?.includeSignature,
        draftId: draft?.draftId,
        attachments: draft?.attachments,
      });
      setComposeOpen(true);
    },
    [activeAccountId, accounts, showToast]
  );

  const openInteractiveReply = useCallback(
    (msg: MailMessage, mode: 'reply' | 'replyAll' | 'forward') => {
      const acc = accountMap.get(msg.accountId);
      const base = buildReplyComposeDraft(msg, acc, mode);
      if (mode === 'forward') {
        openCompose(base);
        return;
      }
      // Split quoted text into the collapsible section for a cleaner editor while preserving threading headers
      const splitIdx = base.body.indexOf('\n\nAm ');
      if (splitIdx >= 0) {
        openCompose({
          ...base,
          body: base.body.slice(0, splitIdx).trimStart(),
          quotedText: base.body.slice(splitIdx + 2),
        });
      } else {
        openCompose(base);
      }
    },
    [accountMap, openCompose]
  );

  // Consume Android mailto: / ACTION_SEND intents on launch and foreground resume
  useEffect(() => {
    if (!vaultReady || !Capacitor.isNativePlatform()) return;
    const pullIntent = async () => {
      const incoming = await consumeIncomingIntent();
      if (!incoming) return;
      if (incoming.type === 'mailto' && incoming.url) {
        const parsed = parseMailtoUrl(incoming.url);
        if (parsed) {
          openCompose({
            to: parsed.to,
            cc: parsed.cc,
            bcc: parsed.bcc || undefined,
            subject: parsed.subject,
            body: parsed.body,
          });
        }
        return;
      }
      if (incoming.subject || incoming.body) {
        openCompose({
          subject: incoming.subject || '',
          body: incoming.body || '',
        });
      }
    };
    void pullIntent();
    const onResume = () => {
      if (document.visibilityState === 'visible') void pullIntent();
    };
    document.addEventListener('visibilitychange', onResume);
    return () => document.removeEventListener('visibilitychange', onResume);
  }, [vaultReady, openCompose]);

  const executeSendMail = async (
    draft: ComposeDraft,
    options?: {fromOutboxId?: string}
  ): Promise<boolean> => {
    const acc = accountMap.get(draft.accountId) || accounts[0];
    if (!acc) {
      if (!options?.fromOutboxId) {
        showToast({
          title: 'Kein Konto ausgewählt',
          description: 'Bitte füge zuerst ein E-Mail-Konto hinzu.',
          tone: 'warning',
        });
      }
      return false;
    }

    const fromEmail = draft.fromEmailOverride || acc.email;
    const fromName = draft.fromNameOverride || acc.displayName;
    const aliasSig = draft.aliasId
      ? acc.aliases?.find((a) => a.id === draft.aliasId)?.signature
      : undefined;
    const effectiveSig = aliasSig || acc.signature;
    const fullBody = appendSignature(
      draft.body,
      effectiveSig,
      draft.includeSignature !== false
    );
    const fullBodyHtml =
      draft.bodyHtml && draft.bodyHtml.trim().length > 0
        ? draft.includeSignature !== false && effectiveSig
          ? `${draft.bodyHtml}<br><br><div style="color:#64748b;">-- <br>${effectiveSig.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</div>`
          : draft.bodyHtml
        : undefined;

    const creds = await loadAccountCredentials(acc.id);
    if (creds) {
      if (!options?.fromOutboxId) {
        showToast({title: 'Sende Nachricht…', description: `Über ${acc.smtpHost} (TLS)`});
      }
      const sendRes = await sendRealMail({
        smtpHost: acc.smtpHost,
        smtpPort: acc.smtpPort,
        username: creds.username,
        password: creds.password,
        fromEmail,
        fromName,
        toEmail: draft.to,
        cc: draft.cc || undefined,
        bcc: draft.bcc || undefined,
        replyTo: acc.replyTo || undefined,
        subject: draft.subject,
        body: fullBody,
        bodyHtml: fullBodyHtml,
        inReplyTo: draft.inReplyTo,
        references: draft.references,
        attachments: draft.attachments?.map((a) => ({
          name: a.name,
          mimeType: a.mimeType,
          contentBase64: a.contentBase64,
        })),
      });
      if (!sendRes.ok) {
        if (sendRes.status === 'delivery_unknown') {
          const item = createOutboxItem({
            accountId: acc.id,
            fromEmail,
            fromName,
            to: draft.to,
            cc: draft.cc || '',
            bcc: draft.bcc,
            subject: draft.subject,
            body: draft.body,
            bodyHtml: draft.bodyHtml,
            includeSignature: draft.includeSignature,
            inReplyTo: draft.inReplyTo,
            references: draft.references,
            draftId: draft.draftId,
            attachments: draft.attachments,
          });
          if (options?.fromOutboxId) {
            setOutbox((prev) => prev.map((x) => x.id === options.fromOutboxId
              ? {...x, status: 'uncertain', lastError: 'DELIVERY_UNKNOWN'} : x));
          } else {
            setOutbox((prev) => [{...item, status: 'uncertain', lastError: 'DELIVERY_UNKNOWN'}, ...prev]);
          }
          if (!options?.fromOutboxId) {
            showToast({
              title: 'Zustellung unklar',
              description: 'Der Server könnte die Nachricht angenommen haben. Bitte prüfe den Empfänger, bevor du erneut sendest.',
              tone: 'warning',
            });
          }
          return false;
        }
        if (!options?.fromOutboxId && isTransientSendError(sendRes.status, sendRes.message)) {
          const item = createOutboxItem(
            {
              accountId: acc.id,
              fromEmail,
              fromName,
              to: draft.to,
              cc: draft.cc || '',
              bcc: draft.bcc,
              subject: draft.subject,
              body: draft.body,
              bodyHtml: draft.bodyHtml,
              includeSignature: draft.includeSignature,
              inReplyTo: draft.inReplyTo,
              references: draft.references,
              draftId: draft.draftId,
              attachments: draft.attachments,
            },
            {initialError: sendRes.message}
          );
          setOutbox((prev) => [item, ...prev]);
          showToast({
            title: 'Im Postausgang gespeichert',
            description: 'Wird automatisch gesendet, sobald wieder eine Verbindung besteht.',
          });
          return false;
        }
        if (!options?.fromOutboxId) {
          showToast({
            title: 'Versand fehlgeschlagen',
            description: sendRes.message,
            tone: 'warning',
          });
          setComposeDraft(draft);
          setComposeOpen(true);
        }
        return false;
      }
      // Best-effort IMAP APPEND into Sent folder when supported by server endpoint
      const sentBox = acc.mailboxes?.find((m) => m.target === 'sent')?.path;
      if (sentBox && !Capacitor.isNativePlatform()) {
        void appendServerMessage({
          imapHost: acc.imapHost,
          imapPort: acc.imapPort,
          username: creds.username,
          password: creds.password,
          mailbox: sentBox,
          flags: ['\\Seen'],
          fromEmail,
          fromName,
          toEmail: draft.to,
          cc: draft.cc || undefined,
          subject: draft.subject,
          body: fullBody,
          bodyHtml: fullBodyHtml,
          inReplyTo: draft.inReplyTo,
          references: draft.references,
        });
      }
    } else if (IS_BUILT_APP) {
      if (!options?.fromOutboxId) {
        showToast({
          title: 'Anmeldung erforderlich',
          description: 'Bitte hinterlege unter „Konten“ zuerst deine SMTP-Zugangsdaten.',
          tone: 'warning',
        });
        setComposeDraft(draft);
        setComposeOpen(true);
      }
      return false;
    }

    const savedAttachments: Attachment[] = (draft.attachments || []).map((a) => ({
      id: a.id,
      name: a.name,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      sizeLabel: formatBytesLabel(a.sizeBytes),
      downloadBase64: a.contentBase64,
    }));

    const newMsg: MailMessage = {
      id: `sent-${Date.now()}`,
      accountId: acc.id,
      fromName,
      fromEmail,
      toEmail: draft.to,
      cc: draft.cc || undefined,
      bcc: draft.bcc || undefined,
      subject: draft.subject,
      preview: draft.body.slice(0, 96).replace(/\n/g, ' '),
      body: fullBody,
      bodyHtml: fullBodyHtml,
      inReplyTo: draft.inReplyTo,
      references: draft.references,
      receivedAt: new Date().toISOString(),
      folder: 'sent',
      category: 'relevant',
      smartCategory: 'relevant',
      categoryScore: 100,
      importance: 80,
      urgency: 30,
      needsReply: false,
      categoryReason: 'Gesendet',
      categorySource: 'manual',
      isRead: true,
      isStarred: false,
      attachments: savedAttachments,
    };
    const recipientLower = draft.to.toLowerCase().trim();
    setMessages((prev) => [
      newMsg,
      ...prev
        .filter((m) => (draft.draftId ? m.id !== draft.draftId : true))
        .map((m) =>
          m.fromEmail.toLowerCase() === recipientLower && m.folder === 'inbox' && m.needsReply
            ? {...m, hasReplied: true, needsReply: false}
            : m
        ),
    ]);
    recordBehaviorAndSuggest(draft.to, draft.to.split('@')[0], (p) => ({
      ...p,
      repliedCount: p.repliedCount + 1,
    }));
    showToast({
      title: creds ? 'Nachricht verschlüsselt gesendet' : 'Nachricht gespeichert (Demo)',
      description: `An ${draft.to}`,
    });
    return true;
  };

  const flushOutboxItem = useCallback(async (item: OutboxItem) => {
    // Auto-flush, manual send and repeated clicks must never send one item concurrently.
    if (outboxSendingIdsRef.current.has(item.id)) return;
    outboxSendingIdsRef.current.add(item.id);
    try {
      setOutbox((prev) =>
        prev.map((x) => (x.id === item.id ? {...x, status: 'sending'} : x))
      );
      const ok = await executeSendMail(
        {
          accountId: item.accountId,
          fromEmailOverride: item.fromEmail,
          fromNameOverride: item.fromName,
          to: item.to,
          cc: item.cc,
          bcc: item.bcc,
          subject: item.subject,
          body: item.body,
          bodyHtml: item.bodyHtml,
          includeSignature: item.includeSignature,
          inReplyTo: item.inReplyTo,
          references: item.references,
          draftId: item.draftId,
          attachments: item.attachments,
        },
        {fromOutboxId: item.id}
      );
      if (ok) {
        setOutbox((prev) => prev.filter((x) => x.id !== item.id));
      } else {
        setOutbox((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  status: x.status === 'uncertain' ? 'uncertain' : 'failed',
                  attempts: x.status === 'uncertain' ? x.attempts : x.attempts + 1,
                  lastError: x.status === 'uncertain' ? 'DELIVERY_UNKNOWN' : 'Versand konnte noch nicht abgeschlossen werden.',
                }
              : x
          )
        );
      }
    } catch {
      // A thrown transport error may happen after the server accepted DATA.
      // Keep the item for manual review instead of risking an automatic duplicate.
      setOutbox((prev) =>
        prev.map((x) =>
          x.id === item.id
            ? {...x, status: 'uncertain', lastError: 'DELIVERY_UNKNOWN'}
            : x
        )
      );
    } finally {
      outboxSendingIdsRef.current.delete(item.id);
    }
  }, [accountMap, accounts]);

  // Auto-flush due scheduled sends & queued offline outbox items
  useEffect(() => {
    if (!vaultReady) return;
    const runDue = async () => {
      if (outboxFlushRef.current || !navigator.onLine) return;
      const due = getDueOutboxItems(outboxRef.current);
      if (due.length === 0) return;
      outboxFlushRef.current = true;
      try {
        for (const item of due) {
          await flushOutboxItem(item);
        }
      } finally {
        outboxFlushRef.current = false;
      }
    };
    const timer = window.setInterval(() => void runDue(), 30_000);
    const onOnline = () => void runDue();
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [vaultReady, flushOutboxItem]);

  const handleSendMail = async (draft: ComposeDraft) => {
    // Scheduled send goes straight into persistent Outbox
    if (draft.scheduledFor && Date.parse(draft.scheduledFor) > Date.now()) {
      const acc = accountMap.get(draft.accountId) || accounts[0];
      if (!acc) return;
      const item = createOutboxItem(
        {
          accountId: acc.id,
          fromEmail: draft.fromEmailOverride || acc.email,
          fromName: draft.fromNameOverride || acc.displayName,
          to: draft.to,
          cc: draft.cc || '',
          bcc: draft.bcc,
          subject: draft.subject,
          body: draft.body,
          bodyHtml: draft.bodyHtml,
          includeSignature: draft.includeSignature,
          inReplyTo: draft.inReplyTo,
          references: draft.references,
          draftId: draft.draftId,
          attachments: draft.attachments,
        },
        {scheduledFor: draft.scheduledFor}
      );
      setOutbox((prev) => [item, ...prev]);
      setComposeOpen(false);
      showToast({
        title: 'Versand geplant',
        description: `Wird am ${new Date(draft.scheduledFor).toLocaleString('de-DE', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })} gesendet.`,
      });
      return;
    }

    const delaySec = settings.undoSendSeconds ?? 0;
    if (delaySec <= 0) {
      setComposeOpen(false);
      await executeSendMail(draft);
      return;
    }
    if (pendingSendTimerRef.current !== null) {
      window.clearTimeout(pendingSendTimerRef.current);
      pendingSendTimerRef.current = null;
    }
    setComposeOpen(false);
    pendingSendTimerRef.current = window.setTimeout(() => {
      pendingSendTimerRef.current = null;
      void executeSendMail(draft);
    }, delaySec * 1000);
    showToast({
      title: `Wird in ${delaySec} Sekunden gesendet`,
      description: `An ${draft.to}`,
      actionLabel: 'Rückgängig',
      onAction: () => {
        if (pendingSendTimerRef.current !== null) {
          window.clearTimeout(pendingSendTimerRef.current);
          pendingSendTimerRef.current = null;
        }
        setComposeDraft(draft);
        setComposeOpen(true);
        setToast(null);
      },
    });
  };

  const handleSaveDraft = (draft: ComposeDraft) => {
    const acc = accountMap.get(draft.accountId) || accounts[0];
    if (!acc) return;
    const fromEmail = draft.fromEmailOverride || acc.email;
    const fromName = draft.fromNameOverride || acc.displayName;
    const draftMsg: MailMessage = {
      id: draft.draftId || `draft-${Date.now()}`,
      accountId: acc.id,
      fromName,
      fromEmail,
      toEmail: draft.to,
      cc: draft.cc || undefined,
      subject: draft.subject,
      preview: draft.body.slice(0, 96).replace(/\n/g, ' ') || 'Entwurf',
      body: draft.body,
      bodyHtml: draft.bodyHtml,
      inReplyTo: draft.inReplyTo,
      references: draft.references,
      receivedAt: new Date().toISOString(),
      folder: 'drafts',
      category: 'relevant',
      smartCategory: 'relevant',
      categoryScore: 100,
      categoryReason: 'Entwurf',
      categorySource: 'manual',
      isRead: true,
      isStarred: false,
      attachments: [],
    };
    setMessages((prev) => [
      draftMsg,
      ...prev.filter((m) => m.id !== draftMsg.id),
    ]);
    setComposeOpen(false);
    showToast({title: 'Als Entwurf gespeichert'});

    // Best-effort server-side Drafts sync via IMAP APPEND
    const draftsBox = acc.mailboxes?.find((m) => m.target === 'drafts')?.path;
    if (draftsBox && !Capacitor.isNativePlatform()) {
      void loadAccountCredentials(acc.id).then((creds) => {
        if (!creds) return;
        return appendServerMessage({
          imapHost: acc.imapHost,
          imapPort: acc.imapPort,
          username: creds.username,
          password: creds.password,
          mailbox: draftsBox,
          flags: ['\\Draft', '\\Seen'],
          fromEmail,
          fromName,
          toEmail: draft.to,
          cc: draft.cc || undefined,
          subject: draft.subject || '(Entwurf)',
          body: draft.body,
          bodyHtml: draft.bodyHtml,
          inReplyTo: draft.inReplyTo,
          references: draft.references,
        });
      });
    }
  };

  const handleQuickReply = async (text: string) => {
    if (!selectedMessage) return;
    const acc = accountMap.get(selectedMessage.accountId) || accounts[0];
    if (!acc) return;
    const replySubject = selectedMessage.subject.startsWith('Re:')
      ? selectedMessage.subject
      : `Re: ${selectedMessage.subject}`;
    const fullBody = appendSignature(text, acc.signature, true);

    const creds = await loadAccountCredentials(acc.id);
    if (creds) {
      showToast({title: 'Sende Antwort…', description: `Über ${acc.smtpHost} (TLS)`});
      const quickThread = buildReplyThreadingHeaders(selectedMessage);
      const sendRes = await sendRealMail({
        smtpHost: acc.smtpHost,
        smtpPort: acc.smtpPort,
        username: creds.username,
        password: creds.password,
        fromEmail: acc.email,
        fromName: acc.displayName,
        toEmail: selectedMessage.fromEmail,
        replyTo: acc.replyTo || undefined,
        subject: replySubject,
        body: fullBody,
        inReplyTo: quickThread.inReplyTo,
        references: quickThread.references,
      });
      if (!sendRes.ok) {
        showToast({
          title: 'Antwort konnte nicht gesendet werden',
          description: sendRes.message,
          tone: 'warning',
        });
        return;
      }
    } else if (IS_BUILT_APP) {
      showToast({
        title: 'Anmeldung erforderlich',
        description: 'Bitte hinterlege unter „Konten“ zuerst deine SMTP-Zugangsdaten.',
        tone: 'warning',
      });
      return;
    }

    const replyMsg: MailMessage = {
      id: `sent-${Date.now()}`,
      accountId: acc.id,
      fromName: acc.displayName,
      fromEmail: acc.email,
      toEmail: selectedMessage.fromEmail,
      subject: replySubject,
      preview: text.slice(0, 96),
      body: fullBody,
      receivedAt: new Date().toISOString(),
      folder: 'sent',
      category: 'relevant',
      smartCategory: 'relevant',
      categoryScore: 100,
      categoryReason: 'Antwort',
      categorySource: 'manual',
      isRead: true,
      isStarred: false,
      isReplyThread: true,
      attachments: [],
    };
    setMessages((prev) => [
      replyMsg,
      ...prev.map((m) =>
        m.id === selectedMessage.id ? {...m, hasReplied: true, needsReply: false} : m
      ),
    ]);
    recordBehaviorAndSuggest(selectedMessage.fromEmail, selectedMessage.fromName, (p) => ({
      ...p,
      repliedCount: p.repliedCount + 1,
    }));
    showToast({
      title: creds ? 'Antwort verschlüsselt gesendet' : 'Antwort gespeichert (Demo)',
      description: `An ${selectedMessage.fromName}`,
    });
  };

  const mapParsedAttachments = (
    msgId: string,
    mailboxPath: string,
    uid: string,
    items: ParsedMailAttachment[] | undefined
  ): Attachment[] =>
    (items || []).map((att) => ({
      id: `${msgId}-att-${att.partIndex}`,
      name: att.name,
      mimeType: att.mimeType,
      sizeLabel: att.sizeLabel,
      sizeBytes: att.sizeBytes,
      partIndex: att.partIndex,
      mailboxPath,
      uid,
      ...(att.contentBase64 ? {downloadBase64: att.contentBase64} : {}),
    }));

  const triggerBlobDownload = (base64: string, filename: string, mimeType: string) => {
    const cleanB64 = base64.replace(/\s+/g, '');
    const binary = atob(cleanB64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], {type: mimeType || 'application/octet-stream'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'anhang';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleLoadFullMessage = async () => {
    if (!selectedMessage || isLoadingFull) return;
    const loc = locateMessage(selectedMessage.id, accounts);
    if (!loc) {
      showToast({
        title: 'Nachricht kann nicht nachgeladen werden',
        description: 'Keine Server-Zuordnung gefunden.',
        tone: 'warning',
      });
      return;
    }
    const creds = await loadAccountCredentials(loc.account.id);
    if (!creds) {
      showToast({
        title: 'Anmeldung erforderlich',
        description: 'Bitte hinterlege unter „Konten“ deine IMAP-Zugangsdaten.',
        tone: 'warning',
      });
      return;
    }
    setIsLoadingFull(true);
    try {
      const res = await fetchFullMessage({
        imapHost: loc.account.imapHost,
        imapPort: loc.account.imapPort,
        username: creds.username,
        password: creds.password,
        mailbox: loc.path,
        uid: loc.uid,
      });
      if (!res.ok || !res.mail) {
        showToast({
          title: 'Vollständiges Laden fehlgeschlagen',
          description: res.message,
          tone: 'warning',
        });
        return;
      }
      const full = res.mail;
      const mappedAtts = mapParsedAttachments(
        selectedMessage.id,
        loc.path,
        loc.uid,
        full.attachments
      );
      if (full.bodyHtml) {
        void saveEncryptedHtmlBatch([{id: selectedMessage.id, html: full.bodyHtml}]).catch(() => {
          showToast({title: 'HTML-Nachricht konnte nicht sicher gespeichert werden'});
        });
        setSelectedHtmlBody({id: selectedMessage.id, html: full.bodyHtml});
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === selectedMessage.id
            ? {
                ...m,
                body: full.body,
                preview: full.body.replace(/\s+/g, ' ').slice(0, 100),
                hasHtmlBody: Boolean(full.bodyHtml || m.hasHtmlBody),
                bodyTruncated: Boolean(full.bodyTruncated),
                rawSizeBytes: full.rawSizeBytes,
                attachments: mappedAtts.length > 0 ? mappedAtts : m.attachments,
              }
            : m
        )
      );
      showToast({
        title: full.bodyTruncated ? 'Größtenteils geladen' : 'Vollständig geladen',
        description:
          mappedAtts.length > 0
            ? `${mappedAtts.length} ${mappedAtts.length === 1 ? 'Anhang' : 'Anhänge'} verfügbar.`
            : undefined,
      });
    } finally {
      setIsLoadingFull(false);
    }
  };

  const handleDownloadAttachment = async (att: Attachment) => {
    if (!selectedMessage || downloadingAttachmentId) return;
    if (att.downloadBase64) {
      triggerBlobDownload(att.downloadBase64, att.name, att.mimeType);
      return;
    }
    const loc = locateMessage(selectedMessage.id, accounts);
    const mailboxPath = att.mailboxPath || loc?.path;
    const uid = att.uid || loc?.uid;
    const acc = loc?.account || accountMap.get(selectedMessage.accountId);
    if (!acc || !mailboxPath || !uid || att.partIndex === undefined) {
      showToast({
        title: 'Anhang nicht verfügbar',
        description: 'Keine Server-Referenz für diesen Anhang gespeichert.',
        tone: 'warning',
      });
      return;
    }
    const creds = await loadAccountCredentials(acc.id);
    if (!creds) {
      showToast({
        title: 'Anmeldung erforderlich',
        description: 'Bitte hinterlege unter „Konten“ deine IMAP-Zugangsdaten.',
        tone: 'warning',
      });
      return;
    }
    setDownloadingAttachmentId(att.id);
    try {
      const res = await fetchFullMessage({
        imapHost: acc.imapHost,
        imapPort: acc.imapPort,
        username: creds.username,
        password: creds.password,
        mailbox: mailboxPath,
        uid,
      });
      if (!res.ok || !res.mail) {
        showToast({
          title: 'Download fehlgeschlagen',
          description: res.message,
          tone: 'warning',
        });
        return;
      }
      const mappedAtts = mapParsedAttachments(
        selectedMessage.id,
        mailboxPath,
        uid,
        res.mail.attachments
      );
      const found =
        mappedAtts.find((item) => item.partIndex === att.partIndex) ||
        mappedAtts.find((item) => item.name === att.name);
      if (!found?.downloadBase64) {
        showToast({
          title: 'Anhang konnte nicht extrahiert werden',
          description: res.mail.bodyTruncated
            ? 'Die Mail überschreitet das Download-Limit.'
            : 'Der Anhang wurde nicht in der Nachricht gefunden.',
          tone: 'warning',
        });
        return;
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === selectedMessage.id
            ? {
                ...m,
                bodyTruncated: Boolean(res.mail?.bodyTruncated),
                rawSizeBytes: res.mail?.rawSizeBytes,
                attachments: mappedAtts,
              }
            : m
        )
      );
      triggerBlobDownload(found.downloadBase64, found.name, found.mimeType);
      showToast({title: 'Anhang heruntergeladen', description: found.name});
    } finally {
      setDownloadingAttachmentId(null);
    }
  };

  const handleServerSearch = async () => {
    const query = searchQuery.trim();
    if (query.length < 2 || serverSearchBusy) return;
    const targets =
      activeAccountId === 'all'
        ? accounts.filter((a) => a.enabled)
        : accounts.filter((a) => a.id === activeAccountId && a.enabled);
    if (targets.length === 0) {
      showToast({
        title: 'Kein aktives Konto',
        description: 'Aktiviere zuerst ein Konto unter „Konten“.',
        tone: 'warning',
      });
      return;
    }

    setServerSearchBusy(true);
    try {
      const existingIds = new Set(messages.map((m) => m.id));
      const newFound: MailMessage[] = [];
      const newHtml: Array<{id: string; html: string}> = [];
      let checkedMailboxes = 0;

      for (const acc of targets) {
        const creds = await loadAccountCredentials(acc.id);
        if (!creds) continue;

        const targetMailbox =
          activeMailboxInfo && activeMailboxInfo.account.id === acc.id
            ? activeMailboxInfo.mailbox
            : getSyncMailboxes(acc.mailboxes).find((m) => m.target === activeFolder) ||
              getSyncMailboxes(acc.mailboxes).find((m) => isInboxPath(m.path)) ||
              {path: 'INBOX', name: 'Posteingang', target: 'inbox' as MailFolder, enabled: true, role: 'inbox' as const};

        checkedMailboxes += 1;
        const res = await searchServerMailbox({
          imapHost: acc.imapHost,
          imapPort: acc.imapPort,
          username: creds.username,
          password: creds.password,
          mailbox: targetMailbox.path,
          query,
          limit: 30,
        });
        if (!res.ok) continue;

        for (const parsed of res.messages) {
          const msgId = messageIdFor(acc.id, targetMailbox.path, parsed.uid);
          if (existingIds.has(msgId)) continue;
          existingIds.add(msgId);
          const toEmail = parsed.toEmail || acc.email;
          const classification = classifyMessage(
            {
              fromEmail: parsed.fromEmail,
              fromName: parsed.fromName,
              toEmail,
              subject: parsed.subject,
              body: parsed.body,
              hasUnsubscribeHeader: parsed.hasUnsubscribeHeader,
            },
            rules,
            settings.sortingSensitivity,
            senderProfiles
          );
          newFound.push({
            id: msgId,
            accountId: acc.id,
            fromName: parsed.fromName,
            fromEmail: parsed.fromEmail,
            toEmail,
            cc: parsed.cc,
            subject: parsed.subject,
            preview: parsed.body.replace(/\s+/g, ' ').slice(0, 100),
            body: parsed.body,
            hasHtmlBody: Boolean(parsed.bodyHtml),
            receivedAt: parsed.receivedAt,
            folder: targetMailbox.target,
            category: classification.category,
            smartCategory: classification.smartCategory,
            categoryScore: classification.score,
            importance: classification.importance,
            urgency: classification.urgency,
            needsReply: classification.needsReply,
            categoryReason: classification.reason,
            scoreFactors: classification.factors,
            categorySource: classification.source,
            isRead: parsed.isRead,
            isStarred: Boolean(parsed.isStarred),
            hasUnsubscribeHeader: parsed.hasUnsubscribeHeader,
            hasExternalImages: parsed.hasExternalImages,
            bodyTruncated: Boolean(parsed.bodyTruncated),
            rawSizeBytes: parsed.rawSizeBytes,
            attachments: mapParsedAttachments(
              msgId,
              targetMailbox.path,
              parsed.uid,
              parsed.attachments
            ),
          });
          if (parsed.bodyHtml) {
            newHtml.push({id: msgId, html: parsed.bodyHtml});
          }
        }
      }

      if (checkedMailboxes === 0) {
        showToast({
          title: 'Keine Zugangsdaten hinterlegt',
          description: 'Melde dich zuerst unter „Konten“ an, um auf dem Server zu suchen.',
          tone: 'warning',
        });
        return;
      }

      if (newHtml.length > 0) {
        void saveEncryptedHtmlBatch(newHtml).catch(() => { showToast({title: 'HTML-Inhalte konnten nicht sicher gespeichert werden'}); });
      }
      if (newFound.length > 0) {
        setMessages((prev) =>
          [...newFound, ...prev].sort(
            (a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt)
          )
        );
        showToast({
          title: `${newFound.length} ${newFound.length === 1 ? 'Treffer' : 'Treffer'} vom Server geladen`,
          description: `Suche: „${query}“`,
        });
      } else {
        showToast({
          title: 'Keine weiteren Treffer auf dem Server',
          description: `Suche: „${query}“`,
        });
      }
    } finally {
      setServerSearchBusy(false);
    }
  };

  const handleRequestNotifications = async () => {
    const nextStatus = await requestAppNotificationPermission();
    setSystemPermissions(nextStatus);
    setNotificationPermission(nextStatus.notifications);
    if (nextStatus.notifications === 'granted') {
      dismissPermissionPrompt();
      showToast({title: 'Push-Benachrichtigungen aktiviert'});
    } else if (nextStatus.notifications === 'denied') {
      dismissPermissionPrompt();
      showToast({
        title: nextStatus.isNativeAndroid
          ? 'Benachrichtigungen unter Android blockiert'
          : 'Benachrichtigungen im Browser blockiert',
        description: nextStatus.isNativeAndroid
          ? 'Aktiviere sie direkt in den App-Einstellungen.'
          : 'Aktiviere sie in den Website-Einstellungen.',
        actionLabel: nextStatus.isNativeAndroid ? 'Einstellungen' : undefined,
        onAction: nextStatus.isNativeAndroid
          ? () => {
              void openSystemNotificationSettings();
            }
          : undefined,
      });
    } else {
      showToast({title: 'In-App-Benachrichtigungen sind aktiv'});
    }
  };

  const handleSendTestNotification = async () => {
    const sent = await dispatchPushNotification(
      'FokusMail · Test-Benachrichtigung',
      'Nur relevante Nachrichten melden — ruhig, schnell und sparsam.'
    );
    showToast({
      title: sent ? 'Push-Benachrichtigung gesendet' : 'Test-Hinweis (In-App)',
      description: sent
        ? 'Überprüfe die Benachrichtigungsleiste.'
        : 'Erlaube Browser-Benachrichtigungen für System-Push.',
    });
  };

  const handleSimulateIncoming = async () => {
    if (import.meta.env.PROD) return;
    setIsSyncing(true);
    window.setTimeout(async () => {
      const template =
        SIMULATED_INCOMING_POOL[simIndexRef.current % SIMULATED_INCOMING_POOL.length];
      simIndexRef.current += 1;

      const classification = classifyMessage(
        {
          fromEmail: template.fromEmail,
          fromName: template.fromName,
          toEmail: template.toEmail,
          subject: template.subject,
          body: template.body,
          hasUnsubscribeHeader: template.hasUnsubscribeHeader,
        },
        rules,
        settings.sortingSensitivity,
        senderProfiles
      );

      let initialFolder: MailFolder = 'inbox';
      if (classification.appliedActions?.targetFolder) {
        initialFolder = classification.appliedActions.targetFolder;
      } else if (classification.appliedActions?.archive) {
        initialFolder = 'archive';
      }

      const newMsg: MailMessage = {
        id: `in-${Date.now()}`,
        accountId: accounts.some((a) => a.id === template.accountId)
          ? template.accountId
          : accounts[0].id,
        fromName: template.fromName,
        fromEmail: template.fromEmail,
        toEmail: template.toEmail,
        subject: template.subject,
        preview: template.body.replace(/\n/g, ' ').slice(0, 98),
        body: template.body,
        receivedAt: new Date().toISOString(),
        folder: initialFolder,
        category: classification.category,
        smartCategory: classification.smartCategory,
        categoryScore: classification.score,
        importance: classification.importance,
        urgency: classification.urgency,
        needsReply: classification.needsReply,
        categoryReason: classification.reason,
        scoreFactors: classification.factors,
        categorySource: classification.source,
        isRead: Boolean(classification.appliedActions?.markRead),
        isStarred: Boolean(classification.appliedActions?.markStarred),
        labels: classification.appliedActions?.label
          ? [classification.appliedActions.label]
          : undefined,
        hasUnsubscribeHeader: template.hasUnsubscribeHeader,
        hasExternalImages: template.hasExternalImages,
        attachments: [],
      };

      const nextMsgs = [newMsg, ...messages];
      reapplyRules(nextMsgs, rules, settings.sortingSensitivity, senderProfiles);
      setIsSyncing(false);

      const catLabel = SMART_CATEGORY_LABELS[newMsg.smartCategory || newMsg.category];
      if (shouldNotifyForCategory(newMsg.category, settings, newMsg.smartCategory)) {
        await dispatchIncomingMailNotification(newMsg, settings.notificationPreview);
      }

      showToast({
        title: `Neu in „${catLabel}“`,
        description: `${newMsg.fromName} — ${newMsg.subject}`,
        actionLabel: 'Öffnen',
        onAction: () => {
          setSection('mail');
          setActiveFolder(newMsg.folder);
          setActiveView(newMsg.category);
          setSelectedMailId(newMsg.id);
          setMessages((prev) =>
            prev.map((m) => (m.id === newMsg.id ? {...m, isRead: true} : m))
          );
          setToast(null);
        },
      });
    }, 360);
  };

  // Rules & learning handlers
  const handleAddRule = (input: Omit<SortingRule, 'id' | 'createdAt' | 'hitCount'>) => {
    const rule: SortingRule = {
      ...input,
      id: `rule-${Date.now()}`,
      createdAt: new Date().toISOString(),
      hitCount: 0,
    };
    const nextRules = normalizeLegacyRules([rule, ...rules]);
    reapplyRules(messages, nextRules, settings.sortingSensitivity, senderProfiles, true);
    const folder = rule.actions?.serverFolder;
    if (folder) {
      // Keep the target folder synchronized, so the filed mails stay visible in the app.
      setAccounts((prev) =>
        prev.map((a) =>
          a.mailboxes?.some((b) => b.path === folder && !b.enabled)
            ? {...a, mailboxes: a.mailboxes.map((b) => (b.path === folder ? {...b, enabled: true} : b))}
            : a
        )
      );
    }
    showToast({title: 'Sortierregel gespeichert & angewendet'});
  };

  const handleSetRuleFolder = (id: string, path: string) => {
    if (!accounts.some((a) => a.mailboxes?.some((box) => box.role === 'other' && box.path === path))) return;
    const nextRules = rules.map((rule) => rule.id === id
      ? {...rule, legacyInvoiceFolder: undefined, actions: {...rule.actions, targetFolder: undefined, serverFolder: path}}
      : rule);
    setRules(nextRules);
    setAccounts((prev) => prev.map((a) => a.mailboxes?.some((b) => b.path === path && !b.enabled)
      ? {...a, mailboxes: a.mailboxes.map((b) => b.path === path ? {...b, enabled: true} : b)} : a));
    showToast({title: 'Serverordner gespeichert', description: 'Gilt für neue Mails. Für vorhandene Mails Regeln erneut anwenden.'});
  };

  const handleToggleRule = (id: string) => {
    const nextRules = rules.map((r) =>
      r.id === id ? {...r, enabled: !(r.enabled ?? true)} : r
    );
    reapplyRules(messages, nextRules, settings.sortingSensitivity, senderProfiles);
  };

  const handleDeleteRule = (id: string) => {
    const nextRules = rules.filter((r) => r.id !== id);
    reapplyRules(messages, nextRules, settings.sortingSensitivity, senderProfiles);
    showToast({title: 'Regel entfernt'});
  };

  const handleApplyAllRules = () => {
    reapplyRules(messages, rules, settings.sortingSensitivity, senderProfiles, true);
    showToast({
      title: 'Alle Regeln neu ausgeführt',
      description: 'Kategorien, Trefferzähler und Ordner wurden aktualisiert.',
    });
  };

  /** "Aufräumen": mails of senders the user moved follow, then all rules run. */
  const handleApplyFilters = () => {
    const previousMessages = messages;
    const previousRules = rules;
    const learned = deriveSenderRules(messages, rules);
    const res = applyRulesToMessages(
      messages,
      learned.rules,
      settings.sortingSensitivity,
      senderProfiles,
      {applyFolderActions: true, accounts}
    );
    const moved = countMovedMessages(previousMessages, res.messages);
    setMessages(res.messages);
    setRules(res.rules);
    setSelectedMailId(null);
    showToast({
      title: moved > 0 ? `${moved} Nachrichten verschoben` : 'Alles ist schon einsortiert',
      description:
        learned.conflicts > 0
          ? 'Absender mit Mails in beiden Reitern wurden ausgelassen.'
          : learned.added > 0
            ? `${learned.added} neue Absender-Regel(n) gespeichert.`
            : undefined,
      ...(moved > 0 || learned.added > 0
        ? {
            actionLabel: 'Rückgängig',
            onAction: () => {
              setMessages(previousMessages);
              setRules(previousRules);
              setToast(null);
            },
          }
        : {}),
    });
  };

  const handleAcceptSuggestion = (id: string) => {
    const sug = suggestions.find((s) => s.id === id);
    if (!sug) return;
    const map: Record<LearningSuggestion['suggestedAction'], SenderDisposition> = {
      always_archive: 'archive',
      always_newsletter: 'newsletter',
      always_relevant: 'relevant',
      mark_vip: 'vip',
      block_spam: 'blocked',
    };
    handleSetSenderDisposition(sug.senderEmail, sug.senderName, map[sug.suggestedAction]);
    setSuggestions((prev) => prev.filter((s) => s.id !== id));
  };

  const handleDismissSuggestion = (id: string) => {
    setSuggestions((prev) => prev.filter((s) => s.id !== id));
  };

  const syncAccounts = async (
    targetAccounts: MailAccount[],
    options?: {
      forceFull?: boolean;
      refreshOnly?: boolean;
      includeOtherFolder?: boolean;
      folderOnly?: MailFolder;
      mailboxPath?: string;
      loadMore?: boolean;
      label?: string;
      silent?: boolean;
    }
  ) => {
    if (syncInFlightRef.current) return;

    const enabled = targetAccounts.filter((a) => a.enabled);
    const syncTargets: Array<{acc: MailAccount; username: string; password: string}> = [];
    for (const acc of enabled) {
      const creds = await loadAccountCredentials(acc.id);
      if (creds) {
        syncTargets.push({acc, username: creds.username, password: creds.password});
      }
    }

    if (syncTargets.length === 0) {
      if (options?.silent) return;
      if (IS_BUILT_APP) {
        showToast({
          title: accounts.length === 0 ? 'Kein E-Mail-Konto eingerichtet' : 'Keine Zugangsdaten gespeichert',
          description: 'Füge unter „Konten“ ein Postfach hinzu und aktiviere die sichere Speicherung.',
          actionLabel: 'Konten öffnen',
          onAction: () => setSection('accounts'),
        });
      } else {
        await handleSimulateIncoming();
      }
      return;
    }

    // Push pending local changes first so two-way reconciliation compares against fresh server state.
    if (!options?.loadMore) {
      await flushServerSync();
      if (syncInFlightRef.current) return;
    }

    const scopeLabel = options?.label?.trim() || 'Posteingang';
    syncInFlightRef.current = true;
    lastAutoSyncAtRef.current = Date.now();
    setIsSyncing(true);
    setSyncProgress({loaded: 0, mailboxName: options?.label});

    let workingMessages = [...messagesRef.current];
    const existingIds = new Set(workingMessages.map((m) => m.id));
    const allNewMsgs: MailMessage[] = [];
    const notificationCandidates: IncomingNotificationCandidate[] = [];
    let firstError = '';
    let syncedCount = 0;
    let totalInboxKnown = 0;
    let hasTotalKnown = false;
    let matchedMailboxes = 0;
    let totalFlagUpdated = 0;
    let totalFlagRemoved = 0;

    const dataSaver = detectMobileDataSaver(settings.powerSaver);

    try {
      for (const {acc, username, password} of syncTargets) {
        const accountLabel = syncTargets.length > 1 ? acc.displayName : undefined;
        const depth = acc.syncDepth ?? 'smart';
        const orderedMailboxes = orderMailboxesForSync(
          getSyncMailboxes(acc.mailboxes),
          activeFolder
        );
        const sorting = getEffectiveServerSorting(acc.serverSorting);
        const mailboxesToSync = options?.refreshOnly
          ? selectRefreshMailboxes(
              options.mailboxPath ? (acc.mailboxes ?? orderedMailboxes) : orderedMailboxes,
              options.folderOnly, options.mailboxPath,
              options.includeOtherFolder && sorting.moveOtherToFolder ? sorting.otherFolderPath : undefined
            )
          : options?.mailboxPath
            ? orderedMailboxes.filter((m) => m.path === options.mailboxPath)
            : options?.folderOnly
              ? orderedMailboxes.filter((m) => m.target === options.folderOnly)
              : orderedMailboxes;
        matchedMailboxes += mailboxesToSync.length;
        let accountSynced = false;
        let authFailed = false;

        for (const mailbox of mailboxesToSync) {
          if (authFailed) break;

          const isInboxBox = isInboxPath(mailbox.path);
          const budget = getMailboxSyncBudget(mailbox.role, depth, {dataSaver});
          const isOutgoing = mailbox.target === 'sent' || mailbox.target === 'drafts';
          const prevMeta = acc.mailboxSyncMeta?.[mailbox.path];
          const cachedUids = extractMailboxUids(workingMessages, acc.id, mailbox.path, 500);
          let localMailboxCount = 0;
          let baselineHighestUid = prevMeta?.highestUid;
          let cachedHighestUid: number | undefined;
          let baselineNewestAtMs: number | undefined;
          for (const m of workingMessages) {
            if (!messageBelongsToMailbox(m.id, acc.id, mailbox.path)) continue;
            localMailboxCount += 1;
            const uidNum = parseMailboxUid(m.id, acc.id, mailbox.path);
            if (uidNum !== undefined && (cachedHighestUid === undefined || uidNum > cachedHighestUid)) cachedHighestUid = uidNum;
            if (uidNum !== undefined && (baselineHighestUid === undefined || uidNum > baselineHighestUid)) {
              baselineHighestUid = uidNum;
            }
            const ts = Date.parse(m.receivedAt);
            if (Number.isFinite(ts) && (baselineNewestAtMs === undefined || ts > baselineNewestAtMs)) {
              baselineNewestAtMs = ts;
            }
          }
          if (baselineNewestAtMs === undefined) {
            const fallbackTs = Date.parse(prevMeta?.lastSyncedAt || acc.lastSyncedAt || '');
            if (Number.isFinite(fallbackTs)) baselineNewestAtMs = fallbackTs;
          }
          const isInitialEmpty = localMailboxCount === 0;
          const hasMailboxBaseline = !isInitialEmpty || prevMeta?.highestUid !== undefined;
          let seenHighestUid = baselineHighestUid;
          let mailboxUidValidity = prevMeta?.uidValidity;
          let uidNamespaceChanged = false;
          let verifiedUidValidity: string | undefined;

          if (options?.loadMore && prevMeta && !prevMeta.hasMoreOnServer) {
            continue;
          }

          // Two-way sync: reconcile read/star/keyword flags & removed UIDs for already loaded mails
          // (read-only EXAMINE + UID FETCH FLAGS, zero bodies transferred, pending local edits protected).
          if (!options?.loadMore && !authFailed) {
            const flagRes = await syncMailboxFlags({
              imapHost: acc.imapHost,
              imapPort: acc.imapPort,
              username,
              password,
              mailbox: mailbox.path,
              uids: cachedUids,
            });
            if (flagRes.ok && flagRes.complete) {
              verifiedUidValidity = flagRes.uidValidity;
              mailboxUidValidity = flagRes.uidValidity ?? mailboxUidValidity;
              if (prevMeta?.uidValidity && flagRes.uidValidity && prevMeta.uidValidity !== flagRes.uidValidity) {
                uidNamespaceChanged = true;
                seenHighestUid = undefined;
                localMailboxCount = 0;
                const reset = resetMailboxUidNamespace({
                  messages: workingMessages,
                  state: serverSyncRef.current,
                  accountId: acc.id,
                  mailboxPath: mailbox.path,
                });
                for (const [oldId, newId] of Object.entries(reset.rekeyed)) {
                  const message = workingMessages.find((item) => item.id === oldId);
                  if (message?.hasHtmlBody) {
                    void loadEncryptedHtml(oldId).then((html) => {
                      if (html) void saveEncryptedHtmlBatch([{id: newId, html}]).catch(() => { showToast({title: 'HTML-Inhalte konnten nicht sicher gespeichert werden'}); });
                    });
                  }
                }
                workingMessages = reset.messages;
                for (const id of reset.staleIds) existingIds.delete(id);
                const staleIdSet = new Set(reset.staleIds);
                setSelectedMailId((cur) => (cur && staleIdSet.has(cur) ? null : cur));
                persistServerSync(reset.state);
                setMessages(workingMessages);
              } else if (cachedUids.length > 0) {
              const rec = reconcileServerFlags({
                messages: workingMessages,
                state: serverSyncRef.current,
                account: acc,
                mailboxPath: mailbox.path,
                checkedUids: cachedUids,
                serverStates: flagRes.states,
                removeMissing: true,
              });
              if (rec.updatedCount > 0 || rec.removedCount > 0 || rec.state !== serverSyncRef.current) {
                workingMessages = rec.messages;
                if (rec.removedIds.length > 0) {
                  for (const id of rec.removedIds) existingIds.delete(id);
                  localMailboxCount = Math.max(0, localMailboxCount - rec.removedCount);
                  const removedSet = new Set(rec.removedIds);
                  setSelectedMailId((cur) => (cur && removedSet.has(cur) ? null : cur));
                }
                setMessages(workingMessages);
                persistServerSync(rec.state);
                totalFlagUpdated += rec.updatedCount;
                totalFlagRemoved += rec.removedCount;
              }
              }
            } else if (!flagRes.ok && flagRes.status === 'auth_failed') {
              authFailed = true;
              firstError = firstError || `${acc.displayName}: ${flagRes.message}`;
              setAccounts((prev) =>
                prev.map((a) => (a.id === acc.id ? {...a, authStatus: 'failed'} : a))
              );
              break;
            }
          }

          // When excluding already-cached UIDs on refresh, always start at offset 0 of the
          // missing/new UIDs so zero already-downloaded email bodies are transferred over mobile data.
          const useDelta = Capacitor.isNativePlatform() && Boolean(options?.silent || options?.refreshOnly) && !options?.loadMore && !options?.forceFull && !uidNamespaceChanged && !isInitialEmpty && cachedHighestUid !== undefined && Boolean(verifiedUidValidity && verifiedUidValidity === prevMeta?.uidValidity);
          if (useDelta) seenHighestUid = cachedHighestUid;
          const useExcludeUids = !useDelta && !uidNamespaceChanged && !options?.loadMore && !options?.forceFull && cachedUids.length > 0;
          const startOffset = options?.loadMore
            ? Math.max(prevMeta?.nextOffset ?? 0, localMailboxCount)
            : 0;
          const stopAfterOffset = options?.loadMore
            ? startOffset + budget.loadMoreStep
            : budget.initialLimit;
          let offset = startOffset;
          let mailboxTotal: number | undefined = prevMeta?.serverTotal;
          let lastServerHasMore = false;
          let maxFetchedOffset = prevMeta?.nextOffset ?? 0;

          while (offset < stopAfterOffset) {
            const batchLimit = Math.min(budget.batchSize, stopAfterOffset - offset);
            const res = await fetchRealInbox({
              imapHost: acc.imapHost,
              imapPort: acc.imapPort,
              username,
              password,
              limit: batchLimit,
              offset: useExcludeUids || useDelta ? 0 : offset,
              mailbox: mailbox.path,
              bodyBytes: budget.bodyBytes,
              excludeUids: useExcludeUids ? cachedUids : undefined,
              afterUid: useDelta ? seenHighestUid : undefined,
              expectedUidValidity: useDelta ? verifiedUidValidity : undefined,
            });

            if (!res.ok) {
              const where = isInboxBox ? '' : ` (${mailbox.name})`;
              firstError = firstError || `${acc.displayName}${where}: ${res.message}`;
              if (res.status === 'auth_failed') {
                authFailed = true;
                setAccounts((prev) =>
                  prev.map((a) => (a.id === acc.id ? {...a, authStatus: 'failed'} : a))
                );
              }
              break;
            }

            if (!accountSynced) {
              accountSynced = true;
              syncedCount += 1;
            }

            mailboxUidValidity = res.uidValidity ?? mailboxUidValidity;
            const serverTotal = res.totalUids ?? res.inboxTotal;
            if (typeof serverTotal === 'number' && Number.isFinite(serverTotal)) {
              mailboxTotal = serverTotal;
            }

            setAccounts((prev) =>
              prev.map((a) =>
                a.id === acc.id
                  ? {
                      ...a,
                      authStatus: 'verified',
                      lastSyncedAt: new Date().toISOString(),
                      inboxTotal: isInboxBox ? (res.inboxTotal ?? serverTotal ?? a.inboxTotal) : a.inboxTotal,
                    }
                  : a
              )
            );

            const batchNewMsgs: MailMessage[] = [];
            const batchHtmlEntries: Array<{id: string; html: string}> = [];
            const replacedLocalIds = new Set<string>();
            for (const parsed of res.messages) {
              const msgId = messageIdFor(acc.id, mailbox.path, parsed.uid);
              if (existingIds.has(msgId)) continue;
              existingIds.add(msgId);
              localMailboxCount += 1;

              const toEmail = parsed.toEmail || acc.email;
              let nextMessage: MailMessage;

              if (isOutgoing) {
                // Sent / drafts: no inbox sorting, always shown as read
                if (mailbox.target === 'sent') {
                  const duplicateId = findLocalSentDuplicate(workingMessages, {
                    accountId: acc.id,
                    subject: parsed.subject,
                    toEmail,
                    receivedAt: parsed.receivedAt,
                  });
                  if (duplicateId) replacedLocalIds.add(duplicateId);
                }
                nextMessage = {
                  id: msgId,
                  accountId: acc.id,
                  fromName: parsed.fromName,
                  fromEmail: parsed.fromEmail,
                  toEmail,
                  cc: parsed.cc,
                  subject: parsed.subject,
                  preview: parsed.body.replace(/\s+/g, ' ').slice(0, 100),
                  body: parsed.body,
                  hasHtmlBody: Boolean(parsed.bodyHtml),
                  receivedAt: parsed.receivedAt,
                  folder: mailbox.target,
                  category: 'relevant',
                  smartCategory: 'relevant',
                  categoryScore: 100,
                  categoryReason: mailbox.target === 'drafts' ? 'Entwurf' : 'Gesendet',
                  categorySource: 'manual',
                  isRead: true,
                  isStarred: false,
                  hasUnsubscribeHeader: parsed.hasUnsubscribeHeader,
                  hasExternalImages: parsed.hasExternalImages,
                  bodyTruncated: Boolean(parsed.bodyTruncated),
                  rawSizeBytes: parsed.rawSizeBytes,
                  attachments: mapParsedAttachments(
                    msgId,
                    mailbox.path,
                    parsed.uid,
                    parsed.attachments
                  ),
                };
              } else {
                const classification = classifyMessage(
                  {
                    fromEmail: parsed.fromEmail,
                    fromName: parsed.fromName,
                    toEmail,
                    subject: parsed.subject,
                    body: parsed.body,
                    hasUnsubscribeHeader: parsed.hasUnsubscribeHeader,
                  },
                  rules,
                  settings.sortingSensitivity,
                  senderProfiles
                );

                const effectiveSorting = getEffectiveServerSorting(acc.serverSorting);
                const fromOtherServerFolder = matchesOtherFolder(mailbox.path, effectiveSorting);
                const serverCategory = detectCategoryFromKeywords(
                  parsed.keywords,
                  effectiveSorting.keywordMode
                );

                // Rules may only move mail that arrives in the inbox; other folders keep their place
                let initialFolder: MailFolder = fromOtherServerFolder ? 'inbox' : mailbox.target;
                const ownFolder =
                  !fromOtherServerFolder && mailbox.target === 'inbox'
                    ? serverFolderFor(acc, classification.appliedActions?.serverFolder)
                    : null;
                if (ownFolder) {
                  initialFolder = ownFolder.folder;
                } else if (!fromOtherServerFolder && mailbox.target === 'inbox') {
                  if (classification.appliedActions?.targetFolder) {
                    initialFolder = classification.appliedActions.targetFolder;
                  } else if (classification.appliedActions?.archive) {
                    initialFolder = 'archive';
                  }
                }

                const resolvedCategory = fromOtherServerFolder
                  ? 'other'
                  : (serverCategory ?? classification.category);
                const resolvedSource =
                  fromOtherServerFolder || serverCategory !== null
                    ? 'manual'
                    : classification.source;
                const resolvedReason = fromOtherServerFolder
                  ? `Server-Ordner „${mailbox.name}“`
                  : serverCategory !== null
                    ? effectiveSorting.keywordMode === 'thunderbird'
                      ? 'Vom Server übernommen (Thunderbird-Tag)'
                      : 'Vom Server übernommen (IMAP-Keyword)'
                    : classification.reason;

                nextMessage = {
                  id: msgId,
                  accountId: acc.id,
                  ...(ownFolder ? {moveTo: ownFolder} : {}),
                  fromName: parsed.fromName,
                  fromEmail: parsed.fromEmail,
                  toEmail,
                  cc: parsed.cc,
                  subject: parsed.subject,
                  preview: parsed.body.replace(/\s+/g, ' ').slice(0, 100),
                  body: parsed.body,
                  hasHtmlBody: Boolean(parsed.bodyHtml),
                  receivedAt: parsed.receivedAt,
                  folder: initialFolder,
                  category: resolvedCategory,
                  smartCategory:
                    resolvedCategory === 'other' && classification.category === 'relevant'
                      ? 'other'
                      : classification.smartCategory,
                  categoryScore: classification.score,
                  importance: classification.importance,
                  urgency: classification.urgency,
                  needsReply: classification.needsReply,
                  categoryReason: resolvedReason,
                  scoreFactors: classification.factors,
                  categorySource: resolvedSource,
                  isRead:
                    parsed.isRead ||
                    Boolean(classification.appliedActions?.markRead) ||
                    mailbox.target === 'trash' ||
                    mailbox.target === 'spam',
                  isStarred:
                    Boolean(parsed.isStarred) || Boolean(classification.appliedActions?.markStarred),
                  labels: classification.appliedActions?.label
                    ? [classification.appliedActions.label]
                    : undefined,
                  ...(parsed.keywords && parsed.keywords.length > 0
                    ? {serverKeywords: parsed.keywords}
                    : {}),
                  hasUnsubscribeHeader: parsed.hasUnsubscribeHeader,
                  hasExternalImages: parsed.hasExternalImages,
                  bodyTruncated: Boolean(parsed.bodyTruncated),
                  rawSizeBytes: parsed.rawSizeBytes,
                  attachments: mapParsedAttachments(
                    msgId,
                    mailbox.path,
                    parsed.uid,
                    parsed.attachments
                  ),
                };
              }

              batchNewMsgs.push(nextMessage);
              if (parsed.bodyHtml) {
                batchHtmlEntries.push({id: msgId, html: parsed.bodyHtml});
              }
            }

            if (batchHtmlEntries.length > 0) {
              void saveEncryptedHtmlBatch(batchHtmlEntries).catch(() => { showToast({title: 'HTML-Inhalte konnten nicht sicher gespeichert werden'}); });
            }

            if (batchNewMsgs.length > 0 || replacedLocalIds.size > 0) {
              allNewMsgs.push(...batchNewMsgs);
              for (const m of batchNewMsgs) {
                const uidNum = parseMailboxUid(m.id, acc.id, mailbox.path);
                if (uidNum !== undefined && (seenHighestUid === undefined || uidNum > seenHighestUid)) {
                  seenHighestUid = uidNum;
                }
                if (isInboxBox && !options?.loadMore) {
                  notificationCandidates.push({
                    message: m,
                    mailboxPath: mailbox.path,
                    hasBaseline: hasMailboxBaseline,
                    baselineHighestUid,
                    baselineNewestAtMs,
                  });
                }
              }
              workingMessages = [
                ...batchNewMsgs,
                ...workingMessages.filter((m) => !replacedLocalIds.has(m.id)),
              ].sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
              // Stream newly classified messages immediately without O(N^2) rule recompute per batch
              setMessages(workingMessages);
            }

            const fetchedUpTo = offset + res.messages.length;
            lastServerHasMore = Boolean(res.hasMore);
            if (fetchedUpTo > maxFetchedOffset) {
              maxFetchedOffset = fetchedUpTo;
            }
            setSyncProgress({
              loaded:
                mailboxTotal !== undefined
                  ? Math.min(mailboxTotal, fetchedUpTo)
                  : fetchedUpTo,
              total: mailboxTotal,
              accountName: accountLabel,
              mailboxName: isInboxBox ? undefined : mailbox.name,
            });

            let oldestBatchTimestampMs: number | undefined;
            for (const m of res.messages) {
              const ts = Date.parse(m.receivedAt);
              if (Number.isFinite(ts) && (oldestBatchTimestampMs === undefined || ts < oldestBatchTimestampMs)) {
                oldestBatchTimestampMs = ts;
              }
            }

            const shouldStop = useDelta
              ? res.messages.length === 0 || !res.hasMore || fetchedUpTo >= stopAfterOffset
              : options?.loadMore
              ? res.messages.length === 0 || !res.hasMore || fetchedUpTo >= stopAfterOffset
              : shouldStopMailboxSync({
                  forceFull: Boolean(options?.forceFull),
                  isInitialEmpty,
                  batchNewCount: batchNewMsgs.length,
                  batchSize: res.messages.length,
                  fetchedUpTo,
                  hasMore: Boolean(res.hasMore),
                  budget,
                  oldestBatchTimestampMs,
                });

            if (useExcludeUids) {
              for (const m of batchNewMsgs) {
                const uidMatch = /[~-](\d+)$/.exec(m.id);
                if (uidMatch) cachedUids.unshift(uidMatch[1]);
              }
              if (cachedUids.length > 500) cachedUids.length = 500;
            }

            if (shouldStop || (useDelta && seenHighestUid === undefined)) break;
            if (!useExcludeUids && !useDelta && (res.nextOffset === undefined || res.nextOffset <= offset)) break;
            offset = useExcludeUids || useDelta ? fetchedUpTo : (res.nextOffset ?? fetchedUpTo);
          }

          if (mailboxTotal !== undefined) {
            const hasMoreOnServer =
              mailboxTotal > localMailboxCount &&
              (useDelta || lastServerHasMore || maxFetchedOffset < mailboxTotal);
            const metaNextOffset = Math.min(mailboxTotal, Math.max(maxFetchedOffset, localMailboxCount));
            setAccounts((prev) =>
              prev.map((a) =>
                a.id === acc.id
                  ? {
                      ...a,
                      mailboxSyncMeta: {
                        ...(a.mailboxSyncMeta || {}),
                        [mailbox.path]: {
                          serverTotal: mailboxTotal!,
                          loadedCount: localMailboxCount,
                          hasMoreOnServer,
                          nextOffset: metaNextOffset,
                          lastSyncedAt: new Date().toISOString(),
                          highestUid: seenHighestUid,
                          uidValidity: mailboxUidValidity,
                        },
                      },
                    }
                  : a
              )
            );
          }

          if (isInboxBox && mailboxTotal !== undefined) {
            hasTotalKnown = true;
            totalInboxKnown += mailboxTotal;
          }
        }
      }

      if (workingMessages.length > 0) {
        // Always re-apply saved sender filters & rules on refresh (even if no new mail arrived)
        reapplyRules(
          workingMessages,
          rules,
          settings.sortingSensitivity,
          senderProfiles
        );
      }
      if (notificationCandidates.length > 0) {
        const newlyArrived = selectIncomingForNotification(
          notificationCandidates,
          settings,
          notifiedIdsRef.current,
          {loadMore: options?.loadMore}
        );
        if (newlyArrived.length > 0) {
          for (const m of newlyArrived) {
            if (await dispatchIncomingMailNotification(m, settings.notificationPreview)) {
              notifiedIdsRef.current.add(m.id);
            }
          }
        }

        // Loop-safe out-of-office / vacation auto-replies (only for genuinely newly arrived inbox mails)
        if (!options?.loadMore) {
          const knownSenders = new Set(senderProfiles.map((p) => p.email.toLowerCase()));
          const strictlyNewCandidates = selectIncomingForNotification(
            notificationCandidates,
            {...settings, notificationScope: 'all', quietHoursEnabled: false},
            new Set(),
            {loadMore: options?.loadMore}
          );
          for (const incoming of strictlyNewCandidates) {
            const targetInfo = syncTargets.find((t) => t.acc.id === incoming.accountId);
            if (!targetInfo) continue;
            const liveAcc = accountsRef.current.find((a) => a.id === incoming.accountId) ?? targetInfo.acc;
            if (!shouldSendVacationReply(incoming, liveAcc, knownSenders)) continue;
            const reply = buildVacationReply(incoming, liveAcc);
            const autoRes = await sendRealMail({
              smtpHost: liveAcc.smtpHost,
              smtpPort: liveAcc.smtpPort,
              username: targetInfo.username,
              password: targetInfo.password,
              fromEmail: liveAcc.email,
              fromName: liveAcc.displayName,
              toEmail: reply.toEmail,
              replyTo: liveAcc.replyTo || undefined,
              autoSubmitted: true,
              subject: reply.subject,
              body: reply.body,
            });
            if (autoRes.ok && liveAcc.vacation) {
              const senderKey = incoming.fromEmail.trim().toLowerCase();
              const nextReplied = Array.from(
                new Set([...(liveAcc.vacation.repliedSenders ?? []), senderKey])
              );
              setAccounts((prev) =>
                prev.map((a) =>
                  a.id === liveAcc.id && a.vacation
                    ? {...a, vacation: {...a.vacation, repliedSenders: nextReplied}}
                    : a
                )
              );
            }
          }
        }
      }
    } finally {
      syncInFlightRef.current = false;
      setSyncProgress(null);
      setIsSyncing(false);
      if (pullWrapRef.current) {
        pullWrapRef.current.style.transition =
          'height 220ms cubic-bezier(0.2, 0, 0, 1), opacity 180ms ease';
        pullWrapRef.current.style.height = '0px';
        pullWrapRef.current.style.opacity = '0';
      }
      if (pullPillRef.current) {
        pullPillRef.current.dataset.ready = '0';
        pullPillRef.current.style.transform = '';
      }
      if (pullIconRef.current) {
        pullIconRef.current.style.transform = '';
      }
    }

    const totalServerChanges = totalFlagUpdated + totalFlagRemoved;
    const changesSummary =
      totalServerChanges > 0
        ? [
            totalFlagUpdated > 0 ? `${totalFlagUpdated} aktualisiert` : '',
            totalFlagRemoved > 0 ? `${totalFlagRemoved} entfernt` : '',
          ]
            .filter(Boolean)
            .join(', ')
        : '';

    if (matchedMailboxes === 0 && (options?.folderOnly || options?.mailboxPath)) {
      if (!options?.silent) {
        showToast({
          title: `${scopeLabel} wird nicht synchronisiert`,
          description: 'Aktiviere diesen Ordner unter „Konten → Ordner“, um ihn abzurufen.',
          tone: 'info',
        });
      }
    } else if (syncedCount === 0 && firstError) {
      if (!options?.silent) {
        showToast({
          title: 'Synchronisierung fehlgeschlagen',
          description: firstError,
          tone: 'warning',
        });
      }
    } else if (allNewMsgs.length > 0) {
      showToast({
        title: options?.loadMore
          ? `${allNewMsgs.length} ältere ${allNewMsgs.length === 1 ? 'E-Mail' : 'E-Mails'} geladen`
          : changesSummary
            ? `${allNewMsgs.length} neue ${allNewMsgs.length === 1 ? 'E-Mail' : 'E-Mails'} · ${changesSummary}`
            : `${allNewMsgs.length} neue ${allNewMsgs.length === 1 ? 'E-Mail' : 'E-Mails'} abgerufen`,
        description:
          firstError ||
          (options?.mailboxPath || (options?.folderOnly && options.folderOnly !== 'inbox')
            ? `${scopeLabel} über TLS 1.2+ synchronisiert.`
            : hasTotalKnown
              ? `Synchronisiert (${totalInboxKnown} im Posteingang · TLS 1.2+).`
              : 'Verschlüsselt über TLS 1.2+ synchronisiert.'),
      });
    } else if (totalServerChanges > 0) {
      showToast({
        title: `${changesSummary} (Server-Abgleich)`,
        description: firstError || `${scopeLabel} in beide Richtungen abgeglichen.`,
      });
    } else if (!options?.silent) {
      showToast({
        title:
          options?.mailboxPath || (options?.folderOnly && options.folderOnly !== 'inbox')
            ? `${scopeLabel} ist aktuell`
            : hasTotalKnown
              ? `Vollständiger Posteingang ist aktuell (${totalInboxKnown})`
              : 'Posteingang ist aktuell',
        description: firstError || 'Keine neuen Nachrichten vorhanden.',
      });
    }
  };

  syncAccountsRef.current = syncAccounts;

  // Automatic quiet inbox fetch + two-way sync on app open and when returning to the foreground.
  useEffect(() => {
    if (!vaultReady) return;
    const triggerAutoSync = () => {
      if (
        !shouldAutoSyncOnOpen({
          vaultReady,
          enabledAccountCount: accountsRef.current.filter((a) => a.enabled).length,
          isSyncing: syncInFlightRef.current,
          online: typeof navigator === 'undefined' ? true : navigator.onLine,
          lastAutoSyncAtMs: lastAutoSyncAtRef.current,
        })
      ) {
        return;
      }
      void syncAccountsRef.current?.(accountsRef.current, {
        folderOnly: 'inbox',
        label: 'Posteingang',
        silent: true,
      });
    };

    let timer: number | undefined;
    if (!autoSyncStartedRef.current) {
      autoSyncStartedRef.current = true;
      timer = window.setTimeout(triggerAutoSync, 350);
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerAutoSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [vaultReady]);

  // Android native JobScheduler background sync + Web/Desktop open-app interval polling.
  useEffect(() => {
    if (!vaultReady) return;
    const enabled = Boolean(settings.backgroundSyncEnabled);
    const intervalMinutes = settings.backgroundSyncMinutes ?? 15;

    if (Capacitor.isNativePlatform()) {
      let cancelled = false;
      void (async () => {
        const credsList: Array<{
          id: string;
          displayName: string;
          host: string;
          port: number;
          username: string;
          password: string;
          keywordMode: 'fokusmail' | 'thunderbird' | 'off';
        }> = [];
        if (enabled && settings.notificationScope !== 'off') {
          for (const acc of accounts) {
            if (!acc.enabled) continue;
            const creds = await loadAccountCredentials(acc.id);
            if (!creds) continue;
            credsList.push({
              id: acc.id,
              displayName: acc.displayName,
              host: acc.imapHost,
              port: acc.imapPort,
              username: creds.username,
              password: creds.password,
              keywordMode: getEffectiveServerSorting(acc.serverSorting).keywordMode,
            });
          }
        }
        if (cancelled) return;
        await configureBackgroundSync({
          enabled: enabled && credsList.length > 0,
          intervalMinutes,
          showPreview: settings.notificationPreview,
          notificationScope: settings.notificationScope,
          classificationPolicy: JSON.stringify({
            sensitivity: settings.sortingSensitivity,
            rules: rules.map(({enabled, matchType, pattern, targetCategory, matchMode, conditions, actions}) =>
              ({enabled, matchType, pattern, targetCategory, matchMode, conditions, actions})),
            senderProfiles: senderProfiles.map(({email, disposition, isVip, repliedCount, deletedUnreadCount, archivedCount}) =>
              ({email, disposition, isVip, repliedCount, deletedUnreadCount, archivedCount})),
          }),
          quietHoursEnabled: settings.quietHoursEnabled,
          quietHoursStart: settings.quietHoursStart,
          quietHoursEnd: settings.quietHoursEnd,
          accounts: credsList,
        });
      })();
      // Continue running the classified foreground interval on Android too.
      if (!enabled) return () => { cancelled = true; };
      const timer = window.setInterval(() => {
        if (document.visibilityState !== 'visible' || syncInFlightRef.current || !navigator.onLine) return;
        void syncAccountsRef.current?.(accountsRef.current, {folderOnly: 'inbox', label: 'Posteingang', silent: true});
      }, intervalMinutes * 60_000);
      return () => { cancelled = true; window.clearInterval(timer); };
    }

    if (!enabled) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (
        !shouldAutoSyncOnOpen({
          vaultReady,
          enabledAccountCount: accountsRef.current.filter((a) => a.enabled).length,
          isSyncing: syncInFlightRef.current,
          online: typeof navigator === 'undefined' ? true : navigator.onLine,
          lastAutoSyncAtMs: lastAutoSyncAtRef.current,
          minIntervalMs: Math.max(60_000, intervalMinutes * 60_000 - 5_000),
        })
      ) {
        return;
      }
      void syncAccountsRef.current?.(accountsRef.current, {
        folderOnly: 'inbox',
        label: 'Posteingang',
        silent: true,
      });
    }, intervalMinutes * 60_000);
    return () => window.clearInterval(timer);
  }, [vaultReady, settings.backgroundSyncEnabled, settings.backgroundSyncMinutes, settings.notificationPreview, settings.notificationScope, settings.quietHoursEnabled, settings.quietHoursStart, settings.quietHoursEnd, settings.sortingSensitivity, rules, senderProfiles, accounts]);

  const handleSyncAll = async () => {
    await syncAccounts(accounts);
  };

  const handleSyncCurrentFolder = async () => {
    const target = resolvePullRefreshTarget({
      activeAccountId,
      activeFolder,
      activeMailbox: activeMailbox
        ? {...activeMailbox, name: activeMailboxInfo?.mailbox.name}
        : null,
      folderLabel,
    });
    const targets = target.accountId
      ? accounts.filter((a) => a.id === target.accountId)
      : accounts;
    await syncAccounts(targets, {
      mailboxPath: target.mailboxPath,
      folderOnly: target.mailboxPath ? undefined : target.folderOnly,
      refreshOnly: true,
      includeOtherFolder: activeView === 'other' || activeView === 'all',
      label: target.label,
    });
  };

  const serverRemainingForFolder = useMemo(() => {
    let remaining = 0;
    for (const acc of accounts) {
      if (!acc.enabled) continue;
      if (activeMailbox) {
        if (acc.id !== activeMailbox.accountId) continue;
        const meta = acc.mailboxSyncMeta?.[activeMailbox.path];
        if (meta?.hasMoreOnServer) {
          remaining += Math.max(0, meta.serverTotal - meta.loadedCount);
        }
        continue;
      }
      if (activeAccountId !== 'all' && acc.id !== activeAccountId) continue;
      for (const box of getSyncMailboxes(acc.mailboxes)) {
        if (box.target !== activeFolder) continue;
        const meta = acc.mailboxSyncMeta?.[box.path];
        if (meta?.hasMoreOnServer) {
          remaining += Math.max(0, meta.serverTotal - meta.loadedCount);
        }
      }
    }
    return remaining;
  }, [accounts, activeAccountId, activeFolder, activeMailbox]);

  const handleLoadOlderFromServer = async () => {
    if (activeMailbox) {
      const acc = accounts.find((a) => a.id === activeMailbox.accountId && a.enabled);
      if (!acc) return;
      await syncAccounts([acc], {mailboxPath: activeMailbox.path, loadMore: true});
      setVisibleLimit((prev) => prev + 100);
      return;
    }
    const targets = accounts.filter(
      (a) => a.enabled && (activeAccountId === 'all' || a.id === activeAccountId)
    );
    await syncAccounts(targets, {folderOnly: activeFolder, loadMore: true});
    setVisibleLimit((prev) => prev + 100);
  };

  const handleDiscoverMailboxesInMenu = async () => {
    if (loadingMailboxList) return;
    const enabled = accounts.filter((a) => a.enabled);
    if (enabled.length === 0) {
      showToast({
        title: 'Kein Konto aktiv',
        description: 'Füge unter „Konten“ zuerst ein Postfach hinzu.',
      });
      return;
    }
    setLoadingMailboxList(true);
    try {
      const updatedAccounts: MailAccount[] = [];
      let totalFound = 0;
      let firstErr = '';
      for (const acc of enabled) {
        const creds = await loadAccountCredentials(acc.id);
        if (!creds) continue;
        const res = await listServerMailboxes({
          imapHost: acc.imapHost,
          imapPort: acc.imapPort,
          username: creds.username,
          password: creds.password,
        });
        if (!res.ok) {
          firstErr = firstErr || `${acc.displayName}: ${res.message}`;
          continue;
        }
        const discovered = buildMailboxSettings(res.mailboxes, acc.mailboxes, {
          autoEnableSubfolders: true,
        });
        totalFound += getNavCustomMailboxes(discovered).length;
        const updated: MailAccount = {
          ...acc,
          mailboxes: discovered,
          mailboxesLoadedAt: new Date().toISOString(),
        };
        updatedAccounts.push(updated);
      }
      if (updatedAccounts.length > 0) {
        const map = new Map(updatedAccounts.map((a) => [a.id, a]));
        setAccounts((prev) => prev.map((a) => map.get(a.id) ?? a));
        showToast({
          title:
            totalFound > 0
              ? `${totalFound} Ordner & Unterordner geladen`
              : 'Ordnerliste aktualisiert',
          description: firstErr || 'Unterordner sind jetzt im Menü verfügbar und werden synchronisiert.',
        });
        void syncAccounts(updatedAccounts);
      } else if (firstErr) {
        showToast({
          title: 'Ordner konnten nicht geladen werden',
          description: firstErr,
          tone: 'warning',
        });
      }
    } finally {
      setLoadingMailboxList(false);
    }
  };

  const handleSelectMailbox = (accountId: string, box: SyncMailbox) => {
    setNavSection('mail');
    setActiveAccountId(accountId);
    setActiveMailbox({accountId, path: box.path});
    setSelectedMailId(null);
    setSection('mail');
    if (!box.enabled) {
      const target = accounts.find((a) => a.id === accountId);
      if (target) {
        const updatedMailboxes = (target.mailboxes ?? []).map((m) =>
          m.path === box.path ? {...m, enabled: true} : m
        );
        const updated: MailAccount = {...target, mailboxes: updatedMailboxes};
        setAccounts((prev) => prev.map((a) => (a.id === accountId ? updated : a)));
        void syncAccounts([updated], {mailboxPath: box.path});
      }
    }
  };

  const handlePullTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (
      e.touches.length !== 1 ||
      syncInFlightRef.current ||
      isSyncing ||
      selectedIds.size > 0
    ) {
      return;
    }
    const scroller = mailListRef.current;
    if (scroller && scroller.scrollTop > 0) return;

    const touch = e.touches[0];
    pullStartXRef.current = touch.clientX;
    pullStartYRef.current = touch.clientY;
    pullLockedRef.current = null;
    pullVibratedRef.current = false;
  };

  const updatePullDom = (dist: number, dragging: boolean) => {
    const wrap = pullWrapRef.current;
    const pill = pullPillRef.current;
    const icon = pullIconRef.current;
    const label = pullLabelRef.current;
    const ratio = Math.min(1, dist / PULL_REFRESH_THRESHOLD);
    const ready = ratio >= 1;
    if (wrap) {
      wrap.style.transition = dragging
        ? 'none'
        : 'height 220ms cubic-bezier(0.2, 0, 0, 1), opacity 180ms ease';
      wrap.style.height = `${dist > 0 ? dist : syncInFlightRef.current ? 56 : 0}px`;
      wrap.style.opacity =
        dist > 0 ? `${Math.min(1, ratio * 1.15)}` : syncInFlightRef.current ? '1' : '0';
    }
    if (pill) {
      pill.style.transition = dragging
        ? 'none'
        : 'transform 220ms cubic-bezier(0.2, 0, 0, 1)';
      pill.style.transform = syncInFlightRef.current
        ? 'scale(1)'
        : `scale(${(0.84 + ratio * 0.16).toFixed(3)})`;
      pill.dataset.ready = ready ? '1' : '0';
    }
    if (icon && !syncInFlightRef.current) {
      icon.style.transform = `rotate(${Math.round(ratio * 270)}deg)`;
    }
    if (label && !syncInFlightRef.current) {
      label.textContent = ready
        ? 'Loslassen zum Aktualisieren'
        : 'Zum Aktualisieren ziehen';
    }
  };

  const handlePullTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const startX = pullStartXRef.current;
    const startY = pullStartYRef.current;
    if (startX === null || startY === null || syncInFlightRef.current) return;

    const scroller = mailListRef.current;
    if (scroller && scroller.scrollTop > 2 && pullDistanceRef.current === 0) {
      pullStartXRef.current = null;
      pullStartYRef.current = null;
      pullLockedRef.current = null;
      return;
    }

    const touch = e.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;

    if (pullLockedRef.current === null) {
      if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
      if (dy > 6 && Math.abs(dy) > Math.abs(dx) * 1.4) {
        pullLockedRef.current = 'vertical';
      } else if (Math.abs(dx) >= Math.abs(dy)) {
        pullLockedRef.current = 'horizontal';
        return;
      } else {
        return;
      }
    }

    if (pullLockedRef.current !== 'vertical') return;

    const damped = Math.min(PULL_MAX_DISTANCE, Math.max(0, dy * 0.48));
    pullDistanceRef.current = damped;
    updatePullDom(damped, true);

    if (damped >= PULL_REFRESH_THRESHOLD && !pullVibratedRef.current) {
      pullVibratedRef.current = true;
      try {
        navigator.vibrate?.(12);
      } catch {
        // Ignore unsupported vibration API
      }
    } else if (damped < PULL_REFRESH_THRESHOLD - 8) {
      pullVibratedRef.current = false;
    }
  };

  const handlePullTouchEnd = () => {
    const finalDist = pullDistanceRef.current;
    pullStartXRef.current = null;
    pullStartYRef.current = null;
    pullLockedRef.current = null;
    pullVibratedRef.current = false;
    pullDistanceRef.current = 0;

    if (finalDist >= PULL_REFRESH_THRESHOLD && !syncInFlightRef.current && !isSyncing) {
      updatePullDom(56, false);
      void handleSyncCurrentFolder();
    } else {
      updatePullDom(0, false);
    }
  };

  const handleMailListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (
      threadDisplayCount > visibleLimit &&
      el.scrollHeight - el.scrollTop - el.clientHeight < 320
    ) {
      setVisibleLimit((prev) => prev + 50);
    }
  };

  // Accounts handlers
  const handleAddAccount = async (
    input: Omit<MailAccount, 'id' | 'lastSyncedAt'>,
    credentials?: {username: string; password: string}
  ) => {
    const id = `acc-${Date.now()}`;
    let hasCreds = false;
    if (credentials) {
      hasCreds = await saveAccountCredentials(id, credentials.username, credentials.password);
      if (!hasCreds) throw new Error('Zugangsdaten konnten nicht sicher gespeichert werden.');
    }
    const acc: MailAccount = {
      ...input,
      id,
      hasStoredCredentials: hasCreds,
      lastSyncedAt: new Date().toISOString(),
    };
    // Do not announce success or close the form before the account is durable.
    try {
      await saveEncrypted(STORAGE_KEYS.accounts, [...accountsRef.current, acc]);
    } catch (error) {
      if (hasCreds) await deleteAccountCredentials(id).catch(() => undefined);
      throw error;
    }
    setAccounts((prev) => [...prev, acc]);
    showToast({
      title:
        acc.authStatus === 'verified'
          ? 'Konto per TLS angemeldet'
          : 'Konto hinzugefügt',
      description:
        acc.authStatus === 'saved_local'
          ? `${acc.email} · Zugangsdaten lokal verschlüsselt gespeichert`
          : acc.email,
    });
    if (hasCreds && acc.authStatus === 'verified') {
      void syncAccounts([acc]);
    }
  };

  const handleUpdateAccount = (id: string, patch: Partial<MailAccount>) => {
    setAccounts((prev) =>
      prev.map((a) => (a.id === id ? {...a, ...patch} : a))
    );
  };

  /** Creates a folder on the server and adds it (enabled) to the account. */
  const handleCreateFolder = async (accountId: string, name: string): Promise<CreateFolderResult> => {
    const account = accounts.find((a) => a.id === accountId);
    const parsed = newFolderPath(name);
    if ('error' in parsed) return {ok: false, message: parsed.error};
    const creds = account ? await loadAccountCredentials(account.id) : null;
    if (!account || !creds) {
      return {ok: false, message: 'Keine Zugangsdaten gespeichert. Bitte melde dich beim Konto erneut an.'};
    }
    const login = {
      imapHost: account.imapHost,
      imapPort: account.imapPort,
      username: creds.username,
      password: creds.password,
    };
    const created = await createMailbox({...login, mailbox: parsed.path});
    if (!created.ok) return {ok: false, message: created.message};
    const listed = await listServerMailboxes(login);
    if (!listed.ok) {
      return {ok: false, message: 'Ordner angelegt, aber die Ordnerliste konnte nicht geladen werden.'};
    }
    const boxes = buildMailboxSettings(listed.mailboxes, account.mailboxes);
    // Some servers put new folders below a namespace such as "INBOX."
    const box =
      boxes.find((b) => b.path === parsed.path) ??
      boxes.find((b) => b.path.endsWith(`.${parsed.path}`) || b.path.endsWith(`/${parsed.path}`));
    if (!box) return {ok: false, message: 'Der neue Ordner wurde vom Server nicht zurückgemeldet.'};
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === accountId
          ? {
              ...a,
              mailboxes: boxes.map((b) => (b.path === box.path ? {...b, enabled: true} : b)),
              mailboxesLoadedAt: new Date().toISOString(),
            }
          : a
      )
    );
    return {ok: true, path: box.path};
  };

  const handleSaveMailboxes = (id: string, mailboxes: SyncMailbox[]) => {
    const target = accounts.find((a) => a.id === id);
    if (!target) return;
    const updated: MailAccount = {
      ...target,
      mailboxes,
      mailboxesLoadedAt: new Date().toISOString(),
    };
    setAccounts((prev) => prev.map((a) => (a.id === id ? updated : a)));
    showToast({
      title: 'Ordner gespeichert',
      description: 'Die gewählten Ordner werden jetzt synchronisiert.',
    });
    void syncAccounts([updated]);
  };

  const handleDeleteAccount = (id: string) => {
    void deleteAccountCredentials(id);
    setAccounts((prev) => prev.filter((a) => a.id !== id));
    setMessages((prev) => prev.filter((m) => m.accountId !== id));
    if (activeAccountId === id) setActiveAccountId('all');
    showToast({title: 'Konto & gespeicherte Zugangsdaten entfernt'});
  };

  const handleExportBackup = async (password: string) => {
    const htmlBodies = await collectBackupHtmlBodies(messages, loadEncryptedHtml);
    const envelope = await exportEncryptedBackup(
      {accounts, messages, rules, settings, senderProfiles, suggestions, outbox, htmlBodies},
      password
    );
    const blob = new Blob([JSON.stringify(envelope, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fokusmail-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = async (fileJson: string, password: string) => {
    const payload = await importEncryptedBackup<BackupPayload>(fileJson, password);
    if (!payload || typeof payload !== 'object') {
      throw new Error('Backup enthält keine gültigen Daten.');
    }
    const nextAcc = Array.isArray(payload.accounts) && payload.accounts.length > 0
      ? payload.accounts
      : accounts;
    const nextSettings: AppSettings = payload.settings
      ? {...DEFAULT_SETTINGS, ...payload.settings,
          ...simplifyStoredViews(payload.settings.visibleViews ?? DEFAULT_SETTINGS.visibleViews, payload.settings.viewsRevision),
          viewOrder: (payload.settings.viewOrder ?? DEFAULT_SETTINGS.viewOrder).filter((v) => !REMOVED_VIEWS.includes(v))}
      : settings;
    const nextSenders = Array.isArray(payload.senderProfiles)
      ? payload.senderProfiles
      : senderProfiles;
    const nextRules = Array.isArray(payload.rules) ? payload.rules : rules;
    const importedMessages = Array.isArray(payload.messages);
    const nextHtmlBodies = normalizeBackupHtmlBodies(payload.htmlBodies);
    const htmlBodyIds = new Set(nextHtmlBodies.map((entry) => entry.id));
    const nextMsgs = (importedMessages ? payload.messages! : messages).map((message) =>
      message.hasHtmlBody && !htmlBodyIds.has(message.id) && typeof message.bodyHtml !== 'string'
        ? {...message, hasHtmlBody: false}
        : message
    );
    const nextOutbox = normalizeBackupOutbox(payload.outbox);
    if (nextOutbox.some((item) => !nextAcc.some((account) => account.id === item.accountId))) {
      throw new Error('Backup enthält Postausgangsnachrichten für ein nicht vorhandenes Konto.');
    }
    const nextSuggestions = Array.isArray(payload.suggestions) ? payload.suggestions : [];
    const nextMessageIds = new Set(nextMsgs.map((message) => message.id));
    if (nextHtmlBodies.some((entry) => !nextMessageIds.has(entry.id))) {
      throw new Error('Backup enthält HTML-Inhalte ohne zugehörige Nachricht.');
    }

    if (importedMessages) await replaceEncryptedHtmlBatch(nextHtmlBodies);

    const migrated = migrateLegacyInvoiceFolders(nextAcc, nextMsgs, nextRules, EMPTY_SYNC_STATE);
    persistServerSync(migrated.state);
    setAccounts(migrated.accounts);
    setOutbox(nextOutbox);
    setSettings(nextSettings);
    setSenderProfiles(nextSenders);
    setSuggestions(nextSuggestions);
    reapplyRules(migrated.messages, migrated.rules, nextSettings.sortingSensitivity, nextSenders);
    setSelectedMailId(null);
    clearSelection();
  };

  const handleResetDemoData = () => {
    if (import.meta.env.PROD) return;
    const evaluated = applyRulesToMessages(
      INITIAL_MESSAGES,
      INITIAL_RULES,
      DEFAULT_SETTINGS.sortingSensitivity,
      INITIAL_SENDERS
    );
    persistServerSync(EMPTY_SYNC_STATE);
    setAccounts(INITIAL_ACCOUNTS);
    setRules(evaluated.rules);
    setMessages(evaluated.messages);
    setSettings(DEFAULT_SETTINGS);
    setSenderProfiles(INITIAL_SENDERS);
    setSuggestions([]);
    setSelectedMailId(null);
    clearSelection();
    setActiveAccountId('all');
    setActiveFolder('inbox');
    setActiveView('relevant');
    showToast({title: 'Beispieldaten wiederhergestellt'});
  };

  // Keyboard shortcuts (desktop)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const editing =
        tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable;

      if (e.key === 'Escape') {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
        } else if (composeOpen) {
          setComposeOpen(false);
        } else if (mobileDrawerOpen) {
          setMobileDrawerOpen(false);
        } else if (selectedIds.size > 0) {
          setSelectedIds(new Set());
        } else if (filterPanelOpen) {
          setFilterPanelOpen(false);
        }
        return;
      }

      if (editing || composeOpen || appLocked) return;

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (section !== 'mail') return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'c') {
        e.preventDefault();
        openCompose();
      } else if (e.key === 'j' || e.key === 'k') {
        if (visibleMessages.length === 0) return;
        const idx = visibleMessages.findIndex((m) => m.id === selectedMailId);
        const nextIdx =
          e.key === 'j'
            ? Math.min(visibleMessages.length - 1, idx < 0 ? 0 : idx + 1)
            : Math.max(0, idx < 0 ? 0 : idx - 1);
        handleSelectMail(visibleMessages[nextIdx]);
      } else if (e.key === 'e' && selectedMailId) {
        handleArchive(selectedMailId);
      } else if ((e.key === '#' || e.key === 'Delete') && selectedMailId) {
        handleDelete(selectedMailId);
      } else if (e.key === 's' && selectedMailId) {
        handleToggleStar(selectedMailId);
      } else if (e.key === 'u' && selectedMailId) {
        handleToggleRead(selectedMailId);
      } else if (e.key === 'r' && selectedMessage) {
        e.preventDefault();
        openInteractiveReply(selectedMessage, 'reply');
      } else if (e.key === 'a' && selectedMessage) {
        e.preventDefault();
        openInteractiveReply(selectedMessage, 'replyAll');
      } else if (e.key === 'f' && selectedMessage) {
        e.preventDefault();
        openInteractiveReply(selectedMessage, 'forward');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    shortcutsOpen,
    appLocked,
    composeOpen,
    mobileDrawerOpen,
    selectedIds.size,
    filterPanelOpen,
    section,
    visibleMessages,
    selectedMailId,
    selectedMessage,
    handleSelectMail,
    handleArchive,
    handleDelete,
    handleToggleStar,
    handleToggleRead,
    openCompose,
    openInteractiveReply,
  ]);

  const activeMailboxInfo = useMemo(() => {
    if (!activeMailbox) return null;
    const acc = accounts.find((a) => a.id === activeMailbox.accountId);
    const box = acc?.mailboxes?.find((m) => m.path === activeMailbox.path);
    return acc && box ? {account: acc, mailbox: box} : null;
  }, [activeMailbox, accounts]);

  const customMailboxNavGroups = useMemo(() => {
    return accounts
      .filter((a) => a.enabled)
      .map((acc) => ({
        account: acc,
        mailboxes: getNavCustomMailboxes(acc.mailboxes),
      }));
  }, [accounts]);

  const hasAnyCustomMailboxes = customMailboxNavGroups.some((g) => g.mailboxes.length > 0);

  const customMailboxUnread = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of customMailboxNavGroups) {
      for (const box of g.mailboxes) {
        let unread = 0;
        for (const m of messages) {
          if (m.isRead || m.accountId !== g.account.id) continue;
          const matches = m.moveTo
            ? m.moveTo.path === box.path
            : messageBelongsToMailbox(m.id, g.account.id, box.path) &&
              m.folder !== 'trash' &&
              m.folder !== 'spam';
          if (matches) unread += 1;
        }
        if (unread > 0) map.set(`${g.account.id}::${box.path}`, unread);
      }
    }
    return map;
  }, [customMailboxNavGroups, messages]);

  const folderLabel = activeMailboxInfo
    ? activeMailboxInfo.mailbox.name
    : FOLDER_ITEMS.find((f) => f.id === activeFolder)?.label || 'Posteingang';

  const isDarkActive =
    settings.themeMode === 'dark' ||
    (settings.themeMode === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const primaryActiveCat: MailCategory =
    activeView === 'other' || activeView === 'newsletter' || activeView === 'notifications'
      ? 'other'
      : 'relevant';

  // Instant navigation helpers (paint tab pill / nav indicator immediately, transition list non-blockingly)
  const switchSection = useCallback((next: AppSection) => {
    setNavSection(next);
    if (next === 'mail') setSelectedMailId(null);
    startNavTransition(() => {
      setSection(next);
    });
  }, []);

  const switchFolder = useCallback((folder: MailFolder) => {
    setNavSection('mail');
    setNavFolder(folder);
    setActiveMailbox(null);
    if (folder === 'inbox') setNavView('relevant');
    setSelectedMailId(null);
    startNavTransition(() => {
      setSection('mail');
      setActiveFolder(folder);
      if (folder === 'inbox') setActiveView('relevant');
    });
  }, []);

  const switchView = useCallback((view: SmartViewId) => {
    setViewFilterOpen(false);
    setNavView(view);
    setSelectedMailId(null);
    startNavTransition(() => {
      setActiveView(view);
    });
  }, []);

  const handleRowMoveCategory = useCallback(
    (id: string, currentCategory: MailMessage['category']) => {
      handleMoveCategory(id, currentCategory === 'relevant' ? 'other' : 'relevant');
    },
    [handleMoveCategory]
  );

  const handleRowSnooze = useCallback(
    (id: string) => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(8, 0, 0, 0);
      handleSnooze(id, d.toISOString());
    },
    [handleSnooze]
  );

  // Sync immediate visual indicators when code changes section/folder/view programmatically
  useEffect(() => {
    setNavSection(section);
  }, [section]);
  useEffect(() => {
    setNavFolder(activeFolder);
  }, [activeFolder]);
  useEffect(() => {
    setNavView(activeView);
  }, [activeView]);

  const isFocusedTabSelected = navView === 'relevant' || navView === 'other';

  // System back gesture / back button: close the topmost layer instead of leaving the app.
  // Layers close in the reverse order of opening. With nothing open, back exits as usual.
  useBackLayer(composeOpen, () => setComposeOpen(false));
  useBackLayer(pendingBulkDeleteIds !== null, () => setPendingBulkDeleteIds(null));
  useBackLayer(shortcutsOpen, () => setShortcutsOpen(false));
  useBackLayer(permissionsModalOpen, () => setPermissionsModalOpen(false));
  useBackLayer(mobileDrawerOpen, () => setMobileDrawerOpen(false));
  useBackLayer(filterPanelOpen, () => setFilterPanelOpen(false));
  useBackLayer(viewFilterOpen, () => setViewFilterOpen(false));
  useBackLayer(selectedIds.size > 0, () => setSelectedIds(new Set()));

  // A selection never survives a change of list, so actions only hit visible mails.
  useEffect(() => {
    setSelectedIds((prev) => (prev.size > 0 ? new Set() : prev));
  }, [activeFolder, activeView, activeAccountId, activeMailbox, searchQuery]);
  useBackLayer(selectedMailId !== null, () => setSelectedMailId(null));
  useBackLayer(Boolean(searchQuery) || hasActiveFilters, () => {
    setSearchQuery('');
    setSearchFilters(EMPTY_SEARCH_FILTERS);
    setFilterPanelOpen(false);
  });
  useBackLayer(section !== 'mail', () => switchSection('mail'));
  useBackLayer(activeMailbox !== null, () => setActiveMailbox(null));
  useBackLayer(
    section === 'mail' && !activeMailbox && (activeFolder !== 'inbox' || activeView !== 'relevant'),
    () => switchFolder('inbox')
  );

  // Android double-back-to-exit hint shown by MainActivity when no layer is open anymore.
  useEffect(() => {
    const win = window as Window & {__fokusMailShowExitHint?: () => void};
    const handler = () => {
      showToast({
        title: 'Zum Beenden erneut zurück',
        description: 'Nochmal zurück tippen oder wischen, um die App zu schließen.',
      });
    };
    win.__fokusMailShowExitHint = handler;
    return () => {
      if (win.__fokusMailShowExitHint === handler) {
        delete win.__fokusMailShowExitHint;
      }
    };
  }, [showToast]);

  // Reusable navigation sidebar content (desktop + mobile drawer)
  const renderNavContent = (onAfterSelect?: () => void) => (
    <div className="flex flex-col h-full">
      <div className="px-5 pt-5 pb-4 flex items-center justify-between">
        <span className="text-xl font-bold tracking-tight text-[var(--md-text)] whitespace-nowrap">
          FokusMail
        </span>
        {onAfterSelect && (
          <button
            type="button"
            onClick={onAfterSelect}
            className="min-h-[40px] min-w-[40px] -mr-2 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
            aria-label="Menü schließen"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Compose FAB (Desktop sidebar) */}
      <div className="hidden lg:block px-3.5 pb-4">
        <button
          type="button"
          onClick={() => openCompose()}
          className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 rounded-2xl bg-[var(--md-fab-bg)] text-[var(--md-fab-fg)] font-semibold text-sm shadow-sm hover:opacity-95 active:scale-[0.98] transition cursor-pointer"
        >
          <PenSquare className="h-4 w-4" />
          Verfassen
        </button>
      </div>

      <div className="flex-1 overflow-y-auto mail-scroll px-3 space-y-5">
        {/* Folders (with drag-and-drop drop target support) */}
        <nav aria-label="Ordner" className="space-y-0.5">
          {FOLDER_ITEMS.map(({id, label, Icon}) => {
            const active = navSection === 'mail' && !activeMailbox && navFolder === id;
            const dropActive = dragOverFolder === id;
            const badge =
              id === 'inbox'
                ? counts.inboxUnread
                : id === 'starred'
                  ? counts.starred
                  : id === 'drafts'
                    ? counts.drafts
                    : id === 'spam'
                      ? counts.spam
                      : 0;
            return (
              <button
                key={id}
                type="button"
                onDragOver={(e) => {
                  if (id === 'starred') return;
                  e.preventDefault();
                  setDragOverFolder(id);
                }}
                onDragLeave={() => setDragOverFolder((cur) => (cur === id ? null : cur))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverFolder(null);
                  const droppedId = e.dataTransfer.getData('text/plain');
                  if (!droppedId || id === 'starred') return;
                  handleMoveToFolder(droppedId, id, label);
                }}
                onClick={() => {
                  switchFolder(id);
                  onAfterSelect?.();
                }}
                className={`w-full min-h-[42px] flex items-center justify-between gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
                  dropActive
                    ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] ring-2 ring-[var(--md-primary)] font-semibold'
                    : active
                      ? 'bg-[var(--md-nav-indicator)] text-[var(--md-on-primary-container)] font-semibold'
                      : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)] hover:text-[var(--md-text)]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  <span className="truncate">{label}</span>
                </span>
                {badge > 0 && (
                  <span className="text-xs font-semibold tabular-nums">{badge}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Physical IMAP Folders & Subfolders */}
        {accounts.some((a) => a.enabled) && (
          <div>
            <div className="px-3.5 mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--md-text-muted)]">
                Serverordner & Unterordner
              </span>
              <button
                type="button"
                onClick={() => void handleDiscoverMailboxesInMenu()}
                disabled={loadingMailboxList}
                title="Ordner & Unterordner vom Server laden"
                aria-label="Ordner und Unterordner vom Server laden"
                className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container)] hover:text-[var(--md-primary)] disabled:opacity-50 cursor-pointer"
              >
                {loadingMailboxList ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            {hasAnyCustomMailboxes ? (
              <div className="space-y-2">
                {customMailboxNavGroups.map(({account: acc, mailboxes: customBoxes}) => {
                  if (customBoxes.length === 0) return null;
                  return (
                    <div key={acc.id} className="space-y-0.5">
                      {customMailboxNavGroups.length > 1 && (
                        <div className="px-3.5 py-0.5 flex items-center gap-2 text-[11px] font-medium text-[var(--md-text-muted)]">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{backgroundColor: acc.color}}
                          />
                          <span className="truncate">{acc.displayName}</span>
                        </div>
                      )}
                      {customBoxes.map((box) => {
                        const info = getMailboxHierarchy(box);
                        const isActive =
                          navSection === 'mail' &&
                          activeMailbox?.accountId === acc.id &&
                          activeMailbox?.path === box.path;
                        const unread = customMailboxUnread.get(`${acc.id}::${box.path}`) ?? 0;
                        const indentClass =
                          info.depth === 0
                            ? 'pl-3.5'
                            : info.depth === 1
                              ? 'pl-7'
                              : info.depth === 2
                                ? 'pl-10'
                                : 'pl-12';
                        return (
                          <button
                            key={`${acc.id}::${box.path}`}
                            type="button"
                            onClick={() => {
                              handleSelectMailbox(acc.id, box);
                              onAfterSelect?.();
                            }}
                            title={box.name}
                            className={`w-full min-h-[38px] flex items-center justify-between gap-2 pr-3.5 ${indentClass} rounded-full text-sm transition cursor-pointer ${
                              isActive
                                ? 'bg-[var(--md-nav-indicator)] text-[var(--md-on-primary-container)] font-semibold'
                                : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)] hover:text-[var(--md-text)]'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              {isActive ? (
                                <FolderOpen className="h-4 w-4 shrink-0" />
                              ) : (
                                <Folder className="h-4 w-4 shrink-0 opacity-80" />
                              )}
                              <span className="truncate">
                                {info.isSubfolder ? info.displayName : box.name}
                              </span>
                            </span>
                            {unread > 0 ? (
                              <span className="text-xs font-semibold tabular-nums shrink-0">
                                {unread}
                              </span>
                            ) : !box.enabled ? (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-[var(--md-text-muted)]/40 shrink-0"
                                title="Noch nicht synchronisiert – tippen zum Laden"
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="px-2">
                <button
                  type="button"
                  onClick={() => void handleDiscoverMailboxesInMenu()}
                  disabled={loadingMailboxList}
                  className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 rounded-full bg-[var(--md-surface-subtle)] hover:bg-[var(--md-surface-container-high)] px-3 text-xs font-medium text-[var(--md-text-secondary)] cursor-pointer disabled:opacity-60"
                >
                  {loadingMailboxList ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Folder className="h-3.5 w-3.5" />
                  )}
                  Ordner vom Server laden
                </button>
              </div>
            )}
          </div>
        )}

        {/* Accounts switcher */}
        <div>
          <div className="px-3.5 mb-1.5 text-xs font-medium text-[var(--md-text-muted)]">
            Postfächer
          </div>
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                setSection('mail');
                setActiveAccountId('all');
                setActiveMailbox(null);
                setSelectedMailId(null);
                onAfterSelect?.();
              }}
              className={`w-full min-h-[38px] flex items-center gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
                activeAccountId === 'all' && section === 'mail'
                  ? 'bg-[var(--md-surface-container-high)] text-[var(--md-text)] font-semibold'
                  : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)]'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-[var(--md-primary)] shrink-0" />
              <span className="truncate">Alle Konten</span>
            </button>
            {accounts.map((acc) => {
              const active = activeAccountId === acc.id && section === 'mail';
              return (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => {
                    setSection('mail');
                    setActiveAccountId(acc.id);
                    setActiveMailbox(null);
                    setSelectedMailId(null);
                    onAfterSelect?.();
                  }}
                  className={`w-full min-h-[38px] flex items-center gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
                    active
                      ? 'bg-[var(--md-surface-container-high)] text-[var(--md-text)] font-semibold'
                      : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)]'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{backgroundColor: acc.color}}
                  />
                  <span className="truncate">{acc.displayName}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* App Sections */}
        <div className="pt-2 border-t border-[var(--md-outline)] space-y-0.5">
          <button
            type="button"
            onClick={() => {
              switchSection('rules');
              onAfterSelect?.();
            }}
            className={`w-full min-h-[40px] flex items-center justify-between gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
              navSection === 'rules'
                ? 'bg-[var(--md-nav-indicator)] text-[var(--md-on-primary-container)] font-semibold'
                : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)]'
            }`}
          >
            <span className="flex items-center gap-3">
              <SlidersHorizontal className="h-[18px] w-[18px] shrink-0" />
              <span>Sortierregeln</span>
            </span>
            {suggestions.length > 0 && (
              <span className="text-xs font-bold tabular-nums text-[var(--md-primary)]">
                {suggestions.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              switchSection('accounts');
              onAfterSelect?.();
            }}
            className={`w-full min-h-[40px] flex items-center gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
              navSection === 'accounts'
                ? 'bg-[var(--md-nav-indicator)] text-[var(--md-on-primary-container)] font-semibold'
                : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)]'
            }`}
          >
            <Users className="h-[18px] w-[18px] shrink-0" />
            <span>Konten</span>
          </button>
          <button
            type="button"
            onClick={() => {
              switchSection('settings');
              onAfterSelect?.();
            }}
            className={`w-full min-h-[40px] flex items-center gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
              navSection === 'settings'
                ? 'bg-[var(--md-nav-indicator)] text-[var(--md-on-primary-container)] font-semibold'
                : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)]'
            }`}
          >
            <Settings className="h-[18px] w-[18px] shrink-0" />
            <span>Einstellungen</span>
          </button>
        </div>
      </div>

      {/* Bottom install button & dark toggle */}
      <div className="p-3.5 space-y-2 border-t border-[var(--md-outline)]">
        <PWAInstallButton variant="sidebar" />
        <button
          type="button"
          onClick={toggleDarkQuick}
          className="w-full min-h-[40px] flex items-center gap-3 px-3.5 rounded-full text-sm text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)] hover:text-[var(--md-text)] transition cursor-pointer"
        >
          {isDarkActive ? (
            <Sun className="h-4 w-4 shrink-0" />
          ) : (
            <Moon className="h-4 w-4 shrink-0" />
          )}
          <span>{isDarkActive ? 'Heller Modus' : 'Dunkelmodus'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[var(--md-bg)] text-[var(--md-text)]">
      {/* Desktop Left Navigation Rail */}
      <aside className="hidden lg:flex w-[252px] shrink-0 flex-col bg-[var(--md-bg)] border-r border-[var(--md-outline)]">
        {renderNavContent()}
      </aside>

      {/* Mobile Slide-Out Drawer */}
      {mobileDrawerOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex bg-black/45"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <aside
            className="w-[82vw] max-w-[300px] h-full bg-[var(--md-surface)] shadow-2xl anim-slide-right"
            onClick={(e) => e.stopPropagation()}
          >
            {renderNavContent(() => setMobileDrawerOpen(false))}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex flex-1 min-w-0 h-full overflow-hidden">
        {section === 'mail' ? (
          <>
            {/* Mail List Column */}
            <section
              className={`flex flex-col h-full min-w-0 bg-[var(--md-surface)] ${
                selectedMessage ? 'hidden lg:flex' : 'flex'
              } w-full lg:w-[400px] xl:w-[435px] lg:shrink-0 lg:border-r border-[var(--md-outline)]`}
            >
              {/* Search Bar + Filter Toggle */}
              <div className="px-3 pt-2.5 pb-2 pt-safe shrink-0 bg-[var(--md-surface)]">
                <div className="flex items-center gap-1 h-12 rounded-full bg-[var(--md-surface-subtle)] px-1.5">
                  <button
                    type="button"
                    onClick={() => setMobileDrawerOpen(true)}
                    className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text)] hover:bg-[var(--md-surface-container-high)] cursor-pointer shrink-0"
                    aria-label="Menü öffnen"
                  >
                    <Menu className="h-5 w-5" />
                  </button>
                  <Search className="hidden lg:block ml-2.5 h-4 w-4 text-[var(--md-text-muted)] shrink-0" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={`In ${folderLabel} suchen (/)`}
                    className="flex-1 min-w-0 bg-transparent px-1.5 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] cursor-pointer"
                      aria-label="Suche leeren"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                  {searchQuery.trim().length >= 2 && (
                    <button
                      type="button"
                      disabled={serverSearchBusy}
                      onClick={() => void handleServerSearch()}
                      title="Auf dem Mailserver suchen"
                      aria-label="Auf dem Server suchen"
                      className="min-h-[32px] px-2.5 inline-flex items-center gap-1 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] text-[11px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      {serverSearchBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Search className="h-3 w-3" />
                      )}
                      <span className="hidden sm:inline">Server</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFilterPanelOpen((o) => !o)}
                    title="Erweiterte Suchfilter"
                    aria-label="Erweiterte Suchfilter"
                    className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full cursor-pointer shrink-0 transition ${
                      filterPanelOpen || hasActiveFilters
                        ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                        : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container-high)]'
                    }`}
                  >
                    <Filter className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSyncAll()}
                    disabled={isSyncing}
                    title="Alle Konten & Ordner synchronisieren (TLS)"
                    aria-label="Synchronisieren"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container-high)] cursor-pointer shrink-0"
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={toggleDarkQuick}
                    title={isDarkActive ? 'Heller Modus' : 'Dunkelmodus'}
                    aria-label="Farbmodus wechseln"
                    className="lg:hidden min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container-high)] cursor-pointer shrink-0"
                  >
                    {isDarkActive ? (
                      <Sun className="h-4 w-4" />
                    ) : (
                      <Moon className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {/* Live Full-Inbox Sync Progress Strip */}
                {syncProgress && (
                  <div className="mt-2 px-1 space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-medium text-[var(--md-primary)] tabular-nums">
                      <span className="truncate">
                        {syncProgress.accountName
                          ? `${syncProgress.accountName} · Lade ${syncProgress.mailboxName ?? 'Posteingang'}…`
                          : 'Lade Posteingang…'}
                      </span>
                      <span className="shrink-0 ml-2">
                        {syncProgress.total
                          ? `${syncProgress.loaded} / ${syncProgress.total}`
                          : syncProgress.loaded > 0
                            ? `${syncProgress.loaded} geladen`
                            : 'Verbinde…'}
                      </span>
                    </div>
                    <div className="h-1 w-full rounded-full bg-[var(--md-surface-subtle)] overflow-hidden">
                      <div
                        className={`h-full rounded-full bg-[var(--md-primary)] transition-[width] duration-300 ease-out ${
                          syncProgress.total ? '' : 'w-2/5 animate-pulse'
                        }`}
                        style={
                          syncProgress.total
                            ? {
                                width: `${Math.min(
                                  100,
                                  Math.max(
                                    6,
                                    Math.round(
                                      (syncProgress.loaded /
                                        Math.max(1, syncProgress.total)) *
                                        100
                                    )
                                  )
                                )}%`,
                              }
                            : undefined
                        }
                      />
                    </div>
                  </div>
                )}

                {/* Combined Advanced Search Filter Panel */}
                {filterPanelOpen && (
                  <div className="mt-2 rounded-2xl bg-[var(--md-surface-subtle)] border border-[var(--md-outline)] p-3 space-y-2.5 text-xs">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={searchFilters.sender}
                        onChange={(e) =>
                          setSearchFilters((f) => ({...f, sender: e.target.value}))
                        }
                        placeholder="Absender…"
                        className="rounded-xl bg-[var(--md-surface)] px-2.5 py-2 text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={searchFilters.recipient}
                        onChange={(e) =>
                          setSearchFilters((f) => ({...f, recipient: e.target.value}))
                        }
                        placeholder="Empfänger…"
                        className="rounded-xl bg-[var(--md-surface)] px-2.5 py-2 text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={searchFilters.category}
                        onChange={(e) =>
                          setSearchFilters((f) => ({
                            ...f,
                            category: e.target.value as SmartCategory | 'all',
                          }))
                        }
                        className="rounded-xl bg-[var(--md-surface)] px-2.5 py-2 text-[var(--md-text)] focus:outline-none"
                      >
                        <option value="all">Alle Kategorien</option>
                        {(Object.keys(SMART_CATEGORY_LABELS) as SmartCategory[]).map((k) => (
                          <option key={k} value={k}>
                            {SMART_CATEGORY_LABELS[k]}
                          </option>
                        ))}
                      </select>
                      <select
                        value={searchFilters.timeframe}
                        onChange={(e) =>
                          setSearchFilters((f) => ({
                            ...f,
                            timeframe: e.target.value as SearchFilters['timeframe'],
                          }))
                        }
                        className="rounded-xl bg-[var(--md-surface)] px-2.5 py-2 text-[var(--md-text)] focus:outline-none"
                      >
                        <option value="all">Jeder Zeitraum</option>
                        <option value="today">Heute</option>
                        <option value="7d">Letzte 7 Tage</option>
                        <option value="30d">Letzte 30 Tage</option>
                      </select>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--md-text-secondary)]">
                          <input
                            type="checkbox"
                            checked={searchFilters.hasAttachment}
                            onChange={(e) =>
                              setSearchFilters((f) => ({
                                ...f,
                                hasAttachment: e.target.checked,
                              }))
                            }
                          />
                          Mit Anhang
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--md-text-secondary)]">
                          <input
                            type="checkbox"
                            checked={searchFilters.unreadOnly}
                            onChange={(e) =>
                              setSearchFilters((f) => ({
                                ...f,
                                unreadOnly: e.target.checked,
                              }))
                            }
                          />
                          Ungelesen
                        </label>
                      </div>
                      {hasActiveFilters && (
                        <button
                          type="button"
                          onClick={() => setSearchFilters(EMPTY_SEARCH_FILTERS)}
                          className="font-semibold text-[var(--md-primary)] cursor-pointer"
                        >
                          Zurücksetzen
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Bulk Selection Bar */}
              {selectedIds.size > 0 && (
                <div className="px-2 py-2 bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] text-xs font-medium shrink-0">
                  <div className="flex items-center justify-between gap-2 px-1 pb-1">
                    <button
                      type="button"
                      onClick={clearSelection}
                      aria-label="Auswahl beenden"
                      className="flex items-center gap-2 py-1.5 font-semibold cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                      <span className="tabular-nums">{selectedIds.size} ausgewählt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedIds(new Set(visibleMessages.map((m) => m.id)))}
                      className="px-3 py-1.5 rounded-full hover:bg-black/10 font-semibold cursor-pointer"
                    >
                      Alle auswählen
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        {label: 'Gelesen', Icon: CheckCheck, run: () => handleBulkAction('read')},
                        {label: 'Ungelesen', Icon: Mail, run: () => handleBulkAction('unread')},
                        {label: 'Stern', Icon: Star, run: () => handleBulkAction('star')},
                        {label: 'Stern weg', Icon: StarOff, run: () => handleBulkAction('unstar')},
                        {
                          label: 'Verschieben',
                          Icon: FolderInput,
                          run: () => openMoveDialogForIds(Array.from(selectedIds)),
                        },
                        activeFolder === 'trash' || activeFolder === 'spam' || activeFolder === 'archive' || activeMailbox
                          ? {label: 'Posteingang', Icon: Inbox, run: () => handleBulkAction('inbox')}
                          : {label: 'Archiv', Icon: Archive, run: () => handleBulkAction('archive')},
                        activeFolder === 'spam'
                          ? null
                          : {label: 'Spam', Icon: ShieldAlert, run: () => handleBulkAction('spam')},
                        activeFolder === 'inbox' && !activeMailbox
                          ? {
                              label: primaryActiveCat === 'relevant' ? 'Sonstiges' : 'Relevant',
                              Icon: ArrowLeftRight,
                              run: () =>
                                handleBulkAction(primaryActiveCat === 'relevant' ? 'other' : 'relevant'),
                            }
                          : null,
                        activeFolder === 'trash'
                          ? {label: 'Endgültig', Icon: Trash2, run: handleBulkDeleteForever}
                          : {label: 'Löschen', Icon: Trash2, run: () => handleBulkAction('delete')},
                      ] as const
                    ).map((item) =>
                      item ? (
                        <button
                          key={item.label}
                          type="button"
                          onClick={item.run}
                          className="min-h-[44px] rounded-2xl flex flex-col items-center justify-center gap-0.5 hover:bg-black/10 active:bg-black/15 cursor-pointer"
                        >
                          <item.Icon className="h-4 w-4" />
                          <span className="text-[11px] leading-tight">{item.label}</span>
                        </button>
                      ) : null
                    )}
                  </div>
                </div>
              )}

              {/* Outlook-style Focused / Other Switcher + Smart Views Strip */}
              {activeFolder === 'inbox' && !activeMailbox && !searchQuery && !hasActiveFilters ? (
                <div className="px-3 pb-2 shrink-0 bg-[var(--md-surface)] border-b border-[var(--md-outline)] space-y-2">
                  {settings.focusedInboxEnabled && (
                    <div className="relative grid grid-cols-2 rounded-full bg-[var(--md-surface-subtle)] p-1">
                      <div
                        aria-hidden="true"
                        className={`gpu-slide absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-[var(--md-surface)] shadow-sm transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] ${
                          isFocusedTabSelected ? 'opacity-100' : 'opacity-40'
                        }`}
                        style={{
                          transform:
                            navView === 'other'
                              ? 'translate3d(100%, 0, 0)'
                              : 'translate3d(0, 0, 0)',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => switchView('relevant')}
                        className={`relative z-10 min-h-[38px] rounded-full text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                          navView === 'relevant'
                            ? 'text-[var(--md-primary)]'
                            : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                        }`}
                      >
                        <span>Relevant</span>
                        {counts.viewCounts.relevant > 0 && (
                          <span className="text-xs font-semibold tabular-nums opacity-85">
                            {counts.viewCounts.relevant}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => switchView('other')}
                        className={`relative z-10 min-h-[38px] rounded-full text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                          navView === 'other'
                            ? 'text-[var(--md-primary)]'
                            : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                        }`}
                      >
                        <span>Sonstiges</span>
                        {counts.viewCounts.other > 0 && (
                          <span className="text-xs font-semibold tabular-nums opacity-85">
                            {counts.viewCounts.other}
                          </span>
                        )}
                      </button>
                    </div>
                  )}

                  {/* Smart Views: kompaktes Aufklapp-Menü statt horizontalem Scrollen (mobilfreundlich) */}
                    <div>
                      <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setViewFilterOpen((o) => !o)}
                        aria-expanded={viewFilterOpen}
                        aria-controls="smart-view-panel"
                        className="flex-1 min-w-0 min-h-[40px] px-3 rounded-2xl bg-[var(--md-surface-subtle)] flex items-center justify-between gap-2 text-sm cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="font-medium text-[var(--md-text-secondary)]">Filter</span>
                          {!isFocusedTabSelected || !settings.focusedInboxEnabled ? (
                            <span className="truncate rounded-full bg-[var(--md-primary-container)] px-2.5 py-0.5 text-xs font-semibold text-[var(--md-on-primary-container)]">
                              {VIEW_LABELS.get(navView) || navView}
                            </span>
                          ) : (
                            <span className="truncate text-xs text-[var(--md-text-muted)]">
                              Alle Mails dieser Ansicht
                            </span>
                          )}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-[var(--md-text-muted)] transition-transform duration-150 ${
                            viewFilterOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={handleApplyFilters}
                        title="Gleiche Absender mitverschieben und Regeln anwenden"
                        className="shrink-0 min-h-[40px] px-3 rounded-2xl bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] flex items-center gap-1.5 text-sm font-semibold cursor-pointer"
                      >
                        <SlidersHorizontal className="h-4 w-4" />
                        Aufräumen
                      </button>
                      </div>
                      {viewFilterOpen && (
                        <div id="smart-view-panel" className="mt-2 grid grid-cols-2 gap-1.5">
                          {viewsWithContent(orderedSecondaryViews, counts.viewCounts, navView).map((viewId) => {
                            const active = navView === viewId;
                            const cnt = counts.viewCounts[viewId] || 0;
                            return (
                              <button
                                key={viewId}
                                type="button"
                                onClick={() => {
                                  switchView(viewId);
                                  setViewFilterOpen(false);
                                }}
                                aria-pressed={active}
                                className={`min-h-[44px] px-3 py-2 rounded-2xl text-[13px] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] font-semibold'
                                    : 'bg-[var(--md-surface-subtle)] text-[var(--md-text-secondary)] hover:text-[var(--md-text)] font-medium'
                                }`}
                              >
                                <span className="leading-tight break-words min-w-0">
                                  {VIEW_LABELS.get(viewId) || viewId}
                                </span>
                                {cnt > 0 && (
                                  <span className="tabular-nums text-xs opacity-75 shrink-0">{cnt}</span>
                                )}
                              </button>
                            );
                          })}
                          {customMailboxNavGroups.flatMap((group) =>
                            group.mailboxes
                              .filter(
                                (box) =>
                                  box.enabled &&
                                  !matchesOtherFolder(box.path, getEffectiveServerSorting(group.account.serverSorting))
                              )
                              .map((box) => {
                                const unread = customMailboxUnread.get(`${group.account.id}::${box.path}`) ?? 0;
                                return (
                                  <button
                                    key={`${group.account.id}::${box.path}`}
                                    type="button"
                                    onClick={() => {
                                      handleSelectMailbox(group.account.id, box);
                                      setViewFilterOpen(false);
                                    }}
                                    className="min-h-[44px] px-3 py-2 rounded-2xl text-[13px] text-left flex items-center justify-between gap-2 cursor-pointer bg-[var(--md-surface-subtle)] text-[var(--md-text-secondary)] hover:text-[var(--md-text)] font-medium"
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <Folder className="h-4 w-4 shrink-0" />
                                      <span className="leading-tight break-words min-w-0">
                                        {box.name}
                                        {customMailboxNavGroups.length > 1 && (
                                          <span className="block text-[11px] text-[var(--md-text-muted)]">
                                            {group.account.displayName}
                                          </span>
                                        )}
                                      </span>
                                    </span>
                                    {unread > 0 && (
                                      <span className="tabular-nums text-xs opacity-75 shrink-0">{unread}</span>
                                    )}
                                  </button>
                                );
                              })
                          )}
                        </div>
                      )}
                    </div>

                  {/* Quick inline filter row */}
                  <div className="px-1 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1">
                      {(
                        [
                          {id: 'all', label: 'Alle'},
                          {id: 'unread', label: 'Ungelesen'},
                          {id: 'starred', label: 'Markiert'},
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setQuickFilter(f.id)}
                          className={`px-2.5 py-1 rounded-full font-medium transition cursor-pointer whitespace-nowrap ${
                            quickFilter === f.id
                              ? 'text-[var(--md-primary)] bg-[var(--md-surface-subtle)]'
                              : 'text-[var(--md-text-muted)] hover:text-[var(--md-text)]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {visibleMessages.some((m) => !m.isRead) && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[var(--md-text-muted)] hover:text-[var(--md-primary)] cursor-pointer whitespace-nowrap"
                          title="Alle sichtbaren als gelesen markieren"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          <span>Gelesen</span>
                        </button>
                      )}
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setViewModeOpen((o) => !o)}
                          aria-expanded={viewModeOpen}
                          aria-label="Listenansicht anpassen"
                          title="Listenansicht anpassen"
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-full transition cursor-pointer whitespace-nowrap ${
                            viewModeOpen
                              ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                              : 'text-[var(--md-text-muted)] hover:text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)]'
                          }`}
                        >
                          <LayoutList className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">
                            {DENSITY_OPTIONS.find((o) => o.id === resolveListDensity(settings))?.shortLabel}
                          </span>
                        </button>
                        {viewModeOpen && (
                          <>
                            <div className="fixed inset-0 z-30" onClick={() => setViewModeOpen(false)} />
                            <div className="absolute right-0 top-8 z-40 w-64 rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-xl p-3 space-y-3 anim-scale-in">
                              <div>
                                <p className="text-[11px] font-semibold text-[var(--md-text-muted)] mb-1.5">
                                  Ansichtsmodus
                                </p>
                                <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--md-surface-subtle)] p-0.5">
                                  {DENSITY_OPTIONS.map((opt) => {
                                    const active = resolveListDensity(settings) === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => updateSettings(buildDensitySettingsPatch(opt.id))}
                                        className={`px-1.5 py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                                          active
                                            ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-xs'
                                            : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                                        }`}
                                      >
                                        {opt.shortLabel}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                              <div>
                                <p className="text-[11px] font-semibold text-[var(--md-text-muted)] mb-1.5">
                                  Vorschauzeilen
                                </p>
                                <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--md-surface-subtle)] p-0.5">
                                  {PREVIEW_LINE_OPTIONS.map((opt) => {
                                    const active = resolvePreviewLines(settings) === opt.value;
                                    return (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => updateSettings({previewLines: opt.value})}
                                        className={`px-1.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                                          active
                                            ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-xs'
                                            : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                                        }`}
                                      >
                                        {opt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                              <div className="pt-2 border-t border-[var(--md-outline)] space-y-1.5 text-xs">
                                <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                                  <span className="text-[var(--md-text)]">Avatare</span>
                                  <input
                                    type="checkbox"
                                    checked={settings.showAvatars}
                                    onChange={(e) => updateSettings({showAvatars: e.target.checked})}
                                    className="accent-[var(--md-primary)]"
                                  />
                                </label>
                                <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                                  <span className="text-[var(--md-text)]">Sortiergrund</span>
                                  <input
                                    type="checkbox"
                                    checked={settings.showCategoryReason}
                                    onChange={(e) => updateSettings({showCategoryReason: e.target.checked})}
                                    className="accent-[var(--md-primary)]"
                                  />
                                </label>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="px-4 pb-2.5 flex items-center justify-between gap-2 border-b border-[var(--md-outline)]">
                  <div className="flex items-center gap-2 min-w-0">
                    {activeMailboxInfo && !searchQuery && !hasActiveFilters && (
                      <FolderOpen className="h-4 w-4 text-[var(--md-primary)] shrink-0" />
                    )}
                    <span className="text-sm font-semibold text-[var(--md-text)] truncate">
                      {searchQuery || hasActiveFilters
                        ? `Suchergebnisse (${visibleMessages.length})`
                        : folderLabel}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setViewModeOpen((o) => !o)}
                        aria-expanded={viewModeOpen}
                        aria-label="Listenansicht anpassen"
                        title="Listenansicht anpassen"
                        className={`min-h-[30px] min-w-[30px] flex items-center justify-center rounded-full transition cursor-pointer ${
                          viewModeOpen
                            ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                            : 'text-[var(--md-text-muted)] hover:text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)]'
                        }`}
                      >
                        <LayoutList className="h-3.5 w-3.5" />
                      </button>
                      {viewModeOpen && (
                        <>
                          <div className="fixed inset-0 z-30" onClick={() => setViewModeOpen(false)} />
                          <div className="absolute right-0 top-8 z-40 w-64 rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-xl p-3 space-y-3 anim-scale-in">
                            <div>
                              <p className="text-[11px] font-semibold text-[var(--md-text-muted)] mb-1.5">
                                Ansichtsmodus
                              </p>
                              <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--md-surface-subtle)] p-0.5">
                                {DENSITY_OPTIONS.map((opt) => {
                                  const active = resolveListDensity(settings) === opt.id;
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      aria-pressed={active}
                                      onClick={() => updateSettings(buildDensitySettingsPatch(opt.id))}
                                      className={`px-1.5 py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                                        active
                                          ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-xs'
                                          : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                                      }`}
                                    >
                                      {opt.shortLabel}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                            <div>
                              <p className="text-[11px] font-semibold text-[var(--md-text-muted)] mb-1.5">
                                Vorschauzeilen
                              </p>
                              <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--md-surface-subtle)] p-0.5">
                                {PREVIEW_LINE_OPTIONS.map((opt) => {
                                  const active = resolvePreviewLines(settings) === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      aria-pressed={active}
                                      onClick={() => updateSettings({previewLines: opt.value})}
                                      className={`px-1.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                                        active
                                          ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-xs'
                                          : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                            <div className="pt-2 border-t border-[var(--md-outline)] space-y-1.5 text-xs">
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                                <span className="text-[var(--md-text)]">Avatare</span>
                                <input
                                  type="checkbox"
                                  checked={settings.showAvatars}
                                  onChange={(e) => updateSettings({showAvatars: e.target.checked})}
                                  className="accent-[var(--md-primary)]"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                                <span className="text-[var(--md-text)]">Sortiergrund</span>
                                <input
                                  type="checkbox"
                                  checked={settings.showCategoryReason}
                                  onChange={(e) => updateSettings({showCategoryReason: e.target.checked})}
                                  className="accent-[var(--md-primary)]"
                                />
                              </label>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                    {activeMailboxInfo && !searchQuery && !hasActiveFilters && (
                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={() =>
                          void syncAccounts([activeMailboxInfo.account], {
                            mailboxPath: activeMailboxInfo.mailbox.path,
                            label: activeMailboxInfo.mailbox.name,
                          })
                        }
                        title="Diesen Ordner aktualisieren"
                        aria-label="Diesen Ordner aktualisieren"
                        className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-full text-[var(--md-primary)] hover:bg-[var(--md-surface-subtle)] disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                      </button>
                    )}
                    {activeAccountId !== 'all' && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveAccountId('all');
                          setActiveMailbox(null);
                        }}
                        className="text-xs font-medium text-[var(--md-primary)] cursor-pointer"
                      >
                        Alle Konten
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Compact Offline Outbox & Scheduled Send Banner */}
              {outbox.length > 0 && (
                <div className="mx-3 mt-2 mb-1 rounded-2xl bg-[var(--md-surface-subtle)] border border-[var(--md-outline)] p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--md-text)]">
                    <span>Postausgang ({outbox.length})</span>
                    <button
                      type="button"
                      onClick={() => {
                        const due = outbox.filter((i) => i.status !== 'sending' && i.status !== 'uncertain');
                        for (const item of due) {
                          void flushOutboxItem(item);
                        }
                      }}
                      className="text-[var(--md-primary)] hover:underline cursor-pointer"
                    >
                      Jetzt senden
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto">
                    {outbox.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-[var(--md-surface)] px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--md-text)] truncate">
                            {item.subject || '(Ohne Betreff)'} → {item.to}
                          </div>
                          <div className="text-[var(--md-text-muted)]">
                            {item.status === 'scheduled' && item.scheduledFor
                              ? `Geplant: ${new Date(item.scheduledFor).toLocaleString('de-DE', {
                                  day: '2-digit',
                                  month: '2-digit',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}`
                              : item.status === 'sending'
                                ? 'Wird gesendet…'
                                : item.status === 'uncertain'
                                  ? 'Zustellung unklar – nicht automatisch erneut'
                                  : item.status === 'failed'
                                    ? 'Versand fehlgeschlagen'
                                    : 'Wartet auf Verbindung'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setOutbox((prev) => prev.filter((x) => x.id !== item.id));
                              openCompose({
                                accountId: item.accountId,
                                fromEmailOverride: item.fromEmail,
                                fromNameOverride: item.fromName,
                                to: item.to,
                                cc: item.cc,
                                bcc: item.bcc,
                                subject: item.subject,
                                body: item.body,
                                bodyHtml: item.bodyHtml,
                                inReplyTo: item.inReplyTo,
                                references: item.references,
                                attachments: item.attachments,
                              });
                            }}
                            className="text-[var(--md-primary)] hover:underline cursor-pointer"
                          >
                            Bearbeiten
                          </button>
                          <button
                            type="button"
                            onClick={() => setOutbox((prev) => prev.filter((x) => x.id !== item.id))}
                            className="text-rose-600 hover:underline cursor-pointer ml-1"
                          >
                            Löschen
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Grouped scrollable mail list with zero-rerender Pull-to-Refresh */}
              <div
                ref={mailListRef}
                onScroll={handleMailListScroll}
                onTouchStart={handlePullTouchStart}
                onTouchMove={handlePullTouchMove}
                onTouchEnd={handlePullTouchEnd}
                onTouchCancel={handlePullTouchEnd}
                className="flex-1 overflow-y-auto mail-scroll pb-24 lg:pb-6"
              >
                {/* Animated Material You Pull-to-Refresh Indicator (DOM-ref driven = 60 FPS) */}
                <div
                  ref={pullWrapRef}
                  aria-live="polite"
                  className="overflow-hidden flex items-center justify-center shrink-0"
                  style={{
                    height: isSyncing ? '56px' : '0px',
                    opacity: isSyncing ? 1 : 0,
                    transition: 'height 220ms cubic-bezier(0.2, 0, 0, 1), opacity 180ms ease',
                  }}
                >
                  <div
                    ref={pullPillRef}
                    data-ready={isSyncing ? '1' : '0'}
                    className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium shadow-sm transition-colors ${
                      isSyncing
                        ? 'bg-[var(--md-primary-container)] border-[var(--md-primary)]/25 text-[var(--md-on-primary-container)]'
                        : 'bg-[var(--md-surface)] border-[var(--md-outline)] text-[var(--md-text-secondary)] data-[ready=1]:bg-[var(--md-primary-container)] data-[ready=1]:border-[var(--md-primary)]/25 data-[ready=1]:text-[var(--md-on-primary-container)]'
                    }`}
                  >
                    <RefreshCw
                      ref={pullIconRef}
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isSyncing ? 'animate-spin text-[var(--md-primary)]' : ''
                      }`}
                    />
                    <span ref={pullLabelRef} className="whitespace-nowrap tabular-nums">
                      {isSyncing
                        ? syncProgress?.total
                          ? `Lade ${syncProgress.mailboxName || 'Posteingang'}… ${syncProgress.loaded} / ${syncProgress.total}`
                          : syncProgress && syncProgress.loaded > 0
                            ? `Lade ${syncProgress.mailboxName || 'Posteingang'}… ${syncProgress.loaded}`
                            : `Aktualisiere ${syncProgress?.mailboxName || 'Ordner'}…`
                        : 'Zum Aktualisieren ziehen'}
                    </span>
                  </div>
                </div>

                {groupedMessages.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full px-8 py-16 text-center">
                    <div className="h-14 w-14 rounded-3xl bg-[var(--md-surface-subtle)] flex items-center justify-center text-[var(--md-text-muted)]">
                      <Inbox className="h-6 w-6" />
                    </div>
                    <h3 className="mt-4 text-base font-semibold text-[var(--md-text)]">
                      {accounts.length === 0 ? 'Willkommen bei FokusMail' : 'Alles erledigt'}
                    </h3>
                    <p className="mt-1 text-xs text-[var(--md-text-muted)] max-w-[260px]">
                      {accounts.length === 0
                        ? 'Füge dein E-Mail-Konto hinzu, um Nachrichten direkt und verschlüsselt über TLS 1.2+ abzurufen und zu senden.'
                        : searchQuery || hasActiveFilters
                          ? 'Keine E-Mails passen zu deiner Suche oder deinen Filtern.'
                          : activeFolder === 'inbox'
                            ? `Keine Nachrichten in der Ansicht „${VIEW_LABELS.get(activeView) || activeView}“.`
                            : 'Dieser Bereich ist aktuell leer.'}
                    </p>
                    {accounts.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setSection('accounts')}
                        className="mt-5 min-h-[42px] px-5 rounded-full bg-[var(--md-primary)] text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] transition cursor-pointer"
                      >
                        Konto hinzufügen
                      </button>
                    )}
                  </div>
                ) : (
                  groupedMessages.map((group) => (
                    <div key={group.label}>
                      <div className="sticky top-0 z-10 px-4 py-1.5 bg-[var(--md-surface)] border-b border-[var(--md-outline)] text-[11.5px] font-semibold text-[var(--md-text-muted)]">
                        {group.label}
                      </div>
                      {group.items.map((msg) => {
                        const threadMeta = threadMetaById.get(msg.id);
                        return (
                          <MailRow
                            key={msg.id}
                            message={msg}
                            account={
                              activeAccountId === 'all'
                                ? accountMap.get(msg.accountId)
                                : undefined
                            }
                            isSelected={msg.id === selectedMailId}
                            isChecked={selectedIds.has(msg.id)}
                            selectionMode={selectedIds.size > 0}
                            showAvatar={settings.showAvatars}
                            showCategoryReason={settings.showCategoryReason}
                            compact={settings.compactDensity}
                            density={resolveListDensity(settings)}
                            previewLines={resolvePreviewLines(settings)}
                            isVip={Boolean(senderMap.get(msg.fromEmail.toLowerCase())?.isVip)}
                            threadCount={threadMeta?.count}
                            threadUnreadCount={threadMeta?.unreadCount}
                            swipeRight={settings.swipeRight}
                            swipeLeft={settings.swipeLeft}
                            onSelect={handleSelectMail}
                            onToggleCheck={handleToggleCheck}
                            onToggleStar={handleToggleStar}
                            onToggleRead={handleToggleRead}
                            onArchive={handleArchive}
                            onDelete={handleDelete}
                            onMoveCategory={handleRowMoveCategory}
                            onMoveToFolder={handleMoveToFolder}
                            onOpenMoveModal={(m) => openMoveDialogForIds([m.id])}
                            onReply={(m, mode) => openInteractiveReply(m, mode)}
                            onSnooze={handleRowSnooze}
                            onSetSenderDisposition={handleSetSenderDisposition}
                          />
                        );
                      })}
                    </div>
                  ))
                )}
                {threadDisplayCount > visibleLimit && (
                  <div className="py-4 px-4 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((prev) => prev + 50)}
                      className="min-h-[38px] px-4 rounded-full bg-[var(--md-surface-subtle)] hover:bg-[var(--md-surface-container-high)] text-xs font-medium text-[var(--md-text-secondary)] cursor-pointer tabular-nums"
                    >
                      Weitere {Math.min(50, threadDisplayCount - visibleLimit)} von{' '}
                      {threadDisplayCount - visibleLimit} Nachrichten laden
                    </button>
                  </div>
                )}
                {threadDisplayCount <= visibleLimit && serverRemainingForFolder > 0 && (
                  <div className="py-4 px-4 flex justify-center">
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={() => void handleLoadOlderFromServer()}
                      className="min-h-[38px] inline-flex items-center gap-2 px-4 rounded-full bg-[var(--md-primary-container)] hover:opacity-90 disabled:opacity-60 text-xs font-semibold text-[var(--md-on-primary-container)] cursor-pointer tabular-nums"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                      Ältere Nachrichten vom Server laden (noch {serverRemainingForFolder})
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* Right Reading Pane */}
            <ReadingPane
              message={selectedMessage}
              account={
                selectedMessage
                  ? accountMap.get(selectedMessage.accountId)
                  : undefined
              }
              isVip={
                selectedMessage
                  ? Boolean(senderMap.get(selectedMessage.fromEmail.toLowerCase())?.isVip)
                  : false
              }
              threadMessages={selectedThreadMessages}
              canReplyAll={canReplyAll}
              isLoadingFull={isLoadingFull}
              downloadingAttachmentId={downloadingAttachmentId}
              blockExternalImages={settings.blockExternalImages}
              isImageSenderTrusted={
                selectedMessage
                  ? (settings.trustedImageSenders || []).some(
                      (s) => s.toLowerCase() === selectedMessage.fromEmail.toLowerCase()
                    )
                  : false
              }
              localAssistantEnabled={settings.localAssistantEnabled}
              isDarkMode={isDarkActive}
              onBack={() => setSelectedMailId(null)}
              onToggleStar={() => selectedMessage && handleToggleStar(selectedMessage.id)}
              onToggleRead={() => selectedMessage && handleToggleRead(selectedMessage.id)}
              onArchive={() => selectedMessage && handleArchive(selectedMessage.id)}
              onDelete={() => selectedMessage && handleDelete(selectedMessage.id)}
              onRestore={() => selectedMessage && handleRestore(selectedMessage.id)}
              onMoveCategory={(target, always) =>
                selectedMessage && handleMoveCategory(selectedMessage.id, target, always)
              }
              onSetSenderDisposition={(disp) =>
                selectedMessage &&
                handleSetSenderDisposition(
                  selectedMessage.fromEmail,
                  selectedMessage.fromName,
                  disp
                )
              }
              onSnooze={(iso) => selectedMessage && handleSnooze(selectedMessage.id, iso)}
              onScheduleFollowUp={(iso) =>
                selectedMessage && handleScheduleFollowUp(selectedMessage.id, iso)
              }
              onReply={(mode) => {
                if (!selectedMessage) return;
                openInteractiveReply(selectedMessage, mode);
              }}
              onOpenMoveModal={
                selectedMessage
                  ? () => openMoveDialogForIds([selectedMessage.id])
                  : undefined
              }
              onQuickReply={handleQuickReply}
              onLoadFullMessage={() => void handleLoadFullMessage()}
              onDownloadAttachment={(att) => void handleDownloadAttachment(att)}
              onTrustImageSender={(email) => {
                const lower = email.trim().toLowerCase();
                if (!lower) return;
                const current = settings.trustedImageSenders || [];
                if (current.some((s) => s.toLowerCase() === lower)) return;
                updateSettings({trustedImageSenders: [...current, lower]});
                showToast({
                  title: 'Absender für Bilder freigegeben',
                  description: email,
                });
              }}
              onUnsubscribe={(msg) => {
                if (msg.listUnsubscribeUrl) {
                  if (!/^https?:\/\//i.test(msg.listUnsubscribeUrl.trim())) return;
                  const a = document.createElement('a');
                  a.href = msg.listUnsubscribeUrl.trim();
                  a.target = '_blank';
                  a.rel = 'noopener noreferrer nofollow';
                  a.click();
                  showToast({title: 'Abbestell-Seite geöffnet'});
                } else if (msg.listUnsubscribeMailto) {
                  const parsed = parseMailtoUrl(msg.listUnsubscribeMailto);
                  if (parsed) {
                    openCompose({
                      accountId: msg.accountId,
                      to: parsed.to,
                      subject: parsed.subject || 'Unsubscribe',
                      body: parsed.body || 'Unsubscribe',
                    });
                  }
                }
              }}
              onRsvpReply={(subject, body) => {
                if (!selectedMessage) return;
                const threading = buildReplyThreadingHeaders(selectedMessage);
                openCompose({
                  accountId: selectedMessage.accountId,
                  to: selectedMessage.fromEmail,
                  subject,
                  body,
                  inReplyTo: threading.inReplyTo,
                  references: threading.references,
                });
              }}
            />
          </>
        ) : section === 'rules' ? (
          <RulesView
            onCreateFolder={handleCreateFolder}
            accounts={accounts}
            rules={rules}
            senderProfiles={senderProfiles}
            suggestions={suggestions}
            sensitivity={settings.sortingSensitivity}
            focusedInboxEnabled={settings.focusedInboxEnabled}
            relevantCount={counts.relevantTotal}
            otherCount={counts.otherTotal}
            onChangeSensitivity={(v) => updateSettings({sortingSensitivity: v})}
            onToggleFocusedInbox={(v) => updateSettings({focusedInboxEnabled: v})}
            onAddRule={handleAddRule}
            onToggleRule={handleToggleRule}
            onSetRuleFolder={handleSetRuleFolder}
            onDeleteRule={handleDeleteRule}
            onApplyAllRules={handleApplyAllRules}
            onAcceptSuggestion={handleAcceptSuggestion}
            onDismissSuggestion={handleDismissSuggestion}
            onUpdateSenderDisposition={handleSetSenderDisposition}
          />
        ) : section === 'accounts' ? (
          <AccountsView
            accounts={accounts}
            onAddAccount={handleAddAccount}
            onUpdateAccount={handleUpdateAccount}
            onDeleteAccount={handleDeleteAccount}
            onSaveMailboxes={handleSaveMailboxes}
            onCreateFolder={handleCreateFolder}
          />
        ) : (
          <SettingsView
            settings={settings}
            notificationPermission={notificationPermission}
            systemPermissions={systemPermissions}
            onUpdate={updateSettings}
            onRequestNotifications={handleRequestNotifications}
            onOpenNotificationSettings={() => void openSystemNotificationSettings()}
            onOpenBatterySettings={() => void openSystemBatterySettings()}
            onRefreshPermissions={() => {
              void refreshSystemPermissions().then((next) => {
                showToast({
                  title:
                    next.notifications === 'granted'
                      ? 'Benachrichtigungen sind aktiv'
                      : next.notifications === 'denied'
                        ? 'Benachrichtigungen sind blockiert'
                        : 'Benachrichtigungen noch nicht erlaubt',
                });
              });
            }}
            onOpenPermissionsDialog={() => setPermissionsModalOpen(true)}
            onSendTestNotification={handleSendTestNotification}
            onSimulateIncoming={handleSimulateIncoming}
            onResetDemoData={handleResetDemoData}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            hideDemoActions={IS_BUILT_APP}
            onSecureWipe={() => {
              if (composeSaveTimerRef.current !== null) window.clearTimeout(composeSaveTimerRef.current);
              composeSaveTimerRef.current = null;
              composeSnapshotRef.current = null;
              composeWasOpenRef.current = false;
              setComposeOpen(false);
              void wipeAllSecureData().then(() => {
                const evaluated = applyRulesToMessages(
                  DEFAULT_MESSAGES,
                  DEFAULT_RULES,
                  DEFAULT_SETTINGS.sortingSensitivity,
                  DEFAULT_SENDERS
                );
                persistServerSync(EMPTY_SYNC_STATE);
                setAccounts(DEFAULT_ACCOUNTS);
                setRules(evaluated.rules);
                setMessages(evaluated.messages);
                setSettings(DEFAULT_SETTINGS);
                setSenderProfiles(DEFAULT_SENDERS);
                setSuggestions([]);
                setOutbox([]);
                setAppLocked(false);
                setSelectedMailId(null);
                clearSelection();
                setActiveAccountId('all');
                setActiveFolder('inbox');
                setActiveView('relevant');
                showToast({
                  title: 'Alle lokalen Daten & Schlüssel sicher gelöscht',
                });
              });
            }}
          />
        )}
      </div>

      {/* Mobile Floating Compose Button */}
      {section === 'mail' && !selectedMessage && (
        <button
          type="button"
          onClick={() => openCompose()}
          className="lg:hidden fixed right-4 bottom-20 z-30 min-h-[54px] px-5 inline-flex items-center gap-2.5 rounded-2xl bg-[var(--md-fab-bg)] text-[var(--md-fab-fg)] font-semibold text-sm shadow-lg active:scale-[0.96] transition-transform cursor-pointer"
        >
          <PenSquare className="h-5 w-5" />
          <span>Verfassen</span>
        </button>
      )}

      {/* Mobile Bottom Navigation Bar */}
      {!selectedMessage && (
        <nav
          aria-label="Hauptnavigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 items-center bg-[var(--md-surface)] border-t border-[var(--md-outline)] pb-safe h-[62px]"
        >
          {(
            [
              {id: 'mail', label: 'Eingang', Icon: Inbox, badge: counts.inboxUnread},
              {id: 'rules', label: 'Regeln', Icon: SlidersHorizontal, badge: suggestions.length},
              {id: 'accounts', label: 'Konten', Icon: Users, badge: 0},
              {id: 'settings', label: 'Optionen', Icon: Settings, badge: 0},
            ] as Array<{
              id: AppSection;
              label: string;
              Icon: React.FC<{className?: string}>;
              badge: number;
            }>
          ).map(({id, label, Icon, badge}) => {
            const active = navSection === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => switchSection(id)}
                className="flex flex-col items-center justify-center gap-0.5 h-full cursor-pointer"
              >
                <div
                  className={`relative flex items-center justify-center h-7 w-14 rounded-full transition-colors ${
                    active ? 'bg-[var(--md-nav-indicator)]' : ''
                  }`}
                >
                  <Icon
                    className={`h-[19px] w-[19px] ${
                      active
                        ? 'text-[var(--md-on-primary-container)]'
                        : 'text-[var(--md-text-secondary)]'
                    }`}
                  />
                  {badge > 0 && (
                    <span className="absolute -top-0.5 right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--md-primary)] text-[var(--md-on-primary)] text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {badge}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[11px] leading-none tracking-tight ${
                    active
                      ? 'font-semibold text-[var(--md-text)]'
                      : 'font-medium text-[var(--md-text-muted)]'
                  }`}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Compose Sheet / Modal */}
      <ComposeModal
        key={composeSession.revision}
        open={composeOpen && vaultReady}
        onDraftChange={handleComposeChange}
        accounts={accounts}
        templates={settings.templates}
        contacts={contacts}
        initialDraft={composeDraft}
        onClose={() => setComposeOpen(false)}
        onSend={handleSendMail}
        onSaveDraft={handleSaveDraft}
      />

      {/* Snackbar / Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md flex items-center justify-between gap-3 rounded-2xl bg-[#1c2633] dark:bg-[#e8eff8] text-white dark:text-[#101c2c] px-4 py-3 shadow-xl anim-fade-up"
        >
          <div className="min-w-0">
            <div className="text-sm font-medium truncate">{toast.title}</div>
            {toast.description && (
              <div className="text-xs opacity-80 truncate">{toast.description}</div>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                onClick={toast.onAction}
                className="px-3 py-1.5 rounded-full text-xs font-semibold text-[#8dc2f7] dark:text-[#1a5f9e] hover:bg-white/10 dark:hover:bg-black/5 cursor-pointer whitespace-nowrap"
              >
                {toast.actionLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => setToast(null)}
              className="p-1 rounded-full opacity-75 hover:opacity-100 cursor-pointer"
              aria-label="Hinweis schließen"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <PermissionsModal
        open={permissionsModalOpen}
        status={systemPermissions}
        notificationPreview={settings.notificationPreview}
        onNotificationPreviewChange={(enabled) => updateSettings({notificationPreview: enabled})}
        onClose={() => {
          dismissPermissionPrompt();
          setPermissionsModalOpen(false);
        }}
        onRequestNotifications={() => void handleRequestNotifications()}
        onOpenNotificationSettings={() => void openSystemNotificationSettings()}
        onOpenBatterySettings={() => void openSystemBatterySettings()}
        onRefreshStatus={() => void refreshSystemPermissions()}
      />

      {serverSortingPromptAccount && (
        <ServerSortingPrompt key={serverSortingPromptAccount.id}
          account={serverSortingPromptAccount}
          onSave={async (id, patch) => {
            const next = accountsRef.current.map(a => a.id === id ? {...a, ...patch} : a);
            await saveEncrypted(STORAGE_KEYS.accounts, next);
            setAccounts(prev => prev.map(a => a.id === id ? {...a, ...patch} : a));
          }}
        />
      )}

      <OfflineIndicator />

      <KeyboardShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />

      <MoveToFolderModal
        open={Boolean(moveDialogMeta)}
        title={moveDialogMeta?.title ?? ''}
        currentFolder={moveDialogMeta?.currentFolder}
        currentMailboxPath={moveDialogMeta?.currentMailboxPath}
        currentCategory={moveDialogMeta?.currentCategory}
        customMailboxes={moveDialogMeta?.customMailboxes ?? []}
        multiAccountSelected={moveDialogMeta?.multiAccountSelected}
        onClose={() => setMoveDialogIds(null)}
        onSelectTarget={(target) => {
          if (moveDialogMeta) {
            handleMoveMessagesToTarget(moveDialogMeta.ids, target);
          }
        }}
      />

      {pendingBulkDeleteIds && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-delete-confirm-title"
          onClick={() => setPendingBulkDeleteIds(null)}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-[var(--md-surface-container-high)] p-6 shadow-2xl border border-[var(--md-outline-variant)]/40"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              id="bulk-delete-confirm-title"
              className="text-lg font-semibold text-[var(--md-on-surface)]"
            >
              Endgültig löschen?
            </h2>
            <p className="mt-2 text-sm text-[var(--md-on-surface-variant)]">
              {pendingBulkDeleteIds.length === 1
                ? '1 Nachricht wird dauerhaft entfernt. Das lässt sich nicht rückgängig machen.'
                : `${pendingBulkDeleteIds.length} Nachrichten werden dauerhaft entfernt. Das lässt sich nicht rückgängig machen.`}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingBulkDeleteIds(null)}
                className="rounded-full px-4 py-2 text-sm font-medium text-[var(--md-primary)] hover:bg-[var(--md-primary)]/10 transition-colors"
              >
                Abbrechen
              </button>
              <button
                type="button"
                onClick={confirmBulkDeleteForever}
                className="rounded-full bg-[var(--md-error)] px-5 py-2 text-sm font-medium text-[var(--md-on-error)] hover:opacity-90 transition-opacity"
              >
                Löschen
              </button>
            </div>
          </div>
        </div>
      )}

      {appLocked &&
        settings.appLock?.enabled &&
        (systemPermissions.isNativeAndroid || (settings.appLock.salt && settings.appLock.pinHash)) && (
          <AppLockOverlay
            salt={settings.appLock.salt}
            pinHash={settings.appLock.pinHash}
            isNativeAndroid={systemPermissions.isNativeAndroid}
            onUnlock={() => setAppLocked(false)}
          />
        )}
    </div>
  );
}

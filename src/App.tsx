import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Capacitor} from '@capacitor/core';
import {StatusBar, Style} from '@capacitor/status-bar';
import {
  Archive,
  CheckCheck,
  FileEdit,
  Inbox,
  Menu,
  Moon,
  PenSquare,
  RefreshCw,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Star,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {AccountsView} from './components/AccountsView';
import {ComposeDraft, ComposeModal} from './components/ComposeModal';
import {MailRow} from './components/MailRow';
import {OfflineIndicator} from './components/OfflineIndicator';
import {PWAInstallButton} from './components/PWAInstallButton';
import {ReadingPane} from './components/ReadingPane';
import {RulesView} from './components/RulesView';
import {SettingsView} from './components/SettingsView';
import {applyRulesToMessages, classifyMessage} from './lib/categorizer';
import {getDateGroupLabel} from './lib/format';
import {
  BrowserNotificationState,
  dispatchPushNotification,
  getNotificationPermission,
  getNotificationPermissionAsync,
  requestNotificationPermission,
  shouldNotifyForCategory,
} from './lib/notifications';
import {
  loadEncrypted,
  saveEncrypted,
  wipeAllSecureData,
} from './lib/secureStorage';
import {
  DEFAULT_SETTINGS,
  INITIAL_ACCOUNTS,
  INITIAL_MESSAGES,
  INITIAL_RULES,
  SIMULATED_INCOMING_POOL,
} from './lib/sampleData';
import {
  AppSection,
  AppSettings,
  MailAccount,
  MailCategory,
  MailFolder,
  MailMessage,
  SortingRule,
  ToastNotice,
} from './types/mail';

const STORAGE_KEYS = {
  accounts: 'accounts_v2',
  messages: 'messages_v2',
  rules: 'rules_v2',
  settings: 'settings_v2',
};

const LEGACY_KEYS = {
  accounts: 'fokuspost_accounts_v1',
  messages: 'fokuspost_messages_v1',
  rules: 'fokuspost_rules_v1',
  settings: 'fokuspost_settings_v1',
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
  {id: 'trash', label: 'Papierkorb', Icon: Trash2},
];

export default function App() {
  const [vaultReady, setVaultReady] = useState(false);
  const [accounts, setAccounts] = useState<MailAccount[]>(INITIAL_ACCOUNTS);
  const [messages, setMessages] = useState<MailMessage[]>(INITIAL_MESSAGES);
  const [rules, setRules] = useState<SortingRule[]>(INITIAL_RULES);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const [section, setSection] = useState<AppSection>('mail');
  const [activeFolder, setActiveFolder] = useState<MailFolder>('inbox');
  const [activeCategory, setActiveCategory] = useState<MailCategory>('relevant');
  const [activeAccountId, setActiveAccountId] = useState<string>('all');
  const [quickFilter, setQuickFilter] = useState<'all' | 'unread' | 'starred'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMailId, setSelectedMailId] = useState<string | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationState>(() => getNotificationPermission());

  const [composeOpen, setComposeOpen] = useState(false);
  const [composeDraft, setComposeDraft] = useState<ComposeDraft>({
    accountId: accounts[0]?.id || 'acc-gmail',
    to: '',
    cc: '',
    subject: '',
    body: '',
  });

  const simIndexRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  // Decrypt vault on boot (automatically migrates & removes any old plaintext localStorage keys)
  useEffect(() => {
    let active = true;
    void Promise.all([
      loadEncrypted<MailAccount[]>(STORAGE_KEYS.accounts, LEGACY_KEYS.accounts),
      loadEncrypted<MailMessage[]>(STORAGE_KEYS.messages, LEGACY_KEYS.messages),
      loadEncrypted<SortingRule[]>(STORAGE_KEYS.rules, LEGACY_KEYS.rules),
      loadEncrypted<Partial<AppSettings>>(STORAGE_KEYS.settings, LEGACY_KEYS.settings),
    ]).then(([savedAcc, savedMsg, savedRules, savedSettings]) => {
      if (!active) return;
      if (savedAcc && savedAcc.length > 0) setAccounts(savedAcc);
      if (savedMsg) setMessages(savedMsg);
      if (savedRules) setRules(savedRules);
      if (savedSettings) setSettings({...DEFAULT_SETTINGS, ...savedSettings});
      setVaultReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Persist using AES-256-GCM encrypted storage (only after vault initialization)
  useEffect(() => {
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.accounts, accounts);
  }, [vaultReady, accounts]);

  useEffect(() => {
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.messages, messages);
  }, [vaultReady, messages]);

  useEffect(() => {
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.rules, rules);
  }, [vaultReady, rules]);

  useEffect(() => {
    if (!vaultReady) return;
    void saveEncrypted(STORAGE_KEYS.settings, settings);
  }, [vaultReady, settings]);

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

  // Resolve real native Android notification permission state on boot
  useEffect(() => {
    void getNotificationPermissionAsync().then((state) => {
      setNotificationPermission(state);
    });
  }, []);

  const showToast = useCallback((notice: Omit<ToastNotice, 'id'>) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({...notice, id: String(Date.now())});
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => {
        const next = {...prev, ...patch};
        if (
          patch.sortingSensitivity &&
          patch.sortingSensitivity !== prev.sortingSensitivity
        ) {
          setMessages((msgs) =>
            applyRulesToMessages(msgs, rules, patch.sortingSensitivity!)
          );
        }
        return next;
      });
    },
    [rules]
  );

  const toggleDarkQuick = () => {
    const isCurrentlyDark = document.documentElement.classList.contains('dark');
    updateSettings({themeMode: isCurrentlyDark ? 'light' : 'dark'});
  };

  // Account map for fast lookup
  const accountMap = useMemo(() => {
    const map = new Map<string, MailAccount>();
    for (const a of accounts) map.set(a.id, a);
    return map;
  }, [accounts]);

  // Folder & category counts
  const counts = useMemo(() => {
    const scoped = messages.filter(
      (m) => activeAccountId === 'all' || m.accountId === activeAccountId
    );
    const inbox = scoped.filter((m) => m.folder === 'inbox');
    return {
      inboxUnread: inbox.filter((m) => !m.isRead).length,
      relevantTotal: inbox.filter((m) => m.category === 'relevant').length,
      relevantUnread: inbox.filter((m) => m.category === 'relevant' && !m.isRead).length,
      otherTotal: inbox.filter((m) => m.category === 'other').length,
      otherUnread: inbox.filter((m) => m.category === 'other' && !m.isRead).length,
      starred: scoped.filter((m) => m.isStarred && m.folder !== 'trash').length,
      drafts: scoped.filter((m) => m.folder === 'drafts').length,
    };
  }, [messages, activeAccountId]);

  // Filtered messages
  const visibleMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messages
      .filter((m) => {
        if (activeAccountId !== 'all' && m.accountId !== activeAccountId) return false;
        if (activeFolder === 'starred') {
          if (!m.isStarred || m.folder === 'trash') return false;
        } else if (m.folder !== activeFolder) {
          return false;
        }
        if (
          activeFolder === 'inbox' &&
          settings.focusedInboxEnabled &&
          !q &&
          m.category !== activeCategory
        ) {
          return false;
        }
        if (quickFilter === 'unread' && m.isRead) return false;
        if (quickFilter === 'starred' && !m.isStarred) return false;
        if (q) {
          const hay = `${m.fromName} ${m.fromEmail} ${m.subject} ${m.preview} ${m.body}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      })
      .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
  }, [
    messages,
    activeAccountId,
    activeFolder,
    activeCategory,
    settings.focusedInboxEnabled,
    quickFilter,
    searchQuery,
  ]);

  // Grouped by day
  const groupedMessages = useMemo(() => {
    const groups: Array<{label: string; items: MailMessage[]}> = [];
    for (const msg of visibleMessages) {
      const label = getDateGroupLabel(msg.receivedAt);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(msg);
      } else {
        groups.push({label, items: [msg]});
      }
    }
    return groups;
  }, [visibleMessages]);

  const selectedMessage = useMemo(
    () => messages.find((m) => m.id === selectedMailId) || null,
    [messages, selectedMailId]
  );

  // Actions
  const handleSelectMail = (msg: MailMessage) => {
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
  };

  const handleToggleStar = (id: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? {...m, isStarred: !m.isStarred} : m))
    );
  };

  const handleToggleRead = (id: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? {...m, isRead: !m.isRead} : m))
    );
  };

  const handleArchive = (id: string) => {
    const prevMsg = messages.find((m) => m.id === id);
    if (!prevMsg) return;
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? {...m, folder: 'archive'} : m))
    );
    if (selectedMailId === id) setSelectedMailId(null);
    showToast({
      title: 'Nachricht archiviert',
      actionLabel: 'Rückgängig',
      onAction: () => {
        setMessages((prev) =>
          prev.map((m) => (m.id === id ? {...m, folder: prevMsg.folder} : m))
        );
        setToast(null);
      },
    });
  };

  const handleDelete = (id: string) => {
    const prevMsg = messages.find((m) => m.id === id);
    if (!prevMsg) return;
    if (prevMsg.folder === 'trash') {
      setMessages((prev) => prev.filter((m) => m.id !== id));
      if (selectedMailId === id) setSelectedMailId(null);
      showToast({title: 'Endgültig gelöscht'});
      return;
    }
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? {...m, folder: 'trash'} : m))
    );
    if (selectedMailId === id) setSelectedMailId(null);
    showToast({
      title: 'In Papierkorb verschoben',
      actionLabel: 'Rückgängig',
      onAction: () => {
        setMessages((prev) =>
          prev.map((m) => (m.id === id ? {...m, folder: prevMsg.folder} : m))
        );
        setToast(null);
      },
    });
  };

  const handleRestore = (id: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? {...m, folder: 'inbox'} : m))
    );
    showToast({title: 'Zurück im Posteingang'});
  };

  const handleMoveCategory = (
    id: string,
    target: MailCategory,
    alwaysForSender = false
  ) => {
    const targetMsg = messages.find((m) => m.id === id);
    if (!targetMsg) return;

    if (alwaysForSender) {
      const sender = targetMsg.fromEmail.toLowerCase();
      const newRule: SortingRule = {
        id: `rule-${Date.now()}`,
        matchType: 'sender',
        pattern: sender,
        targetCategory: target,
        createdAt: new Date().toISOString(),
        hitCount: 1,
      };
      const nextRules = [
        newRule,
        ...rules.filter((r) => !(r.matchType === 'sender' && r.pattern.toLowerCase() === sender)),
      ];
      setRules(nextRules);
      setMessages((prev) =>
        applyRulesToMessages(prev, nextRules, settings.sortingSensitivity)
      );
      if (selectedMailId === id) setSelectedMailId(null);
      showToast({
        title: `Regel gespeichert: immer in ${target === 'relevant' ? 'Relevant' : 'Sonstiges'}`,
        description: targetMsg.fromEmail,
      });
      return;
    }

    const prevCat = targetMsg.category;
    const prevReason = targetMsg.categoryReason;
    const prevSource = targetMsg.categorySource;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === id
          ? {
              ...m,
              category: target,
              categorySource: 'manual',
              categoryReason: 'Manuell verschoben',
            }
          : m
      )
    );
    if (selectedMailId === id && activeFolder === 'inbox' && settings.focusedInboxEnabled) {
      setSelectedMailId(null);
    }
    showToast({
      title: `Nach ${target === 'relevant' ? 'Relevant' : 'Sonstiges'} verschoben`,
      actionLabel: 'Immer so',
      onAction: () => {
        handleMoveCategory(id, target, true);
      },
    });
    // Unused guard fallback kept clean
    void prevCat;
    void prevReason;
    void prevSource;
  };

  const handleMarkAllRead = () => {
    const ids = new Set(visibleMessages.map((m) => m.id));
    if (ids.size === 0) return;
    setMessages((prev) =>
      prev.map((m) => (ids.has(m.id) ? {...m, isRead: true} : m))
    );
    showToast({title: `${ids.size} Nachrichten als gelesen markiert`});
  };

  const openCompose = (draft?: Partial<ComposeDraft>) => {
    const fallbackAcc =
      activeAccountId !== 'all' ? activeAccountId : accounts[0]?.id || 'acc-gmail';
    setComposeDraft({
      accountId: draft?.accountId || fallbackAcc,
      to: draft?.to || '',
      cc: draft?.cc || '',
      subject: draft?.subject || '',
      body: draft?.body || '',
      draftId: draft?.draftId,
    });
    setComposeOpen(true);
  };

  const handleSendMail = (draft: ComposeDraft) => {
    const acc = accountMap.get(draft.accountId) || accounts[0];
    const fullBody = acc?.signature
      ? `${draft.body.trim()}\n\n${acc.signature}`
      : draft.body;
    const newMsg: MailMessage = {
      id: `sent-${Date.now()}`,
      accountId: acc.id,
      fromName: acc.displayName,
      fromEmail: acc.email,
      toEmail: draft.to,
      cc: draft.cc || undefined,
      subject: draft.subject,
      preview: draft.body.slice(0, 96).replace(/\n/g, ' '),
      body: fullBody,
      receivedAt: new Date().toISOString(),
      folder: 'sent',
      category: 'relevant',
      categoryScore: 100,
      categoryReason: 'Gesendet',
      categorySource: 'manual',
      isRead: true,
      isStarred: false,
      attachments: [],
    };
    setMessages((prev) => [
      newMsg,
      ...prev.filter((m) => (draft.draftId ? m.id !== draft.draftId : true)),
    ]);
    setComposeOpen(false);
    showToast({title: 'Nachricht gesendet', description: `An ${draft.to}`});
  };

  const handleSaveDraft = (draft: ComposeDraft) => {
    const acc = accountMap.get(draft.accountId) || accounts[0];
    const draftMsg: MailMessage = {
      id: draft.draftId || `draft-${Date.now()}`,
      accountId: acc.id,
      fromName: acc.displayName,
      fromEmail: acc.email,
      toEmail: draft.to,
      cc: draft.cc || undefined,
      subject: draft.subject,
      preview: draft.body.slice(0, 96).replace(/\n/g, ' ') || 'Entwurf',
      body: draft.body,
      receivedAt: new Date().toISOString(),
      folder: 'drafts',
      category: 'relevant',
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
  };

  const handleQuickReply = (text: string) => {
    if (!selectedMessage) return;
    const acc = accountMap.get(selectedMessage.accountId) || accounts[0];
    const replyMsg: MailMessage = {
      id: `sent-${Date.now()}`,
      accountId: acc.id,
      fromName: acc.displayName,
      fromEmail: acc.email,
      toEmail: selectedMessage.fromEmail,
      subject: selectedMessage.subject.startsWith('Re:')
        ? selectedMessage.subject
        : `Re: ${selectedMessage.subject}`,
      preview: text.slice(0, 96),
      body: acc?.signature ? `${text}\n\n${acc.signature}` : text,
      receivedAt: new Date().toISOString(),
      folder: 'sent',
      category: 'relevant',
      categoryScore: 100,
      categoryReason: 'Antwort',
      categorySource: 'manual',
      isRead: true,
      isStarred: false,
      isReplyThread: true,
      attachments: [],
    };
    setMessages((prev) => [replyMsg, ...prev]);
    showToast({title: 'Antwort gesendet', description: `An ${selectedMessage.fromName}`});
  };

  const handleRequestNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotificationPermission(res);
    if (res === 'granted') {
      await dispatchPushNotification(
        'FokusPost Benachrichtigungen aktiv',
        'Du erhältst ab sofort Hinweise für wichtige E-Mails.'
      );
      showToast({title: 'Push-Benachrichtigungen aktiviert'});
    } else if (res === 'denied') {
      showToast({
        title: 'Benachrichtigungen im Browser blockiert',
        description: 'Aktiviere sie in den Website-Einstellungen.',
      });
    } else {
      showToast({title: 'In-App-Benachrichtigungen sind aktiv'});
    }
  };

  const handleSendTestNotification = async () => {
    const sent = await dispatchPushNotification(
      'FokusPost · Test-Benachrichtigung',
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
    setIsSyncing(true);
    window.setTimeout(async () => {
      const template =
        SIMULATED_INCOMING_POOL[simIndexRef.current % SIMULATED_INCOMING_POOL.length];
      simIndexRef.current += 1;

      const classification = classifyMessage(
        {
          fromEmail: template.fromEmail,
          fromName: template.fromName,
          subject: template.subject,
          body: template.body,
          hasUnsubscribeHeader: template.hasUnsubscribeHeader,
        },
        rules,
        settings.sortingSensitivity
      );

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
        folder: 'inbox',
        category: classification.category,
        categoryScore: classification.score,
        categoryReason: classification.reason,
        categorySource: classification.source,
        isRead: false,
        isStarred: false,
        hasUnsubscribeHeader: template.hasUnsubscribeHeader,
        attachments: [],
      };

      setMessages((prev) => [newMsg, ...prev]);
      setIsSyncing(false);

      const catLabel = newMsg.category === 'relevant' ? 'Relevant' : 'Sonstiges';
      if (shouldNotifyForCategory(newMsg.category, settings)) {
        const previewBody = settings.notificationPreview
          ? `${newMsg.fromName}: ${newMsg.subject}`
          : 'Neue wichtige Nachricht im Posteingang.';
        await dispatchPushNotification(`Neue Mail (${catLabel})`, previewBody);
      }

      showToast({
        title: `Neu in „${catLabel}“`,
        description: `${newMsg.fromName} — ${newMsg.subject}`,
        actionLabel: 'Öffnen',
        onAction: () => {
          setSection('mail');
          setActiveFolder('inbox');
          setActiveCategory(newMsg.category);
          setSelectedMailId(newMsg.id);
          setMessages((prev) =>
            prev.map((m) => (m.id === newMsg.id ? {...m, isRead: true} : m))
          );
          setToast(null);
        },
      });
    }, 360);
  };

  // Rules handlers
  const handleAddRule = (input: Omit<SortingRule, 'id' | 'createdAt' | 'hitCount'>) => {
    const rule: SortingRule = {
      ...input,
      id: `rule-${Date.now()}`,
      createdAt: new Date().toISOString(),
      hitCount: 0,
    };
    const nextRules = [rule, ...rules];
    setRules(nextRules);
    setMessages((prev) =>
      applyRulesToMessages(prev, nextRules, settings.sortingSensitivity)
    );
    showToast({title: 'Sortierregel gespeichert & angewendet'});
  };

  const handleDeleteRule = (id: string) => {
    const nextRules = rules.filter((r) => r.id !== id);
    setRules(nextRules);
    setMessages((prev) =>
      applyRulesToMessages(prev, nextRules, settings.sortingSensitivity)
    );
    showToast({title: 'Regel entfernt'});
  };

  // Accounts handlers
  const handleAddAccount = (input: Omit<MailAccount, 'id' | 'lastSyncedAt'>) => {
    const acc: MailAccount = {
      ...input,
      id: `acc-${Date.now()}`,
      lastSyncedAt: new Date().toISOString(),
    };
    setAccounts((prev) => [...prev, acc]);
    showToast({title: 'Konto hinzugefügt', description: acc.email});
  };

  const handleUpdateAccount = (id: string, patch: Partial<MailAccount>) => {
    setAccounts((prev) =>
      prev.map((a) => (a.id === id ? {...a, ...patch} : a))
    );
  };

  const handleDeleteAccount = (id: string) => {
    setAccounts((prev) => prev.filter((a) => a.id !== id));
    if (activeAccountId === id) setActiveAccountId('all');
    showToast({title: 'Konto entfernt'});
  };

  const handleResetDemoData = () => {
    setAccounts(INITIAL_ACCOUNTS);
    setRules(INITIAL_RULES);
    setMessages(INITIAL_MESSAGES);
    setSettings(DEFAULT_SETTINGS);
    setSelectedMailId(null);
    setActiveAccountId('all');
    setActiveFolder('inbox');
    setActiveCategory('relevant');
    showToast({title: 'Beispieldaten wiederhergestellt'});
  };

  const folderLabel =
    FOLDER_ITEMS.find((f) => f.id === activeFolder)?.label || 'Posteingang';

  const isDarkActive =
    settings.themeMode === 'dark' ||
    (settings.themeMode === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  // Reusable navigation sidebar content (desktop + mobile drawer)
  const renderNavContent = (onAfterSelect?: () => void) => (
    <div className="flex flex-col h-full">
      <div className="px-5 pt-5 pb-4 flex items-center justify-between">
        <span className="text-xl font-bold tracking-tight text-[var(--md-text)] whitespace-nowrap">
          FokusPost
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
        {/* Folders */}
        <nav aria-label="Ordner" className="space-y-0.5">
          {FOLDER_ITEMS.map(({id, label, Icon}) => {
            const active = section === 'mail' && activeFolder === id;
            const badge =
              id === 'inbox'
                ? counts.inboxUnread
                : id === 'starred'
                  ? counts.starred
                  : id === 'drafts'
                    ? counts.drafts
                    : 0;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setSection('mail');
                  setActiveFolder(id);
                  setSelectedMailId(null);
                  onAfterSelect?.();
                }}
                className={`w-full min-h-[42px] flex items-center justify-between gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
                  active
                    ? 'bg-[var(--md-nav-indicator)] text-[var(--md-on-primary-container)] font-semibold'
                    : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)] hover:text-[var(--md-text)]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  <span className="truncate">{label}</span>
                </span>
                {badge > 0 && (
                  <span className="text-xs font-semibold tabular-nums">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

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

        {/* App Sections (Desktop sidebar) */}
        <div className="pt-2 border-t border-[var(--md-outline)] space-y-0.5">
          <button
            type="button"
            onClick={() => {
              setSection('rules');
              onAfterSelect?.();
            }}
            className={`w-full min-h-[40px] flex items-center gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
              section === 'rules'
                ? 'bg-[var(--md-nav-indicator)] text-[var(--md-on-primary-container)] font-semibold'
                : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container)]'
            }`}
          >
            <SlidersHorizontal className="h-[18px] w-[18px] shrink-0" />
            <span>Sortierregeln</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSection('accounts');
              onAfterSelect?.();
            }}
            className={`w-full min-h-[40px] flex items-center gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
              section === 'accounts'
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
              setSection('settings');
              onAfterSelect?.();
            }}
            className={`w-full min-h-[40px] flex items-center gap-3 px-3.5 rounded-full text-sm transition cursor-pointer ${
              section === 'settings'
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
            {/* Mail List Column (full screen on mobile unless mail is open) */}
            <section
              className={`flex flex-col h-full min-w-0 bg-[var(--md-surface)] ${
                selectedMessage ? 'hidden lg:flex' : 'flex'
              } w-full lg:w-[390px] xl:w-[425px] lg:shrink-0 lg:border-r border-[var(--md-outline)]`}
            >
              {/* Mobile/Desktop Material You Search Bar */}
              <div className="px-3 pt-2.5 pb-2 pt-safe shrink-0 bg-[var(--md-surface)]">
                <div className="flex items-center gap-1.5 h-12 rounded-full bg-[var(--md-surface-subtle)] px-1.5">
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
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={`In ${folderLabel} suchen`}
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
                  <button
                    type="button"
                    onClick={handleSimulateIncoming}
                    disabled={isSyncing}
                    title="Posteingang aktualisieren (Demo-Mail empfangen)"
                    aria-label="Synchronisieren"
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container-high)] cursor-pointer shrink-0"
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
                    className="lg:hidden min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container-high)] cursor-pointer shrink-0"
                  >
                    {isDarkActive ? (
                      <Sun className="h-4 w-4" />
                    ) : (
                      <Moon className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Outlook-style Focused / Other Switcher */}
              {activeFolder === 'inbox' && settings.focusedInboxEnabled && !searchQuery ? (
                <div className="px-3 pb-2 shrink-0 bg-[var(--md-surface)] border-b border-[var(--md-outline)]">
                  <div className="relative grid grid-cols-2 rounded-full bg-[var(--md-surface-subtle)] p-1">
                    {/* Sliding active indicator */}
                    <div
                      aria-hidden="true"
                      className="absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-[var(--md-surface)] shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.2,0,0,1)]"
                      style={{
                        transform:
                          activeCategory === 'relevant'
                            ? 'translateX(0)'
                            : 'translateX(100%)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCategory('relevant');
                        setSelectedMailId(null);
                      }}
                      className={`relative z-10 min-h-[38px] rounded-full text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                        activeCategory === 'relevant'
                          ? 'text-[var(--md-primary)]'
                          : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                      }`}
                    >
                      <span>Relevant</span>
                      {counts.relevantUnread > 0 && (
                        <span className="text-xs font-semibold tabular-nums opacity-85">
                          {counts.relevantUnread}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCategory('other');
                        setSelectedMailId(null);
                      }}
                      className={`relative z-10 min-h-[38px] rounded-full text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                        activeCategory === 'other'
                          ? 'text-[var(--md-primary)]'
                          : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                      }`}
                    >
                      <span>Sonstiges</span>
                      {counts.otherUnread > 0 && (
                        <span className="text-xs font-semibold tabular-nums opacity-85">
                          {counts.otherUnread}
                        </span>
                      )}
                    </button>
                  </div>

                  {/* Quick inline filter row */}
                  <div className="mt-2 px-1 flex items-center justify-between gap-2 text-xs">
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
                              ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                              : 'text-[var(--md-text-muted)] hover:text-[var(--md-text)]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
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
                  </div>
                </div>
              ) : (
                <div className="px-4 pb-2.5 flex items-center justify-between border-b border-[var(--md-outline)]">
                  <span className="text-sm font-semibold text-[var(--md-text)]">
                    {searchQuery ? `Suchergebnisse (${visibleMessages.length})` : folderLabel}
                  </span>
                  {activeAccountId !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setActiveAccountId('all')}
                      className="text-xs font-medium text-[var(--md-primary)] cursor-pointer"
                    >
                      Alle Konten
                    </button>
                  )}
                </div>
              )}

              {/* Grouped scrollable mail list */}
              <div className="flex-1 overflow-y-auto mail-scroll pb-24 lg:pb-6">
                {groupedMessages.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full px-8 py-16 text-center">
                    <div className="h-14 w-14 rounded-3xl bg-[var(--md-surface-subtle)] flex items-center justify-center text-[var(--md-text-muted)]">
                      <Inbox className="h-6 w-6" />
                    </div>
                    <h3 className="mt-4 text-base font-semibold text-[var(--md-text)]">
                      Alles erledigt
                    </h3>
                    <p className="mt-1 text-xs text-[var(--md-text-muted)] max-w-[240px]">
                      {searchQuery
                        ? 'Keine E-Mails passen zu deiner Suche.'
                        : activeFolder === 'inbox' && activeCategory === 'relevant'
                          ? 'Keine weiteren Nachrichten im Reiter „Relevant“.'
                          : 'Dieser Bereich ist aktuell leer.'}
                    </p>
                  </div>
                ) : (
                  groupedMessages.map((group) => (
                    <div key={group.label}>
                      <div className="sticky top-0 z-10 px-4 py-1.5 bg-[var(--md-surface)]/95 backdrop-blur-sm border-b border-[var(--md-outline)] text-[11.5px] font-semibold text-[var(--md-text-muted)]">
                        {group.label}
                      </div>
                      {group.items.map((msg) => (
                        <MailRow
                          key={msg.id}
                          message={msg}
                          account={
                            activeAccountId === 'all'
                              ? accountMap.get(msg.accountId)
                              : undefined
                          }
                          isSelected={msg.id === selectedMailId}
                          showAvatar={settings.showAvatars}
                          showCategoryReason={settings.showCategoryReason}
                          compact={settings.compactDensity}
                          swipeRight={settings.swipeRight}
                          swipeLeft={settings.swipeLeft}
                          onSelect={() => handleSelectMail(msg)}
                          onToggleStar={() => handleToggleStar(msg.id)}
                          onToggleRead={() => handleToggleRead(msg.id)}
                          onArchive={() => handleArchive(msg.id)}
                          onDelete={() => handleDelete(msg.id)}
                          onMoveCategory={() =>
                            handleMoveCategory(
                              msg.id,
                              msg.category === 'relevant' ? 'other' : 'relevant',
                              false
                            )
                          }
                        />
                      ))}
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Right Reading Pane (desktop always visible, mobile full screen when selected) */}
            <ReadingPane
              message={selectedMessage}
              account={
                selectedMessage
                  ? accountMap.get(selectedMessage.accountId)
                  : undefined
              }
              onBack={() => setSelectedMailId(null)}
              onToggleStar={() => selectedMessage && handleToggleStar(selectedMessage.id)}
              onToggleRead={() => selectedMessage && handleToggleRead(selectedMessage.id)}
              onArchive={() => selectedMessage && handleArchive(selectedMessage.id)}
              onDelete={() => selectedMessage && handleDelete(selectedMessage.id)}
              onRestore={() => selectedMessage && handleRestore(selectedMessage.id)}
              onMoveCategory={(target, always) =>
                selectedMessage && handleMoveCategory(selectedMessage.id, target, always)
              }
              onReply={(mode) => {
                if (!selectedMessage) return;
                openCompose({
                  accountId: selectedMessage.accountId,
                  to: mode === 'reply' ? selectedMessage.fromEmail : '',
                  subject:
                    mode === 'reply'
                      ? selectedMessage.subject.startsWith('Re:')
                        ? selectedMessage.subject
                        : `Re: ${selectedMessage.subject}`
                      : `Fwd: ${selectedMessage.subject}`,
                  body:
                    mode === 'forward'
                      ? `\n\n--- Weitergeleitete Nachricht ---\nVon: ${selectedMessage.fromName} <${selectedMessage.fromEmail}>\nBetreff: ${selectedMessage.subject}\n\n${selectedMessage.body}`
                      : '',
                });
              }}
              onQuickReply={handleQuickReply}
            />
          </>
        ) : section === 'rules' ? (
          <RulesView
            rules={rules}
            sensitivity={settings.sortingSensitivity}
            focusedInboxEnabled={settings.focusedInboxEnabled}
            relevantCount={counts.relevantTotal}
            otherCount={counts.otherTotal}
            onChangeSensitivity={(v) => updateSettings({sortingSensitivity: v})}
            onToggleFocusedInbox={(v) => updateSettings({focusedInboxEnabled: v})}
            onAddRule={handleAddRule}
            onDeleteRule={handleDeleteRule}
          />
        ) : section === 'accounts' ? (
          <AccountsView
            accounts={accounts}
            onAddAccount={handleAddAccount}
            onUpdateAccount={handleUpdateAccount}
            onDeleteAccount={handleDeleteAccount}
          />
        ) : (
          <SettingsView
            settings={settings}
            notificationPermission={notificationPermission}
            onUpdate={updateSettings}
            onRequestNotifications={handleRequestNotifications}
            onSendTestNotification={handleSendTestNotification}
            onSimulateIncoming={handleSimulateIncoming}
            onResetDemoData={handleResetDemoData}
            onSecureWipe={() => {
              void wipeAllSecureData().then(() => {
                setAccounts(INITIAL_ACCOUNTS);
                setRules(INITIAL_RULES);
                setMessages(INITIAL_MESSAGES);
                setSettings(DEFAULT_SETTINGS);
                setSelectedMailId(null);
                setActiveAccountId('all');
                setActiveFolder('inbox');
                setActiveCategory('relevant');
                showToast({
                  title: 'Alle lokalen Daten & Schlüssel sicher gelöscht',
                });
              });
            }}
          />
        )}
      </div>

      {/* Mobile Floating Compose Button (Material 3 Extended FAB) */}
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

      {/* Mobile Bottom Navigation Bar (Material You) */}
      {!selectedMessage && (
        <nav
          aria-label="Hauptnavigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 items-center bg-[var(--md-surface)]/95 backdrop-blur-md border-t border-[var(--md-outline)] pb-safe h-[62px]"
        >
          {(
            [
              {id: 'mail', label: 'Eingang', Icon: Inbox, badge: counts.inboxUnread},
              {id: 'rules', label: 'Regeln', Icon: SlidersHorizontal, badge: 0},
              {id: 'accounts', label: 'Konten', Icon: Users, badge: 0},
              {id: 'settings', label: 'Optionen', Icon: Settings, badge: 0},
            ] as Array<{
              id: AppSection;
              label: string;
              Icon: React.FC<{className?: string}>;
              badge: number;
            }>
          ).map(({id, label, Icon, badge}) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setSection(id);
                  if (id === 'mail') setSelectedMailId(null);
                }}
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
        open={composeOpen}
        accounts={accounts}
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

      <OfflineIndicator />
    </div>
  );
}

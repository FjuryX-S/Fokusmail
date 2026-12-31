/**
 * Ansicht zur Verwaltung von E-Mail-Konten: Anbieter-Auto-Erkennung, Live-IMAP/SMTP-Verbindungstest,
 * Alias-Verwaltung, Ordner-, Signatur- und Server-Sortiereinstellungen.
 */
import React, {useState} from 'react';
import {useBackLayer} from '../hooks/useBackLayer';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  deleteAccountCredentials,
  saveAccountCredentials,
  verifyImapLogin,
  verifySmtpLogin,
} from '../lib/imapClient';
import {detectProviderFromEmail, getProviderById, PROVIDER_PROFILES} from '../lib/providers';
import {
  stripControlChars,
  validateEmailAddress,
  validateImapPassword,
  validateImapUsername,
  validateMailHost,
  validateSecurePort,
} from '../lib/security';
import {AccountAlias, MailAccount, ProviderId, SyncInterval, SyncMailbox} from '../types/mail';
import type {CreateFolderResult} from './NewFolderForm';
import {MailboxSettings} from './MailboxSettings';
import {AccountServerSortingSettings} from './AccountServerSortingSettings';
import {AccountSignatureSettings} from './AccountSignatureSettings';

type AuthMode = 'password' | 'oauth' | 'local';

interface AccountsViewProps {
  accounts: MailAccount[];
  onAddAccount: (
    account: Omit<MailAccount, 'id' | 'lastSyncedAt'>,
    credentials?: {username: string; password: string}
  ) => Promise<void>;
  onUpdateAccount: (id: string, patch: Partial<MailAccount>) => void;
  onDeleteAccount: (id: string) => void;
  /** Saves the folder selection of an account and synchronizes it. */
  onSaveMailboxes: (id: string, mailboxes: SyncMailbox[]) => void;
  onCreateFolder: (accountId: string, name: string) => Promise<CreateFolderResult>;
}

const SYNC_LABELS: Record<SyncInterval, string> = {
  push: 'Sofort (Push)',
  '15m': 'Alle 15 Min.',
  '30m': 'Alle 30 Min.',
  manual: 'Manuell',
};

function getAuthBadge(acc: MailAccount): {label: string; tone: 'ok' | 'local' | 'fail' | 'none'} {
  if (acc.authStatus === 'verified') {
    return {label: 'TLS angemeldet', tone: 'ok'};
  }
  if (acc.authStatus === 'saved_local' || acc.hasStoredCredentials) {
    return {label: 'Login lokal gespeichert', tone: 'local'};
  }
  if (acc.authStatus === 'failed') {
    return {label: 'Anmeldung fehlgeschlagen', tone: 'fail'};
  }
  return {label: 'Nicht angemeldet', tone: 'none'};
}

export const AccountsView: React.FC<AccountsViewProps> = ({
  accounts,
  onAddAccount,
  onUpdateAccount,
  onDeleteAccount,
  onSaveMailboxes,
  onCreateFolder,
}) => {
  // Add Account Modal state
  const [showAdd, setShowAdd] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('password');
  const [providerId, setProviderId] = useState<ProviderId>('gmail');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [saveCreds, setSaveCreds] = useState(true);
  const [verifySmtpToo, setVerifySmtpToo] = useState(true);
  const [imapHost, setImapHost] = useState('imap.gmail.com');
  const [imapPort, setImapPort] = useState(993);
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(465);
  const [encryption, setEncryption] = useState<'SSL/TLS' | 'STARTTLS'>('SSL/TLS');
  const [syncInterval] = useState<SyncInterval>('push');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');
  const [smtpWarning, setSmtpWarning] = useState('');
  const [offlineFallbackReady, setOfflineFallbackReady] = useState(false);
  const [offlineMessage, setOfflineMessage] = useState('');

  // Selected account sub-page state
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'folders' | 'sorting' | 'signature'>(
    'overview'
  );
  const [newAliasEmail, setNewAliasEmail] = useState('');
  const [newAliasName, setNewAliasName] = useState('');
  const [newAliasSig, setNewAliasSig] = useState('');
  const [aliasError, setAliasError] = useState('');

  // Login / Re-auth modal for existing account
  const [loginAccount, setLoginAccount] = useState<MailAccount | null>(null);
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginShowPass, setLoginShowPass] = useState(false);
  const [loginSaveCreds, setLoginSaveCreds] = useState(true);
  const [loginCheckSmtp, setLoginCheckSmtp] = useState(true);
  const [loginBusy, setLoginBusy] = useState(false);

  useBackLayer(showAdd, () => setShowAdd(false));
  useBackLayer(loginAccount !== null, () => setLoginAccount(null));
  useBackLayer(selectedAccountId !== null && !showAdd && !loginAccount, () =>
    setSelectedAccountId(null)
  );
  const [loginError, setLoginError] = useState('');
  const [loginSuccess, setLoginSuccess] = useState('');
  const [loginOfflineReady, setLoginOfflineReady] = useState(false);

  const resetAddForm = () => {
    setAuthMode('password');
    setDisplayName('');
    setEmail('');
    setUsername('');
    setUsernameTouched(false);
    setPassword('');
    setShowPassword(false);
    setSaveCreds(true);
    setVerifySmtpToo(true);
    setError('');
    setSmtpWarning('');
    setOfflineFallbackReady(false);
    setOfflineMessage('');
    setVerifying(false);
  };

  const selectProvider = (id: ProviderId) => {
    const p = getProviderById(id);
    setProviderId(id);
    setImapHost(p.imapHost);
    setImapPort(p.imapPort);
    setSmtpHost(p.smtpHost);
    setSmtpPort(p.smtpPort);
    setEncryption(p.encryption);
    setOfflineFallbackReady(false);
    setSmtpWarning('');
    setError('');
    if (id === 'outlook') {
      setAuthMode('oauth');
    } else if (authMode === 'oauth') {
      setAuthMode('password');
    }
  };

  const handleEmailChange = (val: string) => {
    setEmail(val);
    if (!usernameTouched) {
      setUsername(val);
    }
    setError('');
    setOfflineFallbackReady(false);
    const detected = detectProviderFromEmail(val);
    // Only auto-switch provider servers when the detected provider actually changes
    if (detected && detected.id !== providerId) {
      selectProvider(detected.id);
    }
  };

  const validateBaseFields = () => {
    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) return {ok: false as const, error: emailCheck.error || 'Ungültige E-Mail-Adresse.'};

    const imapCheck = validateMailHost(imapHost, 'IMAP');
    if (!imapCheck.valid) return {ok: false as const, error: imapCheck.error || 'Ungültiger IMAP-Server.'};

    const imapPortCheck = validateSecurePort(imapPort, 'IMAP');
    if (!imapPortCheck.valid) return {ok: false as const, error: imapPortCheck.error || 'Unsicherer IMAP-Port.'};

    const smtpCheck = validateMailHost(smtpHost, 'SMTP');
    if (!smtpCheck.valid) return {ok: false as const, error: smtpCheck.error || 'Ungültiger SMTP-Server.'};

    const smtpPortCheck = validateSecurePort(smtpPort, 'SMTP');
    if (!smtpPortCheck.valid) return {ok: false as const, error: smtpPortCheck.error || 'Unsicherer SMTP-Port.'};

    return {
      ok: true as const,
      email: emailCheck.value,
      imapHost: imapCheck.value,
      smtpHost: smtpCheck.value,
    };
  };

  const validateAddFieldsWithPassword = () => {
    const base = validateBaseFields();
    if (!base.ok) return base;

    const userCheck = validateImapUsername(username || base.email);
    if (!userCheck.valid) return {ok: false as const, error: userCheck.error || 'Ungültiger Benutzername.'};

    const passCheck = validateImapPassword(password);
    if (!passCheck.valid) return {ok: false as const, error: passCheck.error || 'Ungültiges Passwort.'};

    if (imapPort !== 993) {
      return {
        ok: false as const,
        error: 'Für den verschlüsselten Live-Login wird IMAP SSL/TLS über Port 993 benötigt.',
      };
    }

    if (verifySmtpToo && smtpPort !== 465 && smtpPort !== 587) {
      return {
        ok: false as const,
        error: 'Für SMTP werden nur Port 465 (SSL/TLS) oder Port 587 (STARTTLS) unterstützt.',
      };
    }

    return {
      ...base,
      username: userCheck.value,
    };
  };

  const finishAddAccount = async (
    valid: {email: string; username?: string; imapHost: string; smtpHost: string},
    authStatus: MailAccount['authStatus'],
    withCredentials: boolean,
    inboxTotal?: number,
    inboxUnseen?: number
  ) => {
    const provider = getProviderById(providerId);
    const safeName = stripControlChars(displayName);
    setVerifying(true);
    try {
      await onAddAccount(
      {
        displayName: safeName || `${provider.shortName} (${valid.email.split('@')[0]})`,
        email: valid.email,
        providerId,
        imapHost: valid.imapHost,
        imapPort,
        smtpHost: valid.smtpHost,
        smtpPort,
        encryption,
        syncInterval,
        enabled: true,
        color: provider.accentHex,
        signature: 'Viele Grüße',
        username: valid.username,
        authStatus,
        hasStoredCredentials: withCredentials,
        lastVerifiedAt: authStatus === 'verified' ? new Date().toISOString() : undefined,
        inboxTotal,
        inboxUnseen,
      },
      withCredentials && valid.username && password
        ? {username: valid.username, password}
        : undefined
    );
      setPassword('');
      setShowAdd(false);
      resetAddForm();
    } catch {
      setError('Das Konto konnte nicht sicher gespeichert werden. Bitte versuche es erneut oder starte FokusMail neu.');
    } finally {
      setVerifying(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifying) return;
    setError('');
    setSmtpWarning('');
    setOfflineFallbackReady(false);

    if (authMode === 'local') {
      const base = validateBaseFields();
      if (!base.ok) {
        setError(base.error);
        return;
      }
      await finishAddAccount(base, 'unverified', false);
      return;
    }

    if (authMode === 'oauth') {
      setError(
        'OAuth 2.0 (Google / Microsoft) benötigt eine registrierte Client-ID und OAuth-Weiterleitung. Nutze für Gmail, iCloud oder Yahoo vorübergehend ein App-Passwort unter „Passwort / App-Passwort“ oder lege das Konto lokal an.'
      );
      return;
    }

    const valid = validateAddFieldsWithPassword();
    if (!valid.ok) {
      setError(valid.error);
      return;
    }

    setVerifying(true);
    const imapRes = await verifyImapLogin({
      imapHost: valid.imapHost,
      imapPort,
      username: valid.username,
      password,
    });

    if (imapRes.status === 'offline_no_server') {
      setVerifying(false);
      setOfflineFallbackReady(true);
      setOfflineMessage(imapRes.message);
      return;
    }

    if (!imapRes.ok) {
      setVerifying(false);
      setError(`IMAP: ${imapRes.message}`);
      return;
    }

    if (verifySmtpToo) {
      const smtpRes = await verifySmtpLogin({
        smtpHost: valid.smtpHost,
        smtpPort,
        username: valid.username,
        password,
      });
      setVerifying(false);
      if (!smtpRes.ok) {
        setError(`IMAP erfolgreich bestätigt, aber SMTP fehlgeschlagen: ${smtpRes.message}`);
        setSmtpWarning(
          'Tipp: Prüfe SMTP-Server und Port (465 SSL/TLS oder 587 STARTTLS) oder deaktiviere die SMTP-Prüfung, wenn du nur den Empfang prüfen möchtest.'
        );
        return;
      }
    } else {
      setVerifying(false);
    }

    await finishAddAccount(valid, 'verified', saveCreds, imapRes.inboxTotal, imapRes.inboxUnseen);
  };

  const handleSaveOfflineAccount = async () => {
    if (verifying) return;
    const valid = validateAddFieldsWithPassword();
    if (!valid.ok) {
      setError(valid.error);
      return;
    }
    await finishAddAccount(valid, 'saved_local', saveCreds);
  };

  const openLoginModal = (acc: MailAccount) => {
    setLoginAccount(acc);
    setLoginUser(acc.username || acc.email);
    setLoginPass('');
    setLoginShowPass(false);
    setLoginSaveCreds(true);
    setLoginCheckSmtp(acc.smtpPort === 465 || acc.smtpPort === 587);
    setLoginBusy(false);
    setLoginError('');
    setLoginSuccess('');
    setLoginOfflineReady(false);
  };

  const handleReauthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginAccount) return;
    setLoginError('');
    setLoginSuccess('');
    setLoginOfflineReady(false);

    const userCheck = validateImapUsername(loginUser);
    if (!userCheck.valid) {
      setLoginError(userCheck.error || 'Ungültiger Benutzername.');
      return;
    }
    const passCheck = validateImapPassword(loginPass);
    if (!passCheck.valid) {
      setLoginError(passCheck.error || 'Ungültiges Passwort.');
      return;
    }

    setLoginBusy(true);
    const imapRes = await verifyImapLogin({
      imapHost: loginAccount.imapHost,
      imapPort: loginAccount.imapPort,
      username: userCheck.value,
      password: loginPass,
    });

    if (imapRes.status === 'offline_no_server') {
      setLoginBusy(false);
      setLoginOfflineReady(true);
      setLoginError(imapRes.message);
      return;
    }

    if (!imapRes.ok) {
      setLoginBusy(false);
      onUpdateAccount(loginAccount.id, {authStatus: 'failed'});
      setLoginError(`IMAP: ${imapRes.message}`);
      return;
    }

    let smtpNote = '';
    if (loginCheckSmtp && (loginAccount.smtpPort === 465 || loginAccount.smtpPort === 587)) {
      const smtpRes = await verifySmtpLogin({
        smtpHost: loginAccount.smtpHost,
        smtpPort: loginAccount.smtpPort,
        username: userCheck.value,
        password: loginPass,
      });
      if (!smtpRes.ok) {
        setLoginBusy(false);
        setLoginError(`IMAP OK, aber SMTP fehlgeschlagen: ${smtpRes.message}`);
        return;
      }
      smtpNote = ' · SMTP TLS OK';
    }

    setLoginBusy(false);
    let stored = false;
    if (loginSaveCreds) {
      stored = await saveAccountCredentials(loginAccount.id, userCheck.value, loginPass);
    }
    onUpdateAccount(loginAccount.id, {
      username: userCheck.value,
      authStatus: 'verified',
      hasStoredCredentials: stored || loginAccount.hasStoredCredentials,
      lastVerifiedAt: new Date().toISOString(),
      lastSyncedAt: new Date().toISOString(),
      inboxTotal: imapRes.inboxTotal,
      inboxUnseen: imapRes.inboxUnseen,
    });
    setLoginPass('');
    setLoginSuccess(
      typeof imapRes.inboxTotal === 'number'
        ? `IMAP TLS OK (${imapRes.inboxTotal} Mails, ${imapRes.inboxUnseen ?? 0} ungelesen)${smtpNote}.`
        : `IMAP TLS OK${smtpNote}.`
    );
  };

  const handleSaveReauthOffline = async () => {
    if (!loginAccount) return;
    const userCheck = validateImapUsername(loginUser);
    const passCheck = validateImapPassword(loginPass);
    if (!userCheck.valid) {
      setLoginError(userCheck.error || 'Ungültiger Benutzername.');
      return;
    }
    if (!passCheck.valid) {
      setLoginError(passCheck.error || 'Ungültiges Passwort.');
      return;
    }
    const stored = await saveAccountCredentials(loginAccount.id, userCheck.value, loginPass);
    if (!stored) {
      setLoginError('Verschlüsselter Speicher ist in diesem Browser nicht verfügbar.');
      return;
    }
    onUpdateAccount(loginAccount.id, {
      username: userCheck.value,
      authStatus: 'saved_local',
      hasStoredCredentials: true,
    });
    setLoginPass('');
    setLoginAccount(null);
  };

  const handleClearCredentials = async (acc: MailAccount) => {
    await deleteAccountCredentials(acc.id);
    onUpdateAccount(acc.id, {
      hasStoredCredentials: false,
      authStatus: 'unverified',
      inboxTotal: undefined,
      inboxUnseen: undefined,
    });
    if (loginAccount?.id === acc.id) {
      setLoginAccount(null);
    }
  };

  const activeProvider = getProviderById(providerId);
  const showAppPasswordSpaceHint =
    (providerId === 'gmail' || providerId === 'icloud' || providerId === 'yahoo') &&
    /\s/.test(password);

  const selectedAccount = selectedAccountId
    ? accounts.find((a) => a.id === selectedAccountId) ?? null
    : null;

  return (
    <div className="flex-1 overflow-y-auto mail-scroll bg-[var(--md-bg)] px-4 sm:px-8 py-6 pb-24 lg:pb-10 anim-fade-up">
      {selectedAccount ? (
        (() => {
          const p = getProviderById(selectedAccount.providerId);
          const badge = getAuthBadge(selectedAccount);
          const tabs: Array<{id: 'overview' | 'folders' | 'sorting' | 'signature'; label: string}> = [
            {id: 'overview', label: 'Übersicht & Server'},
            {id: 'folders', label: 'Ordner'},
            {id: 'sorting', label: 'Sortierung'},
            {id: 'signature', label: 'Signatur'},
          ];
          return (
            <div className="max-w-4xl mx-auto space-y-5">
              <button
                type="button"
                onClick={() => setSelectedAccountId(null)}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--md-primary)] hover:underline cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                Alle Konten
              </button>

              <div className="rounded-3xl bg-[var(--md-surface)] border border-[var(--md-outline)] p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className="h-12 w-12 rounded-2xl flex items-center justify-center text-white font-bold text-sm shrink-0"
                    style={{backgroundColor: selectedAccount.color || p.accentHex}}
                  >
                    {p.shortName.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <h1 className="text-xl font-bold text-[var(--md-text)] truncate">
                      {selectedAccount.displayName}
                    </h1>
                    <div className="text-sm text-[var(--md-text-secondary)] truncate">
                      {selectedAccount.email} · {p.shortName}
                    </div>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                    badge.tone === 'ok'
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : badge.tone === 'local'
                        ? 'text-sky-700 dark:text-sky-300'
                        : badge.tone === 'fail'
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-[var(--md-text-muted)]'
                  }`}
                >
                  {badge.tone === 'ok' ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : badge.tone === 'fail' ? (
                    <AlertCircle className="h-4 w-4" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" />
                  )}
                  {badge.label}
                </span>
              </div>

              <div
                role="tablist"
                aria-label="Kontobereiche"
                className="flex flex-wrap gap-1.5 rounded-2xl bg-[var(--md-surface-subtle)] p-1 border border-[var(--md-outline)]"
              >
                {tabs.map((tab) => {
                  const active = detailTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setDetailTab(tab.id)}
                      className={`min-h-[38px] px-4 rounded-xl text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-sm'
                          : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {detailTab === 'overview' && (
                <div className="rounded-3xl bg-[var(--md-surface)] border border-[var(--md-outline)] p-5 sm:p-6 space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4">
                      <div className="text-[var(--md-text-muted)]">Empfang (IMAP)</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-[var(--md-text)]">
                        {selectedAccount.imapHost}:{selectedAccount.imapPort}
                      </div>
                      <div className="mt-1 text-[var(--md-text-muted)]">
                        {selectedAccount.encryption}
                      </div>
                    </div>
                    <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4">
                      <div className="text-[var(--md-text-muted)]">Versand (SMTP)</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-[var(--md-text)]">
                        {selectedAccount.smtpHost}:{selectedAccount.smtpPort}
                      </div>
                      <div className="mt-1 text-[var(--md-text-muted)]">
                        {selectedAccount.smtpPort === 465 ? 'SSL/TLS' : 'STARTTLS'}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[var(--md-outline)] flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-[var(--md-text)]">Konto aktiv</div>
                      <div className="text-xs text-[var(--md-text-muted)]">
                        Pausierte Konten werden beim Abrufen übersprungen.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={selectedAccount.enabled}
                      onClick={() =>
                        onUpdateAccount(selectedAccount.id, {enabled: !selectedAccount.enabled})
                      }
                      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors cursor-pointer ${
                        selectedAccount.enabled
                          ? 'bg-[var(--md-primary)]'
                          : 'bg-[var(--md-surface-container-high)]'
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                          selectedAccount.enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <button type="button" onClick={() => setDetailTab('sorting')}
                    className="w-full text-left rounded-2xl bg-[var(--md-surface-subtle)] p-4 border border-[var(--md-outline)]">
                    <span className="block text-sm font-medium text-[var(--md-text)]">Sonstiges auf dem Server sortieren</span>
                    <span className="block mt-1 text-xs text-[var(--md-text-muted)]">
                      {selectedAccount.serverSorting?.moveOtherToFolder ? 'Aktiv · Einstellungen öffnen' : 'Nicht aktiv · Jetzt einrichten'}
                    </span>
                  </button>

                  <div className="pt-2 border-t border-[var(--md-outline)] flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-[var(--md-text)]">
                        Synchronisierung
                      </div>
                      <div className="text-xs text-[var(--md-text-muted)]">
                        Intervall für dieses Konto.
                      </div>
                    </div>
                    <select
                      value={selectedAccount.syncInterval}
                      onChange={(e) =>
                        onUpdateAccount(selectedAccount.id, {
                          syncInterval: e.target.value as SyncInterval,
                        })
                      }
                      aria-label="Synchronisierung"
                      className="min-h-[40px] rounded-full bg-[var(--md-surface-subtle)] px-4 text-xs font-medium text-[var(--md-text)] focus:outline-none cursor-pointer"
                    >
                      {(Object.keys(SYNC_LABELS) as SyncInterval[]).map((k) => (
                        <option key={k} value={k} className="bg-[var(--md-surface)]">
                          {SYNC_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="pt-4 border-t border-[var(--md-outline)] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openLoginModal(selectedAccount)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] px-4 text-xs font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        {selectedAccount.authStatus === 'verified' ? 'Login prüfen' : 'Anmelden'}
                      </button>
                      {selectedAccount.hasStoredCredentials && (
                        <button
                          type="button"
                          onClick={() => void handleClearCredentials(selectedAccount)}
                          className="min-h-[40px] px-4 rounded-full border border-[var(--md-outline-strong)] text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                        >
                          Zugangsdaten löschen
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteAccount(selectedAccount.id);
                        setSelectedAccountId(null);
                      }}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-4 rounded-full bg-rose-50 dark:bg-rose-950/40 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Konto entfernen
                    </button>
                  </div>

                  {/* Sender Identities / Aliases */}
                  <div className="pt-4 border-t border-[var(--md-outline)] space-y-3">
                    <div>
                      <div className="text-sm font-semibold text-[var(--md-text)]">
                        Weitere Absender-Adressen (Aliase)
                      </div>
                      <p className="text-xs text-[var(--md-text-muted)] mt-0.5">
                        Wähle beim Verfassen zusätzliche Identitäten mit eigenem Namen und optionaler Signatur.
                      </p>
                    </div>
                    {(selectedAccount.aliases || []).length > 0 && (
                      <div className="space-y-2">
                        {(selectedAccount.aliases || []).map((alias) => (
                          <div
                            key={alias.id}
                            className="rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 py-2.5 flex items-start justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[var(--md-text)] truncate">
                                {alias.displayName} &lt;{alias.email}&gt;
                              </div>
                              {alias.signature && (
                                <div className="text-[11px] text-[var(--md-text-muted)] truncate mt-0.5">
                                  Signatur: {alias.signature}
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateAccount(selectedAccount.id, {
                                  aliases: (selectedAccount.aliases || []).filter(
                                    (a) => a.id !== alias.id
                                  ),
                                })
                              }
                              aria-label={`Alias ${alias.email} entfernen`}
                              className="p-1.5 rounded-full text-[var(--md-text-muted)] hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-950/50 cursor-pointer shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="email"
                        value={newAliasEmail}
                        onChange={(e) => {
                          setNewAliasEmail(e.target.value);
                          setAliasError('');
                        }}
                        placeholder="alias@beispiel.de"
                        className="min-h-[38px] rounded-xl bg-[var(--md-surface-subtle)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={newAliasName}
                        onChange={(e) => setNewAliasName(e.target.value)}
                        placeholder="Anzeigename (optional)"
                        className="min-h-[38px] rounded-xl bg-[var(--md-surface-subtle)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={newAliasSig}
                        onChange={(e) => setNewAliasSig(e.target.value)}
                        placeholder="Eigene Signatur (optional)"
                        className="flex-1 min-h-[38px] rounded-xl bg-[var(--md-surface-subtle)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const emailCheck = validateEmailAddress(newAliasEmail);
                          if (!emailCheck.valid) {
                            setAliasError(emailCheck.error || 'Ungültige E-Mail-Adresse.');
                            return;
                          }
                          const nextAlias: AccountAlias = {
                            id: `alias-${Date.now()}`,
                            email: emailCheck.value,
                            displayName:
                              stripControlChars(newAliasName.trim()) || selectedAccount.displayName,
                            signature: newAliasSig.trim() || undefined,
                          };
                          onUpdateAccount(selectedAccount.id, {
                            aliases: [...(selectedAccount.aliases || []), nextAlias],
                          });
                          setNewAliasEmail('');
                          setNewAliasName('');
                          setNewAliasSig('');
                          setAliasError('');
                        }}
                        className="min-h-[38px] px-4 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] text-xs font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap"
                      >
                        Alias hinzufügen
                      </button>
                    </div>
                    {aliasError && (
                      <div className="text-xs text-rose-700 dark:text-rose-300">{aliasError}</div>
                    )}
                  </div>

                  {/* Optional OAuth 2.0 public Client-ID (PKCE, no secrets embedded) */}
                  <div className="pt-4 border-t border-[var(--md-outline)] space-y-2">
                    <div className="text-sm font-semibold text-[var(--md-text)]">
                      OAuth 2.0 Client-ID (optional, PKCE)
                    </div>
                    <p className="text-xs text-[var(--md-text-muted)]">
                      Für Microsoft 365 / Outlook oder Gmail ohne App-Passwort wird eine eigene öffentliche Client-ID benötigt. Es werden keine Geheimschlüssel in der App gespeichert.
                    </p>
                    <input
                      type="text"
                      value={selectedAccount.oauthClientId || ''}
                      onChange={(e) =>
                        onUpdateAccount(selectedAccount.id, {
                          oauthClientId: stripControlChars(e.target.value).trim() || undefined,
                        })
                      }
                      placeholder="Eigene öffentliche Client-ID (optional)"
                      className="w-full min-h-[38px] rounded-xl bg-[var(--md-surface-subtle)] px-3 text-xs font-mono text-[var(--md-text)] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {detailTab === 'folders' && (
                <div className="rounded-3xl bg-[var(--md-surface)] border border-[var(--md-outline)] overflow-hidden">
                  <MailboxSettings
                    account={selectedAccount}
                    onSave={(mailboxes) => onSaveMailboxes(selectedAccount.id, mailboxes)}
                    onCreateFolder={onCreateFolder}
                    onChangeSyncDepth={(syncDepth) =>
                      onUpdateAccount(selectedAccount.id, {syncDepth})
                    }
                  />
                </div>
              )}

              {detailTab === 'sorting' && (
                <div className="rounded-3xl bg-[var(--md-surface)] border border-[var(--md-outline)] overflow-hidden">
                  <AccountServerSortingSettings
                    account={selectedAccount}
                    onUpdateAccount={(patch) => onUpdateAccount(selectedAccount.id, patch)}
                  />
                </div>
              )}

              {detailTab === 'signature' && (
                <div className="rounded-3xl bg-[var(--md-surface)] border border-[var(--md-outline)] overflow-hidden">
                  <AccountSignatureSettings
                    account={selectedAccount}
                    onUpdateAccount={(patch) => onUpdateAccount(selectedAccount.id, patch)}
                  />
                </div>
              )}
            </div>
          );
        })()
      ) : (
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[var(--md-text)]">E-Mail-Konten</h1>
            <p className="mt-1 text-sm text-[var(--md-text-muted)]">
              Wähle ein Konto für Ordner, Sortierung, Signatur und Servereinstellungen.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              resetAddForm();
              setShowAdd(true);
            }}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary)] px-5 text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] active:scale-[0.98] transition cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Konto hinzufügen
          </button>
        </div>

        {/* Connected accounts list (compact overview cards opening detail sub-page) */}
        <section className="space-y-2.5">
          {accounts.map((acc) => {
            const p = getProviderById(acc.providerId);
            const badge = getAuthBadge(acc);
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => {
                  setDetailTab('overview');
                  setSelectedAccountId(acc.id);
                }}
                className="w-full text-left rounded-3xl bg-[var(--md-surface)] border border-[var(--md-outline)] hover:bg-[var(--md-surface-subtle)] transition p-4 sm:p-5 flex items-center justify-between gap-4 cursor-pointer"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className="h-11 w-11 rounded-2xl flex items-center justify-center text-white font-bold text-sm shrink-0"
                    style={{backgroundColor: acc.color || p.accentHex}}
                  >
                    {p.shortName.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <h2 className="text-[15px] font-semibold text-[var(--md-text)] truncate">
                        {acc.displayName}
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                          badge.tone === 'ok'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : badge.tone === 'local'
                              ? 'text-sky-700 dark:text-sky-300'
                              : badge.tone === 'fail'
                                ? 'text-rose-700 dark:text-rose-300'
                                : 'text-[var(--md-text-muted)]'
                        }`}
                      >
                        {badge.tone === 'ok' ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : badge.tone === 'fail' ? (
                          <AlertCircle className="h-3.5 w-3.5" />
                        ) : (
                          <Lock className="h-3 w-3" />
                        )}
                        {badge.label}
                      </span>
                      {!acc.enabled && (
                        <span className="text-[11px] font-medium text-[var(--md-text-muted)]">
                          · Pausiert
                        </span>
                      )}
                    </div>
                    <div className="text-sm text-[var(--md-text-secondary)] truncate">
                      {acc.email}
                    </div>
                    {typeof acc.inboxTotal === 'number' && (
                      <div className="mt-0.5 text-xs text-[var(--md-text-muted)] tabular-nums">
                        {acc.inboxTotal} Mails ({acc.inboxUnseen ?? 0} neu) · {SYNC_LABELS[acc.syncInterval]}
                      </div>
                    )}
                  </div>
                </div>
                <ChevronRight className="h-5 w-5 text-[var(--md-text-muted)] shrink-0" />
              </button>
            );
          })}
        </section>

        {/* Supported providers overview */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)]">
          <h2 className="text-base font-semibold text-[var(--md-text)]">
            Unterstützte Mail-Anbieter
          </h2>
          <p className="mt-1 text-sm text-[var(--md-text-muted)]">
            Tippe einen Anbieter an, um ihn direkt mit vorkonfigurierten Serverdaten und sicherer TLS-Prüfung hinzuzufügen.
          </p>
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {PROVIDER_PROFILES.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  resetAddForm();
                  selectProvider(p.id);
                  setShowAdd(true);
                }}
                className="flex items-center gap-3 rounded-2xl bg-[var(--md-surface-subtle)] hover:bg-[var(--md-surface-container-high)] p-3.5 text-left transition cursor-pointer"
              >
                <div
                  className="h-9 w-9 rounded-xl flex items-center justify-center text-white text-xs font-bold shrink-0"
                  style={{backgroundColor: p.accentHex}}
                >
                  {p.shortName.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[var(--md-text)] truncate">
                    {p.shortName}
                  </div>
                  <div className="text-[11px] text-[var(--md-text-muted)] font-mono truncate">
                    {p.imapHost || 'IMAP/SMTP'}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Transparent security & privacy note */}
        <div className="rounded-3xl bg-[var(--md-surface-subtle)] p-5 flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 text-[var(--md-primary)] shrink-0 mt-0.5" />
          <p className="text-xs leading-relaxed text-[var(--md-text-secondary)]">
            <strong className="text-[var(--md-text)]">Höchste Sicherheit & Datenschutz:</strong>{' '}
            IMAP- und SMTP-Verbindungen laufen ausschließlich verschlüsselt über <strong>TLS 1.2+ (IMAP 993, SMTP 465/587 mit verpflichtendem STARTTLS vor der Passwortübertragung)</strong>. In der Android-App verbindet sich FokusMail <strong>direkt vom Gerät zum Mailserver</strong> — ohne Zwischenserver. Klartext-Ports (25, 110, 143) und lokale/private IP-Adressen sind gesperrt; gespeicherte Zugangsdaten liegen ausschließlich <strong>AES-256-GCM verschlüsselt</strong> auf deinem Gerät.
          </p>
        </div>
      </div>
      )}

      {/* Add Account Sheet / Modal */}
      {showAdd && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/45 pt-[max(env(safe-area-inset-top),0.75rem)] sm:p-4"
          onClick={() => !verifying && setShowAdd(false)}
        >
          <form
            onSubmit={(e) => void handleCreate(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[calc(100dvh-max(env(safe-area-inset-top),0.75rem))] sm:max-h-[90dvh] overflow-y-auto mail-scroll rounded-t-3xl sm:rounded-3xl bg-[var(--md-surface)] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl border border-[var(--md-outline)] anim-slide-up sm:anim-scale-in"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-[var(--md-text)]">
                  E-Mail-Konto hinzufügen
                </h2>
                <p className="mt-0.5 text-xs text-[var(--md-text-muted)]">
                  Wähle das Anmeldeverfahren und prüfe IMAP & SMTP sicher über TLS.
                </p>
              </div>
              <button
                type="button"
                disabled={verifying}
                onClick={() => setShowAdd(false)}
                className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer disabled:opacity-40"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--md-text-muted)] mb-1.5">
                  E-Mail-Adresse
                </label>
                <div className="relative">
                  <Mail className="h-4 w-4 text-[var(--md-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => handleEmailChange(e.target.value)}
                    placeholder="max.mustermann@gmx.de"
                    autoComplete="email"
                    className="w-full min-h-[46px] rounded-2xl bg-[var(--md-surface-subtle)] pl-10 pr-4 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
                    autoFocus
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--md-text-muted)] mb-1.5">
                    Anbieter
                  </label>
                  <select
                    value={providerId}
                    onChange={(e) => selectProvider(e.target.value as ProviderId)}
                    className="w-full min-h-[44px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] focus:outline-none"
                  >
                    {PROVIDER_PROFILES.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[var(--md-surface)]">
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--md-text-muted)] mb-1.5">
                    Bezeichnung
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="z. B. Privat"
                    className="w-full min-h-[44px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] focus:outline-none"
                  />
                </div>
              </div>

              {/* Authentication Mode Selector */}
              <div>
                <div className="text-xs font-medium text-[var(--md-text-muted)] mb-1.5">
                  Anmeldeverfahren
                </div>
                <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[var(--md-surface-subtle)] p-1">
                  {(
                    [
                      {id: 'password', label: 'Passwort / App-PW'},
                      {id: 'oauth', label: 'OAuth 2.0'},
                      {id: 'local', label: 'Nur lokal'},
                    ] as Array<{id: AuthMode; label: string}>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setAuthMode(m.id);
                        setError('');
                        setSmtpWarning('');
                        setOfflineFallbackReady(false);
                      }}
                      className={`min-h-[36px] rounded-xl text-[11.5px] font-semibold transition cursor-pointer ${
                        authMode === m.id
                          ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-sm'
                          : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {authMode === 'password' && (
                <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 space-y-3 border border-[var(--md-outline)]">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--md-text)]">
                    <KeyRound className="h-3.5 w-3.5 text-[var(--md-primary)]" />
                    <span>Anmeldedaten (IMAP & SMTP über TLS)</span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[var(--md-text-muted)] mb-1">
                      Benutzername
                    </label>
                    <div className="relative">
                      <User className="h-4 w-4 text-[var(--md-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => {
                          setUsernameTouched(true);
                          setUsername(e.target.value);
                        }}
                        placeholder="Meist die E-Mail-Adresse"
                        autoComplete="username"
                        className="w-full min-h-[42px] rounded-xl bg-[var(--md-surface)] pl-9 pr-3 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[var(--md-text-muted)] mb-1">
                      Passwort / App-Passwort
                    </label>
                    <div className="relative">
                      <Lock className="h-4 w-4 text-[var(--md-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Passwort oder App-spezifisches Passwort"
                        autoComplete="current-password"
                        className="w-full min-h-[42px] rounded-xl bg-[var(--md-surface)] pl-9 pr-10 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-[var(--md-text-muted)] hover:text-[var(--md-text)] cursor-pointer"
                        aria-label={showPassword ? 'Passwort verbergen' : 'Passwort anzeigen'}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] text-[var(--md-text-muted)]">
                      {activeProvider.authHint}
                    </p>
                    {showAppPasswordSpaceHint && (
                      <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                        Hinweis: App-Passwörter von Google, Apple oder Yahoo enthalten Leerzeichen zur Lesbarkeit – gib sie bei Problemen ohne Leerzeichen ein.
                      </p>
                    )}
                  </div>

                  <div className="space-y-2 pt-1 text-xs text-[var(--md-text-secondary)]">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={verifySmtpToo}
                        onChange={(e) => setVerifySmtpToo(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>SMTP-Versandlogin gleich mitprüfen (Port 465 SSL/TLS oder 587 STARTTLS)</span>
                    </label>
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={saveCreds}
                        onChange={(e) => setSaveCreds(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        Zugangsdaten verschlüsselt auf diesem Gerät speichern (AES-256-GCM). Andernfalls nur einmalige Prüfung.
                      </span>
                    </label>
                  </div>
                </div>
              )}

              {authMode === 'oauth' && (
                <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/50 p-4 text-xs leading-relaxed text-amber-950 dark:text-amber-200 space-y-2">
                  <div className="font-semibold">OAuth 2.0 erfordert App-Registrierung</div>
                  <p>
                    Für den direkten OAuth-2.0-Login bei <strong>Google (Gmail)</strong> oder <strong>Microsoft (Outlook/Exchange)</strong> wird eine eigene OAuth-Client-ID aus der jeweiligen Entwicklerkonsole sowie eine HTTPS-Callback-URL benötigt.
                  </p>
                  <p>
                    {providerId === 'outlook'
                      ? 'Hinweis: Microsoft erlaubt bei Outlook.com/Exchange keinen einfachen Passwort-Login über IMAP mehr. Lege das Konto vorerst unter „Nur lokal“ an oder binde ein OAuth-Backend an.'
                      : 'Alternativ kannst du bei Gmail, iCloud und Yahoo sofort ein App-Passwort erstellen und unter „Passwort / App-PW“ sicher per TLS prüfen.'}
                  </p>
                </div>
              )}

              {authMode === 'local' && (
                <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 text-xs leading-relaxed text-[var(--md-text-secondary)]">
                  Legt das Konto als lokales Offline-Profil ohne Passwort an. Ideal zum Testen von Regeln, Ansichten und Sortierung; eine echte Serververbindung wird dabei nicht aufgebaut.
                </div>
              )}

              {/* Server fields with clear labels */}
              <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs font-medium text-[var(--md-text)]">
                  <span>IMAP / SMTP Serverdaten</span>
                  <span className="font-mono text-[11px] text-[var(--md-text-muted)]">
                    IMAP: SSL/TLS · SMTP: {smtpPort === 465 ? 'SSL/TLS' : 'STARTTLS'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="col-span-2 block">
                    <span className="block text-[10.5px] text-[var(--md-text-muted)] mb-1">IMAP-Server</span>
                    <input
                      type="text"
                      value={imapHost}
                      onChange={(e) => setImapHost(e.target.value)}
                      placeholder="imap.beispiel.de"
                      className="w-full min-h-[40px] rounded-xl bg-[var(--md-surface)] px-3 text-xs font-mono text-[var(--md-text)] focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[10.5px] text-[var(--md-text-muted)] mb-1">IMAP-Port</span>
                    <input
                      type="number"
                      value={imapPort}
                      onChange={(e) => setImapPort(Number(e.target.value))}
                      placeholder="993"
                      className="w-full min-h-[40px] rounded-xl bg-[var(--md-surface)] px-3 text-xs font-mono tabular-nums text-[var(--md-text)] focus:outline-none"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="col-span-2 block">
                    <span className="block text-[10.5px] text-[var(--md-text-muted)] mb-1">SMTP-Server</span>
                    <input
                      type="text"
                      value={smtpHost}
                      onChange={(e) => setSmtpHost(e.target.value)}
                      placeholder="smtp.beispiel.de"
                      className="w-full min-h-[40px] rounded-xl bg-[var(--md-surface)] px-3 text-xs font-mono text-[var(--md-text)] focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[10.5px] text-[var(--md-text-muted)] mb-1">SMTP-Port</span>
                    <input
                      type="number"
                      value={smtpPort}
                      onChange={(e) => setSmtpPort(Number(e.target.value))}
                      placeholder="465 / 587"
                      className="w-full min-h-[40px] rounded-xl bg-[var(--md-surface)] px-3 text-xs font-mono tabular-nums text-[var(--md-text)] focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300 space-y-1">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                  {smtpWarning && <p className="pl-6 font-normal opacity-90">{smtpWarning}</p>}
                </div>
              )}

              {offlineFallbackReady && (
                <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 p-3.5 space-y-2.5 text-xs text-amber-900 dark:text-amber-200">
                  <p>{offlineMessage}</p>
                  <button
                    type="button"
                    onClick={() => void handleSaveOfflineAccount()}
                    className="min-h-[38px] px-4 rounded-full bg-amber-700 text-white font-semibold hover:bg-amber-800 cursor-pointer"
                  >
                    Trotzdem verschlüsselt lokal speichern
                  </button>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => setShowAdd(false)}
                  className="min-h-[44px] px-5 rounded-full text-sm font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer disabled:opacity-40"
                >
                  Abbrechen
                </button>
                {authMode !== 'oauth' && (
                  <button
                    type="submit"
                    disabled={verifying}
                    className="min-h-[44px] px-5 inline-flex items-center gap-2 rounded-full bg-[var(--md-primary)] text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] cursor-pointer disabled:opacity-60"
                  >
                    {verifying ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        TLS wird geprüft…
                      </>
                    ) : authMode === 'local' ? (
                      <>
                        <Check className="h-4 w-4" />
                        Lokal speichern
                      </>
                    ) : (
                      <>
                        <Check className="h-4 w-4" />
                        Prüfen & anmelden
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Existing Account Login / Re-auth Modal */}
      {loginAccount && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/45 pt-[max(env(safe-area-inset-top),0.75rem)] sm:p-4"
          onClick={() => !loginBusy && setLoginAccount(null)}
        >
          <form
            onSubmit={(e) => void handleReauthSubmit(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[calc(100dvh-max(env(safe-area-inset-top),0.75rem))] sm:max-h-[90dvh] overflow-y-auto mail-scroll rounded-t-3xl sm:rounded-3xl bg-[var(--md-surface)] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl border border-[var(--md-outline)] anim-slide-up sm:anim-scale-in space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-[var(--md-text)]">
                  IMAP / SMTP-Anmeldung
                </h2>
                <p className="mt-0.5 text-xs text-[var(--md-text-muted)] font-mono">
                  {loginAccount.imapHost}:{loginAccount.imapPort} · {loginAccount.smtpHost}:{loginAccount.smtpPort}
                </p>
              </div>
              <button
                type="button"
                disabled={loginBusy}
                onClick={() => setLoginAccount(null)}
                className="min-h-[38px] min-w-[38px] -mr-2 -mt-2 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {loginAccount.providerId === 'outlook' && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/35 px-3 py-2 text-[11.5px] text-amber-900 dark:text-amber-200">
                Hinweis: Microsoft hat den Passwort-Login über IMAP für Outlook.com/Exchange deaktiviert (erfordert OAuth 2.0).
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[var(--md-text-muted)] mb-1">
                  Benutzername
                </label>
                <input
                  type="text"
                  value={loginUser}
                  onChange={(e) => setLoginUser(e.target.value)}
                  autoComplete="username"
                  className="w-full min-h-[42px] rounded-xl bg-[var(--md-surface-subtle)] px-3 text-sm text-[var(--md-text)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--md-text-muted)] mb-1">
                  Passwort / App-Passwort
                </label>
                <div className="relative">
                  <input
                    type={loginShowPass ? 'text' : 'password'}
                    value={loginPass}
                    onChange={(e) => setLoginPass(e.target.value)}
                    placeholder="Passwort eingeben"
                    autoComplete="current-password"
                    autoFocus
                    className="w-full min-h-[42px] rounded-xl bg-[var(--md-surface-subtle)] pl-3 pr-10 text-sm text-[var(--md-text)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setLoginShowPass((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-[var(--md-text-muted)] hover:text-[var(--md-text)] cursor-pointer"
                    aria-label={loginShowPass ? 'Passwort verbergen' : 'Passwort anzeigen'}
                  >
                    {loginShowPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 text-xs text-[var(--md-text-secondary)]">
                {(loginAccount.smtpPort === 465 || loginAccount.smtpPort === 587) && (
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={loginCheckSmtp}
                      onChange={(e) => setLoginCheckSmtp(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>SMTP-Login (Port {loginAccount.smtpPort}) mitprüfen</span>
                  </label>
                )}
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={loginSaveCreds}
                    onChange={(e) => setLoginSaveCreds(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>Verschlüsselt im lokalen AES-256-GCM-Tresor sichern</span>
                </label>
              </div>
            </div>

            {loginSuccess && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{loginSuccess}</span>
              </div>
            )}

            {loginError && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
                {loginOfflineReady && (
                  <button
                    type="button"
                    onClick={() => void handleSaveReauthOffline()}
                    className="min-h-[36px] px-3.5 rounded-full bg-amber-700 text-white font-semibold hover:bg-amber-800 cursor-pointer"
                  >
                    Verschlüsselt lokal speichern
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {loginAccount.hasStoredCredentials ? (
                <button
                  type="button"
                  onClick={() => void handleClearCredentials(loginAccount)}
                  className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  Gespeichertes Login löschen
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loginBusy}
                  onClick={() => setLoginAccount(null)}
                  className="min-h-[42px] px-4 rounded-full text-sm font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                >
                  Schließen
                </button>
                <button
                  type="submit"
                  disabled={loginBusy}
                  className="min-h-[42px] px-5 inline-flex items-center gap-2 rounded-full bg-[var(--md-primary)] text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] cursor-pointer disabled:opacity-60"
                >
                  {loginBusy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Prüfe…
                    </>
                  ) : (
                    'Anmelden'
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

import React, {useState} from 'react';
import {Check, Mail, Plus, ShieldCheck, Trash2, X} from 'lucide-react';
import {detectProviderFromEmail, getProviderById, PROVIDER_PROFILES} from '../lib/providers';
import {
  stripControlChars,
  validateEmailAddress,
  validateMailHost,
  validateSecurePort,
} from '../lib/security';
import {MailAccount, ProviderId, SyncInterval} from '../types/mail';

interface AccountsViewProps {
  accounts: MailAccount[];
  onAddAccount: (account: Omit<MailAccount, 'id' | 'lastSyncedAt'>) => void;
  onUpdateAccount: (id: string, patch: Partial<MailAccount>) => void;
  onDeleteAccount: (id: string) => void;
}

const SYNC_LABELS: Record<SyncInterval, string> = {
  push: 'Sofort (Push)',
  '15m': 'Alle 15 Min.',
  '30m': 'Alle 30 Min.',
  manual: 'Manuell',
};

export const AccountsView: React.FC<AccountsViewProps> = ({
  accounts,
  onAddAccount,
  onUpdateAccount,
  onDeleteAccount,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [providerId, setProviderId] = useState<ProviderId>('gmail');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [imapHost, setImapHost] = useState('imap.gmail.com');
  const [imapPort, setImapPort] = useState(993);
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(465);
  const [encryption, setEncryption] = useState<'SSL/TLS' | 'STARTTLS'>('SSL/TLS');
  const [syncInterval, setSyncInterval] = useState<SyncInterval>('push');
  const [error, setError] = useState('');

  const selectProvider = (id: ProviderId) => {
    const p = getProviderById(id);
    setProviderId(id);
    setImapHost(p.imapHost);
    setImapPort(p.imapPort);
    setSmtpHost(p.smtpHost);
    setSmtpPort(p.smtpPort);
    setEncryption(p.encryption);
  };

  const handleEmailChange = (val: string) => {
    setEmail(val);
    setError('');
    const detected = detectProviderFromEmail(val);
    if (detected) {
      selectProvider(detected.id);
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const emailCheck = validateEmailAddress(email);
    if (!emailCheck.valid) {
      setError(emailCheck.error || 'Bitte gib eine gültige E-Mail-Adresse ein.');
      return;
    }
    const imapCheck = validateMailHost(imapHost, 'IMAP');
    if (!imapCheck.valid) {
      setError(imapCheck.error || 'Ungültiger IMAP-Server.');
      return;
    }
    const imapPortCheck = validateSecurePort(imapPort, 'IMAP');
    if (!imapPortCheck.valid) {
      setError(imapPortCheck.error || 'Unsicherer IMAP-Port.');
      return;
    }
    const smtpCheck = validateMailHost(smtpHost, 'SMTP');
    if (!smtpCheck.valid) {
      setError(smtpCheck.error || 'Ungültiger SMTP-Server.');
      return;
    }
    const smtpPortCheck = validateSecurePort(smtpPort, 'SMTP');
    if (!smtpPortCheck.valid) {
      setError(smtpPortCheck.error || 'Unsicherer SMTP-Port.');
      return;
    }

    const provider = getProviderById(providerId);
    const safeName = stripControlChars(displayName);
    onAddAccount({
      displayName: safeName || `${provider.shortName} (${emailCheck.value.split('@')[0]})`,
      email: emailCheck.value,
      providerId,
      imapHost: imapCheck.value,
      imapPort,
      smtpHost: smtpCheck.value,
      smtpPort,
      encryption,
      syncInterval,
      enabled: true,
      color: provider.accentHex,
      signature: 'Viele Grüße',
    });
    setShowAdd(false);
    setDisplayName('');
    setEmail('');
  };

  const activeProvider = getProviderById(providerId);

  return (
    <div className="flex-1 overflow-y-auto mail-scroll bg-[var(--md-bg)] px-4 sm:px-8 py-6 pb-24 lg:pb-10 anim-fade-up">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[var(--md-text)]">E-Mail-Konten</h1>
            <p className="mt-1 text-sm text-[var(--md-text-muted)]">
              Kompatibel mit Gmail, Outlook, iCloud, GMX, WEB.DE, T-Online, Posteo, Yahoo und jedem IMAP/SMTP-Server.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary)] px-5 text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] active:scale-[0.98] transition cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Konto hinzufügen
          </button>
        </div>

        {/* Connected accounts list */}
        <section className="space-y-3">
          {accounts.map((acc) => {
            const p = getProviderById(acc.providerId);
            return (
              <div
                key={acc.id}
                className="rounded-3xl bg-[var(--md-surface)] p-5 border border-[var(--md-outline)] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div
                    className="h-11 w-11 rounded-2xl flex items-center justify-center text-white font-bold text-sm shrink-0"
                    style={{backgroundColor: acc.color || p.accentHex}}
                  >
                    {p.shortName.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <h2 className="text-[15px] font-semibold text-[var(--md-text)] truncate">
                        {acc.displayName}
                      </h2>
                      <span className="text-xs text-[var(--md-text-muted)]">{p.shortName}</span>
                    </div>
                    <div className="text-sm text-[var(--md-text-secondary)] truncate">
                      {acc.email}
                    </div>
                    <div className="mt-1 text-xs text-[var(--md-text-muted)] font-mono tabular-nums">
                      {acc.imapHost}:{acc.imapPort} · {acc.encryption}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 sm:shrink-0">
                  <select
                    value={acc.syncInterval}
                    onChange={(e) =>
                      onUpdateAccount(acc.id, {syncInterval: e.target.value as SyncInterval})
                    }
                    aria-label="Synchronisierung"
                    className="min-h-[40px] rounded-full bg-[var(--md-surface-subtle)] px-3.5 text-xs font-medium text-[var(--md-text)] focus:outline-none cursor-pointer"
                  >
                    {(Object.keys(SYNC_LABELS) as SyncInterval[]).map((k) => (
                      <option key={k} value={k} className="bg-[var(--md-surface)]">
                        {SYNC_LABELS[k]}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={acc.enabled}
                    onClick={() => onUpdateAccount(acc.id, {enabled: !acc.enabled})}
                    title={acc.enabled ? 'Konto pausieren' : 'Konto aktivieren'}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors cursor-pointer ${
                      acc.enabled
                        ? 'bg-[var(--md-primary)]'
                        : 'bg-[var(--md-surface-container-high)]'
                    }`}
                  >
                    <span
                      className={`block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                        acc.enabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>

                  {accounts.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteAccount(acc.id)}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/50 dark:hover:text-rose-300 cursor-pointer"
                      aria-label="Konto entfernen"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>

        {/* Supported providers overview */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)]">
          <h2 className="text-base font-semibold text-[var(--md-text)]">
            Unterstützte Mail-Anbieter
          </h2>
          <p className="mt-1 text-sm text-[var(--md-text-muted)]">
            Tippe einen Anbieter an, um ihn direkt mit vorkonfigurierten Serverdaten hinzuzufügen.
          </p>
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {PROVIDER_PROFILES.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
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
            <strong className="text-[var(--md-text)]">Höchste Sicherheit & Datenschutz:</strong> Nur verschlüsselte Verbindungen (<strong>SSL/TLS & STARTTLS</strong>) und geprüfte Domain-Namen sind erlaubt – Klartext-Ports (25, 110, 143) und lokale/private IP-Adressen werden blockiert. Alle Kontoprofile, Regeln und Nachrichten liegen lokal <strong>AES-256-GCM verschlüsselt</strong> auf deinem Gerät; Passwörter oder API-Schlüssel werden nie unverschlüsselt gespeichert und keine Daten an Dritte übermittelt.
          </p>
        </div>
      </div>

      {/* Add Account Sheet / Modal */}
      {showAdd && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 sm:p-4"
          onClick={() => setShowAdd(false)}
        >
          <form
            onSubmit={handleCreate}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto mail-scroll rounded-t-3xl sm:rounded-3xl bg-[var(--md-surface)] p-6 shadow-2xl border border-[var(--md-outline)] anim-slide-up sm:anim-scale-in"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-[var(--md-text)]">
                  E-Mail-Konto hinzufügen
                </h2>
                <p className="mt-0.5 text-xs text-[var(--md-text-muted)]">
                  Serverdaten werden anhand deiner Adresse automatisch erkannt.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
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

              <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 space-y-3">
                <div className="text-xs font-medium text-[var(--md-text)]">
                  IMAP / SMTP Serverdaten
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={imapHost}
                    onChange={(e) => setImapHost(e.target.value)}
                    placeholder="IMAP-Server"
                    className="col-span-2 min-h-[40px] rounded-xl bg-[var(--md-surface)] px-3 text-xs font-mono text-[var(--md-text)] focus:outline-none"
                  />
                  <input
                    type="number"
                    value={imapPort}
                    onChange={(e) => setImapPort(Number(e.target.value))}
                    placeholder="Port"
                    className="min-h-[40px] rounded-xl bg-[var(--md-surface)] px-3 text-xs font-mono tabular-nums text-[var(--md-text)] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="SMTP-Server"
                    className="col-span-2 min-h-[40px] rounded-xl bg-[var(--md-surface)] px-3 text-xs font-mono text-[var(--md-text)] focus:outline-none"
                  />
                  <input
                    type="number"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(Number(e.target.value))}
                    placeholder="Port"
                    className="min-h-[40px] rounded-xl bg-[var(--md-surface)] px-3 text-xs font-mono tabular-nums text-[var(--md-text)] focus:outline-none"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--md-text-muted)]">
                  <span>{activeProvider.authHint}</span>
                </div>
              </div>

              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="min-h-[44px] px-5 rounded-full text-sm font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary)] text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] cursor-pointer"
                >
                  <Check className="h-4 w-4" />
                  Konto speichern
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

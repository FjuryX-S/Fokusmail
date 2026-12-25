/**
 * Einstellungssektion pro Konto für serverseitige Kategorie-Sortierung
 * (IMAP-Keywords im FokusMail-/Thunderbird-Format sowie optionales Verschieben von *Sonstiges*).
 */
import React, {useState} from 'react';
import {AlertCircle, CheckCircle2, ChevronDown, FolderPlus, Loader2, Tag} from 'lucide-react';
import {createMailbox, listMailboxes, loadAccountCredentials} from '../lib/imapClient';
import {buildMailboxSettings} from '../lib/mailboxes';
import {
  DEFAULT_OTHER_FOLDER_PATH,
  getEffectiveServerSorting,
  normalizeOtherFolderPath,
} from '../lib/serverSorting';
import type {
  MailAccount,
  ServerSortingKeywordMode,
  ServerSortingSettings,
  SyncMailbox,
} from '../types/mail';

interface AccountServerSortingSettingsProps {
  account: MailAccount;
  onUpdateAccount: (patch: Partial<MailAccount>) => void;
  onSaveMailboxes: (mailboxes: SyncMailbox[]) => void;
}

const KEYWORD_MODE_OPTIONS: Array<{
  id: ServerSortingKeywordMode;
  label: string;
  hint: string;
}> = [
  {
    id: 'fokusmail',
    label: 'FokusMail',
    hint: 'Speichert $fokusmail_relevant / $fokusmail_other am Server. Mails bleiben in Thunderbird normal im Posteingang.',
  },
  {
    id: 'thunderbird',
    label: 'Thunderbird',
    hint: 'Nutzt Thunderbird-Tags ($label1 „Wichtig“ / $label5 „Später“). In Thunderbird direkt als farbige Schlagwörter sichtbar.',
  },
  {
    id: 'off',
    label: 'Aus',
    hint: 'Sortierung wird nur lokal auf diesem Gerät gespeichert.',
  },
];

export const AccountServerSortingSettings: React.FC<AccountServerSortingSettingsProps> = ({
  account,
  onUpdateAccount,
  onSaveMailboxes,
}) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const sorting = getEffectiveServerSorting(account.serverSorting);
  const [folderInput, setFolderInput] = useState(sorting.otherFolderPath);

  const updateSorting = (patch: Partial<ServerSortingSettings>) => {
    setError('');
    setStatusMsg('');
    onUpdateAccount({
      serverSorting: {
        ...sorting,
        ...patch,
      },
    });
  };

  const handleCreateAndEnableFolder = async () => {
    setError('');
    setStatusMsg('');
    const targetPath = normalizeOtherFolderPath(folderInput);
    setFolderInput(targetPath);

    setBusy(true);
    try {
      const creds = await loadAccountCredentials(account.id);
      if (!creds) {
        setError('Keine Zugangsdaten gespeichert. Bitte melde dich zuerst über „Anmelden“ an.');
        return;
      }
      const createRes = await createMailbox({
        imapHost: account.imapHost,
        imapPort: account.imapPort,
        username: creds.username,
        password: creds.password,
        mailbox: targetPath,
      });
      if (!createRes.ok) {
        setError(createRes.message);
        return;
      }

      // Refresh mailbox list so the newly created folder is tracked and mapped to inbox/other
      const listRes = await listMailboxes({
        imapHost: account.imapHost,
        imapPort: account.imapPort,
        username: creds.username,
        password: creds.password,
      });
      const baseBoxes = listRes.ok
        ? buildMailboxSettings(listRes.mailboxes, account.mailboxes, {autoEnableSubfolders: true})
        : [...(account.mailboxes ?? [])];

      const exists = baseBoxes.some((b) => b.path.toLowerCase() === targetPath.toLowerCase());
      const nextBoxes: SyncMailbox[] = exists
        ? baseBoxes.map((b) =>
            b.path.toLowerCase() === targetPath.toLowerCase()
              ? {...b, enabled: true, target: 'inbox'}
              : b
          )
        : [
            ...baseBoxes,
            {
              path: targetPath,
              name: targetPath,
              role: 'other',
              target: 'inbox',
              enabled: true,
            },
          ];

      onUpdateAccount({
        serverSorting: {
          ...sorting,
          moveOtherToFolder: true,
          otherFolderPath: targetPath,
        },
      });
      onSaveMailboxes(nextBoxes);
      setStatusMsg(
        createRes.alreadyExists
          ? `Ordner „${targetPath}“ war bereits vorhanden, wurde abonniert und aktiviert.`
          : `Ordner „${targetPath}“ wurde auf dem Server angelegt, abonniert und aktiviert.`
      );
    } finally {
      setBusy(false);
    }
  };

  const badgeText =
    sorting.keywordMode === 'thunderbird'
      ? 'Thunderbird-Tags'
      : sorting.keywordMode === 'fokusmail'
        ? 'IMAP-Keywords'
        : 'Nur lokal';

  return (
    <div className="border-t border-[var(--md-outline)]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full min-h-[48px] px-5 flex items-center justify-between gap-3 text-left cursor-pointer"
      >
        <span className="text-sm font-medium text-[var(--md-text)] flex items-center gap-2 min-w-0">
          <span className="truncate">Server-Sortierung (Relevant & Sonstiges)</span>
          <span className="shrink-0 text-[11px] font-normal text-[var(--md-text-muted)]">
            {badgeText}
            {sorting.moveOtherToFolder ? ` + Ordner` : ''}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--md-text-muted)] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="px-5 pb-5 space-y-4">
          <p className="text-xs leading-relaxed text-[var(--md-text-muted)]">
            Speichert deine Einteilung in <strong>Relevant</strong> und <strong>Sonstiges</strong> direkt
            auf dem Mailserver (z. B. Posteo), damit sie auf Android, Linux und anderen Geräten erhalten
            bleibt – vollständig kompatibel mit <strong>Thunderbird</strong>.
          </p>

          {/* IMAP Keyword mode */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--md-text)]">
              <Tag className="h-3.5 w-3.5 text-[var(--md-primary)]" />
              Server-Markierung (IMAP-Keywords)
            </div>
            <div className="inline-flex flex-wrap rounded-full bg-[var(--md-surface-subtle)] p-1 gap-1">
              {KEYWORD_MODE_OPTIONS.map((opt) => {
                const active = sorting.keywordMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateSorting({keywordMode: opt.id})}
                    className={`min-h-[32px] rounded-full px-3 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-[var(--md-text-muted)]">
              {KEYWORD_MODE_OPTIONS.find((o) => o.id === sorting.keywordMode)?.hint}
            </p>
          </div>

          {/* Optional physical Sonstiges folder */}
          <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 border border-[var(--md-outline)] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--md-text)]">
                  <FolderPlus className="h-3.5 w-3.5 text-[var(--md-primary)]" />
                  „Sonstiges“ zusätzlich in Server-Ordner verschieben
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--md-text-muted)]">
                  <strong>Relevant</strong> bleibt im Posteingang; nur <strong>Sonstiges</strong> wird
                  physisch in einen eigenen Ordner abgelegt – ideal für einen aufgeräumten Posteingang in
                  Thunderbird.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={sorting.moveOtherToFolder}
                aria-label="Sonstiges in Server-Ordner verschieben"
                onClick={() =>
                  updateSorting({
                    moveOtherToFolder: !sorting.moveOtherToFolder,
                    otherFolderPath: normalizeOtherFolderPath(folderInput),
                  })
                }
                className={`relative h-7 w-12 shrink-0 rounded-full transition-colors cursor-pointer ${
                  sorting.moveOtherToFolder
                    ? 'bg-[var(--md-primary)]'
                    : 'bg-[var(--md-surface-container-high)]'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                    sorting.moveOtherToFolder ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="space-y-2 pt-2 border-t border-[var(--md-outline)]">
              <label className="block text-[11px] font-medium text-[var(--md-text-muted)]">
                Ordnername auf dem Server
                <input
                  type="text"
                  value={folderInput}
                  onChange={(e) => setFolderInput(e.target.value)}
                  onBlur={() => {
                    const clean = normalizeOtherFolderPath(folderInput);
                    setFolderInput(clean);
                    if (clean !== sorting.otherFolderPath) {
                      updateSorting({otherFolderPath: clean});
                    }
                  }}
                  placeholder={DEFAULT_OTHER_FOLDER_PATH}
                  className="mt-1 w-full min-h-[38px] rounded-xl bg-[var(--md-surface)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                />
              </label>
              <p className="text-[11px] text-[var(--md-text-muted)]">
                Tipp für Posteo/Dovecot: z. B. <code>Sonstiges</code> oder <code>INBOX/Sonstiges</code>.
              </p>

              <button
                type="button"
                onClick={() => void handleCreateAndEnableFolder()}
                disabled={busy}
                className="min-h-[38px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary-container)] px-4 text-xs font-semibold text-[var(--md-on-primary-container)] hover:opacity-90 disabled:opacity-60 cursor-pointer"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderPlus className="h-3.5 w-3.5" />
                )}
                Ordner jetzt auf Server anlegen & aktivieren
              </button>
            </div>

            {statusMsg && (
              <div className="flex items-start gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-px" />
                <span>{statusMsg}</span>
              </div>
            )}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-px" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

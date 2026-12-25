/**
 * Konfiguriert pro Konto die abgerufenen IMAP-Ordner, deren Rollen-Zuordnung,
 * Synchronisationstiefe sowie das Anlegen eigener Unterordner.
 */
import React, {useState} from 'react';
import {AlertCircle, ChevronDown, Loader2, RefreshCw} from 'lucide-react';
import {listMailboxes, loadAccountCredentials} from '../lib/imapClient';
import {NewFolderForm, type CreateFolderResult} from './NewFolderForm';
import {
  ASSIGNABLE_FOLDERS,
  buildMailboxSettings,
  getMailboxHierarchy,
  getSyncMailboxes,
  isInboxPath,
  sortMailboxesHierarchically,
} from '../lib/mailboxes';
import type {
  MailAccount,
  MailboxRole,
  MailboxSyncDepth,
  MailFolder,
  SyncMailbox,
} from '../types/mail';

interface MailboxSettingsProps {
  account: MailAccount;
  /** Persists the choice and starts a sync of this account. */
  onSave: (mailboxes: SyncMailbox[]) => void;
  /** Updates how deeply automatic sync loads folders for this account. */
  onChangeSyncDepth?: (depth: MailboxSyncDepth) => void;
  onCreateFolder: (accountId: string, name: string) => Promise<CreateFolderResult>;
}

const SYNC_DEPTH_OPTIONS: Array<{
  id: MailboxSyncDepth;
  label: string;
  hint: string;
}> = [
  {
    id: 'compact',
    label: 'Sparsam',
    hint: 'Posteingang: 50, weitere Ordner: 15–30 neueste Mails (ideal für unterwegs).',
  },
  {
    id: 'smart',
    label: 'Smart',
    hint: 'Posteingang: 150, Gesendet: 100, Archiv/Spam/Papierkorb: 30–50. Älteres lädt bei Bedarf.',
  },
  {
    id: 'full',
    label: 'Vollständig',
    hint: 'Lädt bis zu 2.000 Posteingangs- und 250–500 Mails je weiterem Ordner.',
  },
];

const ROLE_LABELS: Record<MailboxRole, string> = {
  inbox: 'Posteingang',
  sent: 'Gesendet',
  drafts: 'Entwürfe',
  trash: 'Papierkorb',
  junk: 'Spam',
  archive: 'Archiv',
  other: 'Eigener Ordner',
};

export const MailboxSettings: React.FC<MailboxSettingsProps> = ({
  account,
  onSave,
  onChangeSyncDepth,
  onCreateFolder,
}) => {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<SyncMailbox[] | null>(null);

  const saved = account.mailboxes && account.mailboxes.length > 0 ? account.mailboxes : null;
  const list = sortMailboxesHierarchically(draft ?? saved ?? getSyncMailboxes(undefined));
  const activeCount = list.filter((m) => m.enabled).length;
  const dirty = draft !== null;

  const loadFromServer = async () => {
    setError('');
    setLoading(true);
    try {
      const creds = await loadAccountCredentials(account.id);
      if (!creds) {
        setError('Keine Zugangsdaten gespeichert. Bitte melde dich zuerst über „Anmelden“ an.');
        return;
      }
      const res = await listMailboxes({
        imapHost: account.imapHost,
        imapPort: account.imapPort,
        username: creds.username,
        password: creds.password,
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      const discovered = buildMailboxSettings(res.mailboxes, account.mailboxes, {
        autoEnableSubfolders: true,
      });
      setDraft(null);
      onSave(discovered);
    } finally {
      setLoading(false);
    }
  };

  const update = (path: string, patch: Partial<SyncMailbox>) => {
    const source = draft ?? list;
    const toggled = source.find((m) => m.path === path);
    const delim = toggled?.delimiter ?? (toggled?.path.includes('/') ? '/' : null);
    const childPrefix =
      patch.enabled !== undefined && toggled && delim
        ? `${toggled.path}${delim}`
        : null;
    setDraft(
      source.map((m) => {
        if (m.path === path) return {...m, ...patch};
        if (childPrefix && m.path.startsWith(childPrefix)) {
          return {...m, enabled: Boolean(patch.enabled)};
        }
        return m;
      })
    );
  };

  const save = () => {
    if (!draft) return;
    onSave(draft);
    setDraft(null);
  };

  return (
    <div className="border-t border-[var(--md-outline)]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full min-h-[48px] px-5 flex items-center justify-between gap-3 text-left cursor-pointer"
      >
        <span className="text-sm font-medium text-[var(--md-text)]">
          Ordner synchronisieren
          <span className="ml-2 text-xs font-normal text-[var(--md-text-muted)]">
            {activeCount} {activeCount === 1 ? 'Ordner aktiv' : 'Ordner aktiv'}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--md-text-muted)] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="px-5 pb-5 space-y-3">
          <p className="text-xs leading-relaxed text-[var(--md-text-muted)]">
            Wähle, welche Ordner deines Postfachs geladen werden und wo ihre Nachrichten in FokusMail
            erscheinen. Bereits geladene Mails werden nie erneut heruntergeladen – unterwegs (Mobilfunk /
            Stromsparmodus) werden automatisch kleinere Pakete geladen, um Datenvolumen zu sparen.
          </p>

          {onChangeSyncDepth && (
            <div className="space-y-1.5">
              <div className="inline-flex rounded-full bg-[var(--md-surface-subtle)] p-1 gap-1">
                {SYNC_DEPTH_OPTIONS.map((opt) => {
                  const active = (account.syncDepth ?? 'smart') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeSyncDepth(opt.id)}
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
                {SYNC_DEPTH_OPTIONS.find((o) => o.id === (account.syncDepth ?? 'smart'))?.hint}
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={() => void loadFromServer()}
            disabled={loading}
            className="min-h-[40px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary-container)] px-4 text-xs font-semibold text-[var(--md-on-primary-container)] hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {saved || draft ? 'Ordnerliste aktualisieren' : 'Ordner vom Server laden'}
          </button>

          <NewFolderForm
            accounts={[account]}
            onCreate={onCreateFolder}
            // An unsaved selection would hide the new folder again; drop it in favour of the server list.
            onCreated={() => setDraft(null)}
          />

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-px" />
              <span>{error}</span>
            </div>
          )}

          <ul className="space-y-1.5">
            {list.map((m) => {
              const inbox = isInboxPath(m.path);
              const info = getMailboxHierarchy(m);
              const indentClass =
                info.depth === 0 ? '' : info.depth === 1 ? 'ml-4' : info.depth === 2 ? 'ml-7' : 'ml-9';
              return (
                <li
                  key={m.path}
                  className={`${indentClass} rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2`}
                >
                  <label className="flex items-center gap-3 min-w-0 flex-1 basis-40 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={m.enabled}
                      disabled={inbox}
                      onChange={(e) => update(m.path, {enabled: e.target.checked})}
                      className="h-5 w-5 shrink-0 accent-[var(--md-primary)]"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-[var(--md-text)] truncate">
                        {info.isSubfolder ? info.displayName : m.name}
                      </span>
                      <span className="block text-[11px] text-[var(--md-text-muted)] tabular-nums truncate">
                        {info.isSubfolder ? m.name : ROLE_LABELS[m.role]}
                        {account.mailboxSyncMeta?.[m.path]
                          ? ` · ${account.mailboxSyncMeta[m.path].loadedCount} / ${account.mailboxSyncMeta[m.path].serverTotal} geladen`
                          : ''}
                      </span>
                    </span>
                  </label>
                  <select
                    value={m.target}
                    disabled={inbox || !m.enabled}
                    onChange={(e) => update(m.path, {target: e.target.value as MailFolder})}
                    aria-label={`Ziel-Ordner für ${m.name}`}
                    className="min-h-[36px] rounded-full bg-[var(--md-surface)] px-3 text-xs font-medium text-[var(--md-text)] disabled:opacity-50 focus:outline-none cursor-pointer"
                  >
                    {ASSIGNABLE_FOLDERS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>

          {account.providerId === 'gmail' && (
            <p className="text-[11px] leading-relaxed text-[var(--md-text-muted)]">
              Hinweis zu Gmail: „Alle Nachrichten“ enthält auch deine Posteingangs-Mails und würde sie doppelt anzeigen.
            </p>
          )}

          {dirty && (
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={save}
                className="min-h-[40px] rounded-full bg-[var(--md-primary)] px-5 text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] cursor-pointer"
              >
                Übernehmen und synchronisieren
              </button>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="min-h-[40px] rounded-full px-4 text-sm font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              >
                Verwerfen
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

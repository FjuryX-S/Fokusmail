import React, {useState} from 'react';
import {AlertCircle, ChevronDown, Loader2, RefreshCw} from 'lucide-react';
import {listMailboxes, loadAccountCredentials} from '../lib/imapClient';
import {
  ASSIGNABLE_FOLDERS,
  buildMailboxSettings,
  getSyncMailboxes,
  isInboxPath,
} from '../lib/mailboxes';
import type {MailAccount, MailboxRole, MailFolder, SyncMailbox} from '../types/mail';

interface MailboxSettingsProps {
  account: MailAccount;
  /** Persists the choice and starts a sync of this account. */
  onSave: (mailboxes: SyncMailbox[]) => void;
}

const ROLE_LABELS: Record<MailboxRole, string> = {
  inbox: 'Posteingang',
  sent: 'Gesendet',
  drafts: 'Entwürfe',
  trash: 'Papierkorb',
  junk: 'Spam',
  archive: 'Archiv',
  other: 'Eigener Ordner',
};

export const MailboxSettings: React.FC<MailboxSettingsProps> = ({account, onSave}) => {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<SyncMailbox[] | null>(null);

  const saved = account.mailboxes && account.mailboxes.length > 0 ? account.mailboxes : null;
  const list = draft ?? saved ?? getSyncMailboxes(undefined);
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
      setDraft(buildMailboxSettings(res.mailboxes, account.mailboxes));
    } finally {
      setLoading(false);
    }
  };

  const update = (path: string, patch: Partial<SyncMailbox>) => {
    setDraft((prev) =>
      (prev ?? list).map((m) => (m.path === path ? {...m, ...patch} : m))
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
            erscheinen. Pro Ordner werden die neuesten 500 Nachrichten geladen. Der Posteingang ist
            immer aktiv.
          </p>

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
              return (
                <li
                  key={m.path}
                  className="rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2"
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
                        {m.name}
                      </span>
                      <span className="block text-[11px] text-[var(--md-text-muted)]">
                        {ROLE_LABELS[m.role]}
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

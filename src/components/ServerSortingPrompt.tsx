import React, {useState} from 'react';
import {FolderInput} from 'lucide-react';
import type {MailAccount} from '../types/mail';
import {enableServerSorting} from '../lib/serverSortingSetup';
import {getEffectiveServerSorting} from '../lib/serverSorting';

export function ServerSortingPrompt({account, onSave}: {
  account: MailAccount;
  onSave: (id: string, patch: Partial<MailAccount>) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function choose(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (enabled) {
        const result = await enableServerSorting(account);
        if (!result.ok) { setError(result.message); return; }
        await onSave(account.id, result.patch);
      } else {
        await onSave(account.id, {
          serverSorting: {...getEffectiveServerSorting(account.serverSorting), moveOtherToFolder: false},
          serverSortingPromptAnswered: true,
        });
      }
    } catch {
      setError('Die Einstellung konnte nicht gespeichert werden. Bitte erneut versuchen.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="server-sorting-prompt-title"
      className="fixed inset-0 z-[74] flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-3xl bg-[var(--md-surface)] p-6 shadow-2xl border border-[var(--md-outline)] space-y-4">
        <FolderInput className="h-7 w-7 text-[var(--md-primary)]" aria-hidden="true" />
        <h2 id="server-sorting-prompt-title" className="text-lg font-semibold">Sonstiges auch auf dem Mailserver sortieren?</h2>
        <p className="text-xs text-[var(--md-text-muted)] break-all">{account.email}</p>
        <p className="text-sm text-[var(--md-text-secondary)]">
          FokusMail kann E-Mails aus „Sonstiges“ automatisch in einen echten Server-Ordner verschieben – auch bereits einsortierte Nachrichten. Relevante E-Mails bleiben im Posteingang. Die Änderung ist auch in anderen Mail-Apps sichtbar.
        </p>
        <p className="text-xs text-[var(--md-text-muted)]">Du kannst dies jederzeit in den Kontoeinstellungen ändern. Beim Ausschalten werden bereits verschobene E-Mails nicht automatisch zurückverschoben.</p>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <button type="button" disabled={busy} onClick={() => void choose(true)}
          className="w-full min-h-[44px] rounded-full bg-[var(--md-primary)] text-[var(--md-on-primary)] font-semibold disabled:opacity-60">
          {busy ? 'Bitte warten …' : 'Ja, aktivieren (empfohlen)'}
        </button>
        <button type="button" disabled={busy} onClick={() => void choose(false)}
          className="w-full min-h-[44px] rounded-full border border-[var(--md-outline)] text-[var(--md-text)] disabled:opacity-60">
          Nein, im Posteingang belassen
        </button>
      </div>
    </div>
  );
}

/**
 * Kompaktes Formular zum Anlegen neuer IMAP-Ordner inkl. Validierung und modifiziertem UTF-7.
 */
import React, {useState} from 'react';
import {FolderPlus, Loader2} from 'lucide-react';
import type {MailAccount} from '../types/mail';

export type CreateFolderResult = {ok: true; path: string} | {ok: false; message: string};

interface NewFolderFormProps {
  /** Accounts the folder can be created in. */
  accounts: MailAccount[];
  onCreate: (accountId: string, name: string) => Promise<CreateFolderResult>;
  onCreated?: (path: string) => void;
}

export const NewFolderForm: React.FC<NewFolderFormProps> = ({accounts, onCreate, onCreated}) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [accountId, setAccountId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (accounts.length === 0) return null;
  const selected = accounts.some((a) => a.id === accountId) ? accountId : accounts[0].id;

  const submit = async () => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const result = await onCreate(selected, name);
      if (result.ok === false) {
        setError(result.message);
        return;
      }
      setName('');
      setOpen(false);
      onCreated?.(result.path);
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-[40px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] px-4 text-xs font-semibold cursor-pointer"
      >
        <FolderPlus className="h-4 w-4" />
        Neuer Ordner
      </button>
    );
  }

  return (
    <div className="space-y-2">
      {accounts.length > 1 && (
        <select
          value={selected}
          onChange={(e) => setAccountId(e.target.value)}
          aria-label="Konto für den neuen Ordner"
          className="w-full min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-3 text-xs text-[var(--md-text)]"
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id} className="bg-[var(--md-surface)]">
              {a.displayName}
            </option>
          ))}
        </select>
      )}
      <div className="flex gap-2">
        <input
          type="text"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="Ordnername, z. B. Amazon"
          aria-label="Ordnername"
          className="flex-1 min-w-0 min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] focus:outline-none"
        />
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy}
          className="min-h-[42px] shrink-0 rounded-full bg-[var(--md-primary)] text-[var(--md-on-primary)] px-4 text-xs font-semibold cursor-pointer disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Anlegen'}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError('');
          }}
          className="min-h-[42px] shrink-0 px-2 text-xs font-semibold text-[var(--md-text-muted)] cursor-pointer"
        >
          Abbrechen
        </button>
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </div>
  );
};

/**
 * Modaler Zielordner-Dialog zum Verschieben einer oder mehrerer ausgewählter Nachrichten
 * in Systemordner, Relevant / Sonstiges oder eigene IMAP-Ordner.
 */
import React from 'react';
import {
  Archive,
  ArrowLeftRight,
  Check,
  Folder,
  FolderInput,
  Inbox,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {useBackLayer} from '../hooks/useBackLayer';
import type {MoveDialogTarget} from '../lib/bulkActions';
import type {MailCategory, MailFolder, SyncMailbox} from '../types/mail';

interface MoveToFolderModalProps {
  open: boolean;
  title: string;
  currentFolder?: MailFolder;
  currentMailboxPath?: string;
  currentCategory?: MailCategory;
  customMailboxes: SyncMailbox[];
  multiAccountSelected?: boolean;
  onClose: () => void;
  onSelectTarget: (target: MoveDialogTarget) => void;
}

const STANDARD_FOLDERS: Array<{
  folder: MailFolder;
  label: string;
  description: string;
  Icon: React.ComponentType<{className?: string}>;
  danger?: boolean;
}> = [
  {
    folder: 'inbox',
    label: 'Posteingang',
    description: 'Zurück in den Posteingang',
    Icon: Inbox,
  },
  {
    folder: 'archive',
    label: 'Archiv',
    description: 'Aufbewahren ohne Posteingang',
    Icon: Archive,
  },
  {
    folder: 'spam',
    label: 'Spam',
    description: 'Als unerwünscht melden',
    Icon: ShieldAlert,
  },
  {
    folder: 'trash',
    label: 'Papierkorb',
    description: 'In den Papierkorb verschieben',
    Icon: Trash2,
    danger: true,
  },
];

export const MoveToFolderModal: React.FC<MoveToFolderModalProps> = ({
  open,
  title,
  currentFolder,
  currentMailboxPath,
  currentCategory,
  customMailboxes,
  multiAccountSelected = false,
  onClose,
  onSelectTarget,
}) => {
  useBackLayer(open, onClose);

  if (!open) return null;

  const choose = (target: MoveDialogTarget) => {
    onSelectTarget(target);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Nachrichten verschieben"
    >
      <div
        className="w-full sm:max-w-md max-h-[82vh] flex flex-col rounded-t-[28px] sm:rounded-[28px] bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-2xl overflow-hidden anim-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-[var(--md-outline)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] flex items-center justify-center shrink-0">
              <FolderInput className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[var(--md-text)]">Verschieben nach …</h2>
              <p className="text-[11px] text-[var(--md-text-muted)] truncate">{title}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto mail-scroll p-2 space-y-3">
          {/* Standard folders */}
          <div>
            <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--md-text-muted)]">
              Standardordner
            </div>
            <div className="space-y-0.5">
              {STANDARD_FOLDERS.map(({folder, label, description, Icon, danger}) => {
                const isCurrent = !currentMailboxPath && currentFolder === folder;
                return (
                  <button
                    key={folder}
                    type="button"
                    onClick={() => choose({kind: 'folder', folder, label})}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left transition-colors cursor-pointer ${
                      danger
                        ? 'text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                        : isCurrent
                          ? 'bg-[var(--md-primary-container)]/50 text-[var(--md-text)]'
                          : 'text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0 opacity-85" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium leading-tight">{label}</div>
                      <div className="text-[11px] text-[var(--md-text-muted)] leading-tight mt-0.5">
                        {description}
                      </div>
                    </div>
                    {isCurrent && <Check className="h-4 w-4 text-[var(--md-primary)] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Focused / Other categories */}
          <div>
            <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--md-text-muted)]">
              Posteingang-Bereich
            </div>
            <div className="grid grid-cols-2 gap-1.5 px-1">
              <button
                type="button"
                onClick={() =>
                  choose({kind: 'category', category: 'relevant', label: 'Relevant'})
                }
                className={`flex items-center gap-2 px-3 py-2.5 rounded-2xl text-xs font-medium border transition-colors cursor-pointer ${
                  currentFolder === 'inbox' && !currentMailboxPath && currentCategory === 'relevant'
                    ? 'border-[var(--md-primary)] bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                    : 'border-[var(--md-outline)] text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Relevant</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  choose({kind: 'category', category: 'other', label: 'Sonstiges'})
                }
                className={`flex items-center gap-2 px-3 py-2.5 rounded-2xl text-xs font-medium border transition-colors cursor-pointer ${
                  currentFolder === 'inbox' && !currentMailboxPath && currentCategory === 'other'
                    ? 'border-[var(--md-primary)] bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                    : 'border-[var(--md-outline)] text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)]'
                }`}
              >
                <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Sonstiges</span>
              </button>
            </div>
          </div>

          {/* Custom IMAP folders */}
          <div>
            <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--md-text-muted)]">
              Eigene Server-Ordner
            </div>
            {multiAccountSelected ? (
              <p className="px-3 py-2 text-xs text-[var(--md-text-muted)]">
                Wähle Nachrichten eines einzelnen Kontos aus, um sie in eigene Server-Ordner zu
                verschieben.
              </p>
            ) : customMailboxes.length === 0 ? (
              <p className="px-3 py-2 text-xs text-[var(--md-text-muted)]">
                Keine eigenen Ordner gefunden. Über „Konten“ kannst du Ordner synchronisieren oder
                neu anlegen.
              </p>
            ) : (
              <div className="space-y-0.5">
                {customMailboxes.map((box) => {
                  const isCurrent = currentMailboxPath === box.path;
                  return (
                    <button
                      key={box.path}
                      type="button"
                      onClick={() =>
                        choose({
                          kind: 'mailbox',
                          path: box.path,
                          folder: box.target,
                          label: box.name,
                        })
                      }
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-[var(--md-primary-container)]/50 text-[var(--md-text)]'
                          : 'text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)]'
                      }`}
                    >
                      <Folder className="h-4 w-4 shrink-0 text-[var(--md-primary)] opacity-85" />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{box.name}</div>
                        {box.path !== box.name && (
                          <div className="text-[11px] text-[var(--md-text-muted)] truncate">
                            {box.path}
                          </div>
                        )}
                      </div>
                      {isCurrent && <Check className="h-4 w-4 text-[var(--md-primary)] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

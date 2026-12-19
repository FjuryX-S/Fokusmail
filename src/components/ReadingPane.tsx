import React, {useState} from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  FileText,
  Forward,
  MailOpen,
  Paperclip,
  Reply,
  RotateCcw,
  Send,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {formatFullDateTime} from '../lib/format';
import {Attachment, MailAccount, MailCategory, MailMessage} from '../types/mail';
import {Avatar} from './Avatar';

interface ReadingPaneProps {
  message: MailMessage | null;
  account?: MailAccount;
  onBack?: () => void;
  onToggleStar: () => void;
  onToggleRead: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onRestore: () => void;
  onMoveCategory: (target: MailCategory, alwaysForSender: boolean) => void;
  onReply: (mode: 'reply' | 'forward') => void;
  onQuickReply: (text: string) => void;
}

export const ReadingPane: React.FC<ReadingPaneProps> = ({
  message,
  account,
  onBack,
  onToggleStar,
  onToggleRead,
  onArchive,
  onDelete,
  onRestore,
  onMoveCategory,
  onReply,
  onQuickReply,
}) => {
  const [replyText, setReplyText] = useState('');
  const [showThread, setShowThread] = useState(false);
  const [activeAttachment, setActiveAttachment] = useState<Attachment | null>(null);
  const [showMoveMenu, setShowMoveMenu] = useState(false);

  if (!message) {
    return (
      <div className="hidden lg:flex flex-1 flex-col items-center justify-center px-8 text-center bg-[var(--md-surface)]">
        <div className="h-16 w-16 rounded-3xl bg-[var(--md-surface-subtle)] flex items-center justify-center text-[var(--md-text-muted)]">
          <MailOpen className="h-7 w-7" />
        </div>
        <h2 className="mt-5 text-lg font-semibold text-[var(--md-text)]">
          Keine E-Mail ausgewählt
        </h2>
        <p className="mt-1.5 max-w-xs text-sm text-[var(--md-text-muted)]">
          Wähle eine Nachricht aus der Liste, um sie hier zu lesen, zu beantworten oder neu zu sortieren.
        </p>
      </div>
    );
  }

  const targetCategory: MailCategory = message.category === 'relevant' ? 'other' : 'relevant';
  const targetLabel = targetCategory === 'relevant' ? 'Relevant' : 'Sonstiges';

  const handleSendQuickReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim()) return;
    onQuickReply(replyText.trim());
    setReplyText('');
  };

  return (
    <div className="flex flex-1 flex-col min-w-0 bg-[var(--md-surface)] h-full anim-fade-up">
      {/* Top Action Bar */}
      <div className="sticky top-0 z-20 flex items-center justify-between gap-2 px-3 sm:px-5 h-14 border-b border-[var(--md-outline)] bg-[var(--md-surface)]/95 backdrop-blur-sm">
        <div className="flex items-center gap-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              aria-label="Zurück"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleStar}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full hover:bg-[var(--md-surface-subtle)] cursor-pointer"
            title={message.isStarred ? 'Markierung entfernen' : 'Markieren'}
            aria-label={message.isStarred ? 'Markierung entfernen' : 'Markieren'}
          >
            <Star
              className={`h-5 w-5 ${
                message.isStarred ? 'fill-amber-500 text-amber-500' : 'text-[var(--md-text-secondary)]'
              }`}
            />
          </button>
          <button
            type="button"
            onClick={onToggleRead}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
            title="Als ungelesen markieren"
            aria-label="Als ungelesen markieren"
          >
            <MailOpen className="h-5 w-5" />
          </button>
          {message.folder === 'trash' || message.folder === 'archive' ? (
            <button
              type="button"
              onClick={onRestore}
              className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4" />
              Posteingang
            </button>
          ) : (
            <button
              type="button"
              onClick={onArchive}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              title="Archivieren"
              aria-label="Archivieren"
            >
              <Archive className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onClick={onDelete}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/50 dark:hover:text-rose-300 cursor-pointer"
            title={message.folder === 'trash' ? 'Endgültig löschen' : 'Löschen'}
            aria-label="Löschen"
          >
            <Trash2 className="h-5 w-5" />
          </button>
        </div>

        {/* Outlook-style move between Relevant / Sonstiges */}
        {message.folder === 'inbox' && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMoveMenu((v) => !v)}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-surface-subtle)] hover:bg-[var(--md-surface-container-high)] px-3.5 text-xs font-medium text-[var(--md-text)] transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--md-primary)]" />
              <span>Nach {targetLabel}</span>
            </button>

            {showMoveMenu && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setShowMoveMenu(false)}
                />
                <div className="absolute right-0 mt-2 z-40 w-64 rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-xl p-1.5 anim-scale-in">
                  <button
                    type="button"
                    onClick={() => {
                      onMoveCategory(targetCategory, false);
                      setShowMoveMenu(false);
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-xl text-sm text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                  >
                    <div className="font-medium">Nur diese Nachricht</div>
                    <div className="text-xs text-[var(--md-text-muted)]">
                      Nach {targetLabel} verschieben
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onMoveCategory(targetCategory, true);
                      setShowMoveMenu(false);
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-xl text-sm text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                  >
                    <div className="font-medium">Immer nach {targetLabel}</div>
                    <div className="text-xs text-[var(--md-text-muted)] truncate">
                      Regel für {message.fromEmail}
                    </div>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto mail-scroll px-5 sm:px-8 py-6">
        <div className="max-w-3xl">
          <h1 className="text-xl sm:text-2xl font-semibold leading-snug text-[var(--md-text)]">
            {message.subject}
          </h1>

          {/* Quiet unboxed smart sorting line */}
          {message.folder === 'inbox' && (
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--md-text-muted)]">
              <span className="font-medium text-[var(--md-primary)]">
                {message.category === 'relevant' ? 'Relevant' : 'Sonstiges'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{message.categoryReason}</span>
              {account && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{account.displayName}</span>
                </>
              )}
            </div>
          )}

          {/* Sender row */}
          <div className="mt-6 flex items-start justify-between gap-4 pb-5 border-b border-[var(--md-outline)]">
            <div className="flex items-start gap-3.5 min-w-0">
              <Avatar name={message.fromName} size="lg" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-semibold text-[15px] text-[var(--md-text)]">
                    {message.fromName}
                  </span>
                  <span className="text-xs text-[var(--md-text-muted)] truncate">
                    {message.fromEmail}
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-[var(--md-text-muted)]">
                  An {message.toEmail} · {formatFullDateTime(message.receivedAt)}
                </div>
              </div>
            </div>
          </div>

          {/* Optional previous thread messages */}
          {message.thread && message.thread.length > 0 && (
            <div className="mt-5">
              <button
                type="button"
                onClick={() => setShowThread((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--md-primary)] hover:underline cursor-pointer"
              >
                {showThread ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                <span>
                  {showThread
                    ? 'Vorherige Nachricht ausblenden'
                    : `${message.thread.length} vorherige Nachricht anzeigen`}
                </span>
              </button>

              {showThread && (
                <div className="mt-3 space-y-3">
                  {message.thread.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 text-sm text-[var(--md-text-secondary)]"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-[var(--md-text-muted)]">
                        <span className="font-medium text-[var(--md-text)]">{item.fromName}</span>
                        <span>{formatFullDateTime(item.sentAt)}</span>
                      </div>
                      <p className="mt-2 whitespace-pre-line leading-relaxed">{item.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Main email body */}
          <div className="mt-6 text-[15px] leading-[1.7] text-[var(--md-text)] whitespace-pre-line max-w-[68ch]">
            {message.body}
          </div>

          {/* Attachments */}
          {message.attachments.length > 0 && (
            <div className="mt-8 pt-5 border-t border-[var(--md-outline)]">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--md-text-muted)] mb-3">
                <Paperclip className="h-3.5 w-3.5" />
                <span>
                  {message.attachments.length}{' '}
                  {message.attachments.length === 1 ? 'Anhang' : 'Anhänge'}
                </span>
              </div>
              <div className="flex flex-wrap gap-3">
                {message.attachments.map((att) => (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() => setActiveAttachment(att)}
                    className="flex items-center gap-3 rounded-2xl bg-[var(--md-surface-subtle)] hover:bg-[var(--md-surface-container-high)] px-4 py-3 text-left transition cursor-pointer"
                  >
                    <FileText className="h-5 w-5 text-[var(--md-primary)] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[var(--md-text)] truncate max-w-[200px]">
                        {att.name}
                      </div>
                      <div className="text-xs text-[var(--md-text-muted)] tabular-nums">
                        {att.sizeLabel} · Vorschau öffnen
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Primary Reply / Forward actions */}
          <div className="mt-8 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onReply('reply')}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] px-5 text-sm font-medium hover:opacity-90 active:scale-[0.98] transition cursor-pointer"
            >
              <Reply className="h-4 w-4" />
              Antworten
            </button>
            <button
              type="button"
              onClick={() => onReply('forward')}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-full border border-[var(--md-outline-strong)] text-[var(--md-text)] px-5 text-sm font-medium hover:bg-[var(--md-surface-subtle)] active:scale-[0.98] transition cursor-pointer"
            >
              <Forward className="h-4 w-4" />
              Weiterleiten
            </button>
          </div>

          {/* Inline quick reply box */}
          <form onSubmit={handleSendQuickReply} className="mt-6">
            <div className="rounded-3xl bg-[var(--md-surface-subtle)] p-3 focus-within:ring-2 focus-within:ring-[var(--md-primary)]/40 transition">
              <textarea
                rows={2}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={`Schnelle Antwort an ${message.fromName}…`}
                className="w-full resize-none bg-transparent px-2 py-1 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
              />
              {replyText.trim().length > 0 && (
                <div className="mt-2 flex justify-end">
                  <button
                    type="submit"
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary)] px-4 text-xs font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Senden
                  </button>
                </div>
              )}
            </div>
          </form>
        </div>
      </div>

      {/* Attachment preview modal */}
      {activeAttachment && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 anim-scale-in"
          onClick={() => setActiveAttachment(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[var(--md-surface)] p-6 shadow-2xl border border-[var(--md-outline)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-[var(--md-text)] truncate">
                  {activeAttachment.name}
                </h3>
                <p className="text-xs text-[var(--md-text-muted)] tabular-nums mt-0.5">
                  {activeAttachment.sizeLabel} · Dokumentvorschau
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveAttachment(null)}
                className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 rounded-2xl bg-[var(--md-surface-subtle)] p-4 text-sm text-[var(--md-text-secondary)] whitespace-pre-line font-mono leading-relaxed">
              {activeAttachment.previewText || 'Keine Textvorschau für diese Datei verfügbar.'}
            </div>
            <button
              type="button"
              onClick={() => setActiveAttachment(null)}
              className="mt-5 w-full min-h-[44px] rounded-full bg-[var(--md-primary-container)] text-sm font-medium text-[var(--md-on-primary-container)] cursor-pointer"
            >
              Schließen
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

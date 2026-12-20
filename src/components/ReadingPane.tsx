import React, {useEffect, useMemo, useState} from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Clock,
  EyeOff,
  FileText,
  Forward,
  MailOpen,
  Paperclip,
  Reply,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {SMART_CATEGORY_LABELS} from '../lib/categorizer';
import {formatFullDateTime} from '../lib/format';
import {
  analyzeMessageLocally,
  detectPhishingSignals,
  getExternalImageWarning,
  isRiskyAttachment,
} from '../lib/intelligence';
import {
  Attachment,
  MailAccount,
  MailCategory,
  MailMessage,
  SenderDisposition,
} from '../types/mail';
import {Avatar} from './Avatar';

interface ReadingPaneProps {
  message: MailMessage | null;
  account?: MailAccount;
  isVip?: boolean;
  blockExternalImages: boolean;
  localAssistantEnabled: boolean;
  onBack?: () => void;
  onToggleStar: () => void;
  onToggleRead: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onRestore: () => void;
  onMoveCategory: (target: MailCategory, alwaysForSender: boolean) => void;
  onSetSenderDisposition: (disposition: SenderDisposition) => void;
  onSnooze: (isoUntil: string) => void;
  onScheduleFollowUp: (isoUntil: string) => void;
  onReply: (mode: 'reply' | 'forward') => void;
  onQuickReply: (text: string) => void;
}

function addHours(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

function nextMorning(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
}

function nextMondayMorning(): string {
  const d = new Date();
  const day = d.getDay();
  const delta = ((8 - day) % 7) || 7;
  d.setDate(d.getDate() + delta);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
}

export const ReadingPane: React.FC<ReadingPaneProps> = ({
  message,
  account,
  isVip,
  blockExternalImages,
  localAssistantEnabled,
  onBack,
  onToggleStar,
  onToggleRead,
  onArchive,
  onDelete,
  onRestore,
  onMoveCategory,
  onSetSenderDisposition,
  onSnooze,
  onScheduleFollowUp,
  onReply,
  onQuickReply,
}) => {
  const [replyText, setReplyText] = useState('');
  const [showThread, setShowThread] = useState(false);
  const [activeAttachment, setActiveAttachment] = useState<Attachment | null>(null);
  const [showMoveMenu, setShowMoveMenu] = useState(false);
  const [showSnoozeMenu, setShowSnoozeMenu] = useState(false);
  const [showScoreDetail, setShowScoreDetail] = useState(false);
  const [showAssistant, setShowAssistant] = useState(false);
  const [imagesAllowedOnce, setImagesAllowedOnce] = useState(false);
  const [customSnoozeDate, setCustomSnoozeDate] = useState('');

  // Fix: reset ephemeral reading state cleanly whenever the selected email changes
  useEffect(() => {
    setReplyText('');
    setShowThread(false);
    setActiveAttachment(null);
    setShowMoveMenu(false);
    setShowSnoozeMenu(false);
    setShowScoreDetail(false);
    setShowAssistant(false);
    setImagesAllowedOnce(false);
    setCustomSnoozeDate('');
  }, [message?.id]);

  const phishing = useMemo(
    () => (message ? detectPhishingSignals(message) : {level: 'safe' as const, reasons: []}),
    [message]
  );

  const localAnalysis = useMemo(
    () => (message && localAssistantEnabled ? analyzeMessageLocally(message) : null),
    [message, localAssistantEnabled]
  );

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
          Wähle eine Nachricht aus der Liste, um sie hier zu lesen, zu beantworten oder intelligent zu sortieren.
        </p>
      </div>
    );
  }

  const targetCategory: MailCategory = message.category === 'relevant' ? 'other' : 'relevant';
  const targetLabel = targetCategory === 'relevant' ? 'Relevant' : 'Sonstiges';
  const smartLabel = message.smartCategory
    ? SMART_CATEGORY_LABELS[message.smartCategory]
    : message.category === 'relevant'
      ? 'Relevant'
      : 'Sonstiges';
  const hasRemoteImages = getExternalImageWarning(message);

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
        <div className="flex items-center gap-0.5 sm:gap-1">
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

          {/* Snooze / Follow-up menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowSnoozeMenu((v) => !v)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              title={message.folder === 'sent' ? 'Follow-up planen' : 'Wiedervorlage'}
              aria-label="Wiedervorlage oder Erinnerung"
            >
              <Clock className="h-5 w-5" />
            </button>
            {showSnoozeMenu && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setShowSnoozeMenu(false)} />
                <div className="absolute left-0 mt-2 z-40 w-64 rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-xl p-2 space-y-1 anim-scale-in">
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--md-text-muted)]">
                    {message.folder === 'sent' ? 'Follow-up erinnern' : 'Zurückstellen bis'}
                  </div>
                  {[
                    {label: 'Später heute (+3 Std.)', value: addHours(3)},
                    {label: 'Morgen früh (08:00)', value: nextMorning()},
                    {label: 'Nächste Woche (Mo 08:00)', value: nextMondayMorning()},
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        if (message.folder === 'sent') onScheduleFollowUp(opt.value);
                        else onSnooze(opt.value);
                        setShowSnoozeMenu(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                    >
                      {opt.label}
                    </button>
                  ))}
                  <div className="pt-1.5 mt-1 border-t border-[var(--md-outline)] px-2 space-y-1.5">
                    <input
                      type="datetime-local"
                      value={customSnoozeDate}
                      onChange={(e) => setCustomSnoozeDate(e.target.value)}
                      className="w-full rounded-xl bg-[var(--md-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--md-text)]"
                    />
                    {customSnoozeDate && (
                      <button
                        type="button"
                        onClick={() => {
                          const iso = new Date(customSnoozeDate).toISOString();
                          if (message.folder === 'sent') onScheduleFollowUp(iso);
                          else onSnooze(iso);
                          setShowSnoozeMenu(false);
                        }}
                        className="w-full py-1.5 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] text-xs font-medium cursor-pointer"
                      >
                        Datum speichern
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {message.folder === 'trash' || message.folder === 'archive' || message.folder === 'spam' ? (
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

        {/* Sender & category management menu */}
        {message.folder === 'inbox' && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMoveMenu((v) => !v)}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-surface-subtle)] hover:bg-[var(--md-surface-container-high)] px-3.5 text-xs font-medium text-[var(--md-text)] transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--md-primary)]" />
              <span>Sortieren</span>
            </button>

            {showMoveMenu && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setShowMoveMenu(false)} />
                <div className="absolute right-0 mt-2 z-40 w-64 rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-xl p-1.5 anim-scale-in">
                  <button
                    type="button"
                    onClick={() => {
                      onMoveCategory(targetCategory, false);
                      setShowMoveMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                  >
                    Nur diese Mail nach {targetLabel}
                  </button>
                  <div className="my-1 border-t border-[var(--md-outline)]" />
                  {(
                    [
                      {disp: 'vip', label: 'Als VIP-Absender markieren'},
                      {disp: 'relevant', label: 'Immer als Relevant'},
                      {disp: 'newsletter', label: 'Immer als Newsletter'},
                      {disp: 'notifications', label: 'Immer als Benachrichtigung'},
                      {disp: 'other', label: 'Immer als Sonstiges'},
                      {disp: 'archive', label: 'Immer archivieren'},
                      {disp: 'blocked', label: 'Absender blockieren (Spam)'},
                    ] as Array<{disp: SenderDisposition; label: string}>
                  ).map((opt) => (
                    <button
                      key={opt.disp}
                      type="button"
                      onClick={() => {
                        onSetSenderDisposition(opt.disp);
                        setShowMoveMenu(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium cursor-pointer ${
                        opt.disp === 'blocked'
                          ? 'text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                          : 'text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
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

          {/* Transparent 3-axis relevance & category explanation */}
          {message.folder === 'inbox' && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setShowScoreDetail((v) => !v)}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--md-text-muted)] hover:text-[var(--md-text)] cursor-pointer text-left"
              >
                <span className="font-semibold text-[var(--md-primary)]">{smartLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{message.categoryReason}</span>
                {account && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{account.displayName}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="underline underline-offset-2">Bewertung</span>
              </button>

              {showScoreDetail && (
                <div className="mt-2.5 rounded-2xl bg-[var(--md-surface-subtle)] p-3.5 text-xs space-y-2 anim-fade-up">
                  <div className="grid grid-cols-3 gap-3 tabular-nums">
                    <div>
                      <div className="text-[var(--md-text-muted)]">Wichtigkeit</div>
                      <div className="font-semibold text-[var(--md-text)] mt-0.5">
                        {message.importance ?? 50} / 100
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--md-text-muted)]">Dringlichkeit</div>
                      <div className="font-semibold text-[var(--md-text)] mt-0.5">
                        {message.urgency ?? 20} / 100
                      </div>
                    </div>
                    <div>
                      <div className="text-[var(--md-text-muted)]">Handlungsbedarf</div>
                      <div className="font-semibold text-[var(--md-text)] mt-0.5">
                        {message.needsReply ? 'Antwort empfohlen' : 'Kein direkter Bedarf'}
                      </div>
                    </div>
                  </div>
                  {message.scoreFactors && message.scoreFactors.length > 0 && (
                    <div className="pt-2 border-t border-[var(--md-outline)] text-[var(--md-text-secondary)]">
                      Gründe: {message.scoreFactors.join(' · ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Phishing / Spoofing Warning */}
          {phishing.level !== 'safe' && (
            <div
              role="alert"
              className={`mt-4 rounded-2xl p-4 flex items-start gap-3 text-xs leading-relaxed ${
                phishing.level === 'danger'
                  ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
              }`}
            >
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">
                  {phishing.level === 'danger'
                    ? 'Achtung: Möglicher Phishing-Versuch erkannt'
                    : 'Sicherheitshinweis für diese Nachricht'}
                </div>
                <p className="mt-1 opacity-90">{phishing.reasons.join(' · ')}</p>
              </div>
            </div>
          )}

          {/* External Images / Tracking Pixel Blocker */}
          {hasRemoteImages && blockExternalImages && !imagesAllowedOnce && (
            <div className="mt-3 rounded-2xl bg-[var(--md-surface-subtle)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-text-secondary)]">
              <span className="inline-flex items-center gap-2">
                <EyeOff className="h-3.5 w-3.5 text-[var(--md-primary)] shrink-0" />
                <span>Externe Bilder & Tracking-Pixel wurden zum Datenschutz blockiert.</span>
              </span>
              <button
                type="button"
                onClick={() => setImagesAllowedOnce(true)}
                className="font-medium text-[var(--md-primary)] hover:underline cursor-pointer whitespace-nowrap"
              >
                Für diese Mail freigeben
              </button>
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
                  {isVip && (
                    <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                      VIP
                    </span>
                  )}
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

          {/* Optional Privacy-First Local Assistant */}
          {localAssistantEnabled && localAnalysis && (
            <div className="mt-4">
              <button
                type="button"
                onClick={() => setShowAssistant((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--md-primary)] hover:underline cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {showAssistant
                    ? 'Lokale Übersicht ausblenden'
                    : 'Zusammenfassung & Aufgaben (lokal)'}
                </span>
              </button>

              {showAssistant && (
                <div className="mt-2.5 rounded-2xl bg-[var(--md-surface-subtle)] p-4 space-y-3 text-xs anim-fade-up">
                  <div>
                    <div className="font-semibold text-[var(--md-text)]">Zusammenfassung</div>
                    <p className="mt-1 text-[var(--md-text-secondary)] leading-relaxed">
                      {localAnalysis.summary.join(' ')}
                    </p>
                  </div>

                  {(localAnalysis.tasks.length > 0 || localAnalysis.deadlines.length > 0) && (
                    <div className="pt-2 border-t border-[var(--md-outline)] space-y-1.5">
                      {localAnalysis.tasks.length > 0 && (
                        <div>
                          <span className="font-semibold text-[var(--md-text)]">
                            Erkannte Aufgaben:{' '}
                          </span>
                          <span className="text-[var(--md-text-secondary)]">
                            {localAnalysis.tasks.join(' · ')}
                          </span>
                        </div>
                      )}
                      {localAnalysis.deadlines.length > 0 && (
                        <div>
                          <span className="font-semibold text-[var(--md-text)]">
                            Termine / Fristen:{' '}
                          </span>
                          <span className="text-[var(--md-text-secondary)]">
                            {localAnalysis.deadlines.join(', ')}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {localAnalysis.replySuggestions.length > 0 && (
                    <div className="pt-2 border-t border-[var(--md-outline)] space-y-1.5">
                      <div className="font-semibold text-[var(--md-text)]">
                        Antwortvorschläge (klicken zum Übernehmen)
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {localAnalysis.replySuggestions.map((sug, i) => (
                          <button
                            key={i}
                            type="button"
                            disabled={localAnalysis.isNewsletter && i === 0 && sug.startsWith('Für Newsletter')}
                            onClick={() => setReplyText(sug)}
                            className="text-left rounded-xl bg-[var(--md-surface)] hover:bg-[var(--md-primary-container)] px-3 py-2 text-[var(--md-text-secondary)] hover:text-[var(--md-on-primary-container)] transition cursor-pointer disabled:cursor-default disabled:hover:bg-[var(--md-surface)]"
                          >
                            {sug}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="text-[11px] text-[var(--md-text-muted)]">
                    Lokal auf deinem Gerät berechnet · Keine Datenübertragung an externe KI-Dienste.
                  </div>
                </div>
              )}
            </div>
          )}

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

          {/* Main email body (strictly escaped React text binding — zero HTML injection) */}
          <div className="mt-6 text-[15px] leading-[1.7] text-[var(--md-text)] whitespace-pre-line max-w-[68ch]">
            {message.body}
          </div>

          {/* Attachments with safety check */}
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
                {message.attachments.map((att) => {
                  const safety = isRiskyAttachment(att);
                  return (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => setActiveAttachment(att)}
                      className="flex items-center gap-3 rounded-2xl bg-[var(--md-surface-subtle)] hover:bg-[var(--md-surface-container-high)] px-4 py-3 text-left transition cursor-pointer"
                    >
                      {safety.risky ? (
                        <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0" />
                      ) : (
                        <FileText className="h-5 w-5 text-[var(--md-primary)] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[var(--md-text)] truncate max-w-[200px]">
                          {att.name}
                        </div>
                        <div className="text-xs text-[var(--md-text-muted)] tabular-nums">
                          {att.sizeLabel} · {safety.risky ? 'Vorsicht prüfen' : 'Vorschau öffnen'}
                        </div>
                      </div>
                    </button>
                  );
                })}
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
            {isRiskyAttachment(activeAttachment).risky && (
              <div className="mt-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200">
                {isRiskyAttachment(activeAttachment).reason}
              </div>
            )}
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

import React, {useRef, useState} from 'react';
import {
  Archive,
  ArrowLeftRight,
  Check,
  Clock,
  MailCheck,
  MailOpen,
  MoreVertical,
  Paperclip,
  ShieldAlert,
  Star,
  Trash2,
} from 'lucide-react';
import {SMART_CATEGORY_LABELS} from '../lib/categorizer';
import {formatMailTime} from '../lib/format';
import {detectQuickPhishingLevel} from '../lib/intelligence';
import {
  MailAccount,
  MailMessage,
  SenderDisposition,
  SwipeAction,
} from '../types/mail';
import {Avatar} from './Avatar';

interface MailRowProps {
  message: MailMessage;
  account?: MailAccount;
  isSelected: boolean;
  isChecked: boolean;
  selectionMode: boolean;
  showAvatar: boolean;
  showCategoryReason: boolean;
  compact: boolean;
  isVip?: boolean;
  swipeRight: SwipeAction;
  swipeLeft: SwipeAction;
  onSelect: () => void;
  onToggleCheck: () => void;
  onToggleStar: () => void;
  onToggleRead: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onMoveCategory: () => void;
  onSnooze: () => void;
  onSetSenderDisposition: (disposition: SenderDisposition) => void;
}

const SWIPE_THRESHOLD = 76;

function getSwipeMeta(action: SwipeAction, category: MailMessage['category']) {
  switch (action) {
    case 'archive':
      return {label: 'Archiv', Icon: Archive, bg: 'bg-emerald-600 dark:bg-emerald-700'};
    case 'delete':
      return {label: 'Löschen', Icon: Trash2, bg: 'bg-rose-600 dark:bg-rose-700'};
    case 'move_category':
      return {
        label: category === 'relevant' ? 'Sonstiges' : 'Relevant',
        Icon: ArrowLeftRight,
        bg: 'bg-[var(--md-primary)]',
      };
    case 'toggle_read':
      return {label: 'Gelesen', Icon: MailOpen, bg: 'bg-sky-600 dark:bg-sky-700'};
    case 'flag':
      return {label: 'Markieren', Icon: Star, bg: 'bg-amber-600 dark:bg-amber-700'};
    case 'snooze':
      return {label: 'Später', Icon: Clock, bg: 'bg-indigo-600 dark:bg-indigo-700'};
    default:
      return null;
  }
}

export const MailRow: React.FC<MailRowProps> = React.memo(({
  message,
  account,
  isSelected,
  isChecked,
  selectionMode,
  showAvatar,
  showCategoryReason,
  compact,
  isVip,
  swipeRight,
  swipeLeft,
  onSelect,
  onToggleCheck,
  onToggleStar,
  onToggleRead,
  onArchive,
  onDelete,
  onMoveCategory,
  onSnooze,
  onSetSenderDisposition,
}) => {
  const [offsetX, setOffsetX] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const startRef = useRef<{x: number; y: number; locked: boolean; horizontal: boolean} | null>(null);

  const phishingLevel = detectQuickPhishingLevel(message);
  const phishing = {level: phishingLevel};

  const runSwipeAction = (action: SwipeAction) => {
    if (action === 'archive') onArchive();
    else if (action === 'delete') onDelete();
    else if (action === 'move_category') onMoveCategory();
    else if (action === 'toggle_read') onToggleRead();
    else if (action === 'flag') onToggleStar();
    else if (action === 'snooze') onSnooze();
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (selectionMode || menuOpen || (swipeRight === 'none' && swipeLeft === 'none')) return;
    const t = e.touches[0];
    startRef.current = {x: t.clientX, y: t.clientY, locked: false, horizontal: false};
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = startRef.current;
    if (!start) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;

    if (!start.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      start.locked = true;
      start.horizontal = Math.abs(dx) > Math.abs(dy) * 1.2;
      if (start.horizontal) setSwiping(true);
    }

    if (!start.horizontal) return;
    if (dx > 0 && swipeRight === 'none') return;
    if (dx < 0 && swipeLeft === 'none') return;

    setOffsetX(Math.max(-130, Math.min(130, dx)));
  };

  const handleTouchEnd = () => {
    const start = startRef.current;
    startRef.current = null;
    if (!start?.horizontal) {
      setOffsetX(0);
      setSwiping(false);
      return;
    }
    if (offsetX >= SWIPE_THRESHOLD && swipeRight !== 'none') {
      runSwipeAction(swipeRight);
    } else if (offsetX <= -SWIPE_THRESHOLD && swipeLeft !== 'none') {
      runSwipeAction(swipeLeft);
    }
    setOffsetX(0);
    setSwiping(false);
  };

  const rightMeta = getSwipeMeta(swipeRight, message.category);
  const leftMeta = getSwipeMeta(swipeLeft, message.category);
  const activeMeta = offsetX > 10 ? rightMeta : offsetX < -10 ? leftMeta : null;
  const triggered = Math.abs(offsetX) >= SWIPE_THRESHOLD;

  const smartLabel = message.smartCategory
    ? SMART_CATEGORY_LABELS[message.smartCategory]
    : message.category === 'relevant'
      ? 'Relevant'
      : 'Sonstiges';

  return (
    <div className="relative border-b border-[var(--md-outline)] last:border-b-0">
      {/* Swipe background layer (touch) */}
      {offsetX !== 0 && activeMeta && (
        <div
          className={`absolute inset-0 flex items-center px-5 text-white ${activeMeta.bg} ${
            offsetX > 0 ? 'justify-start' : 'justify-end'
          }`}
        >
          <div
            className={`flex items-center gap-2 text-xs font-semibold transition-transform ${
              triggered ? 'scale-105' : 'scale-95 opacity-80'
            }`}
          >
            <activeMeta.Icon className="h-4 w-4" />
            <span>{activeMeta.label}</span>
          </div>
        </div>
      )}

      {/* Foreground row */}
      <div
        role="button"
        tabIndex={0}
        draggable={!selectionMode}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', message.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => (selectionMode ? onToggleCheck() : onSelect())}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (selectionMode) onToggleCheck();
            else onSelect();
          }
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{
          transform: offsetX ? `translateX(${offsetX}px)` : undefined,
          transition: swiping ? 'none' : 'transform 180ms cubic-bezier(0.2, 0, 0, 1)',
        }}
        className={`group relative flex items-start gap-3 px-4 ${
          compact ? 'py-2.5' : 'py-3.5'
        } cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] transition-colors ${
          isChecked || isSelected
            ? 'bg-[var(--md-selected-row)]'
            : 'bg-[var(--md-surface)] hover:bg-[var(--md-surface-subtle)]'
        }`}
      >
        {/* Avatar / multi-select toggle */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleCheck();
          }}
          aria-label={isChecked ? 'Auswahl aufheben' : 'Nachricht auswählen'}
          className="relative pt-0.5 shrink-0 cursor-pointer rounded-full focus-visible:outline-2"
        >
          {isChecked ? (
            <div
              className={`${
                compact ? 'h-8 w-8' : 'h-10 w-10'
              } rounded-full bg-[var(--md-primary)] text-[var(--md-on-primary)] flex items-center justify-center`}
            >
              <Check className="h-4 w-4" />
            </div>
          ) : showAvatar ? (
            <div className="relative">
              <Avatar name={message.fromName} size={compact ? 'sm' : 'md'} />
              <span className="hidden lg:group-hover:flex absolute inset-0 rounded-full bg-black/40 text-white items-center justify-center">
                <Check className="h-4 w-4" />
              </span>
            </div>
          ) : (
            <div
              className={`h-6 w-6 mt-1 rounded-full border-2 flex items-center justify-center ${
                selectionMode
                  ? 'border-[var(--md-primary)]'
                  : 'border-[var(--md-outline-strong)]'
              }`}
            />
          )}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span
              className={`truncate text-[15px] leading-snug ${
                message.isRead
                  ? 'font-normal text-[var(--md-text-secondary)]'
                  : 'font-semibold text-[var(--md-text)]'
              }`}
            >
              {!message.isRead && (
                <span
                  aria-label="Ungelesen"
                  className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[var(--md-unread-bar)] align-middle"
                />
              )}
              {message.folder === 'sent' ? `An: ${message.toEmail}` : message.fromName}
              {isVip && (
                <span className="ml-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                  VIP
                </span>
              )}
            </span>
            <span
              className={`shrink-0 text-xs tabular-nums ${
                message.isRead
                  ? 'text-[var(--md-text-muted)]'
                  : 'font-semibold text-[var(--md-primary)]'
              }`}
            >
              {formatMailTime(message.receivedAt)}
            </span>
          </div>

          <div className="mt-0.5 flex items-center justify-between gap-2">
            <p
              className={`truncate text-sm leading-snug ${
                message.isRead
                  ? 'font-normal text-[var(--md-text-secondary)]'
                  : 'font-semibold text-[var(--md-text)]'
              }`}
            >
              {message.subject}
            </p>
            <div className="flex items-center gap-1 shrink-0">
              {phishing.level !== 'safe' && (
                <ShieldAlert
                  className={`h-3.5 w-3.5 ${
                    phishing.level === 'danger' ? 'text-rose-600' : 'text-amber-600'
                  }`}
                  aria-label="Sicherheitshinweis"
                />
              )}
              {message.attachments.length > 0 && (
                <Paperclip
                  className="h-3.5 w-3.5 text-[var(--md-text-muted)]"
                  aria-label={`${message.attachments.length} Anhang`}
                />
              )}
            </div>
          </div>

          {!compact && (
            <p className="mt-0.5 line-clamp-1 text-[13px] leading-relaxed text-[var(--md-text-muted)]">
              {message.preview}
            </p>
          )}

          {/* Clean unboxed metadata row (zero pills) */}
          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-[var(--md-text-muted)] truncate">
              {account && <span className="truncate">{account.displayName}</span>}
              {showCategoryReason && message.folder === 'inbox' && (
                <>
                  {account && <span aria-hidden="true">·</span>}
                  <span className="truncate font-medium text-[var(--md-primary)]">
                    {smartLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{message.categoryReason}</span>
                </>
              )}
              {message.needsReply && message.folder === 'inbox' && !message.hasReplied && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate font-medium text-[var(--md-text-secondary)]">
                    Antwort offen
                  </span>
                </>
              )}
              {message.snoozedUntil && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate tabular-nums">
                    Wiedervorlage {formatMailTime(message.snoozedUntil)}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <div className="hidden lg:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSnooze();
                  }}
                  title="Zurückstellen (Wiedervorlage)"
                  className="h-7 w-7 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer"
                >
                  <Clock className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleRead();
                  }}
                  title={message.isRead ? 'Als ungelesen markieren' : 'Als gelesen markieren'}
                  className="h-7 w-7 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer"
                >
                  {message.isRead ? (
                    <MailOpen className="h-3.5 w-3.5" />
                  ) : (
                    <MailCheck className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onArchive();
                  }}
                  title="Archivieren"
                  className="h-7 w-7 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer"
                >
                  <Archive className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete();
                  }}
                  title="Löschen"
                  className="h-7 w-7 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-950/60 dark:hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleStar();
                }}
                aria-label={message.isStarred ? 'Markierung entfernen' : 'Markieren'}
                className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-full hover:bg-[var(--md-surface-container-high)] cursor-pointer"
              >
                <Star
                  className={`h-4 w-4 transition-colors ${
                    message.isStarred
                      ? 'fill-amber-500 text-amber-500'
                      : 'text-[var(--md-text-muted)]'
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((v) => !v);
                }}
                aria-label="Absender-Optionen"
                className="min-h-[30px] min-w-[30px] -mr-1.5 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] cursor-pointer"
              >
                <MoreVertical className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Sender Context Menu */}
      {menuOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
          <div className="absolute right-3 top-10 z-50 w-64 rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-xl p-1.5 anim-scale-in">
            <div className="px-3 py-1.5 text-[11px] font-medium text-[var(--md-text-muted)] truncate border-b border-[var(--md-outline)] mb-1">
              {message.fromEmail}
            </div>
            {(
              [
                {disp: 'vip', label: 'Als VIP-Absender markieren'},
                {disp: 'relevant', label: 'Immer als Relevant behandeln'},
                {disp: 'newsletter', label: 'Immer als Newsletter behandeln'},
                {disp: 'notifications', label: 'Immer als Benachrichtigung'},
                {disp: 'other', label: 'Immer als Sonstiges behandeln'},
                {disp: 'archive', label: 'Automatisch archivieren'},
                {disp: 'blocked', label: 'Absender blockieren (Spam)'},
              ] as Array<{disp: SenderDisposition; label: string}>
            ).map((opt) => (
              <button
                key={opt.disp}
                type="button"
                onClick={() => {
                  onSetSenderDisposition(opt.disp);
                  setMenuOpen(false);
                }}
                className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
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
  );
});
MailRow.displayName = 'MailRow';

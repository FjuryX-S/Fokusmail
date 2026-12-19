import React, {useRef, useState} from 'react';
import {
  Archive,
  ArrowLeftRight,
  MailCheck,
  MailOpen,
  Paperclip,
  Star,
  Trash2,
} from 'lucide-react';
import {formatMailTime} from '../lib/format';
import {MailAccount, MailMessage, SwipeAction} from '../types/mail';
import {Avatar} from './Avatar';

interface MailRowProps {
  message: MailMessage;
  account?: MailAccount;
  isSelected: boolean;
  showAvatar: boolean;
  showCategoryReason: boolean;
  compact: boolean;
  swipeRight: SwipeAction;
  swipeLeft: SwipeAction;
  onSelect: () => void;
  onToggleStar: () => void;
  onToggleRead: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onMoveCategory: () => void;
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
    default:
      return null;
  }
}

export const MailRow: React.FC<MailRowProps> = ({
  message,
  account,
  isSelected,
  showAvatar,
  showCategoryReason,
  compact,
  swipeRight,
  swipeLeft,
  onSelect,
  onToggleStar,
  onToggleRead,
  onArchive,
  onDelete,
  onMoveCategory,
}) => {
  const [offsetX, setOffsetX] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const startRef = useRef<{x: number; y: number; locked: boolean; horizontal: boolean} | null>(null);

  const runSwipeAction = (action: SwipeAction) => {
    if (action === 'archive') onArchive();
    else if (action === 'delete') onDelete();
    else if (action === 'move_category') onMoveCategory();
    else if (action === 'toggle_read') onToggleRead();
    else if (action === 'flag') onToggleStar();
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (swipeRight === 'none' && swipeLeft === 'none') return;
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

    const clamped = Math.max(-130, Math.min(130, dx));
    setOffsetX(clamped);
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

  return (
    <div className="relative overflow-hidden border-b border-[var(--md-outline)] last:border-b-0">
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
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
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
          isSelected
            ? 'bg-[var(--md-selected-row)]'
            : message.isRead
              ? 'bg-[var(--md-surface)] hover:bg-[var(--md-surface-subtle)]'
              : 'bg-[var(--md-surface)] hover:bg-[var(--md-surface-subtle)]'
        }`}
      >
        {showAvatar && (
          <div className="relative pt-0.5">
            <Avatar name={message.fromName} size={compact ? 'sm' : 'md'} />
          </div>
        )}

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
            {message.attachments.length > 0 && (
              <Paperclip
                className="h-3.5 w-3.5 shrink-0 text-[var(--md-text-muted)]"
                aria-label={`${message.attachments.length} Anhang`}
              />
            )}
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
                  <span className="truncate">{message.categoryReason}</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {/* Desktop hover quick actions */}
              <div className="hidden lg:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onMoveCategory();
                  }}
                  title={
                    message.category === 'relevant'
                      ? 'Nach Sonstiges verschieben'
                      : 'Nach Relevant verschieben'
                  }
                  className="h-7 w-7 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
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
                className="min-h-[32px] min-w-[32px] -mr-1 flex items-center justify-center rounded-full hover:bg-[var(--md-surface-container-high)] cursor-pointer"
              >
                <Star
                  className={`h-4 w-4 transition-colors ${
                    message.isStarred
                      ? 'fill-amber-500 text-amber-500'
                      : 'text-[var(--md-text-muted)]'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

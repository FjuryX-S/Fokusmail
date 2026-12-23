import React, {useRef, useEffect, useState} from 'react';
import {useBackLayer} from '../hooks/useBackLayer';
import {
  Archive,
  ArrowLeftRight,
  Check,
  CheckSquare,
  Clock,
  FolderInput,
  Forward,
  Inbox,
  MailCheck,
  MailOpen,
  MoreVertical,
  Paperclip,
  Reply,
  ShieldAlert,
  Star,
  Trash2,
} from 'lucide-react';
import {SMART_CATEGORY_LABELS} from '../lib/categorizer';
import {formatMailTime} from '../lib/format';
import {detectQuickPhishingLevel} from '../lib/intelligence';
import {
  MailAccount,
  MailFolder,
  MailListDensity,
  MailMessage,
  MailPreviewLines,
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
  density?: MailListDensity;
  previewLines?: MailPreviewLines;
  isVip?: boolean;
  threadCount?: number;
  threadUnreadCount?: number;
  swipeRight: SwipeAction;
  swipeLeft: SwipeAction;
  onSelect: (message: MailMessage) => void;
  onToggleCheck: (id: string) => void;
  onToggleStar: (id: string) => void;
  onToggleRead: (id: string) => void;
  onArchive: (id: string) => void;
  onDelete: (id: string) => void;
  onMoveCategory: (id: string, currentCategory: MailMessage['category']) => void;
  onMoveToFolder?: (id: string, folder: MailFolder, label?: string) => void;
  onOpenMoveModal?: (message: MailMessage) => void;
  onReply?: (message: MailMessage, mode: 'reply' | 'forward') => void;
  onSnooze: (id: string) => void;
  onSetSenderDisposition: (
    email: string,
    displayName: string,
    disposition: SenderDisposition
  ) => void;
}

const SWIPE_THRESHOLD = 76;
/** Reserve left/right viewport edges for Android's system back gesture. */
const SYSTEM_EDGE_GESTURE_PX = 28;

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
  density,
  previewLines,
  isVip,
  threadCount,
  threadUnreadCount,
  swipeRight,
  swipeLeft,
  onSelect,
  onToggleCheck,
  onToggleStar,
  onToggleRead,
  onArchive,
  onDelete,
  onMoveCategory,
  onMoveToFolder,
  onOpenMoveModal,
  onReply,
  onSnooze,
  onSetSenderDisposition,
}) => {
  const [swipeDir, setSwipeDir] = useState<'none' | 'left' | 'right'>('none');
  const [menuOpen, setMenuOpen] = useState(false);
  useBackLayer(menuOpen, () => setMenuOpen(false));
  const startRef = useRef<{x: number; y: number; locked: boolean; horizontal: boolean} | null>(null);
  const foregroundRef = useRef<HTMLDivElement | null>(null);
  const swipeOffsetRef = useRef(0);
  const swipeDirRef = useRef<'none' | 'left' | 'right'>('none');
  /** True while the latest press came from a finger (long press selects, right click opens the menu). */
  const touchPressRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  /** Swallows the click that may follow a long press. */
  const longPressedRef = useRef(false);
  const pressOriginRef = useRef({x: 0, y: 0});
  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = null;
  };
  useEffect(() => cancelLongPress, []);

  const phishingLevel = detectQuickPhishingLevel(message);
  const phishing = {level: phishingLevel};

  const applySwipeTransform = (dx: number, immediate: boolean) => {
    swipeOffsetRef.current = dx;
    const el = foregroundRef.current;
    if (el) {
      el.style.transition = immediate
        ? 'none'
        : 'transform 160ms cubic-bezier(0.2, 0, 0, 1)';
      el.style.transform = dx === 0 ? '' : `translate3d(${dx}px, 0, 0)`;
    }
    const nextDir: 'none' | 'left' | 'right' =
      dx > 10 ? 'right' : dx < -10 ? 'left' : 'none';
    if (nextDir !== swipeDirRef.current) {
      swipeDirRef.current = nextDir;
      setSwipeDir(nextDir);
    }
  };

  const runSwipeAction = (action: SwipeAction) => {
    if (action === 'archive') onArchive(message.id);
    else if (action === 'delete') onDelete(message.id);
    else if (action === 'move_category') onMoveCategory(message.id, message.category);
    else if (action === 'toggle_read') onToggleRead(message.id);
    else if (action === 'flag') onToggleStar(message.id);
    else if (action === 'snooze') onSnooze(message.id);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    longPressedRef.current = false;
    cancelLongPress();
    const first = e.touches[0];
    const pressX = first.clientX;
    const pressY = first.clientY;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 9999;
    // Let Android's edge-swipe back gesture claim touches starting near the screen edges.
    if (pressX < SYSTEM_EDGE_GESTURE_PX || pressX > vw - SYSTEM_EDGE_GESTURE_PX) {
      startRef.current = null;
      return;
    }
    pressOriginRef.current = {x: pressX, y: pressY};
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressedRef.current = true;
      startRef.current = null;
      applySwipeTransform(0, false);
      if (!isChecked) {
        navigator.vibrate?.(20);
        onToggleCheck(message.id);
      }
    }, 450);
    if (selectionMode || menuOpen || (swipeRight === 'none' && swipeLeft === 'none')) return;
    const t = e.touches[0];
    startRef.current = {x: t.clientX, y: t.clientY, locked: false, horizontal: false};
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const origin = pressOriginRef.current;
    const touch = e.touches[0];
    if (Math.abs(touch.clientX - origin.x) > 8 || Math.abs(touch.clientY - origin.y) > 8) {
      cancelLongPress();
    }
    const start = startRef.current;
    if (!start) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;

    if (!start.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      start.locked = true;
      start.horizontal = Math.abs(dx) > Math.abs(dy) * 1.2;
    }

    if (!start.horizontal) return;
    if (dx > 0 && swipeRight === 'none') return;
    if (dx < 0 && swipeLeft === 'none') return;

    applySwipeTransform(Math.max(-130, Math.min(130, dx)), true);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    cancelLongPress();
    // The selection bar shifts the list: without this the release would click whatever moved under the finger.
    if (longPressedRef.current && e.cancelable) e.preventDefault();
    const start = startRef.current;
    startRef.current = null;
    const finalOffset = swipeOffsetRef.current;
    if (start?.horizontal) {
      if (finalOffset >= SWIPE_THRESHOLD && swipeRight !== 'none') {
        runSwipeAction(swipeRight);
      } else if (finalOffset <= -SWIPE_THRESHOLD && swipeLeft !== 'none') {
        runSwipeAction(swipeLeft);
      }
    }
    applySwipeTransform(0, false);
  };

  const rightMeta = getSwipeMeta(swipeRight, message.category);
  const leftMeta = getSwipeMeta(swipeLeft, message.category);
  const activeMeta =
    swipeDir === 'right' ? rightMeta : swipeDir === 'left' ? leftMeta : null;

  const effectiveDensity: MailListDensity = density ?? (compact ? 'compact' : 'balanced');
  const isCompactMode = effectiveDensity === 'compact';
  const isComfortableMode = effectiveDensity === 'comfortable';
  const effectivePreviewLines: MailPreviewLines =
    previewLines !== undefined
      ? previewLines
      : isCompactMode
        ? 0
        : isComfortableMode
          ? 2
          : 1;

  const smartLabel = message.smartCategory
    ? SMART_CATEGORY_LABELS[message.smartCategory]
    : message.category === 'relevant'
      ? 'Relevant'
      : 'Sonstiges';

  return (
    <div className="mail-row-item relative border-b border-[var(--md-outline)] last:border-b-0">
      {/* Swipe background layer (touch) */}
      {swipeDir !== 'none' && activeMeta && (
        <div
          className={`absolute inset-0 flex items-center px-5 text-white ${activeMeta.bg} ${
            swipeDir === 'right' ? 'justify-start' : 'justify-end'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold">
            <activeMeta.Icon className="h-4 w-4" />
            <span>{activeMeta.label}</span>
          </div>
        </div>
      )}

      {/* Foreground row */}
      <div
        ref={foregroundRef}
        role="button"
        tabIndex={0}
        draggable={!selectionMode && !window.matchMedia?.('(pointer: coarse)').matches}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', message.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onClick={() => {
          if (longPressedRef.current) {
            longPressedRef.current = false;
            return;
          }
          if (selectionMode) onToggleCheck(message.id);
          else onSelect(message);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          // Touch long presses are handled by the timer above.
          if (!touchPressRef.current) setMenuOpen(true);
        }}
        onPointerDown={(e) => {
          touchPressRef.current = e.pointerType === 'touch';
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (selectionMode) onToggleCheck(message.id);
            else onSelect(message);
          }
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        className={`group relative flex ${
          isCompactMode && effectivePreviewLines === 0 ? 'items-center gap-2.5 px-3 py-1.5' : isCompactMode ? 'items-start gap-2.5 px-3 py-2' : isComfortableMode ? 'items-start gap-3 px-4 py-3.5' : 'items-start gap-2.5 px-3.5 py-2'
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
            onToggleCheck(message.id);
          }}
          aria-label={isChecked ? 'Auswahl aufheben' : 'Nachricht auswählen'}
          className={`relative shrink-0 cursor-pointer rounded-full focus-visible:outline-2 ${
            isCompactMode && effectivePreviewLines === 0 ? '' : 'pt-0.5'
          }`}
        >
          {isChecked ? (
            <div
              className={`${
                isCompactMode ? 'h-7 w-7' : isComfortableMode ? 'h-10 w-10' : 'h-8 w-8'
              } rounded-full bg-[var(--md-primary)] text-[var(--md-on-primary)] flex items-center justify-center`}
            >
              <Check className="h-3.5 w-3.5" />
            </div>
          ) : showAvatar ? (
            <div className={`relative ${isCompactMode ? 'scale-[0.88] origin-center' : ''}`}>
              <Avatar name={message.fromName} size={isComfortableMode ? 'md' : 'sm'} />
              <span className="hidden lg:group-hover:flex absolute inset-0 rounded-full bg-black/40 text-white items-center justify-center">
                <Check className="h-4 w-4" />
              </span>
            </div>
          ) : (
            <div
              className={`${
                isCompactMode ? 'h-5 w-5' : 'h-6 w-6 mt-0.5'
              } rounded-full border-2 flex items-center justify-center ${
                selectionMode
                  ? 'border-[var(--md-primary)]'
                  : 'border-[var(--md-outline-strong)]'
              }`}
            />
          )}
        </button>

        {isCompactMode ? (
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-1.5 flex-1">
                {!message.isRead && (
                  <span
                    aria-label="Ungelesen"
                    className="shrink-0 h-1.5 w-1.5 rounded-full bg-[var(--md-unread-bar)]"
                  />
                )}
                <span
                  className={`truncate text-[13px] leading-tight ${
                    message.isRead
                      ? 'font-normal text-[var(--md-text-secondary)]'
                      : 'font-semibold text-[var(--md-text)]'
                  }`}
                >
                  {message.folder === 'sent' ? `An: ${message.toEmail}` : message.fromName}
                </span>
                {threadCount && threadCount > 1 && (
                  <span
                    title={`${threadCount} Nachrichten in dieser Unterhaltung`}
                    className={`shrink-0 rounded-full px-1.5 py-0 text-[10px] font-semibold tabular-nums leading-4 ${
                      threadUnreadCount && threadUnreadCount > 0
                        ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                        : 'bg-[var(--md-surface-container-high)] text-[var(--md-text-muted)]'
                    }`}
                  >
                    {threadCount}
                  </span>
                )}
                {isVip && (
                  <span className="shrink-0 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                    VIP
                  </span>
                )}
                {account && (
                  <span className="hidden sm:inline truncate text-[10.5px] text-[var(--md-text-muted)]">
                    · {account.displayName}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {phishing.level !== 'safe' && (
                  <ShieldAlert
                    className={`h-3 w-3 ${
                      phishing.level === 'danger' ? 'text-rose-600' : 'text-amber-600'
                    }`}
                    aria-label="Sicherheitshinweis"
                  />
                )}
                {message.attachments.length > 0 && (
                  <Paperclip
                    className="h-3 w-3 text-[var(--md-text-muted)]"
                    aria-label={`${message.attachments.length} Anhang`}
                  />
                )}
                <span
                  className={`text-[11px] tabular-nums ${
                    message.isRead
                      ? 'text-[var(--md-text-muted)]'
                      : 'font-semibold text-[var(--md-primary)]'
                  }`}
                >
                  {formatMailTime(message.receivedAt)}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleStar(message.id);
                  }}
                  aria-label={message.isStarred ? 'Markierung entfernen' : 'Markieren'}
                  className="h-6 w-6 flex items-center justify-center rounded-full hover:bg-[var(--md-surface-container-high)] cursor-pointer"
                >
                  <Star
                    className={`h-3.5 w-3.5 transition-colors ${
                      message.isStarred
                        ? 'fill-amber-500 text-amber-500'
                        : 'text-[var(--md-text-muted)]'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="mt-0.5 flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-1.5 flex-1">
                <p
                  className={`truncate text-[12.5px] leading-tight ${
                    message.isRead
                      ? 'font-normal text-[var(--md-text-secondary)]'
                      : 'font-medium text-[var(--md-text)]'
                  }`}
                >
                  {message.subject}
                </p>
                {showCategoryReason && message.folder === 'inbox' && (
                  <span className="hidden sm:inline shrink-0 text-[10.5px] font-medium text-[var(--md-primary)]/90">
                    · {smartLabel}
                  </span>
                )}
                {message.needsReply && message.folder === 'inbox' && !message.hasReplied && (
                  <span className="shrink-0 text-[10.5px] font-medium text-[var(--md-text-secondary)]">
                    · Offen
                  </span>
                )}
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <div className="hidden lg:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleRead(message.id);
                    }}
                    title={message.isRead ? 'Als ungelesen markieren' : 'Als gelesen markieren'}
                    className="h-6 w-6 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer"
                  >
                    {message.isRead ? <MailOpen className="h-3 w-3" /> : <MailCheck className="h-3 w-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onArchive(message.id);
                    }}
                    title="Archivieren"
                    className="h-6 w-6 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer"
                  >
                    <Archive className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(message.id);
                    }}
                    title="Löschen"
                    className="h-6 w-6 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-950/60 dark:hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuOpen((v) => !v);
                  }}
                  aria-label="Absender-Optionen"
                  className="h-6 w-6 -mr-1 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] cursor-pointer"
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {effectivePreviewLines > 0 && message.preview && (
              <p
                className={`mt-0.5 text-[11.5px] leading-snug text-[var(--md-text-muted)] ${
                  effectivePreviewLines === 2 ? 'line-clamp-2' : 'line-clamp-1'
                }`}
              >
                {message.preview}
              </p>
            )}
          </div>
        ) : (
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={`truncate leading-snug ${
                  isComfortableMode ? 'text-[15px]' : 'text-[14px]'
                } ${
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
                {threadCount && threadCount > 1 && (
                  <span
                    title={`${threadCount} Nachrichten in dieser Unterhaltung`}
                    className={`ml-1.5 inline-flex items-center justify-center rounded-full px-1.5 align-middle text-[10.5px] font-semibold tabular-nums leading-4 ${
                      threadUnreadCount && threadUnreadCount > 0
                        ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                        : 'bg-[var(--md-surface-container-high)] text-[var(--md-text-muted)]'
                    }`}
                  >
                    {threadCount}
                  </span>
                )}
                {isVip && (
                  <span className="ml-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                    VIP
                  </span>
                )}
              </span>
              <span
                className={`shrink-0 tabular-nums ${
                  isComfortableMode ? 'text-xs' : 'text-[11.5px]'
                } ${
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
                className={`truncate leading-snug ${
                  isComfortableMode ? 'text-sm' : 'text-[13px]'
                } ${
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

            {effectivePreviewLines > 0 && (
              <p
                className={`mt-0.5 text-[var(--md-text-muted)] ${
                  isComfortableMode ? 'text-[13px] leading-relaxed' : 'text-[12px] leading-snug'
                } ${effectivePreviewLines === 2 ? 'line-clamp-2' : 'line-clamp-1'}`}
              >
                {message.preview}
              </p>
            )}

            {/* Clean unboxed metadata row (zero pills) */}
            <div className={`${isComfortableMode ? 'mt-1' : 'mt-0.5'} flex items-center justify-between gap-2`}>
              <div className={`flex min-w-0 items-center gap-1.5 text-[var(--md-text-muted)] truncate ${isComfortableMode ? 'text-[11.5px]' : 'text-[11px]'}`}>
                {account && <span className="truncate">{account.displayName}</span>}
                {showCategoryReason && message.folder === 'inbox' && (
                  <>
                    {account && <span aria-hidden="true">·</span>}
                    <span className="truncate font-medium text-[var(--md-primary)]">
                      {smartLabel}
                    </span>
                    {isComfortableMode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{message.categoryReason}</span>
                      </>
                    )}
                    {!isComfortableMode && (
                      <span className="hidden sm:inline truncate">
                        · {message.categoryReason}
                      </span>
                    )}
                  </>
                )}
                {message.needsReply && message.folder === 'inbox' && !message.hasReplied && (
                  <>
                    {(account || (showCategoryReason && message.folder === 'inbox')) && (
                      <span aria-hidden="true">·</span>
                    )}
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
                      onSnooze(message.id);
                    }}
                    title="Zurückstellen (Wiedervorlage)"
                    className={`${isComfortableMode ? 'h-7 w-7' : 'h-6 w-6'} flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleRead(message.id);
                    }}
                    title={message.isRead ? 'Als ungelesen markieren' : 'Als gelesen markieren'}
                    className={`${isComfortableMode ? 'h-7 w-7' : 'h-6 w-6'} flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer`}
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
                      onArchive(message.id);
                    }}
                    title="Archivieren"
                    className={`${isComfortableMode ? 'h-7 w-7' : 'h-6 w-6'} flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer`}
                  >
                    <Archive className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(message.id);
                    }}
                    title="Löschen"
                    className={`${isComfortableMode ? 'h-7 w-7' : 'h-6 w-6'} flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-950/60 dark:hover:text-rose-300 cursor-pointer`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleStar(message.id);
                  }}
                  aria-label={message.isStarred ? 'Markierung entfernen' : 'Markieren'}
                  className={`${isComfortableMode ? 'min-h-[32px] min-w-[32px]' : 'h-7 w-7'} flex items-center justify-center rounded-full hover:bg-[var(--md-surface-container-high)] cursor-pointer`}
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
                  aria-label="Weitere Aktionen"
                  className={`${isComfortableMode ? 'min-h-[30px] min-w-[30px]' : 'h-7 w-7'} -mr-1.5 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] cursor-pointer`}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Message & Sender Action Menu (bottom sheet on mobile, popover on desktop) */}
      {menuOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/30 sm:bg-transparent"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(false);
            }}
          />
          <div
            onClick={(e) => e.stopPropagation()}
            role="menu"
            aria-label="Nachrichten-Aktionen"
            className="fixed inset-x-0 bottom-0 sm:inset-x-auto sm:bottom-auto sm:absolute sm:right-3 sm:top-10 z-50 w-full sm:w-72 max-h-[82vh] sm:max-h-[460px] overflow-y-auto mail-scroll rounded-t-[28px] sm:rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-2xl p-2 anim-scale-in"
          >
            <div className="px-3 py-2 border-b border-[var(--md-outline)] mb-1">
              <div className="text-xs font-semibold text-[var(--md-text)] truncate">
                {message.subject || '(Kein Betreff)'}
              </div>
              <div className="text-[11px] text-[var(--md-text-muted)] truncate">
                {message.fromEmail}
              </div>
            </div>

            {/* Quick move & filing */}
            <div className="px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--md-text-muted)]">
              Verschieben
            </div>
            {onOpenMoveModal && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenMoveModal(message);
                }}
                className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-semibold text-[var(--md-primary)] hover:bg-[var(--md-primary-container)]/60 cursor-pointer transition-colors"
              >
                <FolderInput className="h-4 w-4 shrink-0" />
                <span>Verschieben nach …</span>
              </button>
            )}
            {message.folder === 'archive' || message.folder === 'trash' || message.folder === 'spam' ? (
              onMoveToFolder && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onMoveToFolder(message.id, 'inbox', 'Posteingang');
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
                >
                  <Inbox className="h-4 w-4 shrink-0 opacity-80" />
                  <span>In den Posteingang</span>
                </button>
              )
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onArchive(message.id);
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
              >
                <Archive className="h-4 w-4 shrink-0 opacity-80" />
                <span>Archivieren</span>
              </button>
            )}
            {message.folder === 'inbox' && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onMoveCategory(message.id, message.category);
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
              >
                <ArrowLeftRight className="h-4 w-4 shrink-0 opacity-80" />
                <span>
                  Nach {message.category === 'relevant' ? 'Sonstiges' : 'Relevant'} verschieben
                </span>
              </button>
            )}
            {message.folder !== 'spam' && onMoveToFolder && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onMoveToFolder(message.id, 'spam', 'Spam');
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 opacity-80" />
                <span>Als Spam melden</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDelete(message.id);
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer transition-colors"
            >
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>{message.folder === 'trash' ? 'Endgültig löschen' : 'In Papierkorb'}</span>
            </button>

            {/* Message actions */}
            <div className="my-1.5 border-t border-[var(--md-outline)]" />
            <div className="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--md-text-muted)]">
              Nachricht
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleCheck(message.id);
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
            >
              <CheckSquare className="h-4 w-4 shrink-0 opacity-80" />
              <span>{isChecked ? 'Auswahl aufheben' : 'Auswählen'}</span>
            </button>
            {onReply && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onReply(message, 'reply');
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
                >
                  <Reply className="h-4 w-4 shrink-0 opacity-80" />
                  <span>Antworten</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onReply(message, 'forward');
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
                >
                  <Forward className="h-4 w-4 shrink-0 opacity-80" />
                  <span>Weiterleiten</span>
                </button>
              </>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleRead(message.id);
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
            >
              {message.isRead ? (
                <MailOpen className="h-4 w-4 shrink-0 opacity-80" />
              ) : (
                <MailCheck className="h-4 w-4 shrink-0 opacity-80" />
              )}
              <span>{message.isRead ? 'Als ungelesen markieren' : 'Als gelesen markieren'}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleStar(message.id);
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
            >
              <Star className={`h-4 w-4 shrink-0 ${message.isStarred ? 'fill-amber-500 text-amber-500' : 'opacity-80'}`} />
              <span>{message.isStarred ? 'Stern entfernen' : 'Stern setzen'}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSnooze(message.id);
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer transition-colors"
            >
              <Clock className="h-4 w-4 shrink-0 opacity-80" />
              <span>Auf morgen zurückstellen</span>
            </button>

            {/* Sender rules */}
            <div className="my-1.5 border-t border-[var(--md-outline)]" />
            <div className="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--md-text-muted)]">
              Absender-Regel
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
                role="menuitem"
                onClick={() => {
                  onSetSenderDisposition(message.fromEmail, message.fromName, opt.disp);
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

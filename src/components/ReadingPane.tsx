/**
 * Leseansicht für Nachrichten und Konversationen: sandgeboxter HTML-Viewer (`fluid`/`fit`),
 * Bild-Freigabe, Phishing-/Link-Warnungen, ICS-Kalenderkarte mit RSVP, Anhänge,
 * `List-Unsubscribe`, `.eml`-Export sowie schnelle Antwort- und Ordnungsaktionen.
 */
import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Download,
  ExternalLink,
  EyeOff,
  FileDown,
  FileText,
  FolderInput,
  Forward,
  Link2,
  Loader2,
  Lock,
  MailMinus,
  MailOpen,
  Maximize2,
  Paperclip,
  Printer,
  Reply,
  ReplyAll,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {SMART_CATEGORY_LABELS} from '../lib/categorizer';
import {formatFullDateTime} from '../lib/format';
import {buildSafeMailDocument} from '../lib/htmlMailRenderer';
import {useBackLayer} from '../hooks/useBackLayer';
import {
  analyzeMessageLocally,
  detectPhishingSignals,
  getExternalImageWarning,
  isRiskyAttachment,
  LinkSafetyReport,
} from '../lib/intelligence';
import {
  buildCalendarRsvpReply,
  decodeBase64Utf8,
  formatIcsEventWindow,
  parseIcsEvents,
  ParsedCalendarEvent,
} from '../lib/icsParser';
import {buildEmlContent, detectPgpStatus} from '../lib/mailStandards';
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
  threadMessages?: MailMessage[];
  canReplyAll?: boolean;
  isLoadingFull?: boolean;
  downloadingAttachmentId?: string | null;
  blockExternalImages: boolean;
  isImageSenderTrusted?: boolean;
  localAssistantEnabled: boolean;
  isDarkMode?: boolean;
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
  onReply: (mode: 'reply' | 'replyAll' | 'forward') => void;
  onQuickReply: (text: string) => void;
  onLoadFullMessage?: () => void;
  onDownloadAttachment?: (att: Attachment) => void;
  onTrustImageSender?: (email: string) => void;
  onUnsubscribe?: (msg: MailMessage) => void;
  onRsvpReply?: (subject: string, body: string) => void;
  onOpenMoveModal?: () => void;
}

const SAFE_INLINE_IMAGE_MIME = /^image\/(?:png|jpeg|jpg|gif|webp)$/i;
const SAFE_INLINE_IMAGE_EXT = /\.(?:png|jpe?g|gif|webp)$/i;

function getSafeInlinePreviewKind(att: Attachment): 'image' | 'pdf' | null {
  const mime = (att.mimeType || '').toLowerCase();
  const name = (att.name || '').toLowerCase();
  if (
    mime.includes('svg') ||
    name.endsWith('.svg') ||
    mime.includes('html') ||
    mime.includes('xhtml') ||
    mime.includes('xml') ||
    name.endsWith('.html') ||
    name.endsWith('.htm') ||
    name.endsWith('.xhtml') ||
    name.endsWith('.xml')
  ) {
    return null;
  }
  if (SAFE_INLINE_IMAGE_MIME.test(mime) || (!mime && SAFE_INLINE_IMAGE_EXT.test(name))) {
    return 'image';
  }
  if (mime === 'application/pdf' || (!mime && name.endsWith('.pdf'))) {
    return 'pdf';
  }
  return null;
}

function base64ToBlobUrl(b64: string, mimeType: string): string | null {
  try {
    const clean = b64.replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], {type: mimeType});
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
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

interface MailScaleInfo {
  scale: number;
  naturalWidth: number;
  isScaled: boolean;
}

interface SandboxedMailFrameProps {
  srcDoc: string;
  title: string;
  initialHeight: number;
  naturalWidthHint: number;
  hasResponsiveMediaQuery: boolean;
  zoomMode: 'fit' | 'actual';
  isFullscreen?: boolean;
  onScaleChange?: (info: MailScaleInfo) => void;
}

/**
 * Sandboxed email iframe with live proportional scale-to-fit and exact height measurement.
 * Security invariant: sandbox omits `allow-scripts`, `allow-forms`, `allow-modals`, and
 * `allow-top-navigation`, so email JavaScript can never execute even though the parent
 * reads numeric layout dimensions via `contentDocument`.
 */
const SandboxedMailFrame: React.FC<SandboxedMailFrameProps> = ({
  srcDoc,
  title,
  initialHeight,
  naturalWidthHint,
  hasResponsiveMediaQuery,
  zoomMode,
  isFullscreen = false,
  onScaleChange,
}) => {
  const wrapperRef = React.useRef<HTMLDivElement | null>(null);
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const lastWidthRef = React.useRef<number>(0);
  const imgCleanupRef = React.useRef<(() => void) | null>(null);
  const timersRef = React.useRef<number[]>([]);
  const onScaleChangeRef = React.useRef(onScaleChange);
  onScaleChangeRef.current = onScaleChange;

  const [frameHeight, setFrameHeight] = useState<number>(initialHeight);
  const [frameWidth, setFrameWidth] = useState<string>('100%');

  useEffect(() => {
    setFrameHeight(initialHeight);
    setFrameWidth('100%');
  }, [srcDoc, initialHeight]);

  const clearScheduled = React.useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  const measureAndScale = React.useCallback(() => {
    const iframe = iframeRef.current;
    const wrapper = wrapperRef.current;
    if (!iframe || !wrapper) return;

    const containerWidth = Math.floor(wrapper.clientWidth);
    if (containerWidth <= 0) return;
    lastWidthRef.current = containerWidth;

    let doc: Document | null = null;
    try {
      doc = iframe.contentDocument;
    } catch {
      return;
    }
    if (!doc || !doc.documentElement || !doc.body) return;

    const root = doc.body.querySelector?.('.fm-mail-root');
    const view = doc.defaultView;
    if (!root || !view || !(root instanceof view.HTMLElement)) return;

    // Reset previous overrides before taking fresh measurements
    iframe.style.width = '100%';
    root.style.transform = '';
    root.style.transformOrigin = 'top left';
    root.style.width = '';
    doc.documentElement.style.width = '';
    doc.documentElement.style.height = '';
    doc.documentElement.style.overflowX = 'hidden';
    doc.documentElement.style.overflowY = 'hidden';
    doc.body.style.width = '';
    doc.body.style.height = '';
    doc.body.style.overflowX = 'hidden';
    doc.body.style.overflowY = 'hidden';

    // Force layout flush so scrollWidth reflects the clean baseline
    const baseScrollW = Math.ceil(
      Math.max(root.scrollWidth, doc.body.scrollWidth, doc.documentElement.scrollWidth)
    );

    let naturalWidth = containerWidth;
    if (!hasResponsiveMediaQuery && naturalWidthHint > containerWidth + 2) {
      const targetW = Math.min(naturalWidthHint + 20, 1400);
      root.style.width = `${targetW}px`;
      naturalWidth = Math.min(
        1400,
        Math.ceil(Math.max(targetW, root.scrollWidth, doc.body.scrollWidth))
      );
    } else if (baseScrollW > containerWidth + 2) {
      naturalWidth = Math.min(baseScrollW, 1400);
      root.style.width = `${naturalWidth}px`;
      naturalWidth = Math.min(
        1400,
        Math.ceil(Math.max(naturalWidth, root.scrollWidth, doc.body.scrollWidth))
      );
    }

    const needsScale = naturalWidth > containerWidth + 2;

    if (zoomMode === 'fit' && needsScale) {
      const scale = Math.max(0.32, Math.min(1, containerWidth / naturalWidth));
      root.style.width = `${naturalWidth}px`;
      root.style.transformOrigin = 'top left';
      root.style.transform = `scale(${scale})`;

      const unscaledHeight = Math.ceil(
        Math.max(root.scrollHeight, root.offsetHeight)
      );
      const scaledHeight = Math.max(120, Math.ceil(unscaledHeight * scale) + 6);

      doc.body.style.width = `${containerWidth}px`;
      doc.body.style.height = `${scaledHeight}px`;
      doc.documentElement.style.height = `${scaledHeight}px`;
      iframe.style.width = '100%';
      setFrameWidth('100%');
      setFrameHeight(scaledHeight);
      onScaleChangeRef.current?.({scale, naturalWidth, isScaled: true});
    } else if (zoomMode === 'actual' && needsScale) {
      root.style.width = `${naturalWidth}px`;
      doc.body.style.width = `${naturalWidth}px`;
      const fullHeight = Math.max(
        120,
        Math.ceil(Math.max(root.scrollHeight, root.offsetHeight, doc.body.scrollHeight)) + 10
      );
      doc.body.style.height = `${fullHeight}px`;
      doc.documentElement.style.height = `${fullHeight}px`;
      const pxWidth = `${naturalWidth}px`;
      iframe.style.width = pxWidth;
      setFrameWidth(pxWidth);
      setFrameHeight(fullHeight);
      onScaleChangeRef.current?.({scale: 1, naturalWidth, isScaled: false});
    } else {
      root.style.width = '';
      const fullHeight = Math.max(
        120,
        Math.ceil(Math.max(root.scrollHeight, root.offsetHeight, doc.body.scrollHeight)) + 10
      );
      doc.body.style.height = `${fullHeight}px`;
      doc.documentElement.style.height = `${fullHeight}px`;
      iframe.style.width = '100%';
      setFrameWidth('100%');
      setFrameHeight(fullHeight);
      onScaleChangeRef.current?.({
        scale: 1,
        naturalWidth: Math.max(naturalWidth, naturalWidthHint),
        isScaled: false,
      });
    }
  }, [hasResponsiveMediaQuery, naturalWidthHint, zoomMode]);

  const handleLoad = React.useCallback(() => {
    imgCleanupRef.current?.();
    clearScheduled();
    measureAndScale();

    try {
      const doc = iframeRef.current?.contentDocument;
      if (doc) {
        const imgs = Array.from(doc.querySelectorAll('img'));
        const onAsset = () => measureAndScale();
        for (const img of imgs) {
          if (!img.complete) {
            img.addEventListener('load', onAsset);
            img.addEventListener('error', onAsset);
          }
        }
        imgCleanupRef.current = () => {
          for (const img of imgs) {
            img.removeEventListener('load', onAsset);
            img.removeEventListener('error', onAsset);
          }
        };
      }
    } catch {
      // Ignore inaccessible document
    }

    const t1 = window.setTimeout(measureAndScale, 60);
    const t2 = window.setTimeout(measureAndScale, 240);
    timersRef.current.push(t1, t2);
  }, [clearScheduled, measureAndScale]);

  useEffect(() => {
    measureAndScale();
  }, [measureAndScale]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      const w = Math.floor(wrapper.clientWidth);
      if (w > 0 && Math.abs(w - lastWidthRef.current) >= 2) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(measureAndScale);
      }
    });
    ro.observe(wrapper);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [measureAndScale]);

  useEffect(() => {
    return () => {
      imgCleanupRef.current?.();
      clearScheduled();
    };
  }, [clearScheduled]);

  return (
    <div
      ref={wrapperRef}
      className={`w-full ${
        zoomMode === 'actual' ? 'overflow-x-auto' : 'overflow-x-hidden'
      } ${isFullscreen ? 'min-h-full' : ''}`}
    >
      <iframe
        ref={iframeRef}
        title={title}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        onLoad={handleLoad}
        className="border-0 block bg-transparent"
        style={{
          width: frameWidth,
          height: `${frameHeight}px`,
          minWidth: frameWidth === '100%' ? '100%' : frameWidth,
        }}
      />
    </div>
  );
};

export const ReadingPane: React.FC<ReadingPaneProps> = ({
  message,
  account,
  isVip,
  threadMessages = [],
  canReplyAll = false,
  isLoadingFull = false,
  downloadingAttachmentId = null,
  blockExternalImages,
  isImageSenderTrusted = false,
  localAssistantEnabled,
  isDarkMode = false,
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
  onLoadFullMessage,
  onDownloadAttachment,
  onTrustImageSender,
  onUnsubscribe,
  onRsvpReply,
  onOpenMoveModal,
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
  const [viewMode, setViewMode] = useState<'html' | 'text'>('html');
  const [fullscreenHtml, setFullscreenHtml] = useState(false);
  const [zoomMode, setZoomMode] = useState<'fit' | 'actual'>('fit');
  const [scaleInfo, setScaleInfo] = useState<MailScaleInfo>({
    scale: 1,
    naturalWidth: 0,
    isScaled: false,
  });
  const [fullscreenScaleInfo, setFullscreenScaleInfo] = useState<MailScaleInfo>({
    scale: 1,
    naturalWidth: 0,
    isScaled: false,
  });
  const [showLinksPanel, setShowLinksPanel] = useState(false);
  const [pendingExternalLink, setPendingExternalLink] = useState<LinkSafetyReport | null>(null);
  const [showHeadersModal, setShowHeadersModal] = useState(false);
  const [showUnsubscribeConfirm, setShowUnsubscribeConfirm] = useState(false);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);

  const phishing = useMemo(
    () =>
      message
        ? detectPhishingSignals(message)
        : {
            level: 'safe' as const,
            score: 0,
            reasons: [],
            links: [],
            dangerousLinkCount: 0,
            cautionLinkCount: 0,
            hasHiddenForm: false,
          },
    [message]
  );

  // Reset ephemeral reading state cleanly whenever the selected email changes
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
    setViewMode('html');
    setFullscreenHtml(false);
    setZoomMode('fit');
    setScaleInfo({scale: 1, naturalWidth: 0, isScaled: false});
    setFullscreenScaleInfo({scale: 1, naturalWidth: 0, isScaled: false});
    setPendingExternalLink(null);
    setShowLinksPanel(false);
    setShowHeadersModal(false);
    setShowUnsubscribeConfirm(false);
  }, [message?.id]);

  // Create and strictly revoke Blob URLs for safe inline attachment previews (never SVG/HTML)
  useEffect(() => {
    if (!activeAttachment) {
      setPreviewBlobUrl(null);
      return;
    }
    const kind = getSafeInlinePreviewKind(activeAttachment);
    const b64 = activeAttachment.downloadBase64;
    if (!kind || !b64) {
      setPreviewBlobUrl(null);
      return;
    }
    const safeMime =
      kind === 'pdf'
        ? 'application/pdf'
        : SAFE_INLINE_IMAGE_MIME.test(activeAttachment.mimeType || '')
          ? activeAttachment.mimeType
          : 'image/png';
    const url = base64ToBlobUrl(b64, safeMime);
    setPreviewBlobUrl(url);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [activeAttachment]);

  // Automatically reveal Linkschutz panel if dangerous links are detected
  useEffect(() => {
    if (phishing.dangerousLinkCount > 0) {
      setShowLinksPanel(true);
    }
  }, [message?.id, phishing.dangerousLinkCount]);

  // Expose overlay dismissal hook so Android back gestures close overlays before the email itself
  const overlayStateRef = React.useRef({
    pendingExternalLink,
    activeAttachment,
    fullscreenHtml,
    showMoveMenu,
    showSnoozeMenu,
    showScoreDetail,
    showHeadersModal,
    showUnsubscribeConfirm,
  });
  overlayStateRef.current = {
    pendingExternalLink,
    activeAttachment,
    fullscreenHtml,
    showMoveMenu,
    showSnoozeMenu,
    showScoreDetail,
    showHeadersModal,
    showUnsubscribeConfirm,
  };

  useEffect(() => {
    const win = window as Window & {__fokusMailCloseReadingOverlay?: () => boolean};
    const handler = () => {
      const s = overlayStateRef.current;
      if (s.showUnsubscribeConfirm) {
        setShowUnsubscribeConfirm(false);
        return true;
      }
      if (s.showHeadersModal) {
        setShowHeadersModal(false);
        return true;
      }
      if (s.pendingExternalLink) {
        setPendingExternalLink(null);
        return true;
      }
      if (s.activeAttachment) {
        setActiveAttachment(null);
        return true;
      }
      if (s.fullscreenHtml) {
        setFullscreenHtml(false);
        return true;
      }
      if (s.showMoveMenu) {
        setShowMoveMenu(false);
        return true;
      }
      if (s.showSnoozeMenu) {
        setShowSnoozeMenu(false);
        return true;
      }
      if (s.showScoreDetail) {
        setShowScoreDetail(false);
        return true;
      }
      return false;
    };
    win.__fokusMailCloseReadingOverlay = handler;
    return () => {
      if (win.__fokusMailCloseReadingOverlay === handler) {
        delete win.__fokusMailCloseReadingOverlay;
      }
    };
  }, []);

  const localAnalysis = useMemo(
    () => (message && localAssistantEnabled ? analyzeMessageLocally(message) : null),
    [message, localAssistantEnabled]
  );

  const pgpStatus = useMemo(
    () => (message ? detectPgpStatus(message) : {isEncrypted: false, isSigned: false}),
    [message]
  );

  const calendarEvents = useMemo<Array<{event: ParsedCalendarEvent; attachment: Attachment; rawIcs: string}>>(() => {
    if (!message?.attachments?.length) return [];
    const results: Array<{event: ParsedCalendarEvent; attachment: Attachment; rawIcs: string}> = [];
    for (const att of message.attachments) {
      const isIcs =
        /\.ics$/i.test(att.name || '') || /text\/calendar/i.test(att.mimeType || '');
      if (!isIcs || !att.downloadBase64) continue;
      const rawIcs = decodeBase64Utf8(att.downloadBase64);
      if (!rawIcs) continue;
      for (const event of parseIcsEvents(rawIcs)) {
        results.push({event, attachment: att, rawIcs});
      }
    }
    return results.slice(0, 3);
  }, [message?.attachments]);

  const allowImagesNow = !blockExternalImages || isImageSenderTrusted || imagesAllowedOnce;

  // Back gesture closes overlays inside the reader first
  useBackLayer(showMoveMenu, () => setShowMoveMenu(false));
  useBackLayer(showSnoozeMenu, () => setShowSnoozeMenu(false));
  useBackLayer(activeAttachment !== null, () => setActiveAttachment(null));
  useBackLayer(fullscreenHtml, () => setFullscreenHtml(false));
  useBackLayer(pendingExternalLink !== null, () => setPendingExternalLink(null));
  useBackLayer(showHeadersModal, () => setShowHeadersModal(false));
  useBackLayer(showUnsubscribeConfirm, () => setShowUnsubscribeConfirm(false));
  useBackLayer(showScoreDetail, () => setShowScoreDetail(false));

  const renderedHtmlDoc = useMemo(() => {
    if (!message?.bodyHtml) return null;
    const initialViewport =
      typeof window === 'undefined' ? 390 : Math.min(window.innerWidth, 720);
    return buildSafeMailDocument(message.bodyHtml, {
      allowExternalImages: allowImagesNow,
      isDarkMode,
      viewportWidth: initialViewport,
      scaleMode: 'fit',
    });
  }, [message?.bodyHtml, allowImagesNow, isDarkMode]);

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
  const hasRemoteImages =
    getExternalImageWarning(message) || Boolean(renderedHtmlDoc && renderedHtmlDoc.blockedImages > 0);
  const canShowHtml =
    Boolean(renderedHtmlDoc && renderedHtmlDoc.hasVisibleContent) && viewMode === 'html';
  const htmlWasEmpty =
    Boolean(renderedHtmlDoc && !renderedHtmlDoc.hasVisibleContent) && viewMode === 'html';

  const handleSendQuickReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim()) return;
    onQuickReply(replyText.trim());
    setReplyText('');
  };

  const handleSafeOpenLink = (report: LinkSafetyReport) => {
    if (report.isBlockedScheme || !report.normalizedUrl) return;
    // Always ask for explicit confirmation on caution/danger links
    if (report.risk !== 'safe') {
      setPendingExternalLink(report);
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = report.normalizedUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer nofollow';
    anchor.click();
  };

  const confirmOpenPendingLink = () => {
    if (pendingExternalLink?.normalizedUrl && !pendingExternalLink.isBlockedScheme) {
      const anchor = document.createElement('a');
      anchor.href = pendingExternalLink.normalizedUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer nofollow';
      anchor.click();
    }
    setPendingExternalLink(null);
  };

  return (
    <div className="flex flex-1 flex-col min-w-0 bg-[var(--md-surface)] h-full anim-fade-up">
      {/* Top Action Bar */}
      <div className="sticky top-0 z-20 flex items-center justify-between gap-2 px-3 sm:px-5 h-14 border-b border-[var(--md-outline)] bg-[var(--md-surface)]">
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
          {onOpenMoveModal && (
            <button
              type="button"
              onClick={onOpenMoveModal}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] hover:text-[var(--md-primary)] cursor-pointer"
              title="Verschieben nach …"
              aria-label="Verschieben nach …"
            >
              <FolderInput className="h-5 w-5" />
            </button>
          )}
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
      <div className="flex-1 overflow-y-auto mail-scroll px-4 sm:px-8 py-5 sm:py-6">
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

          {/* Phishing-Schutz Banner */}
          {phishing.level !== 'safe' && (
            <div
              role="alert"
              className={`mt-4 rounded-2xl p-4 flex flex-col gap-3 text-xs leading-relaxed border ${
                phishing.level === 'danger'
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/60 text-rose-900 dark:text-rose-200'
                  : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="flex items-start gap-3">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    <span>
                      {phishing.level === 'danger'
                        ? 'Phishing-Schutz: Verdächtige Nachricht erkannt'
                        : 'Phishing-Schutz: Bitte vorsichtig prüfen'}
                    </span>
                    <span className="tabular-nums opacity-75">
                      Risiko {phishing.score}/100
                    </span>
                  </div>
                  <ul className="mt-1.5 space-y-0.5 list-disc pl-4 opacity-90">
                    {phishing.reasons.map((r, idx) => (
                      <li key={idx}>{r}</li>
                    ))}
                  </ul>
                </div>
              </div>
              {phishing.level === 'danger' && message.folder !== 'spam' && (
                <div className="flex flex-wrap items-center gap-2 pl-7">
                  <button
                    type="button"
                    onClick={() => onSetSenderDisposition('blocked')}
                    className="min-h-[34px] px-3.5 rounded-full bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 transition cursor-pointer"
                  >
                    Absender blockieren & als Spam melden
                  </button>
                  {phishing.links.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowLinksPanel(true)}
                      className="min-h-[34px] px-3.5 rounded-full border border-rose-300 dark:border-rose-800 text-xs font-medium hover:bg-rose-100/70 dark:hover:bg-rose-900/40 transition cursor-pointer"
                    >
                      Links im Detail prüfen
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Linkschutz Inspector Bar */}
          {phishing.links.length > 0 && (
            <div className="mt-3 rounded-2xl border border-[var(--md-outline)] bg-[var(--md-surface-subtle)]/70 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowLinksPanel((v) => !v)}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-[var(--md-surface-subtle)] transition cursor-pointer text-left"
              >
                <span className="inline-flex items-center gap-2 min-w-0 font-medium text-[var(--md-text-secondary)]">
                  {phishing.dangerousLinkCount > 0 ? (
                    <ShieldAlert className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  ) : phishing.cautionLinkCount > 0 ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                  <span className="truncate">
                    Linkschutz: {phishing.links.length}{' '}
                    {phishing.links.length === 1 ? 'Link' : 'Links'} geprüft
                    {phishing.dangerousLinkCount > 0
                      ? ` · ${phishing.dangerousLinkCount} blockiert`
                      : phishing.cautionLinkCount > 0
                        ? ` · ${phishing.cautionLinkCount} prüfen`
                        : ' · unauffällig'}
                  </span>
                </span>
                {showLinksPanel ? (
                  <ChevronUp className="h-3.5 w-3.5 text-[var(--md-text-muted)] shrink-0" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--md-text-muted)] shrink-0" />
                )}
              </button>

              {showLinksPanel && (
                <div className="px-3 pb-3 pt-1 space-y-2 border-t border-[var(--md-outline)]">
                  {phishing.links.map((link, idx) => (
                    <div
                      key={`${link.rawUrl}-${idx}`}
                      className={`rounded-xl px-3 py-2.5 text-xs border ${
                        link.risk === 'danger'
                          ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-900/60'
                          : link.risk === 'caution'
                            ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-900/60'
                            : 'bg-[var(--md-surface)] border-[var(--md-outline)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--md-text)]">
                            <Link2 className="h-3 w-3 shrink-0 opacity-70" />
                            <span className="truncate max-w-[240px]">
                              {link.registrableDomain || link.hostname || 'Unbekanntes Ziel'}
                            </span>
                            <span
                              className={`text-[10.5px] font-semibold ${
                                link.risk === 'danger'
                                  ? 'text-rose-700 dark:text-rose-300'
                                  : link.risk === 'caution'
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {link.risk === 'danger'
                                ? 'Blockiert'
                                : link.risk === 'caution'
                                  ? 'Prüfen'
                                  : 'OK'}
                            </span>
                          </div>
                          {link.visibleText && link.visibleText !== link.rawUrl && (
                            <div className="mt-0.5 text-[11px] text-[var(--md-text-muted)] truncate">
                              Text: {link.visibleText}
                            </div>
                          )}
                          <div className="mt-0.5 font-mono text-[10.5px] text-[var(--md-text-secondary)] break-all line-clamp-2">
                            {link.rawUrl}
                          </div>
                          {link.reasons.length > 0 && (
                            <div className="mt-1 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                              {link.reasons.join(' · ')}
                            </div>
                          )}
                        </div>
                        {!link.isBlockedScheme && link.normalizedUrl && (
                          <button
                            type="button"
                            onClick={() => handleSafeOpenLink(link)}
                            className="shrink-0 min-h-[30px] px-2.5 inline-flex items-center gap-1 rounded-full bg-[var(--md-surface)] border border-[var(--md-outline-strong)] text-[11px] font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                            title="Link extern öffnen"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Öffnen
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <p className="text-[11px] text-[var(--md-text-muted)] px-1">
                    Alle Links werden lokal auf dem Gerät geprüft. Gefährliche Ziele werden im E-Mail-Inhalt automatisch deaktiviert.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* OpenPGP Status Banner */}
          {(pgpStatus.isEncrypted || pgpStatus.isSigned) && (
            <div className="mt-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/35 border border-indigo-200 dark:border-indigo-900/60 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-900 dark:text-indigo-200">
              <span className="inline-flex items-start gap-2 min-w-0 flex-1">
                <Lock className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{pgpStatus.reason}</span>
              </span>
              <button
                type="button"
                onClick={() =>
                  triggerTextDownload(
                    `${(message.subject || 'nachricht').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48)}.eml`,
                    buildEmlContent(message),
                    'message/rfc822;charset=utf-8'
                  )
                }
                className="font-semibold underline underline-offset-2 cursor-pointer whitespace-nowrap"
              >
                Als .eml speichern
              </button>
            </div>
          )}

          {/* 1-Click Newsletter Unsubscribe Bar */}
          {(message.listUnsubscribeUrl || message.listUnsubscribeMailto) && (
            <div className="mt-3 rounded-2xl bg-[var(--md-surface-subtle)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-text-secondary)]">
              <span className="inline-flex items-center gap-2">
                <MailMinus className="h-3.5 w-3.5 text-[var(--md-primary)] shrink-0" />
                <span>
                  {message.listUnsubscribePost
                    ? 'Dieser Newsletter unterstützt 1-Klick-Abbestellung.'
                    : 'Abbestell-Link im Nachrichtenkopf erkannt.'}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setShowUnsubscribeConfirm(true)}
                className="font-semibold text-[var(--md-primary)] hover:underline cursor-pointer whitespace-nowrap"
              >
                Newsletter abbestellen
              </button>
            </div>
          )}

          {/* External Images / Tracking Pixel Blocker */}
          {hasRemoteImages && blockExternalImages && !isImageSenderTrusted && !imagesAllowedOnce && (
            <div className="mt-3 rounded-2xl bg-[var(--md-surface-subtle)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-text-secondary)]">
              <span className="inline-flex items-center gap-2">
                <EyeOff className="h-3.5 w-3.5 text-[var(--md-primary)] shrink-0" />
                <span>
                  {renderedHtmlDoc && renderedHtmlDoc.blockedImages > 0
                    ? `${renderedHtmlDoc.blockedImages} externe(s) Bild(er) / Tracking-Pixel zum Datenschutz blockiert.`
                    : 'Externe Bilder & Tracking-Pixel wurden zum Datenschutz blockiert.'}
                </span>
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setImagesAllowedOnce(true)}
                  className="font-medium text-[var(--md-primary)] hover:underline cursor-pointer whitespace-nowrap"
                >
                  Einmal laden
                </button>
                {onTrustImageSender && message.fromEmail && (
                  <button
                    type="button"
                    onClick={() => onTrustImageSender(message.fromEmail)}
                    className="font-semibold text-[var(--md-primary)] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Immer von diesem Absender
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Sender row */}
          <div className="mt-5 flex items-start justify-between gap-4 pb-4 border-b border-[var(--md-outline)]">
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
                  An {message.toEmail}
                  {message.cc ? ` · Cc ${message.cc}` : ''} · {formatFullDateTime(message.receivedAt)}
                </div>
              </div>
            </div>
          </div>

          {/* .ics Calendar Invite Cards */}
          {calendarEvents.length > 0 && (
            <div className="mt-4 space-y-2.5">
              {calendarEvents.map(({event, attachment, rawIcs}) => (
                <div
                  key={`${attachment.id}-${event.uid}`}
                  className="rounded-2xl border border-[var(--md-outline-strong)] bg-[var(--md-surface-subtle)]/80 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="h-9 w-9 rounded-xl bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] flex items-center justify-center shrink-0">
                        <Calendar className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--md-text)]">
                          {event.summary}
                        </div>
                        <div className="text-xs text-[var(--md-text-secondary)] mt-0.5">
                          {formatIcsEventWindow(event)}
                        </div>
                        {event.location && (
                          <div className="text-xs text-[var(--md-text-muted)] mt-0.5">
                            Ort: {event.location}
                          </div>
                        )}
                        {event.organizer && (
                          <div className="text-xs text-[var(--md-text-muted)] mt-0.5 truncate">
                            Organisator: {event.organizer}
                          </div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        triggerTextDownload(
                          attachment.name || 'termin.ics',
                          rawIcs,
                          'text/calendar;charset=utf-8'
                        )
                      }
                      className="min-h-[34px] px-3 rounded-full bg-[var(--md-surface)] border border-[var(--md-outline-strong)] text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      .ics
                    </button>
                  </div>
                  {onRsvpReply && (
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          {id: 'accept', label: 'Zusagen'},
                          {id: 'tentative', label: 'Vielleicht'},
                          {id: 'decline', label: 'Absagen'},
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            const rsvp = buildCalendarRsvpReply(event, opt.id);
                            onRsvpReply(rsvp.subject, rsvp.body);
                          }}
                          className={`min-h-[34px] px-3.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                            opt.id === 'accept'
                              ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] hover:opacity-90'
                              : 'border border-[var(--md-outline-strong)] text-[var(--md-text)] hover:bg-[var(--md-surface)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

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

          {/* Optional previous thread messages (embedded + grouped real mails) */}
          {((message.thread && message.thread.length > 0) || threadMessages.length > 0) && (
            <div className="mt-5">
              {(() => {
                const totalPrior = (message.thread?.length ?? 0) + threadMessages.length;
                return (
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
                        ? 'Verlauf ausblenden'
                        : `${totalPrior} weitere ${totalPrior === 1 ? 'Nachricht' : 'Nachrichten'} in dieser Unterhaltung`}
                    </span>
                  </button>
                );
              })()}

              {showThread && (
                <div className="mt-3 space-y-3">
                  {message.thread?.map((item) => (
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
                  {threadMessages.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 text-sm text-[var(--md-text-secondary)] border border-[var(--md-outline)]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-text-muted)]">
                        <span className="font-medium text-[var(--md-text)]">
                          {item.folder === 'sent' ? `Gesendet an ${item.toEmail}` : item.fromName}
                        </span>
                        <span>{formatFullDateTime(item.receivedAt)}</span>
                      </div>
                      <p className="mt-2 whitespace-pre-line leading-relaxed line-clamp-12">
                        {item.body}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* HTML / Plain-Text Mode Switcher (when message contains HTML) */}
          {renderedHtmlDoc && (
            <div className="mt-5 flex items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-full bg-[var(--md-surface-subtle)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode('html')}
                  className={`px-3 py-1 rounded-full font-medium transition cursor-pointer ${
                    viewMode === 'html'
                      ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-sm'
                      : 'text-[var(--md-text-muted)] hover:text-[var(--md-text)]'
                  }`}
                >
                  HTML-Ansicht
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('text')}
                  className={`px-3 py-1 rounded-full font-medium transition cursor-pointer ${
                    viewMode === 'text'
                      ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-sm'
                      : 'text-[var(--md-text-muted)] hover:text-[var(--md-text)]'
                  }`}
                >
                  Nur Text
                </button>
              </div>
              {viewMode === 'html' && renderedHtmlDoc.hasVisibleContent && (
                <div className="flex items-center gap-1 shrink-0">
                  {(scaleInfo.isScaled ||
                    zoomMode === 'actual' ||
                    renderedHtmlDoc.naturalWidthHint > 420) && (
                    <button
                      type="button"
                      onClick={() =>
                        setZoomMode((prev) => (prev === 'fit' ? 'actual' : 'fit'))
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer whitespace-nowrap"
                      title={
                        zoomMode === 'fit'
                          ? 'In Originalgröße (100 %) anzeigen'
                          : 'Automatisch an Bildschirmbreite einpassen'
                      }
                    >
                      {zoomMode === 'fit' ? (
                        <>
                          <ZoomIn className="h-3.5 w-3.5" />
                          <span>
                            {scaleInfo.isScaled
                              ? `${Math.round(scaleInfo.scale * 100)} %`
                              : '100 %'}
                          </span>
                        </>
                      ) : (
                        <>
                          <ZoomOut className="h-3.5 w-3.5" />
                          <span>Einpassen</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFullscreenHtml(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                    title="Vollbild lesen"
                    aria-label="Vollbild lesen"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Vollbild</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Main email body: Sandboxed HTML5 engine OR escaped plain text */}
          {canShowHtml && renderedHtmlDoc ? (
            <div
              className={`mt-3 rounded-2xl border overflow-hidden ${
                renderedHtmlDoc.hasRichLayout
                  ? 'bg-white border-[var(--md-outline)]'
                  : 'bg-[var(--md-surface)] border-transparent'
              }`}
            >
              <SandboxedMailFrame
                title={`E-Mail von ${message.fromName}`}
                srcDoc={renderedHtmlDoc.srcDoc}
                initialHeight={renderedHtmlDoc.estimatedHeight}
                naturalWidthHint={renderedHtmlDoc.naturalWidthHint}
                hasResponsiveMediaQuery={renderedHtmlDoc.hasResponsiveMediaQuery}
                zoomMode={zoomMode}
                onScaleChange={setScaleInfo}
              />
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {htmlWasEmpty && (
                <div className="rounded-xl bg-[var(--md-surface-subtle)] px-3.5 py-2 text-xs text-[var(--md-text-muted)]">
                  HTML-Inhalt war unvollständig oder leer – es wird automatisch die Textversion angezeigt. Nach erneutem Synchronisieren wird die vollständige HTML-Ansicht geladen.
                </div>
              )}
              <div className="text-[15px] leading-[1.7] text-[var(--md-text)] whitespace-pre-line max-w-[68ch] break-words">
                {message.body}
              </div>
            </div>
          )}

          {/* Truncated large email banner */}
          {message.bodyTruncated && onLoadFullMessage && (
            <div className="mt-5 rounded-2xl bg-[var(--md-surface-subtle)] border border-[var(--md-outline)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--md-text-secondary)]">
              <span>
                Diese Nachricht ist sehr groß und wurde beim Abruf gekürzt.
              </span>
              <button
                type="button"
                disabled={isLoadingFull}
                onClick={onLoadFullMessage}
                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] px-3.5 font-semibold hover:opacity-90 disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {isLoadingFull ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Lädt…</span>
                  </>
                ) : (
                  <span>Vollständig laden</span>
                )}
              </button>
            </div>
          )}

          {/* Attachments with safety check & real download */}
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
                  const canDownload =
                    Boolean(onDownloadAttachment) &&
                    (att.partIndex !== undefined || Boolean(att.downloadBase64));
                  const isDownloading = downloadingAttachmentId === att.id;
                  return (
                    <div
                      key={att.id}
                      className="flex items-center gap-2 rounded-2xl bg-[var(--md-surface-subtle)] border border-[var(--md-outline)] pl-3.5 pr-2 py-2.5 max-w-full"
                    >
                      <button
                        type="button"
                        onClick={() => setActiveAttachment(att)}
                        className="flex items-center gap-2.5 text-left cursor-pointer min-w-0"
                      >
                        {safety.risky ? (
                          <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0" />
                        ) : (
                          <FileText className="h-5 w-5 text-[var(--md-primary)] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[var(--md-text)] truncate max-w-[190px]">
                            {att.name}
                          </div>
                          <div className="text-xs text-[var(--md-text-muted)] tabular-nums">
                            {att.sizeLabel} · {safety.risky ? 'Vorsicht prüfen' : 'Details'}
                          </div>
                        </div>
                      </button>
                      {canDownload && (
                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={() => onDownloadAttachment?.(att)}
                          aria-label={`${att.name} herunterladen`}
                          title="Herunterladen"
                          className="h-9 w-9 shrink-0 flex items-center justify-center rounded-full bg-[var(--md-surface)] hover:bg-[var(--md-primary-container)] text-[var(--md-text-secondary)] hover:text-[var(--md-on-primary-container)] transition cursor-pointer disabled:opacity-50"
                        >
                          {isDownloading ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Download className="h-4 w-4" />
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Primary Reply / Reply All / Forward & Export actions */}
          <div className="mt-8 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onReply('reply')}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] px-5 text-sm font-medium hover:opacity-90 active:scale-[0.98] transition cursor-pointer"
            >
              <Reply className="h-4 w-4" />
              Antworten
            </button>
            {canReplyAll && (
              <button
                type="button"
                onClick={() => onReply('replyAll')}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-full border border-[var(--md-outline-strong)] text-[var(--md-text)] px-5 text-sm font-medium hover:bg-[var(--md-surface-subtle)] active:scale-[0.98] transition cursor-pointer"
              >
                <ReplyAll className="h-4 w-4" />
                Allen antworten
              </button>
            )}
            <button
              type="button"
              onClick={() => onReply('forward')}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-full border border-[var(--md-outline-strong)] text-[var(--md-text)] px-5 text-sm font-medium hover:bg-[var(--md-surface-subtle)] active:scale-[0.98] transition cursor-pointer"
            >
              <Forward className="h-4 w-4" />
              Weiterleiten
            </button>
            <div className="flex items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={() =>
                  triggerTextDownload(
                    `${(message.subject || 'nachricht').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48)}.eml`,
                    buildEmlContent(message),
                    'message/rfc822;charset=utf-8'
                  )
                }
                title="Als .eml exportieren"
                aria-label="Als .eml exportieren"
                className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              >
                <FileDown className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">.eml</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                title="Drucken / Als PDF speichern"
                aria-label="Drucken"
                className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Drucken</span>
              </button>
              {message.rawHeaders && (
                <button
                  type="button"
                  onClick={() => setShowHeadersModal(true)}
                  title="Original-Header anzeigen"
                  aria-label="Original-Header anzeigen"
                  className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Header</span>
                </button>
              )}
            </div>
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

      {/* Fullscreen Sandboxed HTML Reader Modal */}
      {fullscreenHtml && renderedHtmlDoc && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-[var(--md-surface)] pt-safe pb-safe anim-scale-in">
          <div className="h-14 px-4 border-b border-[var(--md-outline)] flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[var(--md-text)] truncate">
                {message.subject}
              </div>
              <div className="text-[11px] text-[var(--md-text-muted)] truncate">
                {message.fromName} · Geschützte HTML-Vorschau
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {(fullscreenScaleInfo.isScaled ||
                zoomMode === 'actual' ||
                renderedHtmlDoc.naturalWidthHint > 420) && (
                <button
                  type="button"
                  onClick={() =>
                    setZoomMode((prev) => (prev === 'fit' ? 'actual' : 'fit'))
                  }
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-full text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer whitespace-nowrap"
                  title={
                    zoomMode === 'fit'
                      ? 'In Originalgröße (100 %) anzeigen'
                      : 'Automatisch an Bildschirmbreite einpassen'
                  }
                >
                  {zoomMode === 'fit' ? (
                    <>
                      <ZoomIn className="h-3.5 w-3.5" />
                      <span>
                        {fullscreenScaleInfo.isScaled
                          ? `${Math.round(fullscreenScaleInfo.scale * 100)} %`
                          : '100 %'}
                      </span>
                    </>
                  ) : (
                    <>
                      <ZoomOut className="h-3.5 w-3.5" />
                      <span>Einpassen</span>
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setFullscreenHtml(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer shrink-0"
                aria-label="Vollbild schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          <div
            className={`flex-1 min-h-0 overflow-y-auto ${
              renderedHtmlDoc.hasRichLayout ? 'bg-white' : ''
            }`}
          >
            <SandboxedMailFrame
              title={`Vollbild E-Mail von ${message.fromName}`}
              srcDoc={renderedHtmlDoc.srcDoc}
              initialHeight={renderedHtmlDoc.estimatedHeight}
              naturalWidthHint={renderedHtmlDoc.naturalWidthHint}
              hasResponsiveMediaQuery={renderedHtmlDoc.hasResponsiveMediaQuery}
              zoomMode={zoomMode}
              isFullscreen
              onScaleChange={setFullscreenScaleInfo}
            />
          </div>
        </div>
      )}

      {/* Linkschutz Confirmation Modal for Caution / Danger Links */}
      {pendingExternalLink && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4 anim-scale-in"
          onClick={() => setPendingExternalLink(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[var(--md-surface)] p-6 shadow-2xl border border-[var(--md-outline)] space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div
                className={`h-10 w-10 rounded-2xl flex items-center justify-center shrink-0 ${
                  pendingExternalLink.risk === 'danger'
                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                    : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-[var(--md-text)]">
                  {pendingExternalLink.risk === 'danger'
                    ? 'Warnung: Verdächtiges Linkziel'
                    : 'Linkschutz: Zieladresse prüfen'}
                </h3>
                <p className="mt-1 text-xs text-[var(--md-text-muted)]">
                  Prüfe vor dem Öffnen die tatsächliche Ziel-Domain:
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-3.5 space-y-1.5 text-xs">
              <div className="font-semibold text-[var(--md-text)]">
                Domain: {pendingExternalLink.registrableDomain || pendingExternalLink.hostname}
              </div>
              <div className="font-mono text-[11px] text-[var(--md-text-secondary)] break-all">
                {pendingExternalLink.normalizedUrl}
              </div>
              {pendingExternalLink.reasons.length > 0 && (
                <ul className="pt-1.5 border-t border-[var(--md-outline)] list-disc pl-4 space-y-0.5 text-rose-700 dark:text-rose-300">
                  {pendingExternalLink.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingExternalLink(null)}
                className="min-h-[42px] px-5 rounded-full bg-[var(--md-primary-container)] text-xs font-semibold text-[var(--md-on-primary-container)] cursor-pointer"
              >
                Abbrechen (empfohlen)
              </button>
              <button
                type="button"
                onClick={confirmOpenPendingLink}
                className="min-h-[42px] px-4 rounded-full border border-[var(--md-outline-strong)] text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              >
                Trotzdem öffnen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Newsletter Unsubscribe Confirmation Modal */}
      {showUnsubscribeConfirm && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4 anim-scale-in"
          onClick={() => setShowUnsubscribeConfirm(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[var(--md-surface)] p-6 shadow-2xl border border-[var(--md-outline)] space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-2xl bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] flex items-center justify-center shrink-0">
                <MailMinus className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-[var(--md-text)]">
                  Newsletter abbestellen?
                </h3>
                <p className="mt-1 text-xs text-[var(--md-text-muted)]">
                  FokusMail öffnet bzw. nutzt das im Header hinterlegte Ziel:
                </p>
              </div>
            </div>
            <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-3 font-mono text-[11px] text-[var(--md-text-secondary)] break-all">
              {message.listUnsubscribeUrl || message.listUnsubscribeMailto}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowUnsubscribeConfirm(false)}
                className="min-h-[40px] px-4 rounded-full border border-[var(--md-outline-strong)] text-xs font-medium text-[var(--md-text)] cursor-pointer"
              >
                Abbrechen
              </button>
              <button
                type="button"
                onClick={() => {
                  onUnsubscribe?.(message);
                  setShowUnsubscribeConfirm(false);
                }}
                className="min-h-[40px] px-5 rounded-full bg-[var(--md-primary)] text-xs font-semibold text-[var(--md-on-primary)] cursor-pointer"
              >
                Abbestellen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Raw RFC 5322 Headers Viewer Modal */}
      {showHeadersModal && message.rawHeaders && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4 anim-scale-in"
          onClick={() => setShowHeadersModal(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[85dvh] flex flex-col rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 shadow-2xl border border-[var(--md-outline)] space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[var(--md-text)]">
                Original-Nachrichtenkopf (RFC 5322)
              </h3>
              <button
                type="button"
                onClick={() => setShowHeadersModal(false)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto rounded-2xl bg-[var(--md-surface-subtle)] p-4 text-[11px] font-mono text-[var(--md-text-secondary)] whitespace-pre-wrap break-all leading-relaxed">
              {message.rawHeaders}
            </pre>
          </div>
        </div>
      )}

      {/* Attachment preview modal (safe inline raster image / PDF via Blob URL; SVG/HTML strictly excluded) */}
      {activeAttachment && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 anim-scale-in"
          onClick={() => setActiveAttachment(null)}
        >
          <div
            className={`w-full ${previewBlobUrl ? 'max-w-2xl' : 'max-w-md'} max-h-[90dvh] flex flex-col rounded-3xl bg-[var(--md-surface)] p-6 shadow-2xl border border-[var(--md-outline)]`}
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
            <div className="mt-4 flex-1 min-h-0 overflow-auto rounded-2xl bg-[var(--md-surface-subtle)] p-4 text-sm text-[var(--md-text-secondary)]">
              {previewBlobUrl && getSafeInlinePreviewKind(activeAttachment) === 'image' ? (
                <img
                  src={previewBlobUrl}
                  alt={activeAttachment.name}
                  className="max-h-[55dvh] mx-auto rounded-xl object-contain"
                />
              ) : previewBlobUrl && getSafeInlinePreviewKind(activeAttachment) === 'pdf' ? (
                <iframe
                  src={previewBlobUrl}
                  title={activeAttachment.name}
                  className="w-full h-[55dvh] rounded-xl border border-[var(--md-outline)] bg-white"
                />
              ) : (
                <div className="whitespace-pre-line font-mono leading-relaxed">
                  {activeAttachment.previewText ||
                    (getSafeInlinePreviewKind(activeAttachment) && !activeAttachment.downloadBase64
                      ? 'Tippe auf „Herunterladen“, um die Datei zu laden und lokal anzusehen.'
                      : 'Keine Inline-Vorschau für diesen Dateityp verfügbar.')}
                </div>
              )}
            </div>
            <div className="mt-5 flex items-center gap-2.5">
              {onDownloadAttachment &&
                (activeAttachment.partIndex !== undefined || Boolean(activeAttachment.downloadBase64)) && (
                  <button
                    type="button"
                    disabled={downloadingAttachmentId === activeAttachment.id}
                    onClick={() => onDownloadAttachment(activeAttachment)}
                    className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full bg-[var(--md-primary)] text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] disabled:opacity-60 cursor-pointer"
                  >
                    {downloadingAttachmentId === activeAttachment.id ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Lädt…</span>
                      </>
                    ) : (
                      <>
                        <Download className="h-4 w-4" />
                        <span>Herunterladen</span>
                      </>
                    )}
                  </button>
                )}
              <button
                type="button"
                onClick={() => setActiveAttachment(null)}
                className="flex-1 min-h-[44px] rounded-full bg-[var(--md-primary-container)] text-sm font-medium text-[var(--md-on-primary-container)] cursor-pointer"
              >
                Schließen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

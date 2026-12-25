/**
 * Plattformabhängige Schaltfläche bzw. Anleitung zur Installation von FokusMail als PWA.
 */
import React, {useState} from 'react';
import {Capacitor} from '@capacitor/core';
import {Check, Copy, Download, Share, Smartphone, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {useBackLayer} from '../hooks/useBackLayer';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({variant = 'card'}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);
  useBackLayer(showGuide, () => setShowGuide(false));

  if (Capacitor.isNativePlatform()) {
    return null;
  }

  if (isInstalled) {
    return (
      <div className="text-xs font-medium text-[var(--md-text-muted)] px-1">
        Bereits als App installiert
      </div>
    );
  }

  const inIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const handleClick = async () => {
    if (isInstallable && !inIframe) {
      try {
        const accepted = await install();
        if (!accepted) {
          setShowGuide(true);
        }
        return;
      } catch {
        setShowGuide(true);
        return;
      }
    }
    setShowGuide(true);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={handleClick}
          className="w-full min-h-[42px] flex items-center gap-3 px-3.5 py-2.5 rounded-full text-sm font-medium bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] hover:opacity-90 active:scale-[0.98] transition-transform cursor-pointer whitespace-nowrap"
        >
          {isIOS && !isInstallable ? (
            <Share className="h-4 w-4 shrink-0" />
          ) : (
            <Download className="h-4 w-4 shrink-0" />
          )}
          <span className="truncate">Als App installieren</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full bg-[var(--md-primary)] px-5 py-2.5 text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] active:scale-[0.98] transition cursor-pointer whitespace-nowrap"
        >
          {isIOS && !isInstallable ? (
            <Share className="h-4 w-4 shrink-0" />
          ) : (
            <Download className="h-4 w-4 shrink-0" />
          )}
          <span>Als App installieren</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-[var(--md-surface)] p-6 shadow-2xl border border-[var(--md-outline)] anim-slide-up sm:anim-scale-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <Smartphone className="h-5 w-5 text-[var(--md-primary)] shrink-0" />
                <h3 className="text-lg font-semibold text-[var(--md-text)]">
                  Als Web-App installieren
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                aria-label="Schließen"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[var(--md-text-muted)] rounded-2xl bg-[var(--md-surface-subtle)] p-3.5">
              FokusMail ist eine <strong className="text-[var(--md-text)]">Progressive Web App (PWA)</strong> und keine herunterladbare APK-Datei. Sie wird ohne Store direkt über den Browser auf dem Startbildschirm installiert.
            </p>

            <div className="mt-4 space-y-3 text-sm leading-relaxed text-[var(--md-text-secondary)]">
              {isIOS ? (
                <p>
                  1. Öffne die App direkt in <strong>Safari</strong>.<br />
                  2. Tippe unten auf <strong>Teilen</strong>.<br />
                  3. Wähle <strong>Zum Home-Bildschirm</strong>.
                </p>
              ) : (
                <>
                  <div>
                    <div className="font-semibold text-[var(--md-text)]">Android (Chrome)</div>
                    <p className="mt-0.5 text-xs sm:text-sm">
                      Öffne den Link direkt in Chrome (nicht in der Vorschau), tippe oben rechts auf <strong>⋮</strong> und wähle <strong>„App installieren“</strong> oder <strong>„Zum Startbildschirm hinzufügen“</strong>.
                    </p>
                  </div>
                  <div className="pt-2 border-t border-[var(--md-outline)]">
                    <div className="font-semibold text-[var(--md-text)]">Computer (Chrome / Edge)</div>
                    <p className="mt-0.5 text-xs sm:text-sm">
                      Klicke rechts in der Adressleiste auf das <strong>Installieren-Symbol</strong>.
                    </p>
                  </div>
                </>
              )}
            </div>

            <div className="mt-6 flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full border border-[var(--md-outline-strong)] text-sm font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              >
                {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                <span>{copied ? 'Link kopiert' : 'App-Link kopieren'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex-1 min-h-[44px] rounded-full bg-[var(--md-primary-container)] text-sm font-medium text-[var(--md-on-primary-container)] cursor-pointer"
              >
                Schließen
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

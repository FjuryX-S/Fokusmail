/**
 * Geführter Berechtigungs-Dialog für Benachrichtigungen und Android-Akku-Optimierung.
 */
import React from 'react';
import {
  BatteryCharging,
  Bell,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {SystemPermissionsStatus} from '../lib/permissions';

interface PermissionsModalProps {
  open: boolean;
  status: SystemPermissionsStatus;
  onClose: () => void;
  onRequestNotifications: () => void;
  notificationPreview: boolean;
  onNotificationPreviewChange: (enabled: boolean) => void;
  onOpenNotificationSettings: () => void;
  onOpenBatterySettings: () => void;
  onRefreshStatus: () => void;
}

export const PermissionsModal: React.FC<PermissionsModalProps> = ({
  open,
  status,
  onClose,
  onRequestNotifications,
  notificationPreview,
  onNotificationPreviewChange,
  onOpenNotificationSettings,
  onOpenBatterySettings,
  onRefreshStatus,
}) => {
  if (!open) return null;

  const notifGranted = status.notifications === 'granted';
  const notifDenied = status.notifications === 'denied';
  const notifUnsupported = status.notifications === 'unsupported';
  const batteryOk = status.ignoringBatteryOptimizations === true;

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/50 p-4 anim-scale-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="permissions-modal-title"
    >
      <div
        className="w-full max-w-md rounded-3xl bg-[var(--md-surface)] p-6 shadow-2xl border border-[var(--md-outline)] space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="h-11 w-11 rounded-2xl bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] flex items-center justify-center shrink-0">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="permissions-modal-title"
                className="text-base font-semibold text-[var(--md-text)]"
              >
                Benötigte Berechtigungen
              </h2>
              <p className="mt-0.5 text-xs text-[var(--md-text-muted)]">
                Nur das Nötigste für zuverlässige Benachrichtigungen und sicheren Betrieb.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] -mr-2 -mt-2 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
            aria-label="Schließen"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3">
          {/* Notification bar permission */}
          <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 border border-[var(--md-outline)] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Bell className="h-4 w-4 text-[var(--md-primary)] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[var(--md-text)]">
                    Benachrichtigungen in der Statusleiste
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--md-text-muted)] leading-relaxed">
                    Meldet neue relevante E-Mails und Wiedervorlagen. Respektiert Ruhezeiten und blendet sensible Inhalte auf dem Sperrbildschirm aus.
                  </p>
                </div>
              </div>
              {notifGranted && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Aktiv
                </span>
              )}
            </div>

            {!notifGranted && !notifUnsupported && (
              <div className="flex flex-wrap gap-2 pl-6">
                {notifDenied ? (
                  status.isNativeAndroid ? (
                    <button
                      type="button"
                      onClick={onOpenNotificationSettings}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary)] px-4 text-xs font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] cursor-pointer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      In Android-Einstellungen erlauben
                    </button>
                  ) : (
                    <span className="text-xs text-amber-700 dark:text-amber-300">
                      Im Browser blockiert – bitte in den Website-Einstellungen freigeben.
                    </span>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={onRequestNotifications}
                    className="min-h-[36px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary)] px-4 text-xs font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] cursor-pointer"
                  >
                    <Bell className="h-3.5 w-3.5" />
                    Jetzt erlauben
                  </button>
                )}
              </div>
            )}
            {!notifUnsupported && (
              <label className="flex items-start gap-2.5 pl-6 text-xs text-[var(--md-text)] cursor-pointer">
                <input type="checkbox" className="mt-0.5 accent-[var(--md-primary)]" checked={notificationPreview}
                  onChange={(event) => onNotificationPreviewChange(event.target.checked)} />
                <span>Absender und Betreff jeder neuen E-Mail anzeigen.<br />
                  <span className="text-[var(--md-text-muted)]">Ohne diese Option erscheinen nur allgemeine Hinweise. Android verwaltet die Sichtbarkeit auf dem Sperrbildschirm.</span>
                </span>
              </label>
            )}
            {notifUnsupported && (
              <div className="pl-6 text-xs text-[var(--md-text-muted)]">
                System-Push wird in dieser Umgebung nicht unterstützt – In-App-Hinweise bleiben aktiv.
              </div>
            )}
          </div>

          {/* Android Battery optimization (optional) */}
          {status.isNativeAndroid && (
            <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 border border-[var(--md-outline)] space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <BatteryCharging className="h-4 w-4 text-[var(--md-primary)] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[var(--md-text)]">
                      Akku-Optimierung (optional)
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--md-text-muted)] leading-relaxed">
                      Wenn Android FokusMail stark drosselt, können Hinweise verzögert erscheinen. Optional auf „Nicht optimieren“ stellen.
                    </p>
                  </div>
                </div>
                {batteryOk && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Frei
                  </span>
                )}
              </div>
              {!batteryOk && (
                <div className="pl-6">
                  <button
                    type="button"
                    onClick={onOpenBatterySettings}
                    className="min-h-[34px] inline-flex items-center gap-1.5 rounded-full border border-[var(--md-outline-strong)] bg-[var(--md-surface)] px-3.5 text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-container-high)] cursor-pointer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Akku-Einstellungen öffnen
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <p className="text-[11px] text-[var(--md-text-muted)] leading-relaxed px-1">
          Datenschutz-Versprechen: FokusMail fragt bewusst <strong className="text-[var(--md-text-secondary)]">keinen</strong> Zugriff auf Kontakte, Standort, Kamera, Mikrofon oder Dateien an.
        </p>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={onRefreshStatus}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Prüfen
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 rounded-full bg-[var(--md-primary-container)] text-xs font-semibold text-[var(--md-on-primary-container)] hover:opacity-90 cursor-pointer"
          >
            {notifGranted ? 'Fertig' : 'Später'}
          </button>
        </div>
      </div>
    </div>
  );
};

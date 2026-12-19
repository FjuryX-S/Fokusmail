import React from 'react';
import {
  BatteryCharging,
  Bell,
  BellRing,
  Laptop,
  Moon,
  Palette,
  RefreshCw,
  ShieldCheck,
  Sun,
  Trash2,
} from 'lucide-react';
import {BrowserNotificationState} from '../lib/notifications';
import {isEncryptionSupported} from '../lib/secureStorage';
import {
  AccentPalette,
  AppSettings,
  NotificationScope,
  SwipeAction,
  ThemeMode,
} from '../types/mail';
import {PWAInstallButton} from './PWAInstallButton';

interface SettingsViewProps {
  settings: AppSettings;
  notificationPermission: BrowserNotificationState;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onRequestNotifications: () => void;
  onSendTestNotification: () => void;
  onSimulateIncoming: () => void;
  onResetDemoData: () => void;
  onSecureWipe: () => void;
}

const ACCENTS: Array<{id: AccentPalette; label: string; swatch: string}> = [
  {id: 'ocean', label: 'Ozeanblau', swatch: '#1A5F9E'},
  {id: 'sage', label: 'Salbeigrün', swatch: '#2F6D4F'},
  {id: 'amber', label: 'Bernstein', swatch: '#9A5216'},
  {id: 'plum', label: 'Schieferviolett', swatch: '#5E489C'},
  {id: 'teal', label: 'Petrol', swatch: '#0F6B74'},
];

const SWIPE_OPTIONS: Array<{value: SwipeAction; label: string}> = [
  {value: 'archive', label: 'Archivieren'},
  {value: 'delete', label: 'Löschen'},
  {value: 'move_category', label: 'Relevant / Sonstiges wechseln'},
  {value: 'toggle_read', label: 'Gelesen / Ungelesen'},
  {value: 'flag', label: 'Markieren'},
  {value: 'none', label: 'Deaktiviert'},
];

const ToggleRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({title, description, checked, onChange}) => (
  <div className="flex items-start justify-between gap-4 py-3">
    <div>
      <div className="text-sm font-medium text-[var(--md-text)]">{title}</div>
      <div className="mt-0.5 text-xs text-[var(--md-text-muted)]">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors cursor-pointer ${
        checked ? 'bg-[var(--md-primary)]' : 'bg-[var(--md-surface-container-high)]'
      }`}
    >
      <span
        className={`block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  </div>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  notificationPermission,
  onUpdate,
  onRequestNotifications,
  onSendTestNotification,
  onSimulateIncoming,
  onResetDemoData,
  onSecureWipe,
}) => {
  const permissionText =
    notificationPermission === 'granted'
      ? 'Erlaubt'
      : notificationPermission === 'denied'
        ? 'Im Browser blockiert'
        : notificationPermission === 'unsupported'
          ? 'Nicht unterstützt (In-App-Hinweis aktiv)'
          : 'Noch nicht aktiviert';

  return (
    <div className="flex-1 overflow-y-auto mail-scroll bg-[var(--md-bg)] px-4 sm:px-8 py-6 pb-24 lg:pb-10 anim-fade-up">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-[var(--md-text)]">Einstellungen</h1>
          <p className="mt-1 text-sm text-[var(--md-text-muted)]">
            Darstellung, Material You Farben, Push-Benachrichtigungen und ressourcenschonender Betrieb.
          </p>
        </div>

        {/* Appearance & Material You */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-5">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-[var(--md-primary)]" />
            <h2 className="text-base font-semibold text-[var(--md-text)]">
              Darstellung & Material You
            </h2>
          </div>

          <div>
            <div className="text-xs font-medium text-[var(--md-text-muted)] mb-2.5">
              Farbmodus
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {id: 'light', label: 'Hell', Icon: Sun},
                  {id: 'dark', label: 'Dunkel', Icon: Moon},
                  {id: 'system', label: 'System', Icon: Laptop},
                ] as Array<{id: ThemeMode; label: string; Icon: React.FC<{className?: string}>}>
              ).map(({id, label, Icon}) => {
                const active = settings.themeMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onUpdate({themeMode: id})}
                    className={`min-h-[48px] flex items-center justify-center gap-2 rounded-2xl text-sm font-medium transition cursor-pointer ${
                      active
                        ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                        : 'bg-[var(--md-surface-subtle)] text-[var(--md-text)] hover:bg-[var(--md-surface-container-high)]'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-[var(--md-text-muted)] mb-2.5">
              Dynamische Akzentfarbe
            </div>
            <div className="flex flex-wrap gap-2.5">
              {ACCENTS.map((item) => {
                const active = settings.accent === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onUpdate({accent: item.id})}
                    className={`min-h-[42px] inline-flex items-center gap-2 rounded-full px-3.5 text-sm font-medium transition cursor-pointer ${
                      active
                        ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                        : 'bg-[var(--md-surface-subtle)] text-[var(--md-text)] hover:bg-[var(--md-surface-container-high)]'
                    }`}
                  >
                    <span
                      className="h-4 w-4 rounded-full shrink-0 border border-black/10"
                      style={{backgroundColor: item.swatch}}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--md-outline)] divide-y divide-[var(--md-outline)]">
            <ToggleRow
              title="Kompakte Listenansicht"
              description="Zeigt mehr E-Mails pro Bildschirm ohne Vorschauzeile."
              checked={settings.compactDensity}
              onChange={(v) => onUpdate({compactDensity: v})}
            />
            <ToggleRow
              title="Kontakt-Avatare anzeigen"
              description="Rundes Initialen-Symbol links neben jeder Nachricht."
              checked={settings.showAvatars}
              onChange={(v) => onUpdate({showAvatars: v})}
            />
            <ToggleRow
              title="Sortiergrund in der Liste zeigen"
              description="Zeigt dezent an, warum eine Mail in Relevant oder Sonstiges liegt."
              checked={settings.showCategoryReason}
              onChange={(v) => onUpdate({showCategoryReason: v})}
            />
          </div>
        </section>

        {/* Push Notifications */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-[var(--md-primary)]" />
                <h2 className="text-base font-semibold text-[var(--md-text)]">
                  Push-Benachrichtigungen
                </h2>
              </div>
              <p className="mt-1 text-xs text-[var(--md-text-muted)]">
                Status: <strong className="text-[var(--md-text)]">{permissionText}</strong>
              </p>
            </div>
            {notificationPermission === 'default' && (
              <button
                type="button"
                onClick={onRequestNotifications}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary)] px-4 text-xs font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] cursor-pointer"
              >
                <BellRing className="h-3.5 w-3.5" />
                Aktivieren
              </button>
            )}
          </div>

          <div>
            <div className="text-xs font-medium text-[var(--md-text-muted)] mb-2.5">
              Benachrichtigen bei
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {id: 'relevant', label: 'Nur Relevant'},
                  {id: 'all', label: 'Alle Mails'},
                  {id: 'off', label: 'Aus'},
                ] as Array<{id: NotificationScope; label: string}>
              ).map((opt) => {
                const active = settings.notificationScope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdate({notificationScope: opt.id})}
                    className={`min-h-[44px] rounded-2xl text-xs sm:text-sm font-medium transition cursor-pointer ${
                      active
                        ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                        : 'bg-[var(--md-surface-subtle)] text-[var(--md-text)] hover:bg-[var(--md-surface-container-high)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--md-outline)] divide-y divide-[var(--md-outline)]">
            <ToggleRow
              title="Nachrichtenvorschau anzeigen"
              description="Zeigt Absender und Betreff auf dem Sperrbildschirm."
              checked={settings.notificationPreview}
              onChange={(v) => onUpdate({notificationPreview: v})}
            />
            <ToggleRow
              title="Ruhezeit aktivieren"
              description="Unterdrückt Benachrichtigungen automatisch während der Nachtruhe."
              checked={settings.quietHoursEnabled}
              onChange={(v) => onUpdate({quietHoursEnabled: v})}
            />
            {settings.quietHoursEnabled && (
              <div className="flex flex-wrap items-center gap-3 py-3 text-xs text-[var(--md-text-secondary)]">
                <label className="flex items-center gap-2">
                  <span>Von</span>
                  <input
                    type="time"
                    value={settings.quietHoursStart}
                    onChange={(e) => onUpdate({quietHoursStart: e.target.value})}
                    className="rounded-xl bg-[var(--md-surface-subtle)] px-2.5 py-1.5 font-mono text-[var(--md-text)]"
                  />
                </label>
                <label className="flex items-center gap-2">
                  <span>Bis</span>
                  <input
                    type="time"
                    value={settings.quietHoursEnd}
                    onChange={(e) => onUpdate({quietHoursEnd: e.target.value})}
                    className="rounded-xl bg-[var(--md-surface-subtle)] px-2.5 py-1.5 font-mono text-[var(--md-text)]"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2">
            <button
              type="button"
              onClick={onSendTestNotification}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-full bg-[var(--md-surface-subtle)] hover:bg-[var(--md-surface-container-high)] px-4 text-xs font-medium text-[var(--md-text)] cursor-pointer"
            >
              <BellRing className="h-4 w-4 text-[var(--md-primary)]" />
              Test-Benachrichtigung senden
            </button>
            <button
              type="button"
              onClick={onSimulateIncoming}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] hover:opacity-90 px-4 text-xs font-medium cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Neue E-Mail empfangen (Demo)
            </button>
          </div>
        </section>

        {/* Swipe Gestures */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-4">
          <h2 className="text-base font-semibold text-[var(--md-text)]">Wischgesten (Android)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--md-text-muted)] mb-1.5">
                Nach rechts wischen
              </label>
              <select
                value={settings.swipeRight}
                onChange={(e) => onUpdate({swipeRight: e.target.value as SwipeAction})}
                className="w-full min-h-[44px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] focus:outline-none"
              >
                {SWIPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value} className="bg-[var(--md-surface)]">
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--md-text-muted)] mb-1.5">
                Nach links wischen
              </label>
              <select
                value={settings.swipeLeft}
                onChange={(e) => onUpdate({swipeLeft: e.target.value as SwipeAction})}
                className="w-full min-h-[44px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] focus:outline-none"
              >
                {SWIPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value} className="bg-[var(--md-surface)]">
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* Efficiency & PWA */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-4">
          <div className="flex items-center gap-2">
            <BatteryCharging className="h-4 w-4 text-[var(--md-primary)]" />
            <h2 className="text-base font-semibold text-[var(--md-text)]">
              Effizienz & App-Installation
            </h2>
          </div>

          <ToggleRow
            title="Energiesparmodus"
            description="Reduziert Animationen und Unschärfeeffekte für maximale Akkulaufzeit."
            checked={settings.powerSaver}
            onChange={(v) => onUpdate({powerSaver: v})}
          />

          <div className="pt-3 border-t border-[var(--md-outline)] flex flex-wrap items-center justify-between gap-3">
            <PWAInstallButton variant="card" />
            <button
              type="button"
              onClick={onResetDemoData}
              className="min-h-[40px] px-4 rounded-full text-xs font-medium text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] hover:text-[var(--md-text)] cursor-pointer"
            >
              Beispieldaten zurücksetzen
            </button>
          </div>
        </section>

        {/* Security & Encryption */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--md-primary)]" />
            <h2 className="text-base font-semibold text-[var(--md-text)]">
              Datenschutz & Verschlüsselung
            </h2>
          </div>

          <div className="space-y-1.5 text-xs leading-relaxed text-[var(--md-text-secondary)]">
            <p>
              <strong className="text-[var(--md-text)]">Lokaler Tresor:</strong>{' '}
              {isEncryptionSupported()
                ? 'Aktiv (AES-256-GCM mit nicht exportierbarem Geräteschlüssel in IndexedDB).'
                : 'Nur im Arbeitsspeicher – Klartextspeicherung ist deaktiviert.'}
            </p>
            <p>
              <strong className="text-[var(--md-text)]">Übertragung & Backups:</strong>{' '}
              Unverschlüsseltes HTTP, Klartext-Ports (25/110/143) und Android-Cloud-Backups sind vollständig gesperrt. Keine Tracker, keine Analyse-Skripte, keine Datenweitergabe an Dritte.
            </p>
          </div>

          <div className="pt-2 border-t border-[var(--md-outline)] flex justify-end">
            <button
              type="button"
              onClick={onSecureWipe}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 rounded-full bg-rose-50 dark:bg-rose-950/40 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Alle lokalen Daten & Schlüssel löschen
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};

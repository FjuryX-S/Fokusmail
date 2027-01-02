/**
 * Zentrale Einstellungsansicht: Erscheinungsbild & Farbpaletten, Listendichte, Swipe-Gesten,
 * Benachrichtigungen & Ruhezeiten, App-Sperre, Mail-Vorlagen, verschlüsselte Backups
 * sowie vollständiges Zurücksetzen lokaler Daten.
 */
import React, {useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  BatteryCharging,
  Bell,
  BellRing,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Laptop,
  Lock,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {hashAppLockPin, isPinFormatValid} from '../lib/appLock';
import {DEFAULT_MAIL_TEMPLATES, UNDO_SEND_DELAY_OPTIONS} from '../lib/mailFeatures';
import {
  DENSITY_OPTIONS,
  PREVIEW_LINE_OPTIONS,
  buildDensitySettingsPatch,
  resolveListDensity,
  resolvePreviewLines,
} from '../lib/mailListView';
import {BrowserNotificationState} from '../lib/notifications';
import {SystemPermissionsStatus} from '../lib/permissions';
import {ALL_SMART_VIEWS, DEFAULT_VIEW_ORDER} from '../lib/sampleData';
import {isEncryptionSupported, isAndroidKeystoreEnabled, setAndroidKeystoreEnabled} from '../lib/secureStorage';
import {
  AccentPalette,
  AppSettings,
  MailTemplate,
  NotificationScope,
  SmartViewId,
  SwipeAction,
  ThemeMode,
} from '../types/mail';
import {PWAInstallButton} from './PWAInstallButton';

interface SettingsViewProps {
  settings: AppSettings;
  notificationPermission: BrowserNotificationState;
  systemPermissions: SystemPermissionsStatus;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onRequestNotifications: () => void;
  onOpenNotificationSettings: () => void;
  onOpenBatterySettings: () => void;
  onRefreshPermissions: () => void;
  onOpenPermissionsDialog: () => void;
  onSendTestNotification: () => void;
  onSimulateIncoming: () => void;
  onResetDemoData: () => void;
  onSecureWipe: () => void;
  onExportBackup: (password: string) => Promise<void>;
  onImportBackup: (fileJson: string, password: string) => Promise<void>;
  hideDemoActions?: boolean;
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
  {value: 'snooze', label: 'Zurückstellen (Wiedervorlage)'},
  {value: 'toggle_read', label: 'Gelesen / Ungelesen'},
  {value: 'flag', label: 'Markieren'},
  {value: 'none', label: 'Deaktiviert'},
];

const VIEW_LABEL_MAP = new Map<SmartViewId, string>(
  ALL_SMART_VIEWS.map((v) => [v.id, v.label])
);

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
  systemPermissions,
  onUpdate,
  onRequestNotifications,
  onOpenNotificationSettings,
  onOpenBatterySettings,
  onRefreshPermissions,
  onOpenPermissionsDialog,
  onSendTestNotification,
  onSimulateIncoming,
  onResetDemoData,
  onSecureWipe,
  onExportBackup,
  onImportBackup,
  hideDemoActions = false,
}) => {
  const [backupPassword, setBackupPassword] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState<{tone: 'ok' | 'err'; text: string} | null>(
    null
  );
  const [newTplTitle, setNewTplTitle] = useState('');
  const [newTplBody, setNewTplBody] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinStatus, setPinStatus] = useState<{tone: 'ok' | 'err'; text: string} | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [keystoreEnabled, setKeystoreEnabled] = useState(isAndroidKeystoreEnabled());
  const [keystoreBusy, setKeystoreBusy] = useState(false);
  const [keystoreStatus, setKeystoreStatus] = useState<{tone:'ok'|'err';text:string}|null>(null);
  const handleKeystoreChange = async (enabled: boolean) => {
    setKeystoreBusy(true); setKeystoreStatus(null);
    try { await setAndroidKeystoreEnabled(enabled); setKeystoreEnabled(enabled); setKeystoreStatus({tone:'ok',text:enabled?'Android-Keystore-Verschlüsselung aktiviert.':'Zur normalen lokalen Verschlüsselung zurückgekehrt.'}); }
    catch (error) { setKeystoreStatus({tone:'err',text:error instanceof Error?error.message:'Änderung fehlgeschlagen. Bestehende Daten wurden beibehalten.'}); }
    finally { setKeystoreBusy(false); }
  };
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSavePin = async () => {
    setPinStatus(null);
    if (!isPinFormatValid(pinInput)) {
      setPinStatus({tone: 'err', text: 'Bitte eine 4- bis 8-stellige Ziffern-PIN eingeben.'});
      return;
    }
    if (pinInput !== pinConfirm) {
      setPinStatus({tone: 'err', text: 'Die beiden PIN-Eingaben stimmen nicht überein.'});
      return;
    }
    setPinBusy(true);
    try {
      const {salt, hash} = await hashAppLockPin(pinInput);
      onUpdate({
        appLock: {
          enabled: true,
          salt,
          pinHash: hash,
          autoLockMinutes: settings.appLock?.autoLockMinutes ?? 1,
        },
      });
      setPinInput('');
      setPinConfirm('');
      setPinStatus({tone: 'ok', text: 'App-Sperre aktiviert (salted PBKDF2-SHA256).'});
    } catch (err) {
      setPinStatus({
        tone: 'err',
        text: err instanceof Error ? err.message : 'PIN konnte nicht gespeichert werden.',
      });
    } finally {
      setPinBusy(false);
    }
  };

  const handleDisablePin = () => {
    onUpdate({
      appLock: {
        enabled: false,
        autoLockMinutes: settings.appLock?.autoLockMinutes ?? 1,
      },
    });
    setPinInput('');
    setPinConfirm('');
    setPinStatus({tone: 'ok', text: 'App-Sperre deaktiviert.'});
  };

  const currentTemplates: MailTemplate[] =
    settings.templates && settings.templates.length > 0
      ? settings.templates
      : DEFAULT_MAIL_TEMPLATES;

  const handleAddTemplate = () => {
    const title = newTplTitle.trim();
    const body = newTplBody.trim();
    if (!title || !body) return;
    onUpdate({
      templates: [...currentTemplates, {id: `tpl-${Date.now()}`, title, body}],
    });
    setNewTplTitle('');
    setNewTplBody('');
  };

  const handleDeleteTemplate = (id: string) => {
    onUpdate({
      templates: currentTemplates.filter((t) => t.id !== id),
    });
  };

  const orderedViews: SmartViewId[] = (() => {
    const existing = settings.viewOrder && settings.viewOrder.length > 0
      ? [...settings.viewOrder]
      : [...DEFAULT_VIEW_ORDER];
    for (const v of DEFAULT_VIEW_ORDER) {
      if (!existing.includes(v)) existing.push(v);
    }
    return existing;
  })();

  const toggleViewVisible = (id: SmartViewId) => {
    const isVisible = settings.visibleViews.includes(id);
    if (isVisible && settings.visibleViews.length <= 2) return;
    const next = isVisible
      ? settings.visibleViews.filter((v) => v !== id)
      : [...settings.visibleViews, id];
    onUpdate({visibleViews: next});
  };

  const moveView = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= orderedViews.length) return;
    const next = [...orderedViews];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    onUpdate({viewOrder: next});
  };

  const handleExportClick = async () => {
    if (backupPassword.length < 8) {
      setBackupStatus({
        tone: 'err',
        text: 'Bitte gib ein Passwort mit mindestens 8 Zeichen ein.',
      });
      return;
    }
    setBackupBusy(true);
    setBackupStatus(null);
    try {
      await onExportBackup(backupPassword);
      setBackupStatus({
        tone: 'ok',
        text: 'Verschlüsseltes FokusMail-Backup heruntergeladen (AES-256-GCM).',
      });
      setBackupPassword('');
    } catch (err) {
      setBackupStatus({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Backup fehlgeschlagen.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (backupPassword.length < 8) {
      setBackupStatus({
        tone: 'err',
        text: 'Gib zuerst das Backup-Passwort ein (mind. 8 Zeichen) und wähle dann die Datei.',
      });
      return;
    }
    setBackupBusy(true);
    setBackupStatus(null);
    try {
      const raw = await file.text();
      await onImportBackup(raw, backupPassword);
      setBackupStatus({
        tone: 'ok',
        text: 'Backup erfolgreich entschlüsselt und wiederhergestellt.',
      });
      setBackupPassword('');
    } catch (err) {
      setBackupStatus({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Wiederherstellung fehlgeschlagen.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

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
            Darstellung, intelligente Ansichten, Datenschutz, verschlüsselte Backups und ressourcenschonender Betrieb in FokusMail.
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

          <div className="pt-2 border-t border-[var(--md-outline)] space-y-3">
            <div>
              <p className="text-sm font-medium text-[var(--md-text)]">Listenansicht</p>
              <p className="text-xs text-[var(--md-text-muted)] mt-0.5">
                {DENSITY_OPTIONS.find((o) => o.id === resolveListDensity(settings))?.description}
              </p>
              <div className="mt-2.5 grid grid-cols-3 gap-2">
                {DENSITY_OPTIONS.map((opt) => {
                  const active = resolveListDensity(settings) === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onUpdate(buildDensitySettingsPatch(opt.id))}
                      className={`min-h-[40px] rounded-2xl px-2 text-xs font-semibold transition cursor-pointer ${
                        active
                          ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                          : 'bg-[var(--md-surface-subtle)] text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container-high)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-[var(--md-text)]">Vorschauzeilen</p>
                <p className="text-xs text-[var(--md-text-muted)]">
                  Wieviel Nachrichtentext direkt in der Liste erscheint.
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-full bg-[var(--md-surface-subtle)] p-0.5 shrink-0">
                {PREVIEW_LINE_OPTIONS.map((opt) => {
                  const active = resolvePreviewLines(settings) === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onUpdate({previewLines: opt.value})}
                      className={`px-2.5 py-1.5 rounded-full text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[var(--md-surface)] text-[var(--md-primary)] shadow-xs'
                          : 'text-[var(--md-text-muted)] hover:text-[var(--md-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--md-outline)] divide-y divide-[var(--md-outline)]">
            <ToggleRow
              title="Kontakt-Avatare anzeigen"
              description="Rundes Initialen-Symbol links neben jeder Nachricht."
              checked={settings.showAvatars}
              onChange={(v) => onUpdate({showAvatars: v})}
            />
            <ToggleRow
              title="Sortiergrund in der Liste zeigen"
              description="Zeigt dezent an, warum eine Mail in einer Kategorie liegt."
              checked={settings.showCategoryReason}
              onChange={(v) => onUpdate({showCategoryReason: v})}
            />
            <ToggleRow
              title="Unterhaltungen gruppieren"
              description="Fasst zusammengehörige Nachrichten desselben Kontos mit gleichem Betreff als Gesprächsfaden zusammen."
              checked={settings.threadConversations !== false}
              onChange={(v) => onUpdate({threadConversations: v})}
            />
          </div>
        </section>

        {/* Smart Views Customization */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--md-primary)]" />
            <h2 className="text-base font-semibold text-[var(--md-text)]">
              Intelligente Ansichten anpassen
            </h2>
          </div>
          <p className="text-xs text-[var(--md-text-muted)]">
            Bestimme, welche Filter-Ansichten im Posteingang erscheinen und in welcher Reihenfolge sie angeordnet sind. Nachrichten werden dabei nie verschoben.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {orderedViews.map((viewId, index) => {
              const visible = settings.visibleViews.includes(viewId);
              const label = VIEW_LABEL_MAP.get(viewId) || viewId;
              return (
                <div
                  key={viewId}
                  className={`flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 border ${
                    visible
                      ? 'bg-[var(--md-surface-subtle)] border-[var(--md-outline)]'
                      : 'bg-[var(--md-bg)] border-dashed border-[var(--md-outline)] opacity-70'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleViewVisible(viewId)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    aria-label={`${label} ${visible ? 'ausblenden' : 'einblenden'}`}
                  >
                    {visible ? (
                      <Eye className="h-4 w-4 text-[var(--md-primary)] shrink-0" />
                    ) : (
                      <EyeOff className="h-4 w-4 text-[var(--md-text-muted)] shrink-0" />
                    )}
                    <span className="text-xs font-medium text-[var(--md-text)] truncate">
                      {label}
                    </span>
                  </button>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => moveView(index, -1)}
                      className="p-1.5 rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] disabled:opacity-30 cursor-pointer"
                      aria-label="Nach oben"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={index === orderedViews.length - 1}
                      onClick={() => moveView(index, 1)}
                      className="p-1.5 rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] disabled:opacity-30 cursor-pointer"
                      aria-label="Nach unten"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-[var(--md-outline)] divide-y divide-[var(--md-outline)]">
            <ToggleRow
              title="Beim Verschieben immer für den ganzen Absender merken"
              description="Verschiebst du eine Mail per Wischgeste zwischen Relevant und Sonstiges, gilt die Regel automatisch auch für alle anderen Mails dieses Absenders (jederzeit mit „Nur diese Mail“ rückgängig)."
              checked={settings.alwaysApplyMoveToSender}
              onChange={(v) => onUpdate({alwaysApplyMoveToSender: v})}
            />
            <div className="pt-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[var(--md-text)]">
                  Follow-up-Erinnerung (Tage)
                </div>
                <div className="text-xs text-[var(--md-text-muted)]">
                  Gesendete Mails ohne Antwort erscheinen nach dieser Frist unter „Follow-ups“.
                </div>
              </div>
              <select
                value={settings.followUpDays}
                onChange={(e) => onUpdate({followUpDays: Number(e.target.value)})}
                className="min-h-[40px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm font-medium text-[var(--md-text)] tabular-nums focus:outline-none"
              >
                {[1, 2, 3, 5, 7, 14].map((d) => (
                  <option key={d} value={d} className="bg-[var(--md-surface)]">
                    {d} {d === 1 ? 'Tag' : 'Tage'}
                  </option>
                ))}
              </select>
            </div>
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
            <div className="flex flex-wrap gap-2">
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
              {systemPermissions.isNativeAndroid && (
                <button
                  type="button"
                  onClick={onOpenNotificationSettings}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-full border border-[var(--md-outline-strong)] bg-[var(--md-surface)] px-3.5 text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Systemeinstellungen
                </button>
              )}
            </div>
          </div>

          <ToggleRow
            title="Einzelne E-Mails mit Absender und Betreff anzeigen"
            description="Ausgeschaltet erscheinen nur allgemeine Hinweise. Android entscheidet über die Sichtbarkeit auf dem Sperrbildschirm."
            checked={settings.notificationPreview}
            onChange={(v) => onUpdate({notificationPreview: v})}
          />

          {/* Live system permissions checklist */}
          <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 border border-[var(--md-outline)] space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--md-text)]">
                System-Berechtigungen
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenPermissionsDialog}
                  className="text-[var(--md-primary)] font-medium hover:underline cursor-pointer"
                >
                  Übersicht
                </button>
                <button
                  type="button"
                  onClick={onRefreshPermissions}
                  className="inline-flex items-center gap-1 text-[var(--md-text-muted)] hover:text-[var(--md-text)] cursor-pointer"
                  aria-label="Berechtigungen neu prüfen"
                >
                  <RefreshCw className="h-3 w-3" />
                  Prüfen
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--md-outline)]">
              <span className="text-[var(--md-text-secondary)]">
                Benachrichtigungsleiste (POST_NOTIFICATIONS)
              </span>
              <span
                className={`font-semibold ${
                  notificationPermission === 'granted'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : notificationPermission === 'denied'
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                {permissionText}
              </span>
            </div>
            {systemPermissions.isNativeAndroid && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--md-outline)]">
                <span className="text-[var(--md-text-secondary)]">
                  Akku-Optimierung (optional für zuverlässige Hinweise)
                </span>
                <div className="flex items-center gap-2">
                  <span
                    className={`font-semibold ${
                      systemPermissions.ignoringBatteryOptimizations
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-[var(--md-text-muted)]'
                    }`}
                  >
                    {systemPermissions.ignoringBatteryOptimizations
                      ? 'Uneingeschränkt'
                      : 'Optimiert'}
                  </span>
                  <button
                    type="button"
                    onClick={onOpenBatterySettings}
                    className="text-[var(--md-primary)] font-medium hover:underline cursor-pointer"
                  >
                    Anpassen
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <div className="text-xs font-medium text-[var(--md-text-muted)]">
              Benachrichtigen bei
            </div>
            <p className="mt-0.5 mb-2.5 text-[11px] text-[var(--md-text-muted)]">
              Hinweise erscheinen ausschließlich für neu eingetroffene, ungelesene E-Mails im Posteingang — nicht beim ersten Laden oder für ältere Nachrichten.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  {id: 'priority_only', label: 'Nur Priorität'},
                  {id: 'relevant', label: 'Relevant'},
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
              title="Automatischer Abruf im Hintergrund"
              description={
                systemPermissions.isNativeAndroid
                  ? 'Prüft den Posteingang im Hintergrund und bewertet neue Nachrichten anhand deiner Filterregeln, Absenderprofile und Relevanzeinstellung. Komplexe oder unvollständige Fälle werden beim nächsten Abruf in der App geprüft.'
                  : 'Prüft aktive Konten regelmäßig automatisch, solange die App geöffnet ist.'
              }
              checked={Boolean(settings.backgroundSyncEnabled)}
              onChange={(v) => onUpdate({backgroundSyncEnabled: v})}
            />
            {settings.backgroundSyncEnabled && (
              <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs text-[var(--md-text-secondary)]">
                <span>Prüfintervall</span>
                <select
                  value={settings.backgroundSyncMinutes ?? 15}
                  onChange={(e) =>
                    onUpdate({
                      backgroundSyncMinutes: Number(e.target.value) as 15 | 30 | 60,
                    })
                  }
                  className="min-h-[38px] rounded-2xl bg-[var(--md-surface-subtle)] px-3 text-xs font-medium text-[var(--md-text)] tabular-nums focus:outline-none cursor-pointer"
                >
                  <option value={15} className="bg-[var(--md-surface)]">
                    Alle 15 Minuten
                  </option>
                  <option value={30} className="bg-[var(--md-surface)]">
                    Alle 30 Minuten
                  </option>
                  <option value={60} className="bg-[var(--md-surface)]">
                    Stündlich (60 Min.)
                  </option>
                </select>
              </div>
            )}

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
            {!hideDemoActions && (
              <button
                type="button"
                onClick={onSimulateIncoming}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] hover:opacity-90 px-4 text-xs font-medium cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Neue E-Mail empfangen (Demo)
              </button>
            )}
          </div>
        </section>

        {/* Compose, Undo-Send & Templates */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-5">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--md-primary)]" />
            <h2 className="text-base font-semibold text-[var(--md-text)]">
              Verfassen, Vorlagen & Versand
            </h2>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-[var(--md-text)]">
                Senden rückgängig machen
              </div>
              <div className="text-xs text-[var(--md-text-muted)]">
                Verzögert den Versand kurz, damit du versehentlich gesendete Mails abbrechen kannst.
              </div>
            </div>
            <div className="inline-flex rounded-full bg-[var(--md-surface-subtle)] p-1 gap-1">
              {UNDO_SEND_DELAY_OPTIONS.map((sec) => {
                const active = (settings.undoSendSeconds ?? 0) === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => onUpdate({undoSendSeconds: sec})}
                    className={`min-h-[34px] rounded-full px-3 text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                      active
                        ? 'bg-[var(--md-primary)] text-[var(--md-on-primary)]'
                        : 'text-[var(--md-text-secondary)] hover:text-[var(--md-text)]'
                    }`}
                  >
                    {sec === 0 ? 'Aus' : `${sec} s`}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--md-outline)] space-y-3">
            <div>
              <div className="text-sm font-medium text-[var(--md-text)]">
                Antwort-Vorlagen & Textbausteine
              </div>
              <div className="text-xs text-[var(--md-text-muted)]">
                Beim Verfassen mit einem Tipp einfügbar. Signaturen und Abwesenheitsnotizen pflegst du pro Konto unter „Konten“.
              </div>
            </div>

            <div className="space-y-2">
              {currentTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 py-2.5 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--md-text)] truncate">
                      {tpl.title}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--md-text-muted)] line-clamp-2">
                      {tpl.body}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteTemplate(tpl.id)}
                    aria-label={`Vorlage ${tpl.title} löschen`}
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/50 dark:hover:text-rose-300 cursor-pointer shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="rounded-2xl border border-dashed border-[var(--md-outline-strong)] p-3.5 space-y-2">
              <input
                type="text"
                value={newTplTitle}
                onChange={(e) => setNewTplTitle(e.target.value)}
                placeholder="Titel (z. B. Dankesantwort)"
                className="w-full min-h-[38px] rounded-xl bg-[var(--md-surface-subtle)] px-3 text-xs text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
              />
              <textarea
                value={newTplBody}
                onChange={(e) => setNewTplBody(e.target.value)}
                rows={2}
                placeholder="Vorlagentext…"
                className="w-full rounded-xl bg-[var(--md-surface-subtle)] px-3 py-2 text-xs text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!newTplTitle.trim() || !newTplBody.trim()}
                  onClick={handleAddTemplate}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] px-4 text-xs font-semibold hover:opacity-90 disabled:opacity-45 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Vorlage speichern
                </button>
              </div>
            </div>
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
            {!hideDemoActions && (
              <button
                type="button"
                onClick={onResetDemoData}
                className="min-h-[40px] px-4 rounded-full text-xs font-medium text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] hover:text-[var(--md-text)] cursor-pointer"
              >
                Beispieldaten zurücksetzen
              </button>
            )}
          </div>
        </section>

        {/* Security, Privacy & Encrypted Backup */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--md-primary)]" />
            <h2 className="text-base font-semibold text-[var(--md-text)]">
              Datenschutz, lokaler Assistent & Verschlüsselung
            </h2>
          </div>

          <div className="divide-y divide-[var(--md-outline)]">
            <ToggleRow
              title="Externe Bilder & Tracking-Pixel blockieren"
              description="Verhindert automatisch, dass Absender erfahren, wann und wo du eine Nachricht öffnest (Standard: aktiv)."
              checked={settings.blockExternalImages}
              onChange={(v) => onUpdate({blockExternalImages: v})}
            />
            <ToggleRow
              title="Lokalen Assistenten aktivieren (Offline)"
              description="Erstellt Zusammenfassungen, Aufgaben, Fristen und Antwortvorschläge rein auf deinem Gerät — ohne externe Server oder KI-Dienste."
              checked={settings.localAssistantEnabled}
              onChange={(v) => onUpdate({localAssistantEnabled: v})}
            />
          </div>

          <div className="space-y-1.5 text-xs leading-relaxed text-[var(--md-text-secondary)] pt-2 border-t border-[var(--md-outline)]">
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

          {/* Trusted Image Senders Allowlist */}
          <div className="pt-3 border-t border-[var(--md-outline)] space-y-2.5">
            <div>
              <div className="text-sm font-semibold text-[var(--md-text)]">
                Vertrauenswürdige Absender für externe Bilder
              </div>
              <p className="text-xs text-[var(--md-text-muted)]">
                Für diese Absender werden externe Bilder auch bei aktivem Tracking-Schutz automatisch geladen.
              </p>
            </div>
            {(settings.trustedImageSenders || []).length === 0 ? (
              <p className="text-xs text-[var(--md-text-muted)] italic">
                Noch keine Absender freigegeben. Du kannst Absender direkt in der Lesansicht über „Immer von diesem Absender“ hinzufügen.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {(settings.trustedImageSenders || []).map((sender) => (
                  <span
                    key={sender}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--md-surface-subtle)] border border-[var(--md-outline)] pl-3 pr-1.5 py-1 text-xs text-[var(--md-text)]"
                  >
                    <span className="truncate max-w-[220px]">{sender}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdate({
                          trustedImageSenders: (settings.trustedImageSenders || []).filter(
                            (s) => s !== sender
                          ),
                        })
                      }
                      aria-label={`${sender} entfernen`}
                      className="h-5 w-5 rounded-full flex items-center justify-center hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-950/60 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Optional Android Keystore encryption */}
          {systemPermissions.isNativeAndroid && (
            <div className="pt-3 border-t border-[var(--md-outline)] space-y-2">
              <ToggleRow
                title="Zusätzliche Android-Keystore-Verschlüsselung"
                description="Optional: bindet den lokalen Datenspeicher an Androids Geräteauthentifizierung. Beim Ausschalten werden die Daten geprüft in den normalen verschlüsselten Speicher zurückgeführt."
                checked={keystoreEnabled}
                onChange={(v) => { if (!keystoreBusy) void handleKeystoreChange(v); }}
              />
              {keystoreBusy && <p className="text-xs text-[var(--md-text-muted)]">Lokale Daten werden sicher umgestellt. Bitte FokusMail geöffnet lassen.</p>}
              {keystoreStatus && <p className={`text-xs ${keystoreStatus.tone==='ok'?'text-emerald-700 dark:text-emerald-300':'text-rose-700 dark:text-rose-300'}`}>{keystoreStatus.text}</p>}
              <p className="text-xs text-[var(--md-text-muted)]">Standardmäßig deaktiviert. Ohne diese Option bleibt die bisherige AES-256-GCM-WebCrypto-Verschlüsselung aktiv. Die normale Android-Gerätesperre ist davon unabhängig.</p>
            </div>
          )}

          {/* Platform-native App Lock */}
          <div className="pt-3 border-t border-[var(--md-outline)] space-y-3">
            <div className="flex items-start justify-between gap-3"><div>
              <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--md-text)]"><Lock className="h-4 w-4 text-[var(--md-primary)]" />{systemPermissions.isNativeAndroid?'Android-Gerätesperre':'App-Sperre (PIN)'}</div>
              <p className="text-xs text-[var(--md-text-muted)] mt-0.5">{systemPermissions.isNativeAndroid?'Nutzt Fingerabdruck oder die bereits eingerichtete Android-Geräte-PIN. Keine separate FokusMail-PIN nötig.':'Sperrt die Oberfläche beim Öffnen und nach dem Wechsel in den Hintergrund. Die PIN wird nicht im Klartext gespeichert.'}</p>
              {!systemPermissions.isNativeAndroid&&<p className="text-xs text-[var(--md-text-muted)]">Wichtig: Die PIN verschlüsselt den lokalen Datenspeicher nicht zusätzlich und schützt nicht vor bereits ausgeführtem oder eingeschleustem JavaScript innerhalb dieser App.</p>}
            </div>{settings.appLock?.enabled&&<button type="button" onClick={handleDisablePin} className="min-h-[34px] px-3 rounded-full border border-[var(--md-outline-strong)] text-xs font-medium text-rose-700 dark:text-rose-300 cursor-pointer whitespace-nowrap">Deaktivieren</button>}</div>
            {systemPermissions.isNativeAndroid?<button type="button" onClick={()=>onUpdate({appLock:{enabled:true,autoLockMinutes:settings.appLock?.autoLockMinutes??1}})} disabled={Boolean(settings.appLock?.enabled)} className="min-h-[40px] rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] px-4 text-xs font-semibold disabled:opacity-50 cursor-pointer">{settings.appLock?.enabled?'Android-Gerätesperre aktiviert':'Android-Gerätesperre aktivieren'}</button>:<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input type="password" inputMode="numeric" maxLength={8} value={pinInput} onChange={e=>setPinInput(e.target.value.replace(/\D/g,''))} placeholder={settings.appLock?.enabled?'Neue PIN (4–8 Ziffern)':'PIN (4–8 Ziffern)'} autoComplete="new-password" className="min-h-[40px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] focus:outline-none"/>
              <input type="password" inputMode="numeric" maxLength={8} value={pinConfirm} onChange={e=>setPinConfirm(e.target.value.replace(/\D/g,''))} placeholder="PIN bestätigen" autoComplete="new-password" className="min-h-[40px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] focus:outline-none"/>
              <button type="button" disabled={pinBusy||!pinInput} onClick={()=>void handleSavePin()} className="min-h-[40px] rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] text-xs font-semibold disabled:opacity-50 cursor-pointer">{settings.appLock?.enabled?'PIN ändern':'PIN aktivieren'}</button>
            </div>}
            {settings.appLock?.enabled&&<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-text-secondary)]"><span>Automatisch sperren nach Hintergrundwechsel</span><select value={settings.appLock?.autoLockMinutes??1} onChange={e=>onUpdate({appLock:{...settings.appLock!,autoLockMinutes:Number(e.target.value)}})} className="min-h-[36px] rounded-xl bg-[var(--md-surface-subtle)] px-3 text-xs font-medium text-[var(--md-text)] focus:outline-none"><option value={0}>Sofort</option><option value={1}>Nach 1 Minute</option><option value={5}>Nach 5 Minuten</option><option value={15}>Nach 15 Minuten</option></select></div>}
            {pinStatus&&!systemPermissions.isNativeAndroid&&<div className={`text-xs font-medium ${pinStatus.tone==='ok'?'text-emerald-700 dark:text-emerald-300':'text-rose-700 dark:text-rose-300'}`}>{pinStatus.text}</div>}
          </div>

          {/* Encrypted Export / Restore */}
          <div className="pt-3 border-t border-[var(--md-outline)] space-y-3">
            <div className="text-sm font-semibold text-[var(--md-text)]">
              Verschlüsseltes Backup (Export / Wiederherstellen)
            </div>
            <p className="text-xs text-[var(--md-text-muted)]">
              Sichert Kontoprofile, Regeln, Absender-Präferenzen und Nachrichten mit PBKDF2-SHA256 (310.000 Durchläufe) und AES-256-GCM.
            </p>
            <p className="text-xs text-[var(--md-text-muted)]">
              Konto-Passwörter und andere gespeicherte Zugangsdaten sind nicht enthalten. Nach einer Wiederherstellung auf einem neuen oder zurückgesetzten Gerät musst du deine Mailkonten erneut anmelden. Das Backup-Passwort ist unabhängig von deiner App-PIN.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="password"
                value={backupPassword}
                onChange={(e) => setBackupPassword(e.target.value)}
                placeholder="Backup-Passwort (mind. 8 Zeichen)"
                autoComplete="new-password"
                className="flex-1 min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
              />
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => void handleExportClick()}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] px-4 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Exportieren
              </button>
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--md-surface-subtle)] hover:bg-[var(--md-surface-container-high)] text-[var(--md-text)] px-4 text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Importieren
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
            </div>
            {backupStatus && (
              <div
                className={`text-xs font-medium ${
                  backupStatus.tone === 'ok'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                {backupStatus.text}
              </div>
            )}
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

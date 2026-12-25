# API- & Schnittstellenreferenz – FokusMail

FokusMail besitzt drei klar abgegrenzte Laufzeit-Schnittstellen:

1. **HTTP-Backend (`server.ts`)** für Web/PWA und Linux Desktop.
2. **Natives Capacitor-Plugin (`FokusMailNativePlugin.java`)** für Android.
3. **Electron-IPC-Bridge (`electron/preload.cjs`)** für den Linux-Desktop-Wrapper.

---

## 1. Lokales HTTP-Backend (`server.ts`)

Alle `/api/*`-Endpunkte liefern JSON mit dem Feld `ok: boolean` (im Fehlerfall zusätzlich `code` und eine deutschsprachige `message`).

### Sicherheitsvorgaben für alle `/api/*`-Routen

- **Origin-/Token-Prüfung (`isSameOrigin`):** Im Desktop-Modus (`desktopToken` gesetzt) ist der Header `X-FokusMail-Desktop-Token` Pflicht; im Web-Modus wird die Same-Origin-Anforderung geprüft.
- **Rate-Limiting:** Standardlimit `8 Anfragen / 60 s` pro IP (für `/api/imap/fetch` erhöhtes Sync-Budget: `120 / 60 s`), Obergrenze `2.000` Buckets im Speicher.
- **Ports & Ziele:** Ausschließlich `IMAP 993` sowie `SMTP 465/587`. Blockiert private, reservierte und Loopback-IPv4/IPv6-Adressen (`isPrivateOrReservedIp`, DNS-Auflösung vor Verbindungsaufbau).
- **Sicherheits-Header:** `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: no-store`.
- **Body-Limits:** Standard `4 KB`, `/api/imap/fetch` `32 KB`, `/api/imap/actions` & `/api/imap/sync-flags` `64 KB`, `/api/smtp/send` & `/api/imap/append` `22 MB`.

### Übersicht der Endpunkte

| Methode & Pfad | Zweck | Wichtige Eingabefelder |
| :--- | :--- | :--- |
| `GET /api/health` | Einfacher Erreichbarkeitstest | – → `{ ok: true }` |
| `POST /api/imap/verify` | Prüft IMAP-Login & ermittelt Ordneranzahl/Status | `imapHost`, `imapPort`, `username`, `password` |
| `POST /api/smtp/verify` | Prüft SMTP-TLS/STARTTLS & Authentifizierung | `smtpHost`, `smtpPort`, `username`, `password` |
| `POST /api/imap/folders` | Listet alle IMAP-Ordner (`LIST` + `SPECIAL-USE`) | `imapHost`, `imapPort`, `username`, `password` |
| `POST /api/imap/create-folder` | Legt einen neuen Ordner (modifiziertes UTF-7) an | `imapHost`, `imapPort`, `username`, `password`, `mailbox` |
| `POST /api/imap/fetch` | Lädt Nachrichten (Header + Teilkörper) paginiert | `imapHost`, `imapPort`, `username`, `password`, `mailbox`, `limit`, `offset`, `bodyBytes`, `excludeUids[]` |
| `POST /api/imap/fetch-message` | Lädt eine einzelne Nachricht vollständig per UID | `imapHost`, `imapPort`, `username`, `password`, `mailbox`, `uid` |
| `POST /api/imap/search` | Führt eine serverseitige IMAP-Suche aus | `imapHost`, `imapPort`, `username`, `password`, `mailbox`, `query`, `limit` (1–50) |
| `POST /api/imap/actions` | Führt Batches aus (Flags, Keywords, Verschieben, Löschen) | `imapHost`, `imapPort`, `username`, `password`, `mailbox`, `actions: ServerAction[]` |
| `POST /api/imap/sync-flags` | Liest aktuelle `\Seen`/`\Flagged`/Keyword-Flags für UIDs | `imapHost`, `imapPort`, `username`, `password`, `mailbox`, `uids[]` (max. 500) |
| `POST /api/imap/append` | Speichert eine MIME-Nachricht (z. B. Entwurf/Gesendet) im Ordner | IMAP-Zugangsdaten + `mailbox`, `fromEmail`, `fromName`, `toEmail`, `cc`, `subject`, `body`, `bodyHtml`, `flags[]`, `attachments[]`, `inReplyTo`, `references` |
| `POST /api/smtp/send` | Versendet eine E-Mail inkl. Anhängen & Threading-Headern | SMTP-Zugangsdaten + Absender/Empfänger (`to`, `cc`, `bcc`, `replyTo`), `subject`, `body`, `bodyHtml`, `attachments[]`, `inReplyTo`, `references`, `autoSubmitted` |

### `ServerAction`-Typen (`src/lib/imapActions.ts`)

Wird identisch vom HTTP-Backend und von `FokusMailNativePlugin.applyActions` verwendet:
- Flag-Aktionen (`\Seen`, `\Flagged`),
- Keyword-Updates (`$fokusmail_*`, `$label1`/`$label5`, regex-validiert via `SAFE_IMAP_KEYWORD_REGEX`),
- Ordner-Verschiebungen (`MOVE` mit automatischem `COPY` + `\Deleted`-Fallback),
- Dauerhaftes Löschen (`UID EXPUNGE` / `\Deleted`).

---

## 2. Natives Android-Plugin (`FokusMailNativePlugin`)

Registriert über `@capacitor/core` als `registerPlugin<FokusMailNativeAPI>('FokusMailNative')` in `src/lib/imapClient.ts`.

### E-Mail- & Sync-Methoden

| Methode | Beschreibung |
| :--- | :--- |
| `verifyImap({host, port, username, password})` | Testet TLS-IMAP-Login und liefert Basisdaten der Mailbox |
| `verifySmtp({host, port, username, password})` | Testet SMTPS/STARTTLS-Verbindung und Login |
| `listFolders({host, port, username, password})` | Führt IMAP `LIST` inkl. Delimiter und `SPECIAL-USE`-Attributen aus |
| `createFolder({..., mailbox})` | Erstellt einen neuen IMAP-Ordner (`alreadyExists` bei vorhandenem Ordner) |
| `fetchInbox({..., limit, offset, mailbox, bodyBytes, excludeUids})` | Lädt Rohheader und -body paginiert; Parsing übernimmt `imapClient.ts` |
| `fetchMessage({..., mailbox, uid})` | Lädt eine vollständige Nachricht (z. B. nachgeklickte abgeschnittene Mail) |
| `searchMailbox({..., mailbox, query, limit})` | Serverseitige Suche innerhalb eines Ordners |
| `applyActions({..., mailbox, actions})` | Führt Flag-, Keyword-, Move- und Delete-Aktionen als Batch aus |
| `syncFlags({..., mailbox, uids})` | Synchronisiert Flags und Keywords für bis zu 500 UIDs |
| `sendMail({..., fromEmail, fromName, toEmail, cc, bcc, replyTo, inReplyTo, references, autoSubmitted, subject, body, bodyHtml, attachments})` | Versendet RFC-5322-MIME-Nachrichten über TLS/STARTTLS |
| `configureBackgroundSync({enabled, intervalMinutes, showPreview, accounts})` | Plant/stoppt den `JobScheduler`-Job (`FokusMailSyncJobService`) |

### System-, UI- & Sicherheitsmethoden

| Methode | Beschreibung |
| :--- | :--- |
| `setSystemBarTheme({isDark})` | Passt Status- und Navigationsleistenfarbe an Hell-/Dunkelmodus an |
| `setCanGoBack({canGoBack})` | Meldet dem nativen `OnBackPressedDispatcher`, ob eine App-Ebene offen ist |
| `getSystemPermissionsStatus()` | Liefert Benachrichtigungsstatus, Akku-Optimierung und Android-API-Level |
| `openNotificationSettings()` | Öffnet die Android-Benachrichtigungseinstellungen für FokusMail |
| `openBatterySettings()` | Öffnet die Einstellungen für Akku-Optimierung (wichtig für Hintergrund-Sync) |
| `consumeNotificationTarget()` | Liefert & löscht `{accountId, uid}` nach Antippen einer Benachrichtigung |
| `consumeIncomingIntent()` | Liefert & löscht eingehende `mailto:`- oder Teilen-Intents inkl. Anhängen |
| `requestDeviceUnlock({title, subtitle})` | Öffnet die System-Entsperrung (Biometrie / PIN / Muster) |

---

## 3. Electron-IPC-Bridge (`window.fokusMailDesktop`)

Bereitgestellt durch `electron/preload.cjs` (mit `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`). Jeder Handler in `electron/main.cjs` prüft die Absender-Origin über `isLocalServerUrl()`.

| Methode | IPC-Kanal | Beschreibung |
| :--- | :--- | :--- |
| `isDesktop` | *(Property)* | `true` im Electron-Client |
| `platform` | *(Property)* | `process.platform` (z. B. `'linux'`) |
| `notify(title, body)` | `fokusmail:notify` | Native OS-Benachrichtigung (Steuerzeichen bereinigt, längenbegrenzt) |
| `setBadgeCount(count)` | `fokusmail:set-badge` | Aktualisiert Badge-Zähler (0–9999) und Tray-Tooltip |
| `openExternal(url)` | `fokusmail:open-external` | Öffnet ausschließlich `https:`, `http:` oder `mailto:` im Standardbrowser |
| `isKeyringAvailable()` | `fokusmail:keyring-available` | Prüft Verfügbarkeit von `safeStorage` (`libsecret` / Keyring) |
| `encryptSecret(plainText)` | `fokusmail:encrypt-secret` | Verschlüsselt Strings (max. 64 KB) per OS-Schlüsselbund als Base64 |
| `decryptSecret(base64Cipher)` | `fokusmail:decrypt-secret` | Entschlüsselt Base64-Geheimtexte über `safeStorage` |

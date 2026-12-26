# FokusMail als eigenständige Android-APK bauen

Dieses Projekt enthält jetzt ein vollständiges, eigenständiges **Capacitor Android-Projekt** im Ordner `android/` (`appId: de.fokusmail.mail`). Die gesamte App läuft komplett offline im Paket – sie lädt **keine** externe Webseite nach.

Nativ integriert:
- **Echte Android-Benachrichtigungen** über `@capacitor/local-notifications` (inkl. `POST_NOTIFICATIONS` für Android 13+)
- **Dynamische Statusleiste** über `@capacitor/status-bar` (passt sich automatisch an Hell-/Dunkelmodus an)
- **Eigenes FokusMail-App-Icon** & Benachrichtigungs-Symbol (`ic_stat_fokusmail`)

---

## Option 1: Automatisch als APK über GitHub bauen (ohne Android Studio)

1. Synchronisiere dieses Projekt über den **GitHub-Button** in AI Studio in dein GitHub-Repository.
2. Öffne auf GitHub den Reiter **Actions** → **Android APK bauen** und klicke auf **Run workflow** (oder pushe ein Versions-Tag wie `v1.0.0`).
3. Nach dem Build stehen die fertige Datei **`FokusMail.apk`** unter **Releases** und das Archiv **`FokusMail-Android-APK`** unter **Artifacts** zum Download bereit.

*(Um GitHub-Actions-Minuten zu sparen, startet der Workflow nicht mehr bei jedem normalen Push, sondern nur bei `v*`-Tags oder manuell – inkl. Gradle- und Bun-Cache.)*

### Direkt auf Android updaten (ohne Neuinstallation)

Android erlaubt ein direktes Drüberinstallieren nur, wenn jede neue APK mit **demselben Schlüssel** signiert ist und eine höhere **Versionsnummer (`versionCode`)** hat. Der Workflow erhöht `versionCode` automatisch über die Build-Nummer (`github.run_number`).

Damit deine Signatur dauerhaft identisch bleibt, richte einmalig einen eigenen Keystore ein:

1. Keystore lokal erzeugen (Datei sicher aufbewahren und **niemals** in Git einchecken):
   ```bash
   keytool -genkeypair -v -keystore fokusmail-release.jks \
     -alias fokusmail -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Base64-Wert erzeugen:
   - **macOS / Linux:** `base64 -i fokusmail-release.jks | tr -d '\n'`
   - **Windows PowerShell:** `[Convert]::ToBase64String([IO.File]::ReadAllBytes("fokusmail-release.jks"))`
3. In GitHub unter **Settings → Secrets and variables → Actions → Repository secrets** (nicht *Environment secrets*) diese Secrets anlegen:
   - `ANDROID_KEYSTORE_BASE64` (der Base64-String)
   - `ANDROID_KEYSTORE_PASSWORD` (Keystore-Passwort)
   - `ANDROID_KEY_ALIAS` (z. B. `fokusmail`)
   - `ANDROID_KEY_PASSWORD` *(optional – falls leer, wird automatisch `ANDROID_KEYSTORE_PASSWORD` genutzt)*

Ab dem nächsten Build erzeugt GitHub automatisch eine **signierte und geprüfte Release-APK**. Nach der einmaligen Umstellung von einer alten Debug-APK lassen sich alle künftigen Updates direkt über die bestehende App installieren – Konten, Mails und Einstellungen bleiben erhalten.

---

## Option 2: Lokal mit Android Studio bauen

1. Projekt herunterladen/klonen und einmalig ausführen:
   ```bash
   npm install
   npm run android:sync
   ```
2. Android-Projekt öffnen:
   ```bash
   npm run android:open
   ```
3. In Android Studio im Menü:
   **Build → Build Bundle(s) / APK(s) → Build APK(s)**
4. Die fertige APK liegt unter:
   `android/app/build/outputs/apk/debug/app-debug.apk`

---

## Natives IMAP / SMTP & Hintergrund-Sync auf Android

FokusMail enthält eine vollständige native Java-Implementierung unter `android/app/src/main/java/de/fokusmail/mail/`:

- **`FokusMailNativePlugin.java`**: Direkte SSL/TLS-Verbindungen zu IMAP (Port 993) und SMTP (Ports 465/587) für Gmail, Outlook, GMX, WEB.DE, iCloud, Posteo, T-Online, Yahoo und eigene Mailserver – ganz ohne externes Relay.
- **`FokusMailSyncJobService.java` & `MailPreview.java`**: Periodischer Hintergrund-Abruf neuer E-Mails mit bereinigten Benachrichtigungsvorschauen.
- **`FokusMailNotificationActionReceiver.java`**: Direktaktionen (*Gelesen*, *Archivieren*, *Löschen*) direkt aus der Benachrichtigung (`exported="false"`).
- **`MainActivity.java`**: Edge-to-Edge-Systemleisten, `mailto:`-/Teilen-Intents, biometrische Geräte-Entsperrung sowie Android-Zurück-Stapel mit Schließen-Bestätigung.

Weitere Details findest du in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) und [`docs/API.md`](docs/API.md).

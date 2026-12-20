# FokusMail als eigenständige Android-APK bauen

Dieses Projekt enthält jetzt ein vollständiges, eigenständiges **Capacitor Android-Projekt** im Ordner `android/` (`appId: de.fokuspost.mail`). Die gesamte App läuft komplett offline im Paket – sie lädt **keine** externe Webseite nach.

Nativ integriert:
- **Echte Android-Benachrichtigungen** über `@capacitor/local-notifications` (inkl. `POST_NOTIFICATIONS` für Android 13+)
- **Dynamische Statusleiste** über `@capacitor/status-bar` (passt sich automatisch an Hell-/Dunkelmodus an)
- **Eigenes FokusMail-App-Icon** & Benachrichtigungs-Symbol (`ic_stat_fokuspost`)

---

## Option 1: Automatisch als APK über GitHub bauen (ohne Android Studio)

1. Synchronisiere dieses Projekt über den **GitHub-Button** in AI Studio in dein GitHub-Repository.
2. Öffne auf GitHub den Reiter **Actions** → **Android APK bauen**.
3. Nach ca. 2 Minuten kannst du unten unter **Artifacts** die fertige Datei **`FokusMail-Android-APK`** herunterladen, entpacken und auf deinem Android-Smartphone installieren.

*(Der Workflow startet bei jedem Push automatisch oder manuell per Klick auf „Run workflow“.)*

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

## Hinweis zu IMAP / SMTP auf Android

WebViews und lokale Demo-Konten arbeiten offline und speichern Kontoprofile sowie Sortierregeln direkt auf dem Gerät. Für echten Live-Abruf von Gmail, Outlook, GMX, WEB.DE, iCloud & IMAP wird ein kleiner Relay-Backend-Dienst oder ein natives Capacitor-IMAP-Plugin angebunden.

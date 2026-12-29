## Über das Projekt und seine Entstehung

FokusMail ist ein persönliches **KI-gestütztes Experiment und Testprojekt**. Ich habe die Anwendung mit umfangreicher Unterstützung durch KI entwickelt. Ich selbst kenne mich nur wenig mit Programmierung aus und bin kein professioneller Softwareentwickler. Die KI hat einen großen Teil der technischen Umsetzung, Code-Erstellung und Dokumentation unterstützt.

Ich veröffentliche das Projekt bewusst offen, um zu zeigen, was mit KI-Unterstützung entstehen kann, und um dabei zu lernen. Die Veröffentlichung ist **keine Behauptung, dass jede Funktion vollständig, fehlerfrei oder professionell geprüft ist**. Auch vorhandene automatisierte Tests decken nicht alle realen Einsatzfälle ab. Insbesondere sicherheitskritische Funktionen, Mail-Synchronisation und Datenwiederherstellung müssen weiter praktisch geprüft werden.

**Bitte zunächst nur mit Testkonten und entbehrlichen Daten ausprobieren.** Verwende FokusMail nicht als alleinigen Zugriff auf wichtige Postfächer und erstelle unabhängige Backups. Sicherheits- und Datenschutzangaben beschreiben den beabsichtigten Implementierungsstand und sind keine unabhängige Sicherheitszertifizierung.


# FokusMail

**FokusMail** ist eine moderne E-Mail-Anwendung im Material-You-Design. Sie läuft aus **derselben Codebasis** als:

- **Web-App & PWA** (mit lokalem Express-Backend `server.ts` für echte IMAP-/SMTP-Verbindungen über TLS)
- **Eigenständige Android-APK** (Capacitor 7 mit nativem Java-IMAP/SMTP-Plugin, Hintergrund-Sync, Benachrichtigungs-Aktionen und biometrischer Entsperrung)
- **Linux-Desktop-App** (Electron `.AppImage` und `.deb` mit gebündeltem Loopback-Backend, Tray-Icon und Schlüsselbund-Integration über `libsecret`)



## Kernfunktionen

- **Intelligente Sortierung:** Automatische Trennung in *Relevant* und *Sonstiges* sowie smarte Kategorien (*Priorität*, *Newsletter*, *Benachrichtigungen*, *Bestellungen*, *Termine*), lernende Absender-Profile und frei konfigurierbare Regeln inkl. geprüfter Regex-Vorlagen.
- **Echte IMAP-/SMTP-Anbindung:** SSL/TLS (Port 993) bzw. STARTTLS/SMTPS (Ports 465/587), RFC-6154-Ordnererkennung, modifiziertes UTF-7, Unterordner, Keyword-Synchronisation (FokusMail & Thunderbird) sowie optionale Server-Ordnersortierung.
- **Sicherheit & Datenschutz:** Lokale AES-256-GCM-Verschlüsselung (`fokusmail_vault` mit nicht exportierbarem IndexedDB-Schlüssel), Phishing- und Link-Analyse, sandgeboxte HTML-Mail-Darstellung (`iframe` + DOMPurify), Schutz vor ReDoS, CRLF-Injection und SSRF sowie optionale App-Sperre (PIN / Biometrie).
- **Komfort & Produktivität:** Konversations-Threading, verzögertes Senden (*Undo Send*), Offline-Ausgangskorb, Anhänge bis 10 MB/Datei (15 MB gesamt), Signaturen, Aliase, Vorlagen, Abwesenheitsnotiz, ICS-Kalendervorschau mit RSVP, `.eml`-Export, Snooze, Nachfass-Erinnerungen und verschlüsselte Backups.
- **Plattform-Integration:** Android-Zurück-Stapel (`backStack.ts`) mit Bestätigung vor dem Schließen, Ruhezeiten für Benachrichtigungen, Tastenkürzel, Mehrfachauswahl & Verschieben-Dialog sowie 5 Farbpaletten inkl. Dunkelmodus.

---

## Schnellstart (Web / Entwicklung)

```bash
npm install
npm run dev
```

Die App ist anschließend unter `http://localhost:3000` erreichbar. Beim Start bindet `server.ts` das Vite-Dev-Middleware (oder im Produktionsmodus das gebaute `dist/`-Verzeichnis) und stellt die `/api/*`-Endpunkte bereit.

### Wichtige npm-Skripte

| Befehl | Beschreibung |
| :--- | :--- |
| `npm run dev` | Startet `server.ts` per `tsx` inkl. Vite-Dev-Server auf Port `3000` |
| `npm run build` | Erstellt das Produktions-Frontend (inkl. PWA-Service-Worker) unter `dist/` |
| `npm start` | Startet das Produktions-Backend (`node server.ts`) |
| `npm run lint` | TypeScript-Typprüfung (`tsc --noEmit`) |
| `npm test` | Führt alle Unit-Tests mit Vitest aus |
| `npm run test:coverage` | Führt Unit-Tests inkl. V8-Abdeckungsbericht aus |
| `npm run android:sync` | Baut `dist/` und synchronisiert nach `android/` (`npx cap sync android`) |
| `npm run android:open` | Öffnet das Android-Projekt in Android Studio |
| `npm run desktop:server` | Bündelt `server.ts` mit esbuild nach `dist-electron/server.mjs` |
| `npm run desktop:build` | Baut Frontend (`dist/`) und Desktop-Backend (`dist-electron/server.mjs`) |

---

## Projektstruktur

```text
.
├── server.ts                       # Express-5-Backend mit TLS-IMAP/SMTP-Protokollclients & SSRF-Schutz
├── electron/                       # Linux-Desktop-Wrapper (Electron)
│   ├── main.cjs                    # Hauptprozess, Loopback-Serverstart, IPC, Tray, Menü
│   ├── preload.cjs                 # Restriktive contextBridge-API (window.fokusMailDesktop)
│   └── security.cjs                # URL-, Origin-, Berechtigungs- & Nutzlast-Validierung
├── android/app/src/main/java/de/fokusmail/mail/
│   ├── MainActivity.java           # Capacitor-Activity, Edge-to-Edge-Bars, Back-Bestätigung, Intents
│   ├── FokusMailNativePlugin.java  # 19 @PluginMethod-Endpunkte (IMAP/SMTP, Keystore/Biometrie, Sync)
│   ├── FokusMailSyncJobService.java # Periodischer Hintergrund-Abruf & native Benachrichtigungen
│   ├── FokusMailNotificationActionReceiver.java # Direktaktionen (Gelesen/Archivieren/Löschen)
│   └── MailPreview.java            # RFC-2047-, Base64-, HTML- & Markdown-Bereinigung für Vorschauen
├── src/
│   ├── main.tsx                    # React-Einstiegspunkt & PWA-Service-Worker-Registrierung
│   ├── App.tsx                     # Zentraler Anwendungszustand, Navigation, Sync-Orchestrierung
│   ├── types/mail.ts               # Gemeinsame Domain-Typen für Konten, Mails, Regeln & Einstellungen
│   ├── hooks/                      # React-Hooks (Back-Layer, Online-Status, PWA-Install)
│   ├── lib/                        # Reine Geschäftslogik, Protokolle, Sicherheit & Persistence (31 Module)
│   │   └── __tests__/              # 32 Vitest-Testdateien
│   └── components/                 # 18 UI-Komponenten (Material You)
├── docs/
│   ├── ARCHITECTURE.md             # Schichtenmodell, Sync-Logik, Render-Sandbox & Datenflüsse
│   ├── API.md                      # HTTP-API, Capacitor-Plugin & Electron-IPC-Referenz
│   ├── SECURITY.md                 # Sicherheitskonzept, Kryptografie & Härtungsmaßnahmen
│   └── MODULES.md                  # Vollständiges kommentiertes Modulverzeichnis
├── .github/workflows/
│   ├── build-apk.yml               # GitHub Actions: Android-APK bauen & veröffentlichen
│   ├── build-linux.yml             # GitHub Actions: Alle Linux-Installer bauen & releasen
│   ├── linux-package.yml           # Wiederverwendbarer Linux-Packaging-Workflow
│   ├── build-linux-appimage.yml    # Manueller Release-Workflow: AppImage
│   ├── build-linux-deb.yml         # Manueller Release-Workflow: Debian/Ubuntu (.deb)
│   ├── build-linux-rpm.yml         # Manueller Release-Workflow: Fedora/openSUSE (.rpm)
│   ├── build-linux-pacman.yml      # Manueller Release-Workflow: Arch/Manjaro (.pacman)
│   └── tests.yml                   # GitHub Actions: Typprüfung & Vitest-Abdeckung
├── README_ANDROID.md               # Build- & Signieranleitung für Android
├── README_LINUX.md                 # Build- & Installationsanleitung für Linux
├── LICENSE                         # Projektlizenz (AGPL-3.0-only)
└── THIRD_PARTY_NOTICES.md          # Drittanbieter-Lizenzen (Schriften, Pakete) & Markenhinweis
```

---

## Weiterführende Dokumentation

- **[Architekturhandbuch (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md)** – Zusammenspiel von UI, Logikmodulen, Plattform-Adaptern, Baseline-Sync, Sortierpipeline und HTML-Sandbox.
- **[API-Referenz (`docs/API.md`)](docs/API.md)** – Alle HTTP-Routen von `server.ts`, sämtliche `FokusMailNativePlugin`-Methoden und die Electron-IPC-Schnittstelle.
- **[Sicherheitsdokumentation (`docs/SECURITY.md`)](docs/SECURITY.md)** – Bedrohungsmodell, Kryptografie, Validierungen und Plattform-Härtung.
- **[Modulverzeichnis (`docs/MODULES.md`)](docs/MODULES.md)** – Kurzbeschreibung jeder einzelnen Quell- und Testdatei.
- **[Projektentstehung & KI-Unterstützung (`docs/PROJECT_ORIGIN.md`)](docs/PROJECT_ORIGIN.md)** – Transparenz zur Entstehung, zum experimentellen Charakter und zu den Grenzen der Verifikation.
- **[Drittanbieter-Lizenzen & Hinweise (`THIRD_PARTY_NOTICES.md`)](THIRD_PARTY_NOTICES.md)** – Übersicht der eingebundenen Schriften (lokal gebündelt, SIL OFL 1.1, ohne Google-Fonts-CDN), Paketlizenzen und Markenhinweise.
- **[Android-Build (`README_ANDROID.md`)](README_ANDROID.md)** & **[Linux-Build (`README_LINUX.md`)](README_LINUX.md)** – Packaging- und Installationshinweise.

---

## Umgebungsvariablen

Eine Vorlage befindet sich in `.env.example`.

| Variable | Zweck |
| :--- | :--- |
| `PORT` | HTTP-Port für `server.ts` (Standard: `3000`, im Desktop-Modus `0` für zufälligen freien Port) |
| `HOST` | Bind-Adresse (Standard: `0.0.0.0`, im Desktop-Modus zwingend `127.0.0.1`) |
| `NODE_ENV` | `production` aktiviert Auslieferung des gebauten `dist/`-Verzeichnisses |
| `FOKUSMAIL_DESKTOP_TOKEN` | Optionales Sitzungs-Token für den geschützten lokalen Desktop-Modus |
| `DISABLE_HMR` | Steuert Vite-HMR/File-Watching in `vite.config.ts` |
| `GEMINI_API_KEY` / `APP_URL` | Umgebungsvorlagen der Laufzeitumgebung (werden vom E-Mail-Kern nicht für KI-Aufrufe genutzt) |

---

## Tests & CI/CD

- **Tests lokal ausführen:** `npm run lint && npm test`
- **Coverage:** `npm run test:coverage` (prüft gezielt die in `vitest.config.ts` hinterlegten Kernmodule in `src/lib/`).
- **Automatisierung:** `.github/workflows/tests-github-hosted.yml` ist der kanonische Workflow für Typprüfung, Unit-Tests/Coverage und Produktionsbuild. `.github/workflows/android-native-check.yml` prüft separat den Android-Native-Build. Die Release-Builds für **Android-APK** (`build-apk.yml`) und **Linux-Installer** (`build-linux.yml`) laufen nur bei einem Versions-Tag (`v*`) oder manuell über **Actions → Run workflow**.
- GitHub Actions kann abhängig von Repository-Sichtbarkeit, Runner-Typ und Kontoeinstellungen unterschiedlichen Nutzungs- und Minutenregeln unterliegen. Die Umstellung auf ein öffentliches Repository ist kein Ersatz dafür, die aktuellen Kontingent- und Abrechnungsbedingungen im GitHub-Konto zu prüfen.

## Lizenz, Datenschutz & Rechtliches

FokusMail steht unter der **[GNU Affero General Public License v3.0](LICENSE)** (`SPDX: AGPL-3.0-only`, Copyright © 2026 Adrian Wilde). Die App ist damit echte Open-Source-Software; wer veränderte Versionen weitergibt oder als Netzwerk-/Webdienst anbietet, muss den zugehörigen Quellcode ebenfalls unter der AGPL-3.0 offenlegen. Der Rechteinhaber behält sich darüber hinaus die Vergabe separater kommerzieller Lizenzen vor (Dual-Licensing).

Alle verwendeten Schriften (`DM Sans`, `Plus Jakarta Sans`, `JetBrains Mono`) sind lokal über `@fontsource/*` im Build gebündelt – es erfolgen keine Anfragen an Google Fonts oder andere Schrift-CDNs. Lizenzdetails zu Drittanbietern sowie ein Markenhinweis zu den vorkonfigurierten E-Mail-Anbietern stehen in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

# Vollständiges Modulverzeichnis – FokusMail

Dieses Dokument bietet eine kompakte Landkarte über sämtliche Quell- und Testdateien der Codebasis.

---

## Root & Laufzeitumgebung

| Datei | Verantwortung |
| :--- | :--- |
| `server.ts` | Express-5-Backend mit TLS-IMAP/SMTP-Protokollclients, MIME-Aufbau, SSRF-/Rate-Limit-Schutz und Auslieferung von `dist/` (bzw. Vite-Middleware im Dev-Modus). Exportiert `startServer()` für den Electron-Wrapper. |
| `vite.config.ts` | Vite-8-Konfiguration mit React, Tailwind CSS v4, `vite-plugin-pwa` (Workbox-Caching, Web-Manifest) und Asset-Kopier-Hook. |
| `vitest.config.ts` | Vitest-Konfiguration (`node`-Umgebung) inkl. gezielter V8-Coverage-Liste für `src/lib/`. |
| `capacitor.config.json` | Capacitor-7-Konfiguration (`de.fokusmail.mail`, HTTPS-Scheme, kein Cleartext/Mixed Content, Icon-/Statusleisten-Defaults). |
| `electron-builder.yml` | Packaging-Konfiguration für Linux-Installer (`.AppImage`, `.deb`, `.rpm`, `.pacman` für `x64` und `arm64`, inkl. `mailto:`-Zuordnung und `libsecret`-Abhängigkeiten). |
| `metadata.json` | App-Metadaten (Name, Beschreibung, Fähigkeiten). |
| `index.html` | HTML-Einstiegspunkt mit Titel, Meta-Tags und PWA-/Icon-Links. |

---

## Electron (`electron/`)

| Datei | Verantwortung |
| :--- | :--- |
| `electron/main.cjs` | Startet das lokale Loopback-Backend (`127.0.0.1`), sichert Chromium-Session und Header-Token, registriert IPC-Handler, Tray-Icon, deutsches Anwendungsmenü und Einzelinstanz-Sperre. |
| `electron/preload.cjs` | Exponiert eine unveränderbare, minimale Brücke (`window.fokusMailDesktop`) über `contextBridge`. |
| `electron/security.cjs` | Reine Validierungshelfer für externe URLs, lokale Origins, API-Token-Routing, Berechtigungen, Notification-Texte und `safeStorage`-Nutzlasten. |

---

## Android (`android/app/src/main/java/de/fokusmail/mail/`)

| Datei | Verantwortung |
| :--- | :--- |
| `MainActivity.java` | Capacitor-`BridgeActivity`: registriert `FokusMailNativePlugin`, steuert Edge-to-Edge-Systemleisten, leitet Androids `OnBackPressedDispatcher` an `window.__fokusMailHandleBack()` weiter (inkl. 2-Sekunden-Bestätigung zum Beenden) und verarbeitet `mailto:`-/Share-Intents. |
| `FokusMailNativePlugin.java` | Zentrales natives Plugin mit 19 `@PluginMethod`-Endpunkten: direkte TLS-IMAP/SMTP-Kommunikation, Ordnerverwaltung, Batch-Aktionen, Flag-Sync, serverseitige Suche, Hintergrund-Sync-Konfiguration, Intent-Übergabe, Berechtigungsdialoge und Geräte-Entsperrung. |
| `FokusMailSyncJobService.java` | Android-`JobService` für periodischen Hintergrund-Abruf neuer E-Mails über TLS-IMAP; erzeugt gebündelte native Benachrichtigungen mit `Gelesen`-, `Archivieren`- und `Löschen`-Aktionen. |
| `FokusMailNotificationActionReceiver.java` | Interner `BroadcastReceiver` (`exported="false"`), der Tipp-Aktionen direkt in einer Benachrichtigung im Hintergrund per IMAP auf dem Mailserver ausführt. |
| `MailPreview.java` | Bereinigt rohe Mail-Header und -Körper für Benachrichtigungen: RFC-2047-Wortdekodierung (inkl. korrektem Base64-Padding & zusammenhängendem UTF-8), Quoted-Printable, HTML-Stripping auch innerhalb von `text/plain`, Entity-Dekodierung sowie Entfernung von Markdown-Links/URLs. |

---

## Frontend-Einstieg & Typen (`src/`)

| Datei | Verantwortung |
| :--- | :--- |
| `src/main.tsx` | Mountet `<App />` und registriert den PWA-Service-Worker nur außerhalb nativer Capacitor-Plattformen. |
| `src/App.tsx` | Zentraler Orchestrator der gesamten Oberfläche: Zustandshaltung, verschlüsseltes Laden/Speichern, Auto-Sync, Offline-Ausgangskorb, Tastenkürzel, Mehrfachauswahl, Navigation und Modals. |
| `src/index.css` | Globales Tailwind-v4-Stylesheet inkl. Material-You-Farbpaletten (`ocean`, `sage`, `amber`, `plum`, `teal`) und Hell-/Dunkelmodus-Tokens. |
| `src/types/mail.ts` | Zentrale TypeScript-Definitionen (`MailMessage`, `MailAccount`, `SyncMailbox`, `SortingRule`, `SenderProfile`, `AppSettings`, `SmartCategory`, `SmartViewId`, `ToastNotice` u. v. m.). |

---

## React-Hooks (`src/hooks/`)

| Datei | Verantwortung |
| :--- | :--- |
| `useBackLayer.ts` | Registriert offene Overlays/Ansichten im globalen `backStack`, solange `open === true`. |
| `useOnlineStatus.ts` | Überwacht `navigator.onLine` sowie Browser-`online`/`offline`-Events. |
| `usePWAInstall.ts` | Fängt `beforeinstallprompt` ab und stellt einen sauberen Installations-Trigger für PWAs bereit. |

---

## Kernbibliotheken (`src/lib/`)

| Modul | Verantwortung |
| :--- | :--- |
| `appLock.ts` | PIN-Formatprüfung (4–8 Ziffern), `PBKDF2-SHA256`-Hashing (`120.000` Iterationen), zeitkonstante Verifikation und Auto-Lock-Zeitsteuerung. |
| `backStack.ts` | Zentraler LIFO-Stapel für Android-Zurück-Geste und Browser-History inkl. nativer `setCanGoBack`-Meldung. |
| `bulkActions.ts` | Reine Zustandsoperationen für Mehrfachauswahl (Archiv, Löschen, Lesen, Stern, Verschieben, Undo). |
| `categorizer.ts` | Klassifizierungs-Engine (Regeln → Absenderprofil → Heuristik) für `SmartCategory` und *Relevant*/*Sonstiges*. |
| `desktop.ts` | Typsicherer Wrapper um `window.fokusMailDesktop` mit Web-Fallbacks. |
| `filterViews.ts` | Migration und Filterung sichtbarer Smart-Views (`simplifyStoredViews`, `viewsWithContent`). |
| `format.ts` | Datums-/Zeitformatierung, Datumsgruppen, Avatar-Initialen und deterministische Farbwerte. |
| `htmlMailRenderer.ts` | Sichere HTML-Mail-Aufbereitung mit DOMPurify, Tracking-Schutz, Dunkelmodus-Abgleich und `fluid`/`fit`-Skalierung. |
| `icsParser.ts` | Parser für `text/calendar` (`.ics`-Termine), Zeitfenster-Formatierung, RSVP-Antworten und Base64-UTF-8-Helfer. |
| `imapActions.ts` | Gemeinsame Validierung und IMAP-Kommandoerzeugung für Actions, UID-Listen, Suchbegriffe, Anhänge und Keywords (genutzt von `server.ts` und Frontend). |
| `imapClient.ts` | Einheitlicher Mail-Transportadapter (Android-Plugin vs. HTTP-Backend) inkl. vollständigem MIME-/Header-/Zeichensatz-Parser. |
| `imapList.ts` | Parser für IMAP-`LIST`-Antwortzeilen (Attributes, Delimiter, Pfad). |
| `intelligence.ts` | Lokale Phishing-, Link- und Anhang-Risikoanalyse ohne externe Serveraufrufe. |
| `learnedFilters.ts` | Leitet aus Nutzeraktionen dauerhafte Absender-Regeln ab und zählt verschobene Nachrichten. |
| `learning.ts` | Pflege von `SenderProfile`, Lernvorschläge, Regelkonflikt-Erkennung und Nachfass-Hinweise. |
| `mailboxes.ts` | Modifiziertes UTF-7-Decoding, RFC-6154-Rollen-Erkennung, Ordner-Hierarchiesortierung und Navigationsauswahl. |
| `mailCompose.ts` | Antwort-/Weiterleitungs-Entwürfe, `Reply-All`-CC-Berechnung, Anhang-Dateinamen-Sanitisierung und Byte-Labels. |
| `mailFeatures.ts` | Signaturen, Abwesenheitsnotiz (inkl. Schleifenschutz), fehlende-Anhang-Warnung, Standard-Vorlagen und Empfänger-Parsing. |
| `mailListView.ts` | Listendichte (`compact`/`balanced`/`comfortable`) und Vorschauzeilen-Auflösung. |
| `mailStandards.ts` | `List-Unsubscribe`-Parsing, RFC-5322-Threading (`Message-ID`/`References`), PGP-Statuserkennung, `.eml`-Export, HTML-zu-Text und `mailto:`-Parsing. |
| `notifications.ts` | Berechtigungsstatus (Web/Native), Ruhezeiten, Kategorie-Filterung, Auswahl und Auslieferung von Push-Benachrichtigungen. |
| `outbox.ts` | Offline-Ausgangskorb & geplantes Senden inkl. Erkennung temporärer Sendefehler. |
| `permissions.ts` | Plattformübergreifende Abfrage und Öffnung von Benachrichtigungs- und Akku-Einstellungen. |
| `providers.ts` | Vordefinierte Serverprofile (Gmail, Outlook, iCloud, GMX, WEB.DE, Yahoo, T-Online, Posteo, Custom) inkl. Auto-Erkennung. |
| `ruleRegex.ts` | Sicheres Regex-Kompilieren mit ReDoS-Schutz, Wildcard-Konverter, Live-Tester und kuratierter Vorlagen-Bibliothek. |
| `sampleData.ts` | Standard-Einstellungen, Default-Ansichten und Demo-Daten für das Ausprobieren ohne eigenes Konto. |
| `secureStorage.ts` | AES-256-GCM-Verschlüsselung (`fokusmail_vault`), HTML-Batch-Speicher, Altbestands-Migration und verschlüsselte Backups. |
| `security.ts` | Clientseitige Validierung von E-Mail-Adressen, Mail-Hosts, sicheren Ports, Steuerzeichen und Zugangsdaten. |
| `serverFolders.ts` | Abbildung von Regel-Zielordnern je Konto, eigene Ordneroptionen und UTF-7-Encoding beim Anlegen. |
| `serverSorting.ts` | IMAP-Keyword-Modi (FokusMail / Thunderbird), Flag-Parsing und Zielordner-Logik für *Sonstiges*. |
| `serverSync.ts` | Persistierte Baseline-Synchronisation (`planServerSync`, `applyBatchResults`, `reconcileServerFlags`). |
| `threads.ts` | Normalisierung von Betreffs und Gruppierung zusammengehöriger Nachrichten zu Konversationen. |

---

## UI-Komponenten (`src/components/`)

| Komponente | Verantwortung |
| :--- | :--- |
| `AccountServerSortingSettings.tsx` | Konfigurationsbereich für IMAP-Keywords und serverseitiges Verschieben von *Sonstiges*. |
| `AccountSignatureSettings.tsx` | Editor für Kontosignatur und Abwesenheitsnotiz (Zeitraum, Betreff, Text). |
| `AccountsView.tsx` | Kontoverwaltung, Anbieter-Auto-Erkennung, Live-IMAP/SMTP-Test, Ordner-, Signatur- und Sortiereinstellungen. |
| `AppLockOverlay.tsx` | Vollbild-Sperrbildschirm mit PIN-Tastenfeld und optionaler nativer Biometrie-Entsperrung. |
| `Avatar.tsx` | Kreisrundes Initialen-Avatar-Badge mit deterministischem Farbton. |
| `ComposeModal.tsx` | Editor zum Verfassen, Antworten und Weiterleiten inkl. Formatierung, Anhängen, Vorlagen, Alias-Wahl, Entwurfsspeicherung und Sende-Verzögerung. |
| `ContactAutocompleteInput.tsx` | Eingabefeld mit Kontaktvorschlägen aus bisherigen Korrespondenzen. |
| `KeyboardShortcutsModal.tsx` | Übersicht aller Tastenkürzel für Navigation und Mail-Aktionen. |
| `MailRow.tsx` | Nachrichten-Zeile mit Swipe-Gesten, Mehrfachauswahl, Statusmarkierungen und übersichtlichem Kontextmenü. |
| `MailboxSettings.tsx` | Auswahl, Rolle und Sync-Tiefe der IMAP-Ordner eines Kontos inkl. Neu-Anlegen. |
| `MoveToFolderModal.tsx` | Modal zum Verschieben einer oder mehrerer Nachrichten in System- oder eigene IMAP-Ordner. |
| `NewFolderForm.tsx` | Kompaktes Formular zum Anlegen neuer IMAP-Ordner mit UTF-7-Prüfung. |
| `OfflineIndicator.tsx` | Dezenter Hinweisbalken bei fehlender Internetverbindung. |
| `PWAInstallButton.tsx` | Plattformabhängiger Installations-Dialog/Button für Web/iOS-PWA. |
| `PermissionsModal.tsx` | Geführter Berechtigungs-Assistent für Benachrichtigungen und Android-Akku-Optimierung. |
| `ReadingPane.tsx` | Leseansicht mit Konversationsverlauf, sandgeboxtem HTML-Viewer (`fluid`/`fit`), Bild-Freigabe, Phishing-Warnungen, ICS-Kalenderkarte, Anhängen, List-Unsubscribe und Direktaktionen. |
| `RulesView.tsx` | Verwaltung intelligenter Regeln, Bedingungen, Regex-Vorlagen, Live-Tester, Konflikt-Warnungen und Lernvorschläge. |
| `SettingsView.tsx` | App-Einstellungen: Design/Farbpalette, Dichte, Swipe-Aktionen, Benachrichtigungen & Ruhezeiten, App-Sperre, Vorlagen, Backup-Export/-Import und Datenlöschung. |

---

## Testsuite (`src/lib/__tests__/`)

Die 32 Testdateien decken alle oben genannten `src/lib/`-Module ab (inkl. `auditFixes.test.ts` für sicherheitskritische Regressionstests, `htmlMailRenderer.test.ts`, `imapClient.test.ts`, `intelligence.test.ts`, `mailboxes.test.ts`, `serverSync.test.ts`, `ruleRegex.test.ts` u. a.). Ausführung: `npm test` bzw. `npm run test:coverage`.

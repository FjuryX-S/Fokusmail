# FokusMail – Codebase-Map

> Stand: 28.12.2026 · Audit-Branch: `docs/project-roadmap-audit` (Ausgangsinventar von `main`)
>
> Inventar aus dem Git-Tree. Die Beschreibung ordnet Dateien nach Verantwortung; sie ist kein Beleg dafür, dass jede dokumentierte Funktion zur Laufzeit vollständig funktioniert.

## Projekt in Kürze

FokusMail ist eine React-/TypeScript-Mailanwendung mit drei Laufzeitumgebungen:

- **Web/PWA:** React/Vite-Frontend, Express-Backend und IMAP-/SMTP-Verbindungen über Node-TLS.
- **Android:** Capacitor 7 mit nativer Java-Implementierung für Mailtransport, Hintergrund-Sync und Benachrichtigungsaktionen.
- **Linux Desktop:** Electron-Wrapper mit lokal gebündeltem Backend, IPC-Bridge, Tray und Schlüsselbund-Integration.

## Inventar (Git-Tree)

| Bereich | Anzahl / Umfang |
| --- | ---: |
| Versionierte Dateien insgesamt | 227 |
| Dateien unter `src/` | 89 |
| UI-Komponenten unter `src/components/` | 18 |
| Module unter `src/lib/` (ohne Tests) | 32 |
| Vitest-Testdateien unter `src/lib/__tests__/` | 32 |

Die Zahlen beziehen sich auf den untersuchten Tree von `main`; generierte und native Android-Dateien sind darin enthalten.

## Architekturüberblick

```text
React UI (src/App.tsx, components/, hooks/)
                |
                v
Domänenlogik (src/lib/, src/types/mail.ts)
                |
       +--------+---------+
       |                  |
       v                  v
Web/Linux HTTP        Android Capacitor Bridge
src/lib/imapClient    FokusMailNativePlugin.java
       |                  |
       v                  v
server.ts / Express   Java TLS IMAP/SMTP
       |
       +--> Electron main/preload/security (Linux Desktop)
```

## Verzeichnisse und zentrale Dateien

### Root und Build

| Pfad | Verantwortung |
| --- | --- |
| `package.json` | Abhängigkeiten und Skripte für Dev, Build, Typprüfung, Tests, Android-Sync und Desktop-Build. Der aktuelle Paketname `react-example` und die Version `0.0.0` sind Platzhalter-Kandidaten. |
| `server.ts` | Express-5-Backend, API-Routen, IMAP-/SMTP-Transport und Web-Auslieferung. |
| `vite.config.ts` | Vite-, React-, Tailwind- und PWA-Konfiguration. |
| `vitest.config.ts` | Vitest- und V8-Coverage-Konfiguration. |
| `capacitor.config.json` | Capacitor-App-ID und Android-/WebView-Konfiguration. |
| `electron-builder.yml` | Linux-Paketierung für Electron. |
| `.env.example` | Umgebungsvariablen-Vorlage; aktuell mit AI-Studio-Kommentaren versehen, die für den Mail-Kern nicht zentral erscheinen und auf Zweck/Relevanz geprüft werden sollten. |

### Frontend

| Pfad | Verantwortung |
| --- | --- |
| `src/main.tsx` | React-Einstiegspunkt und PWA-Service-Worker-Registrierung. |
| `src/App.tsx` | Zentraler UI-/Anwendungszustand, Navigation und Sync-Orchestrierung. |
| `src/components/` | 18 UI-Komponenten; Darstellung und Interaktion der Mailfunktionen. |
| `src/hooks/` | Wiederverwendbare React-Hooks, u. a. Online-Status, Back-Navigation und PWA-Installation. |
| `src/types/mail.ts` | Gemeinsame Domain-Typen für Konten, Nachrichten, Regeln und Einstellungen. |

### Domänenlogik und Transport – `src/lib/`

| Modul | Verantwortung |
| --- | --- |
| `imapClient.ts` | Einheitliche Client-API; MIME-/Header-Verarbeitung und Auswahl des Plattform-Transportwegs. |
| `imapActions.ts`, `imapList.ts` | IMAP-Aktionen, Listen-Antworten und Protokollhilfen. |
| `mailboxes.ts`, `serverFolders.ts` | Ordnerrollen, IMAP UTF-7 und Ordneroperationen. |
| `serverSync.ts` | Baseline-basierte Planung und Übernahme von Server-Sync-Aktionen. |
| `serverSorting.ts`, `categorizer.ts`, `learning.ts`, `learnedFilters.ts`, `ruleRegex.ts` | Sortierung, Kategorien, lernende Absenderprofile und benutzerdefinierte Regeln. |
| `mailCompose.ts`, `mailFeatures.ts`, `outbox.ts`, `threads.ts` | Verfassen, Mailfunktionen, Ausgangskorb und Konversations-Threading. |
| `htmlMailRenderer.ts`, `intelligence.ts`, `security.ts` | HTML-Mail-Aufbereitung, Link-/Phishinganalyse und Sicherheitsvalidierungen. |
| `secureStorage.ts`, `permissions.ts`, `providers.ts` | Verschlüsselter lokaler Speicher, Berechtigungen und Provider-Defaults. |
| `notifications.ts`, `desktop.ts`, `backStack.ts` | Benachrichtigungen, Electron-Bridge und Zurück-Navigation. |
| weitere Module | Formatierung, ICS-Parsing, Filteransichten, Listenansichten, Bulk-Aktionen und Standards. |

### Plattformadapter

| Pfad | Verantwortung |
| --- | --- |
| `android/app/src/main/java/de/fokusmail/mail/FokusMailNativePlugin.java` | Native Android-IMAP-/SMTP-Methoden, Storage-/Biometrie- und Sync-Brücke. |
| `FokusMailSyncJobService.java` | Periodischer Android-Hintergrundabruf. |
| `FokusMailNotificationActionReceiver.java` | Native Aktionen aus Benachrichtigungen. |
| `MailPreview.java` | Native Vorschau-Aufbereitung für Benachrichtigungen. |
| `MainActivity.java` | Capacitor-Activity, Intents und Zurück-Verhalten. |
| `electron/main.cjs` | Electron-Hauptprozess, Fenster, lokaler Server und Tray. |
| `electron/preload.cjs` | Begrenzte IPC-API für das Frontend. |
| `electron/security.cjs` | Origin-, URL- und Payload-Validierung für Desktop-IPC. |

### Tests und CI

- `src/lib/__tests__/`: 32 Testdateien für Sync, IMAP, MIME, Storage, Security, UI-Hilfslogik und Plattformadapter.
- `.github/workflows/tests.yml`: Typprüfung und Vitest-Coverage auf einem `self-hosted` Runner.
- `vitest.config.ts`: Coverage-Include-Liste mit 26 explizit aufgeführten Bibliotheksmodulen.
- Release-Workflows: Android-APK und Linux-Pakete werden über separate GitHub-Actions-Workflows gebaut.

## Daten- und Vertrauensgrenzen

1. **E-Mail-Inhalte sind nicht vertrauenswürdig.** MIME, HTML, URLs, Anhänge und Header müssen vor Darstellung oder Protokollverwendung validiert werden.
2. **Zugangsdaten sind besonders schützenswert.** Speicherung, Backup, Migration und Plattform-Keyring sind getrennte Prüfflächen.
3. **Serverzugriffe sind plattformabhängig.** Web/Linux verwenden HTTP zum lokalen Backend; Android hat eine separate Java-Transportimplementierung.
4. **Sync-Zustand ist kritisch.** Baseline, UID-Zuordnung, Löschabsichten und Serverantworten bestimmen, ob Änderungen korrekt und verlustfrei übertragen werden.

## Architektur-Risiken zur Beobachtung

- TypeScript- und Java-Transportpfade implementieren Teile desselben Mailprotokolls separat. Gemeinsame Testvektoren und explizite Paritätsprüfungen reduzieren Drift.
- Das Android-Projekt enthält gebaute Frontend-Assets. Der Build-/Sync-Prozess muss klar definieren, wann diese Dateien aktualisiert werden und welche Quelle maßgeblich ist.
- `src/App.tsx` wird als zentrale Zustands-/Orchestrierungsschicht beschrieben. Änderungen dort sollten auf weitere Entkopplung und Regressionstests achten.
- Große Protokoll- und Native-Dateien sollten nur inkrementell refaktoriert werden; zuerst Verhalten mit Tests fixieren.

## Weiterführende Dokumente

- [Architekturhandbuch](ARCHITECTURE.md)
- [API- und Schnittstellenreferenz](API.md)
- [Sicherheitskonzept](SECURITY.md)
- [Modulverzeichnis](MODULES.md)
- [Technischer Audit](PROJECT_AUDIT.md)
- [Roadmap](../ROADMAP.md)

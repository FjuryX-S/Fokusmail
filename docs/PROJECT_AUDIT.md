# FokusMail – Technischer Bestandsaudit

> **Audit-Typ:** statische Erstaufnahme mit ergänzender erfolgreicher GitHub-hosted CI-/Build-Verifikation; kein Penetrationstest  
> **Stand:** 28.12.2026  
> **Ausgangsstand:** Branch `main`; ergänzende Verifikation: `docs/project-roadmap-audit`  
> **Zweck:** Ist-Zustand, belegte Beobachtungen, Risiken und nächste Verifikationsschritte festhalten.

## 1. Zusammenfassung

FokusMail hat bereits eine ungewöhnlich breite technische Basis: Web/PWA, Android und Linux-Desktop teilen sich eine React-/TypeScript-Oberfläche und einen großen Teil der Fachlogik. Dazu kommen eigene IMAP-/SMTP-Transportpfade, Sync-Baseline, lokale Verschlüsselung, HTML-Mail-Sandbox, Phishingindikatoren und Plattformintegration.

Die wichtigste Herausforderung ist daher nicht zuerst ein Mangel an Funktionen, sondern **die zuverlässige Verifikation und langfristige Wartbarkeit dieser vielen sicherheits- und datenintegritätskritischen Pfade**. Besonders wichtig sind IMAP-Sync, Sende-/Löschsemantik, die getrennten TypeScript-/Java-Implementierungen und reale Plattformtests.

## 2. Umfang und Grenzen

Untersucht wurden Repository-Inventar, README, `package.json`, Architektur-, API-, Modul- und Sicherheitsdokumentation, Vitest-Konfiguration, Testworkflow sowie ausgewählte TypeScript-Module.

Inventar des untersuchten Git-Trees:

| Kennzahl | Befund |
| --- | ---: |
| Versionierte Dateien | 227 |
| Dateien in `src/` | 89 |
| UI-Komponenten | 18 |
| Bibliotheksmodule unter `src/lib/` (ohne Tests) | 32 |
| Vitest-Testdateien | 32 |
| Coverage-Include-Einträge | 26 |

**Nicht durchgeführt:** lokaler Checkout, Android-/Linux-Installation, Live-IMAP-/SMTP-Tests, dynamischer Security-Test oder unabhängiger Penetrationstest. Der GitHub-hosted CI-Lauf `52390027747` hat `bun install --frozen-lockfile`, Typprüfung und Coverage-Tests erfolgreich ausgeführt (32 Testdateien, 908 Tests). Der Produktionsbuild ist im Folgecommit `b53168b` ergänzt und im Run `52390991695` erfolgreich durchgelaufen. Releases sind vorhanden (Bestätigung im Projektkontext); eine unabhängige Prüfung einzelner Release-Artefakte ist damit nicht behauptet.

## 3. Was bereits vorhanden ist

### Produkt und Plattformen

- React 19 / TypeScript / Vite / Tailwind CSS v4.
- Web-App und PWA mit Express-Backend.
- Android-App über Capacitor 7 mit nativem Java-Plugin, JobScheduler und Notification-Aktionen.
- Linux-Desktop über Electron mit lokalem Backend, IPC-Bridge und Tray.

### Mail-Funktionen

- IMAP-Ordnererkennung, UTF-7, paginierter Abruf und Such-/Aktionspfade.
- SMTP-Versand, MIME-Aufbau, Anhänge und Threading-Header.
- Baseline-basierter Sync mit Flag-Abgleich und vorgemerkten Löschabsichten.
- Kategorien, Regeln, Regex-Prüfung, lernende Absenderprofile und Server-Sortierung.
- Threads, Snooze, Ausgangskorb, Vorlagen, Signaturen, Aliase, ICS und Backup-Funktionen (laut README/Moduldokumentation).

### Sicherheit und Datenschutz

- Lokale AES-GCM-Speicherung und passwortgeschützte Backups (laut SECURITY/ARCHITECTURE).
- HTML-Mail-Aufbereitung mit DOMPurify und isoliertem iframe (laut Dokumentation).
- Link-/Phishingindikatoren und Tracking-Bildkontrolle.
- TLS-basierte Mailverbindungen, Eingabevalidierung, SSRF-Schutz und Electron-Sandbox-/IPC-Prüfungen (laut Dokumentation).

### Qualitätssicherung

- 32 Vitest-Testdateien in `src/lib/__tests__/`.
- Typprüfung über `tsc --noEmit`.
- CI-Workflow für Typprüfung und Coverage.
- Separate Android- und Linux-Build-Workflows.

Diese Liste bestätigt das Vorhandensein von Code, Tests oder Dokumentation – nicht automatisch die fachliche Vollständigkeit.

## 4. Befunde und Verbesserungsbedarf

### A-01 – Produktmetadaten sind noch generisch

**Priorität:** P1  
**Beobachtung:** `package.json` verwendet `name: "react-example"` und `version: "0.0.0"`.  
**Risiko:** Paket-/Build-Metadaten, Release-Automation und Supportinformationen können uneinheitlich oder nicht produktgerecht sein.  
**Empfehlung:** Paketname, Versionierungsquelle und Anzeigeversion vereinheitlichen; prüfen, welche Android-/Electron-Metadaten separat gepflegt werden.  
**Verifikation:** Frischer Build zeigt konsistente Produktidentität und Version auf allen Plattformen.

### A-02 – Tests sind vorhanden, aber Laufzeitstatus unbekannt

**Priorität:** P0  
**Beobachtung:** 32 Testdateien; CI führt Typprüfung und Coverage aus. Der Workflow nutzt `runs-on: self-hosted`.  
**Risiko:** Ohne aktuellen erfolgreichen Lauf ist nicht belegt, dass der aktuelle Commit baut oder die Tests besteht. Self-hosted Runner können außerdem eine nicht dokumentierte Abhängigkeit darstellen.  
**Empfehlung:** GitHub-hosted Baseline als Standard-Testpfad beibehalten; Self-hosted Runner-Anforderungen separat dokumentieren. Bun ist auf `1.5.0` gepinnt und `bun install --frozen-lockfile` ist verpflichtend.  
**Verifikation:** Für die Phase-0-CI-Baseline erfüllt: Run `52390027747`, Commit `f71e62d617ccfb00e51fa1bcc44667d9cb2637ab`, Typprüfung und 908/908 Unit-Tests erfolgreich; Coverage 91,65 % Statements, 85,65 % Branches, 91,75 % Functions, 93,27 % Lines. Produktionsbuild als zusätzlicher Schritt im Folgecommit `b53168b` ebenfalls erfolgreich (Run `52390991695`). Live-Integrations- und Geräteabdeckung bleibt offen.

### A-03 – Mail-Sync ist ein kritischer Datenintegritätspfad

**Priorität:** P0  
**Beobachtung:** `serverSync.ts` modelliert Baseline, Serveraktionen und Übernahme erfolgreicher Aktionen. Die Architektur beschreibt UID-basierte Identitäten, Flag-Reconciliation und dauerhafte Löschabsichten.  
**Risiko:** IMAP-Server unterscheiden sich; UIDVALIDITY-Wechsel, MOVE/COPY-Fallback, Offline-Abbrüche und parallele Änderungen können zu Duplikaten oder Verlust führen.  
**Empfehlung:** Explizite Integrationstest-Matrix mit simulierten IMAP-Antworten und mindestens einem realen Testkonto; destructive operations gesondert absichern.  
**Verifikation:** Jeder Fehlerfall hat erwarteten lokalen Zustand, Serverzustand und Wiederanlaufnachweis.

### A-04 – Zwei Transportimplementierungen können auseinanderlaufen

**Priorität:** P1  
**Beobachtung:** Web/Linux nutzen TypeScript-/Node-TLS-Pfade; Android besitzt ein umfangreiches natives Java-Plugin mit eigener IMAP-/SMTP-Logik.  
**Risiko:** Parser-, TLS-, MIME- und Fehlerbehandlungsverhalten kann zwischen Plattformen differieren.  
**Empfehlung:** Gemeinsame Protokoll-Testvektoren, Paritätsmatrix und klare Dokumentation plattformspezifischer Abweichungen.  
**Verifikation:** Dieselben Fixtures liefern auf Web/Linux und Android fachlich gleichwertige Ergebnisse.

### A-05 – Android enthält gebaute Frontend-Dateien im Repository

**Priorität:** P1  
**Beobachtung:** `android/app/src/main/assets/public/` enthält gebündelte JS-/CSS-Dateien und weitere Web-Build-Ausgaben.  
**Risiko:** APK kann veraltete Frontend-Assets enthalten, wenn Build und Capacitor-Sync nicht korrekt ausgeführt werden; große Bundles erschweren Reviews.  
**Empfehlung:** Generierungsquelle und Aktualisierungsprozess explizit dokumentieren; CI soll nach `android:sync` prüfen, ob erwartete Assets aktuell sind. Nicht blind aus Git entfernen, bevor Build-/Release-Abhängigkeiten geklärt sind.  
**Verifikation:** APK aus sauberem Checkout entspricht dem Web-Build desselben Commits.

### A-06 – Security-Dokumentation enthält starke Aussagen, die dynamisch belegt werden müssen

**Priorität:** P0  
**Beobachtung:** `docs/SECURITY.md` beschreibt u. a. SSRF-/DNS-Schutz, TLS-Prüfung, HTML-Sandbox, Verschlüsselung und Electron-Härtung.  
**Risiko:** Dokumentierte Schutzmechanismen können durch Randfälle, Plattformunterschiede oder spätere Änderungen unwirksam werden. Statische Dokumentation ist kein Sicherheitsnachweis.  
**Empfehlung:** Jede wesentliche Aussage einer konkreten Implementierung und einem Test/Prüfschritt zuordnen. DNS-Rebinding, IPv6, Redirects, HTML-/CSS-Ressourcen, iframe-Navigation und Schlüsselverlust gezielt prüfen.  
**Verifikation:** Sicherheits-Testfälle laufen automatisiert; verbleibende manuelle Prüfungen sind dokumentiert.

### A-07 – Große zentrale Module erhöhen Review- und Änderungsrisiko

**Priorität:** P1  
**Beobachtung:** `src/lib/imapClient.ts` und `FokusMailNativePlugin.java` sind umfangreiche zentrale Transportdateien; `src/App.tsx` übernimmt laut Architektur zentrale Zustands-/Sync-Orchestrierung.  
**Risiko:** Änderungen können Seiteneffekte in mehreren Plattformpfaden auslösen und sind schwieriger isoliert zu testen.  
**Empfehlung:** Nicht sofort großflächig refaktorieren. Erst Regressionstests ergänzen, dann nach Protokollschicht, Parsing, Storage und Plattformadapter schrittweise entkoppeln.  
**Verifikation:** Refactoring ändert keine festgeschriebenen Testvektoren und bleibt in kleinen Reviews nachvollziehbar.

### A-08 – Coverage-Zahlen allein zeigen keine Qualität

**Priorität:** P1  
**Beobachtung:** Die Coverage-Konfiguration umfasst 26 Module; 32 Testdateien sind vorhanden.  
**Risiko:** Eine vorhandene Testdatei oder globale Coverage-Prozentzahl sagt wenig über kritische Randfälle und plattformübergreifende Integration aus.  
**Empfehlung:** Schwellen und Testfälle pro Risikobereich definieren: Sync, MIME, Storage/Backup, HTML-Sandbox, SMTP und Android-Hintergrundbetrieb.  
**Verifikation:** CI-Bericht weist kritische Module separat aus; Regressionen blockieren den Merge.

## 5. Empfohlene Reihenfolge

| Reihenfolge | Arbeit | Priorität | Warum zuerst? |
| --- | --- | --- | --- |
| 1 | Aktuellen Commit bauen, linten und testen | P0 | Ohne Baseline sind weitere Aussagen nicht belastbar. |
| 2 | IMAP-/SMTP-/Löschpfade mit Fehlerfällen testen | P0 | Schutz vor Datenverlust und falschem Serverzustand. |
| 3 | Security-Aussagen mit Tests/Prüfschritten verknüpfen | P0 | Vertrauenswürdigkeit bei sensiblen E-Mail-Daten. |
| 4 | Plattform-Smoke-Tests und Parität | P1 | Reale Unterschiede werden sichtbar. |
| 5 | CI-/Versionsmetadaten und generierte Assets bereinigen | P1 | Reproduzierbare Releases. |
| 6 | Große Module schrittweise entkoppeln | P1 | Wartbarkeit ohne riskanten Rewrite. |

## 6. Pflege des Audits

- Ein Befund bleibt offen, bis ein PR, ein Test oder ein nachvollziehbarer Prüfbericht die Abhilfe belegt.
- Änderungen an sicherheitsrelevanten Modulen aktualisieren `docs/SECURITY.md` und die passenden Tests.
- Die Roadmap ist das umsetzungsorientierte Gegenstück: [ROADMAP.md](../ROADMAP.md).
- Die Architekturübersicht liegt in [CODEBASE_MAP.md](CODEBASE_MAP.md).
- Bei jeder größeren Änderung Inventar und Befunde gegen den aktuellen `main`-Branch prüfen.


## 7. Ergänzende Phase-0-Prüfung im Arbeitsbranch

Der Audit wurde im Branch `docs/project-roadmap-audit` vertieft. Typprüfung, Unit-Test-Baseline und Produktionsbuild sind durch den erfolgreichen GitHub-hosted Lauf `52390991695` auf Commit `b53168b` belegt. Details und Status sind in [PHASE_0_VALIDATION.md](PHASE_0_VALIDATION.md) festgehalten.

Zusätzliche Quelltextbefunde:
- Android-Plugin-Pfad: `android/app/src/main/java/de/fokusmail/mail/FokusMailNativePlugin.java`. Die native Implementierung nutzt DNS-Prüfung, TLS-Socket mit Hostname-Prüfung und Keystore-gestützte Verschlüsselung der Hintergrund-Sync-Kontodaten.
- Android-Manifest deaktiviert Backup und Cleartext-Traffic; die Network-Security-Config vertraut nur System-CAs; Capacitor deaktiviert Mixed Content.
- PWA-Service-Worker und Workbox-Precache sind konfiguriert; praktische Offline-/Update-Tests fehlen.
- Electron-Build-Metadaten definieren AppImage/deb/rpm/pacman für x64/arm64; erfolgreiche aktuelle Artefakt-Builds wurden in dieser Sitzung nicht nachgewiesen.
- Rate-Limits werden pro Prozess in einer Map verwaltet und basieren auf `req.ip`; Skalierung über mehrere Instanzen und Proxy-Konfiguration bleiben offene Deployment-Fragen.
- `package.json` verwendet weiterhin `react-example` und `0.0.0`.

### Phase-0-Entscheidung

**Phase 0 ist für den definierten Umfang abgeschlossen.** Die statische Audit-Arbeit und Dokumentation sowie die GitHub-hosted CI-/Build-Baseline sind erfolgreich. Run `52390991695` auf Commit `b53168b` ist erfolgreich; der vorherige Testlauf `52390027747` weist 908/908 Unit-Tests nach. Releases sind vorhanden. Die generischen Paketmetadaten (`react-example`, `0.0.0`) bleiben eine nicht blockierende P1-Aufräumaufgabe und verhindern die Abnahme nicht. Ein manueller Plattformabgleich im Sinne von Laufzeit-Smoke-Tests wird in den Folgephasen durchgeführt. Es wurden weder Live-IMAP-/SMTP-Tests noch Android-Gerätetests oder Penetrationstests durchgeführt; diese Nachweise sind ausdrücklich nicht Bestandteil der Phase-0-Baseline.

# FokusMail – Entwicklungs-Roadmap

> Stand: 28.12.2026 · Basis: statische Repository-Sichtung von `main`
>
> Diese Roadmap ist eine Arbeitsgrundlage, kein Versprechen für feste Release-Termine. Aufgaben werden erst dann als erledigt markiert, wenn Implementierung und passende Verifikation vorliegen.

## Produktziel

FokusMail soll ein schlanker, datenschutzorientierter E-Mail-Client bleiben, der auf Web/PWA, Android und Linux konsistent funktioniert. Priorität haben verlässliche Mail-Grundfunktionen, sichere Verarbeitung nicht vertrauenswürdiger Inhalte, nachvollziehbare Synchronisation und reproduzierbare Releases – nicht eine möglichst lange Featureliste.

## Status-Legende

- [ ] Offen
- [x] Im Repository vorhanden (nicht automatisch vollständig oder ausreichend getestet)
- **P0** Kritisch für Vertrauen, Datenintegrität oder Releasefähigkeit
- **P1** Hoher Produkt-/Wartungswert
- **P2** Verbesserung / Ausbau

## Phase 0 – Baseline und Verifizierbarkeit

Ziel: Ein belastbarer Ausgangspunkt, damit spätere Änderungen messbar und reproduzierbar sind.

- [x] Vorhandene Architektur-, API-, Sicherheits- und Modul-Dokumentation erfassen.
- [x] Vorhandene Testbasis identifizieren (32 Vitest-Testdateien).
- [x] **P0 (CI-Testbaseline)** Typprüfung und vollständige Unit-Tests/Coverage auf GitHub-hosted Runner nachweisen: Run `52390027747`, Commit `f71e62d`; 32 Testdateien, 908 Tests bestanden.
- [x] **P0 (Build)** `bun run build` auf dem GitHub-hosted Runner erfolgreich ausführen: Run `52390991695`, Commit `b53168b`.
- [ ] **P0** Versions-/Build-Metadaten bereinigen: `package.json` heißt aktuell `react-example` und hat Version `0.0.0`; eine eindeutige Produktversionierungsquelle festlegen.
- [ ] **P1** Dokumentierte Funktionen gegen den tatsächlichen Code und einen manuellen Plattform-Test abgleichen.
- [ ] **P1** Ein kleines Release-Checkprotokoll mit Build-SHA, Artefakten und Testergebnis etablieren.

**Zwischenstand 28.12.2026:** Die GitHub-hosted CI-/Build-Baseline für den Arbeitsbranch ist grün: [Run 52390991695](https://github.com/FjuryX-S/Fokusmail/actions/runs/52390991695), Commit `b53168b`; Typprüfung, 908/908 Unit-Tests/Coverage und `bun run build` erfolgreich. Coverage aus dem Testlauf `52390027747`: 91,65 % Statements, 85,65 % Branches, 91,75 % Functions, 93,27 % Lines. Die vollständige Phase 0 bleibt nur für Produktversionierung und manuellen Plattformabgleich offen. Details: [docs/PHASE_0_VALIDATION.md](docs/PHASE_0_VALIDATION.md).

**Abnahmekriterien:** Ein frischer Checkout lässt sich nach dokumentierter Anleitung bauen; Version und Commit sind in jedem Release eindeutig nachvollziehbar.

## Phase 1 – Datenintegrität und Mail-Kern

- [ ] **P0** IMAP-Sync mit mehreren Konten und Ordnern testen: Erst-Sync, inkrementeller Sync, UIDVALIDITY-Wechsel, Lücken, MOVE/COPY-Fallback, Offline-Wiederanlauf und parallele Änderungen auf dem Server.
- [ ] **P0** SMTP-Versand absichern: Authentifizierungsfehler, Verbindungsabbruch nach DATA, große Anhänge, BCC, Reply-/References-Header, Duplikatvermeidung und Fehlerzustände im Ausgangskorb testen.
- [ ] **P0** Datenverlust-Szenarien prüfen: Löschen/Expunge, Archivieren, Verschieben, Entwürfe und Wiederherstellung aus Backup.
- [ ] **P1** Provider-Kompatibilität mit realen Testkonten (z. B. Gmail, Outlook, GMX/Web.de und einem unabhängigen IMAP-Anbieter) dokumentieren.
- [ ] **P1** MIME-/Zeichensatz-/RFC-Fälle ergänzen: Multipart/Alternative, verschachtelte Multipart-Strukturen, RFC 2047, Quoted-Printable, Base64, Inline-Bilder und fehlerhafte Serverantworten.

**Abnahmekriterien:** Kritische Mail-Operationen sind idempotent oder besitzen dokumentierte Wiederherstellungslogik; Fehler führen nicht zu stillschweigendem Datenverlust.

## Phase 2 – Security und Privacy verifizieren

- [ ] **P0** Bedrohungsmodell für Web/PWA, Android und Electron anhand der realen Angriffsflächen aktualisieren.
- [ ] **P0** HTML-Mail-Sandbox praktisch prüfen: CSP, iframe-Attribute, Navigation, Formulare, externe Ressourcen, SVG/MathML, CSS-URLs und DOMPurify-Konfiguration.
- [ ] **P0** SSRF-/DNS-Rebinding-Schutz im Backend mit IPv4, IPv6, gemischten DNS-Antworten und Redirect-/Rebinding-Szenarien testen.
- [ ] **P0** Schlüssel- und Backup-Lebenszyklus prüfen: Erstinitialisierung, Schlüsselverlust, App-Datenlöschung, Migration, Restore und falsches Passwort.
- [ ] **P1** Abhängigkeiten und Lizenzlage automatisiert prüfen; Ergebnisse und Ausnahmen versioniert dokumentieren.
- [ ] **P1** Datenschutz-UX prüfen: externe Bilder, Linkwarnungen, Benachrichtigungsvorschauen, Telemetrie/Netzwerkzugriffe und Datenlöschung.

**Abnahmekriterien:** Sicherheitsbehauptungen in `docs/SECURITY.md` sind jeweils durch Code-Stellen, Tests oder einen expliziten manuellen Prüfpunkt belegt.

## Phase 3 – Plattform-Parität und Hintergrundbetrieb

- [ ] **P0** Android-Hintergrund-Sync auf realen Geräten prüfen (Doze, Akkuoptimierung, Neustart, Netzwerkwechsel, abgelaufene Credentials, mehrere Konten).
- [ ] **P1** Web/PWA-Verhalten bei Browser-Schlafzustand, Service-Worker-Update, Offline-Wiederkehr und mehreren Tabs prüfen.
- [ ] **P1** Linux/Electron prüfen: Start/Beenden, Tray, Single-Instance-Verhalten, Keyring nicht verfügbar, AppImage und .deb.
- [ ] **P1** Funktionsmatrix Web/PWA ↔ Android ↔ Linux mit bewusst akzeptierten Abweichungen pflegen.
- [ ] **P2** Barrierefreiheit, Tastaturbedienung, Screenreader, kleine Displays und große Schrift systematisch testen.

**Abnahmekriterien:** Jede Plattform hat eine dokumentierte Smoke-Testliste und bekannte Einschränkungen sind sichtbar.

## Phase 4 – Wartbarkeit und Entwicklererlebnis

- [ ] **P1** Große Protokollmodule gezielt aufteilen, ohne IMAP-/SMTP-Verhalten zu ändern; besonders die getrennten TypeScript- und Java-Implementierungen auf Drift prüfen.
- [ ] **P1** Gemeinsame Protokoll-Testvektoren für TypeScript und Android-Java einführen.
- [ ] **P1** Testabdeckung nicht nur als Gesamtzahl, sondern für Sync, MIME, Storage, Security und Plattformadapter mit sinnvollen Schwellen überwachen.
- [ ] **P1** CI reproduzierbar machen: Lockfile verpflichtend, keine unbemerkte Installation ohne Frozen-Lockfile, dokumentierte Runner-Anforderungen.
- [ ] **P2** Generated-/Build-Artefakte im Repository überprüfen; insbesondere `android/app/src/main/assets/public/assets/*` gegen den Build-/Sync-Prozess abgrenzen.
- [ ] **P2** Modulverzeichnis und Codebase-Map bei strukturellen Änderungen aktualisieren.

**Abnahmekriterien:** Protokollverhalten ist über Tests abgesichert, Builds sind reproduzierbar und generierte Dateien haben eine klare Quelle.

## Phase 5 – Produktqualität und Ausbau

Erst nach Stabilisierung der vorigen Phasen priorisieren:

- [ ] **P2** Suchqualität und Performance bei großen Postfächern messen und optimieren.
- [ ] **P2** Sortier-/Lernfunktionen mit erklärbaren Gründen, Korrekturpfaden und Fehlklassifikations-Feedback verbessern.
- [ ] **P2** Bedienbarkeit von Regeln, Filtern, Vorlagen und Mehrfachaktionen vereinfachen.
- [ ] **P2** Performance-Budgets für Startzeit, Mailbox-Rendering und Speicherverbrauch definieren.
- [ ] **P2** Übersetzungen, Lokalisierung, Datums-/Zeitzonenverhalten und Internationalisierung systematisch prüfen.

## Aktuelle Reihenfolge

1. **P0 – Build- und Testbaseline nachweisen.**
2. **P0 – Sync-/Send-/Delete-Datenintegrität mit Fehlerfällen testen.**
3. **P0 – Sicherheitsbehauptungen praktisch verifizieren.**
4. **P1 – Android- und Desktop-Release-Smoke-Tests dokumentieren.**
5. **P1 – Protokoll-Duplikation und CI-Reproduzierbarkeit verbessern.**

## Arbeitsregeln

- Keine Funktion allein aufgrund eines README-Eintrags als fertig bewerten.
- Jede Roadmap-Aufgabe erhält bei Umsetzung einen Issue-/PR-Link oder einen Testnachweis.
- Sicherheits- und Datenintegritätsänderungen benötigen Regressionstests.
- Keine destruktiven Mail-Operationen ohne klaren Zustand, Fehlerbehandlung und Wiederanlaufpfad.
- Statusänderungen in dieser Datei nur nach tatsächlicher Verifikation.


### Phase-0-Abnahme – aktualisiert 28.12.2026

- [x] Statische Codebase-/Plattforminventur und Sicherheitsreview dokumentiert.
- [x] CI-Installationsschritt auf gepinnte Bun-Version und strikt eingefrorenes Lockfile umgestellt.
- [x] Android-Native-Plugin und Plattform-Sicherheitskonfiguration im Quelltext lokalisiert und statisch geprüft.
- [x] GitHub-hosted Typprüfung und Unit-Test-/Coverage-Baseline erfolgreich (Run `52390027747`; 908/908 Tests).
- [x] GitHub-hosted Produktionsbuild erfolgreich (Run `52390991695`, Commit `b53168b`).
- [ ] Produktmetadaten und Versionierung bereinigen.

Die detaillierte Abnahmeentscheidung und offenen P0/P1-Punkte stehen in [docs/PHASE_0_VALIDATION.md](docs/PHASE_0_VALIDATION.md). Die CI-/Build-Baseline ist erfolgreich abgenommen. Produktmetadaten (`react-example`, `0.0.0`) und der manuelle Plattformabgleich bleiben als Phase-0-Aufgaben offen; sie werden nicht ohne fachliche Entscheidung bzw. reale Geräte-/Plattformprüfung als erledigt markiert.

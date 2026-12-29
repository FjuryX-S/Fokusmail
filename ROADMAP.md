# FokusMail – Entwicklungs-Roadmap

> Stand: 29.12.2026 · Basis: Arbeitsstand des Branches `docs/project-roadmap-audit`
>
> Diese Roadmap ist eine Arbeitsgrundlage, kein Versprechen für feste Release-Termine. Aufgaben werden erst dann als erledigt markiert, wenn Implementierung und passende Verifikation vorliegen.
> **Einordnung:** FokusMail ist ein KI-gestütztes persönliches Experiment. Der Projektinhaber hat nach eigener Aussage wenig Programmiererfahrung; ein großer Teil der technischen Umsetzung entstand mit KI-Unterstützung. Die Roadmap dokumentiert daher einen Arbeits- und Lernstand, keine professionelle Produktfreigabe. Tests und statische Reviews sind kein Ersatz für reale Geräte-, Mailserver- und Sicherheitstests.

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
- [x] Phase-0-Metadaten- und Release-Baseline geprüft: Releases sind vorhanden und der Produktionsbuild ist erfolgreich. Die generischen Werte `react-example` / `0.0.0` bleiben als nicht blockierende P1-Aufräumaufgabe für eine spätere Konsistenzrunde bestehen.
- [x] Statische Code-/Plattforminventur und Sicherheitsreview dokumentiert. Laufzeit- und Geräte-Smoke-Tests sind Folgearbeiten in Phase 1–3, nicht Voraussetzung der Phase-0-Abnahme.
- [x] Vorhandene Release-Historie und erfolgreicher CI-/Build-Nachweis als Phase-0-Baseline dokumentiert. Ein erweitertes Artefakt-Checkprotokoll kann separat verbessert werden.

**Abgeschlossen am 28.12.2026:** Die statische Audit-/Dokumentationsbaseline und die GitHub-hosted CI-/Build-Baseline sind erfolgreich abgenommen. [Run 52390991695](https://github.com/FjuryX-S/Fokusmail/actions/runs/52390991695) auf Commit `b53168b` umfasst Typprüfung, Tests/Coverage und `bun run build`. Der vorherige Testlauf `52390027747` weist 908/908 Tests nach. Releases sind vorhanden. `react-example` / `0.0.0` ist lediglich eine nicht blockierende Metadaten-Aufräumaufgabe. Manuelle Laufzeit- und Plattformtests werden in den Folgephasen durchgeführt. Details: [docs/PHASE_0_VALIDATION.md](docs/PHASE_0_VALIDATION.md).

**Abnahmekriterien:** Ein frischer GitHub-hosted Checkout lässt sich mit eingefrorenem Lockfile prüfen und bauen; die CI-Ergebnisse sind einem konkreten Commit zugeordnet. Release-Artefakt- und Plattform-Smoke-Tests bleiben ergänzende Folgeprüfungen.

**Abnahmekriterien erfüllt:** Statische Bestandsaufnahme und Sicherheitsreview dokumentiert; reproduzierbare GitHub-hosted Typprüfung, Unit-Tests/Coverage und Produktionsbuild erfolgreich; bestehende Releases berücksichtigt. Live-Mailserver-, Geräte- und Penetrationstests sind ausdrücklich nicht Teil dieser Phase-0-Baseline.

## Phase 1 – Datenintegrität und Mail-Kern

- [ ] **P0** IMAP-Sync mit mehreren Konten und Ordnern testen: Erst-Sync, inkrementeller Sync, UIDVALIDITY-Wechsel, Lücken, MOVE/COPY-Fallback, Offline-Wiederanlauf und parallele Änderungen auf dem Server. Transport-Testharness: [Issue #11](https://github.com/FjuryX-S/Fokusmail/issues/11); Zustellstatus nach DATA: [Issue #12](https://github.com/FjuryX-S/Fokusmail/issues/12).
- [ ] **P0** SMTP-Versand absichern: Authentifizierungsfehler, Verbindungsabbruch nach DATA, große Anhänge, BCC, Reply-/References-Header, Duplikatvermeidung und Fehlerzustände im Ausgangskorb testen. Transport-Testharness: [Issue #11](https://github.com/FjuryX-S/Fokusmail/issues/11).
- [ ] **P0** Datenverlust-Szenarien prüfen: Löschen/Expunge, Archivieren, Verschieben, Entwürfe und Wiederherstellung aus Backup.
- [ ] **P1** Provider-Kompatibilität mit realen Testkonten (z. B. Gmail, Outlook, GMX/Web.de und einem unabhängigen IMAP-Anbieter) dokumentieren.
- [ ] **P1** MIME-/Zeichensatz-/RFC-Fälle ergänzen: Multipart/Alternative, verschachtelte Multipart-Strukturen, RFC 2047, Quoted-Printable, Base64, Inline-Bilder und fehlerhafte Serverantworten.

**Fortschritt / Verifikation (28.12.2026, Arbeitsbranch `docs/project-roadmap-audit`):**

- [x] SMTP-TLS-Testharness: vier lokale Szenarien (Abbruch vor DATA, Abbruch nach DATA-Terminator, finale 250-Annahme, Timeout nach DATA); BCC- und Dot-Stuffing-Assertions sowie Reply-/References-Header und ein größerer MIME-Anhang.
- [x] IMAP-TLS-Testharness: lokales TLS-Zertifikat, fragmentierte FETCH-Antwort mit Header-/Body-Literals, `BODY.PEEK`, UID-Suche sowie abgewiesenes LOGIN ohne nachfolgendes SELECT.
- [x] GitHub-hosted CI für Commit `3ccf6ee` erfolgreich: Typprüfung, 34 Testdateien / 915 Tests, Coverage (91,63 % Statements; 85,60 % Branches; 91,77 % Funktionen; 93,28 % Lines) und Produktionsbuild. [Run #23](https://github.com/FjuryX-S/Fokusmail/actions/runs/52394698867).
- [ ] Phase 1 bleibt offen: Die lokalen Web/Desktop-TLS-Tests decken jetzt IMAP-FETCH (Fragmentierung, Disconnect, Timeout, Paging, mehrere FETCH-Antworten, UIDVALIDITY), Flag-Sync (mit und ohne gecachte UIDs), MOVE/COPY-Fallbacks sowie SMTP-DATA-Zustände, SMTP-Authentifizierungs- und Empfängerablehnungen, BCC, Dot-Stuffing, Reply-/References-Header und größere Anhänge ab. Der Android-Debug-Build einschließlich JVM-Unit-Tests ist auf einem GitHub-hosted Runner grün (Run #16 auf Commit `443656e`). SMTP-STARTTLS wird bei Ablehnung sicher abgebrochen, ohne AUTH oder Maildaten im Klartext zu senden. Ein positiver lokaler Integrationstest für den TLS-Upgrade-Pfad ist ergänzt; seine Fixture-Zeilenumbrüche wurden korrigiert. Der CI-Nachweis für diesen jüngsten Teststand steht noch aus. Offen bleiben vollständige Mehrkonto-/Mehrordner- und Offline-Wiederanlauf-Szenarien, reale Geräte-/Native-Transport- und Live-Provider-Smokes sowie die Datenverlust-, Backup-/Restore- und MIME-Randfall-Abnahme. APK-Builds können auf GitHub-hosted Runnern erfolgen; ein lokaler Self-hosted-Runner ist dafür nicht erforderlich. Der kanonische Testworkflow `.github/workflows/tests-github-hosted.yml` läuft auf `ubuntu-latest` und umfasst Typprüfung, Unit-Tests/Coverage sowie Produktionsbuild. Die inhaltlich doppelte Datei `tests.yml` wurde entfernt, damit Pushes nicht zwei identische Test-Suites starten. Der Offline-Status des lokalen APK-Runners blockiert keine Entwicklungs- oder Testphase.

**IMAP-Transporttests – nächste Erweiterung (28.12.2026):**

- [x] Vier lokale TLS-Szenarien ergänzt: leere Mailbox ohne FETCH, vorzeitiger Disconnect während SEARCH, Timeout ohne SEARCH-Abschluss sowie UID-Paging (Offset 1 / Limit 1 über drei gefundene UIDs).
- [x] Zusätzlicher Transport-Regressionstest für mehrere getrennte FETCH-Antworten innerhalb eines UID-FETCH-Kommandos (Commit `ec8e30a`).
- [x] Die IMAP-FETCH-/Flag-Sync-/UIDVALIDITY-Regressionstests sowie die UID-Namespace-Reset-Unit-Tests wurden mit GitHub-hosted Run #68 auf Commit `8f2ca42` erfolgreich verifiziert: Typprüfung, 36 Testdateien / 932 Tests, Coverage (91,67 % Statements; 85,42 % Branches; 91,89 % Funktionen; 93,31 % Lines) und Produktionsbuild. [Run #68](https://github.com/FjuryX-S/Fokusmail/actions/runs/52400185844).
- [x] Multi-Account-Sync-Planung zusätzlich abgesichert: gleicher Ordnerpfad (INBOX) in zwei Konten muss in getrennten account-spezifischen Batches bleiben (neuer Regressionstest; CI-Nachweis ausstehend).
- [x] MOVE-/COPY-Command-Building zusätzlich präzisiert: MOVE ohne UIDPLUS bleibt bevorzugt, COPY-Fallback ohne UIDPLUS markiert nur die Quelle als `\\Deleted` und sendet ausdrücklich kein EXPUNGE (Unit-Regressionstests, Commit `bb7c7c0`). Die bestehende Suite deckt außerdem COPY+STORE+UID EXPUNGE mit UIDPLUS ab.
- [x] UIDVALIDITY wird aus der getaggten IMAP-SELECT/EXAMINE-Antwort in Web/Desktop- und Android-Transportantworten übernommen, pro Mailbox gespeichert und bei einem Wechsel als neue UID-Namespace-Generation behandelt. Alte UID-gebundene Cacheeinträge (einschließlich separat gespeicherter HTML-Bodies) bleiben als lokale Kopien erhalten; alte Sync-Baselines/Deletion-Intents werden verworfen und der neue Serverbestand ohne alten UID-Exclude-Filter geladen. Die reine Reset-Logik ist in `resetMailboxUidNamespace` isoliert und testet den Erhalt anderer Ordner, lokaler Entwürfe und unabhängiger Delete-Intents. TLS-Regressionstests prüfen Fetch-SELECT sowie Flag-EXAMINE mit und ohne gecachte UIDs. Android übernimmt auch UIDVALIDITY aus der getaggten SELECT-Antwort. Android Native Build Check #6 auf Commit `8f2ca42` hat `testDebugUnitTest` und `assembleDebug` erfolgreich abgeschlossen. [Android-Run #6](https://github.com/FjuryX-S/Fokusmail/actions/runs/52400185777). Reale Geräte-/Provider-Transporttests bleiben offen.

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

## Phase 6 – Finaler APK-Release (Release-Freigabe bewusst ganz am Ende)

APK-Dateien für Entwicklung, Installationstests und Smoke-Tests dürfen bereits während der vorherigen Phasen über GitHub Actions auf GitHub-hosted Runnern gebaut werden. Phase 6 betrifft die abschließende Release-Freigabe, Signierung und Veröffentlichung – nicht die technische Möglichkeit, eine APK zu bauen.

- [ ] **P0 – GitHub-hosted APK-Job:** Den Workflow `.github/workflows/build-apk.yml` auf `ubuntu-24.04` ausführen. Manuelle Läufe erstellen standardmäßig nur ein Actions-Artefakt; eine GitHub-Release-Veröffentlichung erfolgt nur bei einem `v*`-Release-Tag oder wenn beim manuellen Start `publish_release` ausdrücklich aktiviert wird. Ein Self-hosted Runner ist nicht erforderlich.
- [ ] **P0 – Release-Signierung:** Release-Keystore/Secrets prüfen, signierte APK bauen und Signatur/Versionierung verifizieren; Debug-APK nur für ausdrücklich gekennzeichnete Testzwecke.
- [ ] **P0 – Installations-Smoke-Test:** Finale APK auf einem realen Android-Gerät installieren, Upgrade-Pfad, Start, Konto-/Mailbox-Zugriff und Backup-/Restore-Verhalten prüfen.
- [ ] **P1 – Release-Artefakt:** APK, Prüfsumme, Versions-/Build-Metadaten und bekannte Einschränkungen gemeinsam dokumentieren und veröffentlichen.

**Abnahmekriterien:** Die APK wird reproduzierbar auf einem GitHub-hosted Runner gebaut. Eine signierte Release-APK wurde mit geprüfter Signatur veröffentlicht und auf einem realen Gerät erfolgreich installiert und geprüft. Ein Self-hosted Runner ist keine Voraussetzung.

## Aktuelle Reihenfolge

1. **P0 – IMAP-/SMTP-Testharness und Datenintegrität umsetzen.** [Issue #11](https://github.com/FjuryX-S/Fokusmail/issues/11); SMTP-Zustellung nach DATA eindeutig behandeln ([Issue #12](https://github.com/FjuryX-S/Fokusmail/issues/12)).
2. **P0 – Sicherheitsbehauptungen praktisch verifizieren.**
3. **P1 – Android- und Desktop-Smoke-Tests dokumentieren** (GitHub-hosted Native-Builds und Test-APKs während der Entwicklung; finale Release-Signierung und -Freigabe in Phase 6).
4. **P1 – Protokoll-Duplikation und CI-Reproduzierbarkeit verbessern.**
5. **Finale APK:** GitHub-hosted APK-Builds auch während der Entwicklung nutzen; finale Signierung und Veröffentlichung nach Abschluss der vorherigen Phasen in Phase 6.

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
- [x] Release-Historie vorhanden; CI-/Build-Nachweis abgeschlossen. Produktmetadaten (`react-example`, `0.0.0`) bleiben nicht blockierende P1-Aufräumaufgabe.

Die detaillierte Abnahmeentscheidung und offenen P0/P1-Punkte stehen in [docs/PHASE_0_VALIDATION.md](docs/PHASE_0_VALIDATION.md). **Phase 0 ist abgeschlossen.** Produktmetadaten (`react-example`, `0.0.0`) sind eine separate, nicht blockierende Aufräumaufgabe. Reale Geräte-, Mailserver- und plattformspezifische Laufzeittests sind Folgearbeiten in Phase 1–3.

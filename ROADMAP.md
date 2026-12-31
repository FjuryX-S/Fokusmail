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
- [x] Statische Code-/Plattforminventur und Sicherheitsreview dokumentiert. Laufzeit- und Geräte-Smoke-Tests sind Folgearbeiten in Phase 1–4, nicht Voraussetzung der Phase-0-Abnahme.
- [x] Vorhandene Release-Historie und erfolgreicher CI-/Build-Nachweis als Phase-0-Baseline dokumentiert. Ein erweitertes Artefakt-Checkprotokoll kann separat verbessert werden.

**Abgeschlossen am 28.12.2026:** Die statische Audit-/Dokumentationsbaseline und die GitHub-hosted CI-/Build-Baseline sind erfolgreich abgenommen. [Run 52390991695](https://github.com/FjuryX-S/Fokusmail/actions/runs/52390991695) auf Commit `b53168b` umfasst Typprüfung, Tests/Coverage und `bun run build`. Der vorherige Testlauf `52390027747` weist 908/908 Tests nach. Releases sind vorhanden. `react-example` / `0.0.0` ist lediglich eine nicht blockierende Metadaten-Aufräumaufgabe. Manuelle Laufzeit- und Plattformtests werden in den Folgephasen durchgeführt. Details: [docs/PHASE_0_VALIDATION.md](docs/PHASE_0_VALIDATION.md).

**Abnahmekriterien erfüllt:** Statische Bestandsaufnahme und Sicherheitsreview dokumentiert; reproduzierbare GitHub-hosted Typprüfung, Unit-Tests/Coverage und Produktionsbuild erfolgreich; bestehende Releases berücksichtigt. Live-Mailserver-, Geräte- und Penetrationstests sind ausdrücklich nicht Teil dieser Phase-0-Baseline.

## Phase 1 – Mail-Kern, Datenintegrität, Sicherheit und Datenschutz

**Ziel:** Alle fachlichen, technischen und sicherheitsrelevanten Prüfungen abschließen, die ohne Installation und Prüfung einer APK auf einem physischen Android-Gerät möglich sind. Diese Phase bündelt bewusst die bisherigen Mail-Kern- und Security-Schwerpunkte.

### Mail-Transport und Synchronisation

- [ ] **P0** IMAP-Sync mit mehreren Konten und Ordnern testen: Erst-Sync, inkrementeller Sync, UIDVALIDITY-Wechsel, Lücken, MOVE/COPY-Fallback, Offline-Wiederanlauf und parallele Änderungen auf dem Server. Transport-Testharness: [Issue #11](https://github.com/FjuryX-S/Fokusmail/issues/11).
- [ ] **P0** SMTP-Versand absichern: Authentifizierungsfehler, Verbindungsabbruch nach DATA, große Anhänge, BCC, Reply-/References-Header, Duplikatvermeidung und Fehlerzustände im Ausgangskorb testen. Zustellstatus nach DATA: [Issue #12](https://github.com/FjuryX-S/Fokusmail/issues/12).
- [ ] **P0** Datenverlust-Szenarien prüfen: Löschen/Expunge, Archivieren, Verschieben, Entwürfe und Wiederherstellung aus Backup.
- [ ] **P1** Provider-Kompatibilität mit realen Testkonten (z. B. Gmail, Outlook, GMX/Web.de und einem unabhängigen IMAP-Anbieter) dokumentieren.
- [ ] **P1** MIME-/Zeichensatz-/RFC-Fälle ergänzen: Multipart/Alternative, verschachtelte Multipart-Strukturen, RFC 2047, Quoted-Printable, Base64, Inline-Bilder und fehlerhafte Serverantworten.

### Security und Privacy

- [ ] **P0** Bedrohungsmodell für Web/PWA, Android und Electron anhand der realen Angriffsflächen aktualisieren.
- [ ] **P0** HTML-Mail-Sandbox praktisch prüfen: CSP, iframe-Attribute, Navigation, Formulare, externe Ressourcen, SVG/MathML, CSS-URLs und DOMPurify-Konfiguration.
- [ ] **P0** SSRF-/DNS-Rebinding-Schutz im Backend mit IPv4, IPv6, gemischten DNS-Antworten und Redirect-/Rebinding-Szenarien testen.
- [ ] **P0** Schlüssel- und Backup-Lebenszyklus schließen: nicht-destruktive Fehlerpfade, verlässliche Schreibbestätigung, sicherer HTML-Restore, Schlüsselverlust, Migration und Wiederherstellung. Statischer Audit: [docs/KEY_BACKUP_AUDIT.md](docs/KEY_BACKUP_AUDIT.md).
- [ ] **P0** Authentifizierung, Session-/Token-Speicherung, Berechtigungen, Deep Links, externe Navigation und plattformspezifische Sicherheitsgrenzen überprüfen.
- [ ] **P1** Abhängigkeiten und Lizenzlage automatisiert prüfen; Ergebnisse und Ausnahmen versioniert dokumentieren.
- [ ] **P1** Datenschutz-UX prüfen: externe Bilder, Linkwarnungen, Benachrichtigungsvorschauen, Telemetrie/Netzwerkzugriffe und Datenlöschung.
  - Einzelne Android-Mailbenachrichtigungen mit Nachrichten-ID und Navigation implementiert; Kalt-/Warmstart sowie Vorschau-Einstellungen noch auf einem Gerät prüfen.
  - Verschlüsselte wachsende Mail-, Sync- und Outbox-Daten in IndexedDB verlagert; Migration und Quota-Regressionstests ergänzt. CI und Geräteprüfung offen.
  - Server-Sortierung: einmalige Konto-Abfrage mit empfohlener Aktivierung, Einrichtung und Überprüfung des realen IMAP-Ordners sowie direkter Zugang in der Kontoübersicht; CI und Geräteprüfung offen.
- [ ] **P1** Sicherheitsrelevante Fehler- und Logging-Pfade prüfen: keine Zugangsdaten, Tokens oder vertraulichen Mailinhalte in Logs oder Fehlermeldungen.

### Bereits vorhandener Fortschritt / Verifikation

- [x] SMTP-TLS-Testharness: lokale Szenarien für Abbruch vor/nach DATA-Terminator, finale 250-Annahme und Timeout nach DATA; BCC- und Dot-Stuffing-Assertions, Reply-/References-Header und größerer MIME-Anhang.
- [x] IMAP-TLS-Testharness: lokales TLS-Zertifikat, fragmentierte FETCH-Antwort mit Header-/Body-Literals, `BODY.PEEK`, UID-Suche sowie abgewiesenes LOGIN ohne nachfolgendes SELECT.
- [x] Vier zusätzliche lokale IMAP-TLS-Szenarien: leere Mailbox ohne FETCH, vorzeitiger Disconnect während SEARCH, Timeout ohne SEARCH-Abschluss sowie UID-Paging.
- [x] Regressionstest für mehrere getrennte FETCH-Antworten innerhalb eines UID-FETCH-Kommandos (Commit `ec8e30a`).
- [x] IMAP-FETCH-/Flag-Sync-/UIDVALIDITY-Regressionstests und UID-Namespace-Reset-Unit-Tests mit GitHub-hosted Run #68 auf Commit `8f2ca42` erfolgreich: Typprüfung, 36 Testdateien / 932 Tests, Coverage (91,67 % Statements; 85,42 % Branches; 91,89 % Funktionen; 93,31 % Lines) und Produktionsbuild. [Run #68](https://github.com/FjuryX-S/Fokusmail/actions/runs/52400185844).
- [x] MOVE-/COPY-Command-Building präzisiert: MOVE ohne UIDPLUS bleibt bevorzugt, COPY-Fallback ohne UIDPLUS markiert nur die Quelle als `\\Deleted` und sendet ausdrücklich kein EXPUNGE. Die bestehende Suite deckt außerdem COPY+STORE+UID EXPUNGE mit UIDPLUS ab.
- [x] UIDVALIDITY wird in Web/Desktop und Android übernommen und pro Mailbox gespeichert. Ein Wechsel wird als neue UID-Namespace-Generation behandelt; alte lokale Kopien bleiben erhalten, veraltete Sync-Baselines und Delete-Intents werden verworfen. Android Native Build Check #6 auf Commit `8f2ca42` hat `testDebugUnitTest` und `assembleDebug` erfolgreich abgeschlossen. [Android-Run #6](https://github.com/FjuryX-S/Fokusmail/actions/runs/52400185777).
- [x] Multi-Account-Sync-Planung zusätzlich abgesichert: identische Ordnerpfade in unterschiedlichen Konten bleiben in getrennten account-spezifischen Batches (CI-Nachweis für diesen konkreten Teststand noch ausstehend).
- [x] Lokale Tests decken SMTP-DATA-Zustände, SMTP-Authentifizierungs- und Empfängerablehnungen, BCC, Dot-Stuffing, Reply-/References-Header und größere Anhänge ab. SMTP-STARTTLS wird bei Ablehnung sicher abgebrochen, ohne AUTH oder Maildaten im Klartext zu senden; ein positiver lokaler TLS-Upgrade-Integrationstest ist ergänzt.
- [x] GitHub-hosted CI für Commit `3ccf6ee` erfolgreich: Typprüfung, 34 Testdateien / 915 Tests, Coverage (91,63 % Statements; 85,60 % Branches; 91,77 % Funktionen; 93,28 % Lines) und Produktionsbuild. [Run #23](https://github.com/FjuryX-S/Fokusmail/actions/runs/52394698867).

**Aktueller Phase-1-Arbeitsstand:** Beim Security-Abgleich wurden Lücken in der SSRF-Sperrliste gefunden: mehrere IPv4-Special-Purpose-Netze (u. a. TEST-NET und Benchmarking) fehlten; außerdem wurden IPv6-Sperren nicht in allen ausgeschriebenen Schreibweisen zuverlässig erkannt. Die zentrale IP-Prüfung wird erweitert, mit CIDR-Grenzwert- und Normalisierungs-Regressionstests abgesichert und die Sicherheitsdokumentation entsprechend präzisiert. Der GitHub-hosted CI-Lauf [#52594201764](https://github.com/FjuryX-S/Fokusmail/actions/runs/52594201764) auf Commit `1e809da` hat Typprüfung, Unit-Tests/Coverage und Produktionsbuild erfolgreich abgeschlossen.

**HTML-Mail-Sandbox – automatisierte Prüfung ergänzt:** Die iframe-CSP verbietet nun explizit Skripte, Netzwerkverbindungen, Frames, Objekte und Medien; die DOMPurify-/Bild-/Link-Regressionstests decken die wesentlichen Sanitizer-Grenzen ab. Externe Popups bleiben als bewusste Link-Navigation erlaubt und sind mit `noopener noreferrer` abgesichert. Ein realer Browser-Smoke-Test der Linknavigation, Phishing-Warnungen und Bildfreigabe bleibt offen.

**P1-Sicherheitsarbeit – aktueller Fortschritt:** Backup-UI weist nun auf nicht exportierte Konto-Zugangsdaten und die erforderliche erneute Anmeldung nach Geräte-/Profilwechsel hin. Die App-PIN wird ausdrücklich als UI-Sperre (nicht als Vault-Verschlüsselung) erklärt; der Schutz des nicht exportierbaren Schlüssels gegen aktives JavaScript derselben Origin wird als nicht gegeben dokumentiert. Backup-Import lehnt unbekannte KDF-Angaben ab und behält nur für ältere Dateien die Kompatibilität mit fehlenden Metadaten. Eine echte PIN-basierte Schlüsselverpackung bleibt eine gesonderte Architekturaufgabe.

**Noch offen:** vollständige Mehrkonto-/Mehrordner- und Offline-Wiederanlauf-Szenarien, Datenverlust- und Backup-/Restore-Abnahme, MIME-Randfälle, vollständige Security-Prüfung sowie reale Live-Provider-Tests. Native Android-Laufzeit- und Geräteprüfungen gehören ausdrücklich erst in Phase 4.

**Abnahmekriterien:** Kritische Mail-Operationen sind idempotent oder besitzen dokumentierte Wiederherstellungslogik; Fehler führen nicht zu stillschweigendem Datenverlust. Sicherheitsbehauptungen in `docs/SECURITY.md` sind jeweils durch Code-Stellen, Tests oder einen expliziten manuellen Prüfpunkt belegt. Alle Prüfungen dieser Phase sind ohne physische APK-Installation durchführbar.

## Phase 2 – Codequalität und technische Wartbarkeit

**Ziel:** Die Codebasis vereinfachen und langfristig wartbar halten, ohne das fachliche Verhalten der Mailfunktionen zu verändern.

- [ ] **P1** Große Protokollmodule gezielt aufteilen, ohne IMAP-/SMTP-Verhalten zu ändern; besonders die getrennten TypeScript- und Java-Implementierungen auf Drift prüfen.
- [ ] **P1** Gemeinsame Protokoll-Testvektoren für TypeScript und Android-Java einführen.
- [ ] **P1** Testabdeckung nicht nur als Gesamtzahl, sondern für Sync, MIME, Storage, Security und Plattformadapter mit sinnvollen Schwellen überwachen.
- [ ] **P1** CI reproduzierbar machen: Lockfile verpflichtend, keine unbemerkte Installation ohne Frozen-Lockfile, dokumentierte Runner-Anforderungen.
- [ ] **P1** Typen, Fehlerbehandlung, Zustandsverwaltung und Modulgrenzen auf unnötige Komplexität und Duplikate prüfen.
- [ ] **P2** Generated-/Build-Artefakte im Repository überprüfen; insbesondere `android/app/src/main/assets/public/assets/*` gegen den Build-/Sync-Prozess abgrenzen.
- [ ] **P2** Modulverzeichnis und Codebase-Map bei strukturellen Änderungen aktualisieren.
- [ ] **P2** Nicht mehr benötigte Abhängigkeiten, tote Codepfade und veraltete Dokumentation entfernen bzw. aktualisieren.

**Abnahmekriterien:** Protokollverhalten ist über Tests abgesichert, Builds sind reproduzierbar und generierte Dateien haben eine klare Quelle. Refactorings verändern kein beobachtbares Mail- oder Sicherheitsverhalten.

## Phase 3 – Suche, Filter und Produktqualität

**Ziel:** Erst nach Stabilisierung von Mail-Kern, Sicherheit und Codequalität den Funktionsumfang und die tägliche Bedienbarkeit gezielt verbessern.

- [ ] **P2** Suchqualität und Performance bei großen Postfächern messen und optimieren.
- [ ] **P2** Suchfilter und erweiterte Suchkriterien verständlich und konsistent gestalten.
- [ ] **P2** Sortier-/Lernfunktionen mit erklärbaren Gründen, Korrekturpfaden und Fehlklassifikations-Feedback verbessern.
- [ ] **P2** Bedienbarkeit von Regeln, Filtern, Vorlagen und Mehrfachaktionen vereinfachen.
- [ ] **P2** Performance-Budgets für Startzeit, Mailbox-Rendering und Speicherverbrauch definieren.
- [ ] **P2** Übersetzungen, Lokalisierung, Datums-/Zeitzonenverhalten und Internationalisierung systematisch prüfen.
- [ ] **P2** Barrierefreiheit, Tastaturbedienung, Screenreader, kleine Displays und große Schrift systematisch verbessern.

**Abnahmekriterien:** Neue Produktfunktionen sind durch Tests abgesichert, messbare Performance-Ziele sind definiert und die Bedienung bleibt über die unterstützten Plattformen nachvollziehbar.

## Phase 4 – Debug-APK und physische Android-Prüfung

**Ziel:** Eine installierbare Debug-APK über GitHub Actions bereitstellen und die bisher nicht ersetzbaren Prüfungen auf realer Android-Hardware durchführen.

- [ ] **P0** Debug-APK über `.github/workflows/build-apk.yml` auf einem GitHub-hosted Runner (`ubuntu-24.04`) bauen und als Actions-Artefakt bereitstellen. Manueller Lauf veröffentlicht standardmäßig kein GitHub Release.
- [ ] **P0** Debug-APK auf mindestens einem realen Android-Gerät installieren und Start, Upgrade bzw. Neuinstallation sowie grundlegende Navigation prüfen.
- [ ] **P0** Reale IMAP-/SMTP-Konten testen: Kontoanlage, Synchronisation, Senden, Empfangen, Anhänge und Fehlerzustände.
- [ ] **P0** SMTP-Zustellstatus nach DATA auf dem nativen Android-Pfad verifizieren: positiver 250-Abschluss, sicherer Fehler vor DATA sowie `DELIVERY_UNKNOWN` nach vollständigem DATA-Terminator ohne Serverbestätigung; keine automatische Wiederholung bei unklarem Status. Siehe [Issue #12](https://github.com/FjuryX-S/Fokusmail/issues/12).
- [ ] **P0** Android-Hintergrund-Sync auf realen Geräten prüfen (Doze, Akkuoptimierung, Neustart, Netzwerkwechsel, abgelaufene Credentials und mehrere Konten).
- [ ] **P0** Backup-/Restore, App-Datenlöschung, Schlüsselverhalten und Wiederanlauf auf dem Gerät testen.
- [ ] **P1** Web/PWA-Verhalten bei Browser-Schlafzustand, Service-Worker-Update, Offline-Wiederkehr und mehreren Tabs prüfen.
- [ ] **P1** Linux/Electron prüfen: Start/Beenden, Tray, Single-Instance-Verhalten, Keyring nicht verfügbar, AppImage und .deb.
- [ ] **P1** Funktionsmatrix Web/PWA ↔ Android ↔ Linux mit bewusst akzeptierten Abweichungen pflegen.

**Abnahmekriterien:** Die Debug-APK ist reproduzierbar als Actions-Artefakt gebaut und auf einem realen Android-Gerät installiert. Die Android-Smoke-Tests sind dokumentiert; kritische Mail-, Zustell-, Hintergrund- und Wiederherstellungsfälle sind tatsächlich auf dem Gerät geprüft. Offene Abweichungen sind nachvollziehbar festgehalten.

## Phase 5 – Finale APK, Signierung und Veröffentlichung

**Ziel:** Erst nach Abschluss der vorherigen Phasen eine Release-Version freigeben.

- [ ] **P0** Release-Keystore und GitHub-Secrets prüfen; keine privaten Signaturschlüssel im Repository oder in Logs ablegen.
- [ ] **P0** Signierte Release-APK auf GitHub-hosted Runnern reproduzierbar bauen und Signatur, Paket-ID, Versionierung sowie Prüfsumme verifizieren.
- [ ] **P0** Upgrade-Pfad von einer vorherigen installierten Version auf die finale APK prüfen.
- [ ] **P0** Finale signierte APK auf einem realen Android-Gerät installieren und abschließenden Start-, Konto-, Mail-, Backup- und Restore-Smoke-Test durchführen.
- [ ] **P1** APK, Prüfsumme, Versions-/Build-Metadaten, Release Notes und bekannte Einschränkungen gemeinsam dokumentieren und veröffentlichen.
- [ ] **P1** GitHub Release nur mit ausdrücklicher Release-Freigabe veröffentlichen. Der Workflow `.github/workflows/build-apk.yml` veröffentlicht bei `v*`-Tags oder wenn beim manuellen Start `publish_release` ausdrücklich aktiviert wird; standardmäßige manuelle Läufe erzeugen nur ein Actions-Artefakt.

**Abnahmekriterien:** Eine signierte Release-APK wurde mit geprüfter Signatur veröffentlicht und auf einem realen Gerät erfolgreich installiert und geprüft. Ein GitHub-hosted Runner genügt; ein Self-hosted Runner ist keine Voraussetzung.

## Aktuelle Reihenfolge

1. **Phase 1 – P0:** Mail-Kern, Datenintegrität, sämtliche nicht an physische Hardware gebundenen Sicherheits- und Datenschutzprüfungen abschließen. [Issue #11](https://github.com/FjuryX-S/Fokusmail/issues/11) · [Issue #12](https://github.com/FjuryX-S/Fokusmail/issues/12).
2. **Phase 2 – P1:** Codequalität, Wartbarkeit, Teststruktur und reproduzierbare CI verbessern.
3. **Phase 3 – P2:** Suche, Filter, Regeln und weitere Produktqualität ausbauen.
4. **Phase 4 – P0:** Debug-APK bauen und reale Android-Geräte-/Provider-Smoke-Tests durchführen.
5. **Phase 5 – P0:** Finale APK signieren, abschließend prüfen und ausdrücklich freigegeben veröffentlichen.

## Arbeitsregeln

- Keine Funktion allein aufgrund eines README-Eintrags als fertig bewerten.
- Jede Roadmap-Aufgabe erhält bei Umsetzung einen Issue-/PR-Link oder einen Testnachweis.
- Sicherheits- und Datenintegritätsänderungen benötigen Regressionstests.
- Keine destruktiven Mail-Operationen ohne klaren Zustand, Fehlerbehandlung und Wiederanlaufpfad.
- Statusänderungen in dieser Datei nur nach tatsächlicher Verifikation.
- Physische Android-Prüfungen nicht durch Unit-Tests, Emulatoren oder einen erfolgreichen APK-Build ersetzen.
- Debug-APK-Builds und Testveröffentlichungen klar von signierten Release-Builds trennen.

### Phase-0-Abnahme – aktualisiert 28.12.2026

- [x] Statische Codebase-/Plattforminventur und Sicherheitsreview dokumentiert.
- [x] CI-Installationsschritt auf gepinnte Bun-Version und strikt eingefrorenes Lockfile umgestellt.
- [x] Android-Native-Plugin und Plattform-Sicherheitskonfiguration im Quelltext lokalisiert und statisch geprüft.
- [x] GitHub-hosted Typprüfung und Unit-Test-/Coverage-Baseline erfolgreich (Run `52390027747`; 908/908 Tests).
- [x] GitHub-hosted Produktionsbuild erfolgreich (Run `52390991695`, Commit `b53168b`).
- [x] Release-Historie vorhanden; CI-/Build-Nachweis abgeschlossen. Produktmetadaten (`react-example`, `0.0.0`) bleiben nicht blockierende P1-Aufräumaufgabe.

Die detaillierte Abnahmeentscheidung und offenen P0/P1-Punkte stehen in [docs/PHASE_0_VALIDATION.md](docs/PHASE_0_VALIDATION.md). **Phase 0 ist abgeschlossen.** Produktmetadaten (`react-example`, `0.0.0`) sind eine separate, nicht blockierende Aufräumaufgabe. Reale Geräte-, Mailserver- und plattformspezifische Laufzeittests sind Folgearbeiten in Phase 1–4.


## Android Keystore-Vault

- Native AES-256-GCM-Operationen mit nicht exportierbarem, authentifizierungsgebundenem Android-Keystore-Schlüssel implementiert.
- Native Brücke exportiert keine Schlüsselbytes; AAD bindet jeden Ciphertext an seinen logischen Datensatzschlüssel.
- Android-Datenmigration von WebCrypto nach Keystore ist idempotent und nicht destruktiv; Alt-Daten bleiben bis zur separaten Abnahme als Rollback-Quelle bestehen.
- Android-App-Sperre nutzt Fingerabdruck/Geräte-PIN statt einer separaten FokusMail-PIN. Web/Desktop behalten die plattformspezifische App-PIN.
- Offen: CI-Build/Tests, API-Level-Abdeckung, echte Geräteprüfung (Biometrie, Geräte-PIN, Schlüsselinvalidierung, Backup-Restore) und anschließend sichere Entfernung alter Android-WebCrypto-Schlüssel.

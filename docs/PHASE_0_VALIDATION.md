# Phase 0 – Validierungsprotokoll

> Stand: 28.12.2026  
> Arbeitsbranch: `docs/project-roadmap-audit`  
> Zweck: CI-/Build-Baseline anhand tatsächlich verfügbarer GitHub-Actions-Daten bewerten.

## Ergebnis

**Phase 0 ist noch nicht abgeschlossen.** Für den aktuellen Arbeitsbranch liegt kein eigener CI-Lauf vor. Ein erfolgreicher Lauf des Tests-Workflows auf `main` ist ein positives Signal, ersetzt aber keinen Nachweis für den exakten Head dieses Branches.

| Prüfung | Ergebnis | Beleg / Einordnung |
| --- | --- | --- |
| Testworkflow vorhanden | Bestätigt | `.github/workflows/tests.yml`, Workflow aktiv |
| Testworkflow auf Arbeitsbranch | Kein Lauf gefunden | GitHub Actions meldet für `docs/project-roadmap-audit` derzeit 0 Workflow-Runs |
| Letzter sichtbarer Tests-Lauf auf `main` | Erfolgreich | Run 52120899691, Commit `464e4ed50bd9b30841db777af892b3d97aa26cb7`, 27.12.2026 |
| Typprüfung in diesem Lauf | Erfolgreich | Schritt „Typprüfung“ abgeschlossen |
| Unit-Tests/Coverage in diesem Lauf | Erfolgreich | Schritt „Unit-Tests mit Abdeckung“ abgeschlossen |
| Build auf aktuellem Arbeitsbranch | Nicht verifiziert | Kein lokaler Checkout-/Build-Lauf und kein Branch-CI-Lauf verfügbar |
| Linux-Paketierung | Fehlgeschlagen | Run 52120093831 auf Commit `3de9b0d65bf9137e577f21a5d88d1873c518accd`; Installationsschritt bricht mit `sudo: apt-get: Befehl nicht gefunden` ab |

## Konkrete CI-Befunde

1. Der Tests-Workflow nutzt `runs-on: self-hosted`. Damit hängt die Verifikation von der installierten Runner-Umgebung ab.
2. **Behoben im Arbeitsbranch:** Der Tests-Workflow pinnt Bun auf `1.5.0` und führt nur noch `bun install --frozen-lockfile` aus. Ein Installationsfehler wird damit sichtbar und nicht durch einen ungebundenen Fallback kaschiert. Commit: `3494719`.
3. Der Linux-Paketierungslauf vom 27.12. scheiterte auf einem älteren Commit an `apt-get: Befehl nicht gefunden`. Die aktuell im Arbeitsbranch vorhandene `build-linux.yml` prüft inzwischen vorhandene Tools und unterstützt `apt-get`, `dnf`, `pacman` und `zypper`. Der ältere Fehler ist deshalb nicht als nachgewiesener Fehler der aktuellen Workflow-Version zu werten; ein neuer Lauf ist noch ausstehend.
4. Der Tests-Workflow ignoriert reine Markdown-/Dokumentationsänderungen über `paths-ignore`. Der Commit `3494719` änderte deshalb bewusst die Workflow-Datei selbst und löste einen Push-Lauf aus (Run `52388201053`). Dieser Lauf ist aktuell **queued**; ein Ergebnis liegt noch nicht vor.

## Noch ausstehende Verifikation

- [ ] CI für den exakten Branch-Head ausführen (Typprüfung und vollständige Tests/Coverage).
- [ ] `bun run build` für denselben Commit ausführen.
- [ ] Linux-Paketierungsworkflow mit seiner aktuellen distributionsübergreifenden Erkennung erneut laufen lassen.
- [x] Lockfile-Installation ohne stillen Fallback absichern (Commit `3494719`).
- [ ] Versionierungsquelle für `package.json` (`react-example`, `0.0.0`) festlegen.

## Grenzen

Es wurde kein lokaler Checkout ausgeführt. `lint`, Tests und Coverage laufen aktuell als GitHub-Actions-Job auf dem Arbeitsbranch (Run `52388201053`, Status queued); ein Ergebnis liegt noch nicht vor. Ein Produktionsbuild wurde in dieser Sitzung nicht gestartet. Die genannten erfolgreichen Tests beziehen sich ausschließlich auf den oben genannten `main`-Commit. Es wurden keine IMAP-/SMTP-Live-Tests oder dynamischen Sicherheitstests durchgeführt.


## Ergänzung: vollständige statische Phase-0-Prüfung

### Plattform- und Sicherheitskonfiguration

- Android-Quellpfad verifiziert: `android/app/src/main/java/de/fokusmail/mail/FokusMailNativePlugin.java` (nicht der zunächst vermutete Paketpfad).
- `AndroidManifest.xml`: Backup deaktiviert (`allowBackup=false`, `fullBackupContent=false`), Netzwerk-Cleartext deaktiviert, Network-Security-Config eingebunden; Sync-Service ist mit `BIND_JOB_SERVICE` geschützt, Notification-Receiver nicht exportiert.
- `network_security_config.xml`: nur System-CAs, kein unverschlüsselter Traffic.
- `capacitor.config.json`: Android-Scheme HTTPS, Cleartext und Mixed Content deaktiviert.
- Android-Java-Transport löst Hostnamen vorab auf, verwirft private/reservierte Adressen, verbindet zur aufgelösten IP und setzt SNI/Hostname-Prüfung sowie TLS 1.2/1.3 (siehe Native-Sicherheitsreview).
- Android-Hintergrund-Sync verschlüsselt Kontodaten vor Speicherung über Keystore-Hilfsfunktionen; Scheduling und tatsächliches Verhalten nach Neustart/Doze sind damit nicht dynamisch verifiziert.
- PWA-Service-Worker ist konfiguriert; Workbox precacht JS/CSS/HTML/Fonts/Icons und nimmt `/api/` von der Navigation-Fallback-Behandlung aus. Offline-/Update-Verhalten nicht praktisch getestet.
- Electron-Build-Metadaten definieren App-ID, ASAR und Linux-Ziele AppImage/deb/rpm/pacman für x64/arm64. Das ist Konfigurationsbefund, kein erfolgreicher Paketbuild.

### Test- und Coverage-Struktur

- Vitest verwendet standardmäßig `environment: node`, umfasst `src/**/*.test.ts` und schließt 26 Bibliotheksmodule in die V8-Coverage ein.
- 32 Testdateien sind im Repository vorhanden; daraus lässt sich ohne Testlauf weder Erfolgsquote noch tatsächliche Coverage ableiten.
- Tests für HTML-Mail-Renderer, IMAP-Client, Server-Sync, Secure Storage und Security sind vorhanden. Integration über reale TCP-Verbindungen und native Android-Laufzeit bleibt separat nachzuweisen.

### Konkrete offene Befunde

| ID | Priorität | Befund | Status / nächste Maßnahme |
| --- | --- | --- | --- |
| P0-01 | P0 | Branch-CI-Run `52388201053` steht auf `queued`; Job `162045746440` wurde nicht von einem Runner übernommen. | Blockiert. Self-hosted Runner online bringen oder einen geeigneten CI-Runner bereitstellen; danach exakt diesen Branch-Head prüfen. |
| P0-02 | P0 | Kein lokaler Checkout/Build in dieser Umgebung möglich; keine Ausführung von Lint, Tests, Coverage oder Build. | Blockiert bis Runner-/Build-Umgebung verfügbar ist. Keine Ergebnisse als bestanden markieren. |
| P0-03 | P0 | IMAP-/SMTP-Protokollparser ist zustandsbehaftet; Unit-Tests allein belegen keine TCP-Chunk-, Literal-, Timeout- oder Disconnect-Robustheit. | Integrationstest-Fixtures/Loopback-Server und reale Provider-Smokes ergänzen. |
| P0-04 | P0 | Native Android-Transportimplementierung ist separat und groß; Quelltextreview erfolgt, dynamische Geräte-/Netzwerktests fehlen. | Android-Emulator/Realgerät, TLS-Fehler, DNS-Mischantworten, Auth- und Hintergrund-Sync testen. |
| P1-01 | P1 | `package.json` hat `name: react-example` und `version: 0.0.0`. | Produktversionierung und Quelle für Android/Electron-Metadaten festlegen. |
| P1-02 | P1 | Rate-Limit ist pro Prozess in einer Map gespeichert und nutzt `req.ip`. | Für mehrere Instanzen Shared Store und explizite Proxy-Vertrauensgrenze definieren. |
| P1-03 | P1 | Android-Assets enthalten eingecheckte Build-Ausgaben. | Build-/Capacitor-Sync-Prozess in CI auf Asset-Drift prüfen. |
| P1-04 | P1 | Frontend blockiert rohe IPv4-Adressen pauschal, Backend erlaubt öffentliche IPs nach Auflösung/Prüfung. | Host-Policy vereinheitlichen und Frontend-/Backend-Parität testen. |

### Abnahmeentscheidung

**Die statische Bestandsaufnahme und Dokumentation von Phase 0 ist abgeschlossen. Die technische Phase-0-Abnahme ist ausdrücklich NICHT bestanden/offen**, weil der CI-Job für den exakten Branch-Commit queued blieb und kein Build-/Testlauf nachgewiesen werden konnte. Phase 1 sollte erst mit diesem Vorbehalt starten; vor einer Release- oder Sicherheitsfreigabe sind die P0-Punkte abzuarbeiten.

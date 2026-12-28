# Phase 0 – Validierungsprotokoll

> Stand: 28.12.2026  
> Arbeitsbranch: `docs/project-roadmap-audit`  
> Zweck: CI-/Build-Baseline anhand tatsächlich verfügbarer GitHub-Actions-Daten bewerten.

## Ergebnis

**Die GitHub-hosted CI-Baseline ist vollständig grün:** Typprüfung, 908 Unit-Tests mit Coverage und Produktionsbuild liefen erfolgreich auf Commit `b53168b4576f4b23000d2296f2711c71c73484e2` (Run `52390991695`). Die CI-/Build-Abnahme für diesen Branch-Stand ist damit erfüllt. Phase 0 als Gesamtpaket bleibt wegen der noch offenen Produktversionierung und des manuellen Plattformabgleichs teilweise offen.

| Prüfung | Ergebnis | Beleg / Einordnung |
| --- | --- | --- |
| Testworkflow vorhanden | Bestätigt | `.github/workflows/tests.yml`, Workflow aktiv |
| Testworkflow auf Arbeitsbranch (GitHub-hosted) | Erfolgreich | Run 52390027747, Commit `f71e62d617ccfb00e51fa1bcc44667d9cb2637ab`; `ubuntu-latest` |
| Letzter sichtbarer Tests-Lauf auf `main` | Erfolgreich | Run 52120899691, Commit `464e4ed50bd9b30841db777af892b3d97aa26cb7`, 27.12.2026 |
| Typprüfung in diesem Lauf | Erfolgreich | Schritt „Typprüfung“ abgeschlossen |
| Unit-Tests/Coverage in diesem Lauf | Erfolgreich | Schritt „Unit-Tests mit Abdeckung“ abgeschlossen |
| Produktionsbuild auf Arbeitsbranch | Erfolgreich | Run 52390991695, Commit `b53168b4576f4b23000d2296f2711c71c73484e2`; Schritt „Produktionsbuild“ erfolgreich |
| Linux-Paketierung | Fehlgeschlagen | Run 52120093831 auf Commit `3de9b0d65bf9137e577f21a5d88d1873c518accd`; Installationsschritt bricht mit `sudo: apt-get: Befehl nicht gefunden` ab |

## Konkrete CI-Befunde

1. Der Tests-Workflow nutzt `runs-on: self-hosted`. Damit hängt die Verifikation von der installierten Runner-Umgebung ab.
2. **Behoben im Arbeitsbranch:** Der Tests-Workflow pinnt Bun auf `1.5.0` und führt nur noch `bun install --frozen-lockfile` aus. Ein Installationsfehler wird damit sichtbar und nicht durch einen ungebundenen Fallback kaschiert. Commit: `3494719`.
3. Der Linux-Paketierungslauf vom 27.12. scheiterte auf einem älteren Commit an `apt-get: Befehl nicht gefunden`. Die aktuell im Arbeitsbranch vorhandene `build-linux.yml` prüft inzwischen vorhandene Tools und unterstützt `apt-get`, `dnf`, `pacman` und `zypper`. Der ältere Fehler ist deshalb nicht als nachgewiesener Fehler der aktuellen Workflow-Version zu werten; ein neuer Lauf ist noch ausstehend.
4. Der neue Workflow `Tests (GitHub-hosted)` nutzt `ubuntu-latest`. Run `52390027747` ist erfolgreich: Checkout, Bun-Einrichtung, Cache, `bun install --frozen-lockfile`, `bun run lint` und `bun run test:coverage` sind grün. Ergebnis: 32 Testdateien und 908 Tests bestanden; Coverage: 91,65 % Statements, 85,65 % Branches, 91,75 % Functions und 93,27 % Lines. Der alte Self-hosted-Lauf `52390027656` steht weiterhin auf `pending`; er ist für den Nachweis der GitHub-hosted CI nicht erforderlich. Der Workflow wurde danach um `bun run build` erweitert.

## Noch ausstehende Verifikation

- [x] Typprüfung und vollständige Unit-Tests/Coverage auf GitHub-hosted Runner nachweisen (Run `52390027747`, Commit `f71e62d`).
- [x] `bun run build` auf dem GitHub-hosted Runner erfolgreich nachweisen (Run `52390991695`, Commit `b53168b`).
- [ ] Linux-Paketierungsworkflow mit seiner aktuellen distributionsübergreifenden Erkennung erneut laufen lassen.
- [x] Lockfile-Installation ohne stillen Fallback absichern (Commit `3494719`).
- [ ] Versionierungsquelle für `package.json` (`react-example`, `0.0.0`) festlegen.

## Grenzen

Es wurde kein lokaler Checkout ausgeführt. `lint`, Tests und Coverage wurden erfolgreich als GitHub-Actions-Job auf dem Arbeitsbranch ausgeführt (Run `52390027747`, Commit `f71e62d`). Der Produktionsbuild ist im selben Workflow erfolgreich durchgelaufen (Run `52390991695`, Commit `b53168b`). Die genannten erfolgreichen Tests beziehen sich ausschließlich auf den oben genannten `main`-Commit. Es wurden keine IMAP-/SMTP-Live-Tests oder dynamischen Sicherheitstests durchgeführt.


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
| P0-01 | P0 | Der alte Self-hosted-Workflow bleibt `pending`; die GitHub-hosted Alternative läuft dagegen erfolgreich. | Für die Standard-Testbaseline gelöst durch Run `52390027747`; Self-hosted Runner separat untersuchen, falls weiterhin benötigt. |
| P0-02 | P0 | Produktionsbuild war zunächst nicht nachgewiesen. | Erledigt: `bun run build` erfolgreich in Run `52390991695` auf Commit `b53168b`. |
| P0-03 | P0 | IMAP-/SMTP-Protokollparser ist zustandsbehaftet; Unit-Tests allein belegen keine TCP-Chunk-, Literal-, Timeout- oder Disconnect-Robustheit. | Integrationstest-Fixtures/Loopback-Server und reale Provider-Smokes ergänzen. |
| P0-04 | P0 | Native Android-Transportimplementierung ist separat und groß; Quelltextreview erfolgt, dynamische Geräte-/Netzwerktests fehlen. | Android-Emulator/Realgerät, TLS-Fehler, DNS-Mischantworten, Auth- und Hintergrund-Sync testen. |
| P1-01 | P1 | `package.json` hat `name: react-example` und `version: 0.0.0`. | Produktversionierung und Quelle für Android/Electron-Metadaten festlegen. |
| P1-02 | P1 | Rate-Limit ist pro Prozess in einer Map gespeichert und nutzt `req.ip`. | Für mehrere Instanzen Shared Store und explizite Proxy-Vertrauensgrenze definieren. |
| P1-03 | P1 | Android-Assets enthalten eingecheckte Build-Ausgaben. | Build-/Capacitor-Sync-Prozess in CI auf Asset-Drift prüfen. |
| P1-04 | P1 | Frontend blockiert rohe IPv4-Adressen pauschal, Backend erlaubt öffentliche IPs nach Auflösung/Prüfung. | Host-Policy vereinheitlichen und Frontend-/Backend-Parität testen. |

### Abnahmeentscheidung

**Die Phase-0-CI-/Build-Baseline ist technisch abgenommen:** GitHub-hosted Workflow Run `52390991695` auf Commit `b53168b` ist erfolgreich; Checkout, Bun-Setup, frozen-lockfile-Installation, Typprüfung, 908 Unit-Tests/Coverage und Produktionsbuild sind grün. Die Audit-/Dokumentationsbaseline ist ebenfalls abgeschlossen. Als verbleibende Phase-0-Aufgaben sind Produktversionierung (`react-example`, `0.0.0`) und der dokumentierte manuelle Plattformabgleich offen. IMAP-/SMTP-Integrationstests und Android-Laufzeittests bleiben eigenständige P0-Verifikationsaufgaben der folgenden Phasen; sie sind nicht durch den Unit-Test-Lauf abgedeckt.


## CI-Nachweis – GitHub-hosted Runner

- Workflow: `Tests (GitHub-hosted)` (`.github/workflows/tests-github-hosted.yml`).
- Erfolgreicher Lauf: [Run 52390027747](https://github.com/FjuryX-S/Fokusmail/actions/runs/52390027747), Commit `f71e62d617ccfb00e51fa1bcc44667d9cb2637ab`.
- Runner: `ubuntu-latest`; Bun `1.5.0`; Installation strikt mit `bun install --frozen-lockfile`.
- Ergebnis: Typprüfung erfolgreich; 32/32 Testdateien und 908/908 Tests bestanden.
- Coverage: 91,65 % Statements / 85,65 % Branches / 91,75 % Functions / 93,27 % Lines.
- Folgeänderung: Commit `b53168b4576f4b23000d2296f2711c71c73484e2` ergänzt `bun run build`. Dieser Build-Nachweis ist zum Zeitpunkt dieser Dokumentationsänderung noch ausstehend.


## Finaler CI-/Build-Nachweis – 28.12.2026

- Erfolgreicher Lauf: [Tests (GitHub-hosted), Run 52390991695](https://github.com/FjuryX-S/Fokusmail/actions/runs/52390991695).
- Commit: `b53168b4576f4b23000d2296f2711c71c73484e2` auf `docs/project-roadmap-audit`.
- Runner: `ubuntu-latest`; Bun `1.5.0`; `bun install --frozen-lockfile`.
- Alle Workflow-Schritte erfolgreich: Typprüfung, Unit-Tests/Coverage und `bun run build`.
- Unit-Test-Ergebnis des vorherigen identischen Teststands: 32 Testdateien, 908 Tests bestanden; Coverage 91,65 % Statements, 85,65 % Branches, 91,75 % Functions, 93,27 % Lines (Run `52390027747`).
- Der Self-hosted Workflow ist separat weiterhin `pending`; der erfolgreiche GitHub-hosted Workflow ist der maßgebliche CI-Nachweis für diesen Branch.

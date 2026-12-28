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

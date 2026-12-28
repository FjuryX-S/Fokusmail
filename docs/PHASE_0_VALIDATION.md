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
2. Der Workflow installiert Abhängigkeiten mit `bun install --frozen-lockfile || bun install`. Der Fallback kann einen Lockfile-/Reproduzierbarkeitsfehler verdecken. Für eine belastbare CI sollte die Installation strikt am Lockfile scheitern.
3. Der Linux-Build-Workflow setzt im Packaging-Schritt `apt-get` voraus. Der dokumentierte Runner meldet jedoch, dass dieses Kommando nicht existiert. Das deutet auf eine nicht passende Paketmanager-Annahme für das Runner-Betriebssystem hin. Die Lösung sollte das Runner-OS explizit festlegen oder die Paketinstallation distributionsgerecht verzweigen.
4. Der Tests-Workflow ignoriert reine Markdown-/Dokumentationsänderungen über `paths-ignore`. Daher löst ein reiner Dokumentationscommit keinen Push-Lauf aus. Ein expliziter `workflow_dispatch`-Trigger ist zwar im YAML vorhanden, konnte über die hier verfügbaren GitHub-Aktionen nicht ausgelöst werden.

## Noch ausstehende Verifikation

- [ ] CI für den exakten Branch-Head ausführen (Typprüfung und vollständige Tests/Coverage).
- [ ] `bun run build` für denselben Commit ausführen.
- [ ] Runner-Betriebssystem und Paketmanager für Linux-Packaging eindeutig festlegen und den Workflow erneut laufen lassen.
- [ ] Lockfile-Installation ohne stillen Fallback absichern.
- [ ] Versionierungsquelle für `package.json` (`react-example`, `0.0.0`) festlegen.

## Grenzen

Es wurde kein lokaler Checkout ausgeführt. Es wurden weder `lint`, Tests, Coverage noch ein Produktionsbuild in dieser Sitzung lokal gestartet. Die genannten erfolgreichen Tests beziehen sich ausschließlich auf den oben genannten `main`-Commit. Es wurden keine IMAP-/SMTP-Live-Tests oder dynamischen Sicherheitstests durchgeführt.

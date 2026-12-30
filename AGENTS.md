# Arbeitsanweisungen für Agenten

Diese Regeln gelten für alle automatisierten und agentengestützten Arbeiten in diesem Repository.

## Branch-Schutz

- Ausschließlich auf dem ausdrücklich vorgesehenen Arbeitsbranch arbeiten (aktuell: `docs/project-roadmap-audit`).
- `main` niemals direkt ändern, pushen oder als Ziel für Commits verwenden.
- Vor Änderungen den aktuellen Branch und den Datei-/Commit-Stand prüfen.

## CI-Läufe effizient ausführen

- Pro Commit und Workflow grundsätzlich nur **einen** CI-Lauf auslösen.
- Keine parallelen oder redundanten Läufe desselben Workflows für denselben Commit starten.
- Für jede Prüfsuite genau einen kanonischen Workflow pflegen; inhaltlich doppelte Workflow-Dateien entfernen statt beide dauerhaft auszuführen.
- Einen gestarteten Lauf nicht in kurzen Abständen wiederholt pollen. Status nur bei einem konkreten Arbeitsschritt oder nach angemessener Wartezeit prüfen.
- Wenn ein Lauf fehlschlägt: zuerst genau diesen Lauf und seine Logs analysieren, Ursache gezielt beheben und nur dann einen notwendigen neuen Lauf starten.
- Erfolgreiche Prüfungen nicht ohne sachlichen Grund erneut ausführen.
- Unterschiedliche Workflows nur parallel starten, wenn sie tatsächlich unabhängige Prüfungen abdecken und die Parallelisierung einen klaren Nutzen hat.

## Android- und APK-Runner

- Entwicklungs-, Typprüfungs-, Test- und APK-Build-Phasen laufen bevorzugt auf GitHub-hosted Runnern (für Android derzeit `ubuntu-24.04`).
- APKs für Entwicklung, Installationstests und Smoke-Tests dürfen bereits vor Roadmap-Phase 6 über GitHub Actions gebaut und als Actions-Artefakt bereitgestellt werden.
- Ein lokaler Self-hosted Runner ist keine Voraussetzung für Android-Builds oder Releases und darf nicht als Blocker behandelt werden.
- Release-Signierung und Veröffentlichung bleiben an eine ausdrückliche Release-Absicht gebunden; keine Release-Aktion unbeabsichtigt auslösen.

## Dokumentation und Status

- Roadmap und Issue-Status nach tatsächlichem Umsetzungs- und Prüfergebnis aktualisieren.
- Tests oder Plattformpfade nicht als erfolgreich verifiziert bezeichnen, solange der entsprechende Lauf bzw. Gerätetest nicht erfolgreich abgeschlossen ist.
- Offene Punkte und nicht verifizierte Pfade ausdrücklich als offen kennzeichnen.
